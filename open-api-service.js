'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db');
const { FALLBACK_BRANCH, ALL_BRANCHES } = require('./constants');

const TOKEN_PREFIX = 'nk_live_';
const MAX_TOKENS = 50;

const MIME_BY_EXT = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime'
};

function fail(message, status = 400) {
    throw Object.assign(new Error(message), { status });
}

function hashToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function maskToken(rawToken) {
    const s = String(rawToken || '');
    if (s.length <= 16) return s;
    return `${s.slice(0, 12)}...${s.slice(-6)}`;
}

function branchDirectory() {
    return db.readSnapshot().branches.map(({ id, code, name }) => ({ id, code, name }));
}

function newBranchScope(input) {
    const directory = branchDirectory();
    if (input.allBranches !== undefined && typeof input.allBranches !== 'boolean')
        fail('Phạm vi chi nhánh không hợp lệ.');
    if (input.allBranches === true) {
        if (
            input.branch !== undefined ||
            input.branchIds !== undefined ||
            input.branches !== undefined
        )
            fail('Không thể chọn đồng thời tất cả và danh sách chi nhánh.');
        if (!directory.length) fail('Chưa có chi nhánh.');
        return { allBranches: true, branches: directory };
    }
    // Older clients send one branch name. New grants always persist stable IDs.
    if (input.branch !== undefined) {
        const name = typeof input.branch === 'string' ? input.branch.trim() : '';
        if (
            !name ||
            name === 'ALL' ||
            name === ALL_BRANCHES ||
            input.branchIds !== undefined ||
            input.branches !== undefined
        )
            fail('Vui lòng chọn chi nhánh cụ thể.');
        const branches = directory.filter((b) => b.name === name);
        if (branches.length !== 1) fail('Chi nhánh không tồn tại.');
        return { allBranches: false, branches };
    }
    const ids = input.branchIds;
    if (
        input.branches !== undefined ||
        !Array.isArray(ids) ||
        !ids.length ||
        ids.some((id) => typeof id !== 'string' || !id)
    )
        fail('Chọn ít nhất một chi nhánh hợp lệ.');
    const selected = new Set(ids);
    const branches = directory.filter((b) => selected.has(b.id));
    if (branches.length !== ids.length || selected.size !== ids.length)
        fail('Chi nhánh không tồn tại hoặc bị trùng.');
    return { allBranches: false, branches };
}

function resolveBranchScope(row, directory) {
    if (row.allBranches === 1 && row.branchIds === null) return directory;
    if (row.allBranches !== 0 || !row.branchIds) return [];
    let ids;
    try {
        ids = JSON.parse(row.branchIds);
    } catch {
        return [];
    }
    if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== 'string' || !id))
        return [];
    const selected = new Set(ids);
    const branches = directory.filter((b) => selected.has(b.id));
    return selected.size === ids.length && branches.length === ids.length ? branches : [];
}

function effectiveStatus(row, nowIso = new Date().toISOString()) {
    if (!row) return 'not_found';
    if (row.status === 'revoked' || row.revokedAt) return 'revoked';
    if (row.expiresAt && row.expiresAt <= nowIso) return 'expired';
    return row.status || 'active';
}

function createToken(user, input = {}) {
    if (!user) fail('Vui lòng đăng nhập.', 401);
    const name = String(input.name || '').trim();
    if (!name) fail('Vui lòng nhập tên gợi nhớ cho Token (ví dụ: Website, CRM Chat).', 400);
    if (name.length > 100) fail('Tên gợi nhớ tối đa 100 ký tự.', 400);

    if (user.role !== 'admin') fail('Chỉ quản trị viên được quản lý API Token.', 403);
    const { allBranches, branches } = newBranchScope(input);
    const targetBranch = !allBranches && branches.length === 1 ? branches[0].name : '';

    const expiresInDays = Number(input.expiresInDays ?? 0);
    if (!Number.isFinite(expiresInDays) || expiresInDays < 0 || expiresInDays > 365) {
        fail('Thời hạn hiệu lực không hợp lệ (0-365 ngày).', 400);
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt =
        expiresInDays > 0
            ? new Date(now.getTime() + expiresInDays * 86400 * 1000).toISOString()
            : null;

    const database = db.getDb();
    const count = database.prepare('SELECT COUNT(*) AS total FROM api_tokens').get()?.total || 0;
    if (count >= MAX_TOKENS) {
        fail(`Đã đạt giới hạn tối đa ${MAX_TOKENS} API Token. Vui lòng xóa bớt Token cũ.`, 400);
    }

    const rawToken = `${TOKEN_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
    const tokenHash = hashToken(rawToken);
    const masked = maskToken(rawToken);
    const tokenId = `TOK-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    database
        .prepare(
            `INSERT INTO api_tokens (
                id, name, tokenHash, maskedToken, branch, createdBy, createdByName,
                scopes, status, expiresAt, lastUsedAt, createdAt, updatedAt, revokedAt, branchIds, allBranches
            ) VALUES (?, ?, ?, ?, ?, ?, ?, '["products:read"]', 'active', ?, NULL, ?, ?, NULL, ?, ?)`
        )
        .run(
            tokenId,
            name,
            tokenHash,
            masked,
            targetBranch,
            user.id || user.username || '',
            user.name || user.username || '',
            expiresAt,
            nowIso,
            nowIso,
            allBranches ? null : JSON.stringify(branches.map((b) => b.id)),
            Number(allBranches)
        );

    return {
        id: tokenId,
        name,
        token: rawToken,
        maskedToken: masked,
        branch: allBranches ? 'ALL' : targetBranch,
        allBranches,
        branches,
        expiresAt,
        createdAt: nowIso
    };
}

function listTokens(user) {
    if (!user) fail('Vui lòng đăng nhập.', 401);
    const database = db.getDb();
    const rows = database.prepare('SELECT * FROM api_tokens ORDER BY createdAt DESC').all();
    const nowIso = new Date().toISOString();
    const directory = branchDirectory();
    return rows.map((r) => {
        const branches = resolveBranchScope(r, directory);
        const allBranches = r.allBranches === 1 && branches.length > 0;
        return {
            id: r.id,
            name: r.name,
            maskedToken: r.maskedToken,
            branch: allBranches ? 'ALL' : branches.length === 1 ? branches[0].name : '',
            allBranches,
            branches,
            createdByName: r.createdByName || '',
            status:
                !branches.length && effectiveStatus(r, nowIso) === 'active'
                    ? 'invalid'
                    : effectiveStatus(r, nowIso),
            expiresAt: r.expiresAt || null,
            lastUsedAt: r.lastUsedAt || null,
            createdAt: r.createdAt
        };
    });
}

function revokeToken(user, tokenId) {
    if (!user) fail('Vui lòng đăng nhập.', 401);
    const database = db.getDb();
    const row = database.prepare('SELECT * FROM api_tokens WHERE id=?').get(String(tokenId || ''));
    if (!row) fail('Không tìm thấy Token.', 404);
    const nowIso = new Date().toISOString();
    database
        .prepare("UPDATE api_tokens SET status='revoked', revokedAt=?, updatedAt=? WHERE id=?")
        .run(nowIso, nowIso, row.id);
    return { success: true };
}

function deleteToken(user, tokenId) {
    if (!user) fail('Vui lòng đăng nhập.', 401);
    const database = db.getDb();
    database.prepare('DELETE FROM api_tokens WHERE id=?').run(String(tokenId || ''));
    return { success: true };
}

function extractTokenString(req) {
    const authHeader = req.headers['authorization'] || '';
    const match = /^Bearer\s+([A-Za-z0-9_-]+)$/i.exec(authHeader.trim());
    if (match) return match[1];
    return '';
}

function authenticateOpenRequest(req) {
    const rawToken = extractTokenString(req);
    if (!rawToken || !rawToken.startsWith(TOKEN_PREFIX)) {
        fail('Thiếu hoặc sai mã API Token (yêu cầu header Authorization: Bearer).', 401);
    }
    const tokenHash = hashToken(rawToken);
    const database = db.getDb();
    const row = database.prepare('SELECT * FROM api_tokens WHERE tokenHash=?').get(tokenHash);
    if (!row) {
        fail('API Token không tồn tại hoặc đã bị xóa.', 401);
    }
    const nowIso = new Date().toISOString();
    const st = effectiveStatus(row, nowIso);
    if (st === 'revoked') {
        fail('API Token này đã bị thu hồi.', 401);
    }
    if (st === 'expired') {
        fail('API Token này đã hết hạn hiệu lực.', 401);
    }
    row.branches = resolveBranchScope(row, branchDirectory());
    if (!row.branches.length)
        fail('Phạm vi chi nhánh không hợp lệ. Vui lòng tạo lại API Key.', 401);
    let scopes;
    try {
        scopes = JSON.parse(row.scopes);
    } catch {
        fail('Phạm vi token không hợp lệ.', 403);
    }
    if (!Array.isArray(scopes) || !scopes.includes('products:read'))
        fail('Token không có quyền đọc hàng hóa.', 403);

    if (!row.lastUsedAt || Date.now() - Date.parse(row.lastUsedAt) >= 300000)
        database.prepare('UPDATE api_tokens SET lastUsedAt=? WHERE id=?').run(nowIso, row.id);

    return { tokenRecord: row };
}

function mediaId(tokenRecord, filename) {
    return crypto.createHmac('sha256', tokenRecord.tokenHash).update(filename).digest('hex');
}
function formatProductMediaUrl(rawPath, tokenRecord) {
    const clean = String(rawPath || '').trim();
    if (!/^\/uploads\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(clean)) return '';
    return `/api/v1/open/media/${mediaId(tokenRecord, clean.slice(9))}`;
}
function activeProducts(tokenRecord, params = new URLSearchParams()) {
    let branches = tokenRecord.branches;
    if (params.has('branch') || params.has('branchId')) {
        if (params.getAll('branch').length + params.getAll('branchId').length !== 1)
            fail('Chỉ lọc theo một chi nhánh mỗi lần.');
        const key = params.has('branchId') ? 'id' : 'code';
        const value = params.get(key === 'id' ? 'branchId' : 'branch').trim();
        branches = branches.filter((b) => value && b[key] === value);
        if (branches.length !== 1) fail('Chi nhánh không thuộc phạm vi API Key.', 403);
    }
    const names = new Set(branches.map((b) => b.name));
    return db
        .readSnapshot()
        .products.filter((p) => p.status !== 'archived' && names.has(p.branch || FALLBACK_BRANCH));
}
// Use the same in-stock unit price for filtering and rendering, regardless of key scope.
function unitSalePrice(product, serial) {
    const price = product.imeiDetails?.[serial]?.salePrice;
    return Number.isSafeInteger(price) && price >= 0 ? price : Number(product.price) || 0;
}

function saleRange(items, fallback) {
    let minPrice = items.length ? Infinity : fallback;
    let maxPrice = items.length ? 0 : fallback;
    for (const item of items) {
        minPrice = Math.min(minPrice, item.minPrice ?? item.price);
        maxPrice = Math.max(maxPrice, item.maxPrice ?? item.price);
    }
    return { price: minPrice, salePrice: minPrice, minPrice, maxPrice };
}

// A machine-specific description is not a claim about every other machine in stock.
function commonDescription(items) {
    const text = items[0]?.description;
    return text && items.every((item) => item.description === text) ? text : '';
}

function productView(p, tokenRecord) {
    const urls = (items) =>
        (Array.isArray(items) ? items : [])
            .map((u) => formatProductMediaUrl(u, tokenRecord))
            .filter(Boolean);
    const imeis = p.hasImei && Array.isArray(p.imeis) ? p.imeis : [];
    const basePrice = Number(p.price) || 0;
    const description = p.description || '';
    const units = imeis.map((serial) => {
        const detail = p.imeiDetails?.[serial] || {};
        const price = unitSalePrice(p, serial);
        return {
            id: crypto
                .createHmac('sha256', tokenRecord.tokenHash)
                .update(JSON.stringify([p.id, serial]))
                .digest('hex'),
            serialMasked: `***${String(serial).slice(-4)}`,
            price,
            salePrice: price,
            condition: detail.condition || p.condition || 'new',
            conditionDetail: detail.conditionDetail || p.conditionDetail || '',
            // Legacy units used conditionDetail. An explicitly cleared text stays empty.
            description: detail.description ?? (detail.conditionDetail || description),
            images: urls(detail.images?.length ? detail.images : p.images)
        };
    });
    return {
        code: p.code,
        name: p.name,
        category: p.category || '',
        basePrice,
        ...saleRange(units, basePrice),
        unit: p.unit || '',
        barcode: p.barcode || '',
        availability: (p.hasImei ? units.length > 0 : Number(p.stock) > 0)
            ? 'in_stock'
            : 'out_of_stock',
        condition: p.condition || 'new',
        conditionDetail: p.conditionDetail || '',
        description: description || commonDescription(units),
        hasImei: Boolean(p.hasImei),
        images: urls(p.images),
        units
    };
}
// Group only after scope and filters are applied, but before paginating SKUs.
function groupByCode(products) {
    const groups = new Map();
    for (const product of products) {
        if (!groups.has(product.code)) groups.set(product.code, []);
        groups.get(product.code).push(product);
    }
    return groups;
}

function groupedProductView(products, tokenRecord) {
    if (!tokenRecord.allBranches && tokenRecord.branches.length === 1) {
        if (products.length !== 1) fail('Mã sản phẩm không duy nhất trong chi nhánh.', 409);
        return productView(products[0], tokenRecord);
    }
    const directory = new Map(tokenRecord.branches.map((b) => [b.name, b]));
    const views = products.map((p) => ({
        branch: directory.get(p.branch || FALLBACK_BRANCH),
        product: productView(p, tokenRecord)
    }));
    const available = views.filter((v) => v.product.availability === 'in_stock');
    const priced = available.length ? available : views;
    const offers = priced.map((v) => v.product);
    const range = saleRange(offers, 0);
    const primary = offers.find((product) => product.price === range.minPrice);
    return {
        ...primary,
        ...range,
        description: commonDescription(offers),
        availability: available.length ? 'in_stock' : 'out_of_stock',
        hasImei: views.some((v) => v.product.hasImei),
        images: [...new Set(views.flatMap((v) => v.product.images))],
        branches: views.map(({ branch, product }) => ({
            ...branch,
            basePrice: product.basePrice,
            price: product.price,
            salePrice: product.salePrice,
            minPrice: product.minPrice,
            maxPrice: product.maxPrice,
            description: product.description,
            availability: product.availability,
            images: product.images
        })),
        units: views.flatMap(({ branch, product }) =>
            product.units.map((unit) => ({
                ...unit,
                branchId: branch.id,
                branchCode: branch.code,
                branch: branch.name
            }))
        )
    };
}

function getOpenProducts(tokenRecord, searchParams) {
    const q = (searchParams.get('q') || '').trim().toLowerCase();
    const category = (searchParams.get('category') || '').trim();
    const page = Number(searchParams.get('page') || 1),
        limit = Number(searchParams.get('limit') || 50);
    if (
        !Number.isSafeInteger(page) ||
        page < 1 ||
        page > 100000 ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 100
    )
        fail('Trang hoặc giới hạn không hợp lệ.');
    const rawMin = searchParams.get('min_price'),
        rawMax = searchParams.get('max_price');
    const min = rawMin !== null && rawMin.trim() !== '' ? rawMin.trim() : null;
    const max = rawMax !== null && rawMax.trim() !== '' ? rawMax.trim() : null;
    if (
        (min !== null && (!Number.isFinite(Number(min)) || Number(min) < 0)) ||
        (max !== null && (!Number.isFinite(Number(max)) || Number(max) < 0))
    )
        fail('Giá không hợp lệ.');
    const inPriceRange = (price) =>
        (min === null || price >= Number(min)) && (max === null || price <= Number(max));
    const rows = activeProducts(tokenRecord, searchParams)
        .filter(
            (p) =>
                (!q ||
                    [p.name, p.code, p.barcode].some((v) =>
                        String(v || '')
                            .toLowerCase()
                            .includes(q)
                    )) &&
                (!category || p.category === category) &&
                (!['true', '1'].includes(searchParams.get('in_stock')) ||
                    (p.hasImei
                        ? Array.isArray(p.imeis) && p.imeis.length > 0
                        : Number(p.stock) > 0))
        )
        .flatMap((p) => {
            if (min === null && max === null) return [p];
            if (!p.hasImei || !Array.isArray(p.imeis) || !p.imeis.length)
                return inPriceRange(Number(p.price) || 0) ? [p] : [];
            const imeis = p.imeis.filter((serial) => inPriceRange(unitSalePrice(p, serial)));
            return imeis.length ? [{ ...p, imeis }] : [];
        })
        .sort(
            (a, b) =>
                String(a.code).localeCompare(String(b.code)) ||
                String(a.id).localeCompare(String(b.id))
        );
    const groups = [...groupByCode(rows).values()];
    const offset = (page - 1) * limit;
    return {
        success: true,
        page,
        limit,
        total: groups.length,
        hasMore: offset + limit < groups.length,
        data: groups
            .slice(offset, offset + limit)
            .map((group) => groupedProductView(group, tokenRecord))
    };
}
function getOpenProductByCode(tokenRecord, code, searchParams) {
    const products = activeProducts(tokenRecord, searchParams);
    // Catalog/POS codes are case-sensitive. Keep exact identity, with a unique
    // case-insensitive fallback for existing clients that normalize input.
    const exact = products.filter((p) => p.code === code);
    const matches = exact.length
        ? exact
        : products.filter(
              (p) => String(p.code || '').toLowerCase() === String(code || '').toLowerCase()
          );
    if (!matches.length) fail('Không tìm thấy sản phẩm.', 404);
    if (groupByCode(matches).size !== 1) fail('Mã sản phẩm không duy nhất.', 409);
    return { success: true, data: groupedProductView(matches, tokenRecord) };
}
function resolveOpenMediaFile(id, uploadsDir, tokenRecord) {
    if (!/^[a-f0-9]{64}$/.test(String(id))) return null;
    for (const product of activeProducts(tokenRecord)) {
        const images = Array.isArray(product.images) ? [...product.images] : [];
        if (product.hasImei) {
            for (const serial of Array.isArray(product.imeis) ? product.imeis : []) {
                const extra = product.imeiDetails?.[serial]?.images;
                if (Array.isArray(extra)) images.push(...extra);
            }
        }
        for (const raw of images) {
            const clean = String(raw || '').trim();
            if (!/^\/uploads\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(clean)) continue;
            const filename = clean.slice(9);
            if (mediaId(tokenRecord, filename) !== id) continue;
            const contentType = MIME_BY_EXT[path.extname(filename).toLowerCase()];
            if (!contentType) return null;
            return {
                safePath: path.join(path.resolve(uploadsDir), filename),
                filename,
                ext: path.extname(filename).toLowerCase(),
                contentType
            };
        }
    }
    return null;
}

module.exports = {
    TOKEN_PREFIX,
    createToken,
    listTokens,
    revokeToken,
    deleteToken,
    authenticateOpenRequest,
    getOpenProducts,
    getOpenProductByCode,
    resolveOpenMediaFile
};
