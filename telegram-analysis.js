'use strict';

// Only explicitly selected aggregates may leave the server. Never expose the snapshot or SQL.
const { can } = require('./security');
const { foldText } = require('./app-utils');
const { FALLBACK_BRANCH, RETAIL_CUSTOMER_CODE } = require('./constants');
const application = require('./application');
const db = require('./db');

const date = { type: 'string', description: 'Ngày YYYY-MM-DD, tính cả ngày này.' };
const period = { from: date, to: date };
const choices = (...values) => ({ type: 'string', enum: values });
const days = { type: 'integer', minimum: 1, maximum: 365 };
const reports = {
    supplier_sales: {
        scope: 'sales',
        permissions: ['suppliers', 'imports', 'invoices'],
        description:
            'Truy vấn chéo nhà cung cấp → phiếu nhập → sản phẩm → hóa đơn bán. Tìm đơn bán có hàng nhập từ NCC theo tên hoặc mã. Không cần biết IMEI. Bỏ cả from và to để tìm toàn bộ lịch sử; nếu có, kỳ lọc theo ngày bán, không phải ngày nhập.',
        properties: {
            supplier: { type: 'string', description: 'Tên hoặc mã nhà cung cấp, ví dụ ABC.' },
            ...period,
            product: { type: 'string', description: 'Tên hoặc mã sản phẩm nếu cần lọc thêm.' },
            invoice: { type: 'string', description: 'Mã hóa đơn bán cụ thể nếu cần đối chiếu.' }
        },
        required: ['supplier'],
        run: supplierSales
    },
    sales: {
        description:
            'Doanh thu thuần, hàng trả, lãi gộp theo ngày, tháng, chi nhánh, sản phẩm hoặc hóa đơn. Gọi riêng từng kỳ để so sánh. Lọc theo mã hoặc tên sản phẩm khi nhóm product.',
        properties: {
            ...period,
            groupBy: choices('day', 'month', 'branch', 'product', 'invoice'),
            product: { type: 'string' },
            rankBy: choices('netRevenue', 'grossProfit', 'marginPercent', 'units', 'loss')
        },
        run: sales
    },
    staff: {
        permission: 'users',
        description: 'Hiệu suất thu ngân theo tên trên hóa đơn, sau trả hàng.',
        properties: period,
        run: sales
    },
    customers: {
        permission: 'customers',
        description:
            'Xếp hạng sức mua, lần mua gần nhất trong kỳ và số hóa đơn theo mã khách. Không tính khách lẻ.',
        properties: { ...period, customerCode: { type: 'string' } },
        run: sales
    },
    cash: {
        permission: 'cashbook',
        description:
            'Sổ quỹ: tổng thu, chi, dòng tiền ròng và xếp hạng hạng mục trong kỳ. Không phải lợi nhuận.',
        properties: period,
        run: cash
    },
    inventory: {
        permission: 'products',
        description:
            'Vốn tồn kho, tốc độ bán ròng, hàng không bán trong lookbackDays (mặc định 30), gợi ý nhập đủ coverDays (mặc định 7). Không phải tuổi thực của từng máy.',
        properties: {
            lookbackDays: days,
            coverDays: days,
            product: { type: 'string' },
            filter: choices('all', 'no_sales', 'restock', 'below_cost')
        },
        run: inventory
    },
    imei: {
        permission: 'products',
        description:
            'Tra lịch sử nhập, bán, trả, chuyển kho và tồn hiện tại bằng IMEI hoặc serial chính xác.',
        properties: { serial: { type: 'string' } },
        run: imei
    }
};

const common = {
    branch: {
        type: 'string',
        description: 'Tên chi nhánh, bỏ trống để xem toàn bộ phạm vi được cấp.'
    },
    limit: { type: 'integer', minimum: 1, maximum: 25 },
    offset: { type: 'integer', minimum: 0, maximum: 1000000 }
};

function allowed(user, cfg, key) {
    if (!Object.hasOwn(reports, key) || !cfg.analysisEnabled) return false;
    if (key === 'supplier_sales' && cfg.allowSupplierSales === false) return false;
    const { scope = key, permission, permissions = [] } = reports[key];
    return (
        cfg.analysisScopes?.includes(scope) &&
        can(user, 'reports') &&
        (!permission || can(user, permission)) &&
        permissions.every((p) => can(user, p))
    );
}

function definitions(user, cfg) {
    return Object.entries(reports)
        .filter(([key]) => allowed(user, cfg, key))
        .map(([key, report]) => ({
            type: 'function',
            function: {
                name: `analyze_${key}`,
                description: report.description,
                parameters: {
                    type: 'object',
                    properties: { ...common, ...report.properties },
                    required:
                        report.required ??
                        (report.properties.from
                            ? ['from', 'to']
                            : key === 'imei'
                              ? ['serial']
                              : []),
                    additionalProperties: false
                }
            }
        }));
}

const dayMs = 86400000;
const vn = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
function validDate(s) {
    return (
        /^\d{4}-\d{2}-\d{2}$/.test(s) &&
        Number.isFinite(Date.parse(s)) &&
        new Date(s).toISOString().slice(0, 10) === s
    );
}

function dayOf(doc) {
    const raw = String(doc.time || doc.createdAt || '');
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(raw);
    if (m) {
        const day = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
        return validDate(day) ? day : '';
    }
    return Number.isFinite(Date.parse(raw)) ? vn.format(new Date(raw)) : '';
}

function validArgs(report, args) {
    if (!args || typeof args !== 'object' || Array.isArray(args)) return false;
    const fields = { ...common, ...report.properties };
    for (const [k, v] of Object.entries(args)) {
        if (!Object.hasOwn(fields, k)) return false;
        const spec = fields[k];
        if (spec.type === 'integer') {
            if (!Number.isInteger(v) || v < spec.minimum || v > spec.maximum) return false;
        } else if (typeof v !== 'string' || v.length > 160 || (spec.enum && !spec.enum.includes(v)))
            return false;
    }
    if (fields.supplier && !foldText(args.supplier)) return false;
    if (
        fields.from &&
        (!fields.supplier || args.from !== undefined || args.to !== undefined) &&
        (!validDate(args.from) ||
            !validDate(args.to) ||
            args.to < args.from ||
            Date.parse(args.to) - Date.parse(args.from) > 730 * dayMs)
    )
        return false;
    if (fields.serial && !args.serial?.trim()) return false;
    return !args.product || !fields.groupBy || args.groupBy === 'product';
}

function page(rows, { offset = 0, limit = 15 }) {
    return { totalRows: rows.length, offset, rows: rows.slice(offset, offset + limit) };
}

const branchOf = (doc) => doc.branch || FALLBACK_BRANCH;
const label = (s) => String(s || '').slice(0, 120);
const productKey = (branch, code) => JSON.stringify([branch, code]);
const n = (x) => Number(x) || 0;
const matches = (item, query) => !query || foldText(`${item.code} ${item.name}`).includes(query);

// Compare the business time (including backdated receipts), not insertion order.
const vnClock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
});
function documentMinute(doc) {
    const day = dayOf(doc);
    if (!day) return '';
    const raw = String(doc.time || doc.createdAt);
    const local = /^\d{1,2}\/\d{1,2}\/\d{4}(?:\s+(\d{1,2}:\d{2}))?/.exec(raw);
    const clock = local ? (local[1] || '00:00').padStart(5, '0') : vnClock.format(new Date(raw));
    return `${day} ${clock}`;
}

function serialsOf(item) {
    const values = [item.imei, ...(Array.isArray(item.imeis) ? item.imeis : [])];
    return [
        ...new Set(
            values
                .map((v) =>
                    String(v ?? '')
                        .trim()
                        .toUpperCase()
                )
                .filter(Boolean)
        )
    ];
}

// Only offer suppliers present on visible, non-cancelled receipts. Stable IDs take
// precedence over historical display names and codes, which may have changed.
function receiptSources(view, query) {
    const byId = new Map(view.suppliers.map((s) => [s.id, s]));
    const byCode = new Map(view.suppliers.map((s) => [s.code, s]));
    const candidates = new Map();
    const receipts = [];
    for (const doc of view.imports) {
        if (doc.status === 'cancelled') continue;
        const time = documentMinute(doc);
        if (!time) continue;
        const supplier = doc.supplierId ? byId.get(doc.supplierId) : byCode.get(doc.nccCode);
        const code = supplier?.code || doc.nccCode;
        const name = supplier?.name || doc.nccName;
        const id = supplier?.id || doc.supplierId;
        const key = id ? `id:${id}` : code ? `code:${code}` : `name:${foldText(name)}`;
        receipts.push({ doc, time, key });
        const codes = [code, doc.nccCode].map(foldText);
        const names = [name, doc.nccName].map(foldText);
        const rank = codes.includes(query)
            ? 3
            : names.includes(query)
              ? 2
              : [...names, ...codes].some((v) => v.includes(query))
                ? 1
                : 0;
        if (rank > (candidates.get(key)?.rank || 0)) {
            candidates.set(key, { rank, supplier: { code: label(code), name: label(name) } });
        }
    }
    const best = [...candidates.values()].reduce((max, c) => Math.max(max, c.rank), 0);
    const selected = [...candidates].filter(([, c]) => c.rank === best);
    return { receipts, selected };
}

function supplierSales(view, args) {
    const { receipts, selected } = receiptSources(view, foldText(args.supplier));
    if (!selected.length)
        return {
            ...page([], args),
            note: 'Không có phiếu nhập hợp lệ khớp NCC trong phạm vi được phép.'
        };
    if (selected.length > 1)
        return {
            error: 'Có nhiều nhà cung cấp phù hợp. Hỏi lại mã NCC trước khi tra cứu.',
            candidates: selected.slice(0, 10).map(([, c]) => c.supplier)
        };
    const [[target, { supplier }]] = selected;
    const product = foldText(args.product);
    const invoice = foldText(args.invoice);
    // Merge chronologically so later imports cannot explain earlier sales. Keep
    // competing suppliers in the index to handle re-imported serials correctly.
    const events = receipts.map((r) => ({ ...r, type: 'in' }));
    for (const doc of view.import_returns) {
        const time = documentMinute(doc);
        if (time && doc.status !== 'cancelled') events.push({ doc, time, type: 'out' });
    }
    for (const doc of view.invoices) {
        if (doc.status === 'cancelled' || (invoice && foldText(doc.code) !== invoice)) continue;
        const time = documentMinute(doc);
        const day = time.slice(0, 10);
        if (!time || (args.from && (day < args.from || day > args.to))) continue;
        events.push({ doc, time, type: 'sale' });
    }
    events.sort((a, b) => a.time.localeCompare(b.time));
    const bySerial = new Map();
    const bySku = new Map();
    const rows = [];
    let confirmedInvoices = 0;
    for (const { doc, time, type, key } of events) {
        const branch = branchOf(doc);
        const lines = [];
        let confirmed = false;
        for (const item of doc.items || []) {
            if (!item.code) continue;
            const serials = serialsOf(item);
            const sku = productKey(branch, item.code);
            if (type !== 'sale') {
                for (const serial of serials) {
                    const serialKey = JSON.stringify([item.code, serial]);
                    const prev = bySerial.get(serialKey);
                    const conflict = prev?.time === time && prev.key !== key;
                    bySerial.set(serialKey, {
                        time,
                        key: conflict ? null : key,
                        receipt: doc.code
                    });
                }
                if (type === 'in' && !serials.length && !item.hasImei) {
                    const sources = bySku.get(sku) || new Map();
                    sources.set(key, doc.code);
                    bySku.set(sku, sources);
                }
                continue;
            }
            if (!matches(item, product)) continue;
            const info = { code: label(item.code), name: label(item.name) };
            if (serials.length) {
                const hits = serials
                    .map((s) => bySerial.get(JSON.stringify([item.code, s])))
                    .filter((source) => source?.key === target);
                if (!hits.length) continue;
                confirmed = true;
                lines.push({
                    ...info,
                    match: 'serial',
                    matchedUnits: hits.length,
                    receipts: [...new Set(hits.map((h) => label(h.receipt)))].slice(0, 5)
                });
            } else if (!item.hasImei && bySku.get(sku)?.has(target)) {
                const sources = bySku.get(sku);
                lines.push({
                    ...info,
                    match: 'sku_only',
                    soldUnits: n(item.qty),
                    multipleSuppliers: sources.size > 1,
                    exampleReceipt: label(sources.get(target))
                });
            }
        }
        if (!lines.length) continue;
        if (confirmed) confirmedInvoices++;
        rows.push({
            invoice: label(doc.code),
            time,
            branch,
            confirmed,
            hasReturns: Boolean(doc.hasReturned || doc.returnedTotal),
            matchingLines: lines.length,
            items: lines.slice(0, 10)
        });
    }
    return {
        supplier,
        confirmedInvoices,
        possibleOnlyInvoices: rows.length - confirmedInvoices,
        note: 'Đơn bán chưa hủy, gồm cả đơn đã trả hàng. serial: khớp máy. sku_only: chỉ trùng mã hàng cùng chi nhánh, không xác định được lô hoặc số lượng thực nhập từ NCC. Tối đa 10 dòng khớp mỗi đơn.',
        ...page(rows.reverse(), args)
    };
}

// Version 2 cancellations have a reversing return; legacy cancellations do not.
function* bookings(view, args) {
    const invoices = new Map(view.invoices.map((i) => [productKey(branchOf(i), i.code), i]));
    for (const sign of [1, -1]) {
        for (const doc of sign === 1 ? view.invoices : view.returns) {
            const day = dayOf(doc);
            if (!day || day < args.from || day > args.to) continue;
            const branch = branchOf(doc);
            const invoice = sign === 1 ? doc : invoices.get(productKey(branch, doc.invoiceCode));
            if (invoice?.status === 'cancelled' && invoice.bookingVersion !== 2) continue;
            yield { doc, day, branch, invoice, sign };
        }
    }
}

function sales(view, args, key) {
    const groupBy = key === 'sales' ? args.groupBy || 'branch' : key;
    const query = foldText(args.product || '');
    const customers = new Map(view.customers.map((c) => [c.id, c.code]));
    const groups = new Map();
    const empty = () => ({
        invoiceCount: 0,
        returnCount: 0,
        units: 0,
        netRevenue: 0,
        returned: 0,
        cogs: 0
    });
    const totals = empty();
    const add = (row, sign, qty, value, cost) => {
        row.units += qty * sign;
        row.netRevenue += value * sign;
        if (sign < 0) row.returned += value;
        row.cogs = row.cogs === null || cost === null ? null : row.cogs + sign * cost;
    };
    for (const { doc, day, branch, invoice, sign } of bookings(view, args)) {
        const customer = customers.get(invoice?.customerId);
        if (
            key === 'customers' &&
            (!customer ||
                customer === RETAIL_CUSTOMER_CODE ||
                (args.customerCode && customer !== args.customerCode))
        )
            continue;
        const group = {
            branch,
            day,
            month: day.slice(0, 7),
            staff: invoice?.cashier,
            customers: customer,
            invoice: invoice?.code || doc.invoiceCode
        }[groupBy];
        const items = doc.items || [];
        const value = n(sign > 0 ? doc.total : (doc.returnValue ?? doc.totalRefund));
        const count = sign > 0 ? 'invoiceCount' : 'returnCount';
        const seen = new Set();
        let amount = 0,
            qty = 0,
            cost = items.length ? 0 : null;
        for (const item of items) {
            const units = n(item.qty);
            const itemCost = Number.isFinite(item.costPrice) ? item.costPrice * units : null;
            const line = n(
                item.netTotal ?? item.returnValue ?? item.total ?? n(item.price) * units
            );
            if (!matches(item, query)) continue;
            amount += line;
            qty += units;
            cost = cost === null || itemCost === null ? null : cost + itemCost;
            if (groupBy !== 'product') continue;
            const id = item.code || item.name;
            if (!groups.has(id))
                groups.set(id, { group: label(id), name: label(item.name), ...empty() });
            const row = groups.get(id);
            if (!seen.has(id)) row[count]++;
            seen.add(id);
            add(row, sign, units, line, itemCost);
        }
        if (query && !seen.size) continue;
        totals[count]++;
        add(totals, sign, qty, query ? amount : value, cost);
        if (groupBy === 'product') continue;
        if (!groups.has(group))
            groups.set(group, { group: label(group) || 'Không xác định', ...empty() });
        const row = groups.get(group);
        row[count]++;
        add(row, sign, qty, value, cost);
        if (sign > 0 && (!row.lastSale || row.lastSale < day)) row.lastSale = day;
    }
    const rows = [...groups.values()];
    for (const row of [totals, ...rows]) {
        if (key !== 'sales') {
            delete row.cogs;
            continue;
        }
        row.grossProfit = row.cogs === null ? null : row.netRevenue - row.cogs;
        row.marginPercent =
            row.grossProfit !== null && row.netRevenue > 0
                ? Math.round((10000 * row.grossProfit) / row.netRevenue) / 100
                : null;
    }
    const rank = args.rankBy || 'netRevenue';
    if (rank === 'loss')
        rows.sort((a, b) => (a.grossProfit ?? Infinity) - (b.grossProfit ?? Infinity));
    else if (!args.rankBy && ['day', 'month'].includes(groupBy))
        rows.sort((a, b) => a.group.localeCompare(b.group));
    else rows.sort((a, b) => (b[rank] ?? -Infinity) - (a[rank] ?? -Infinity));
    return { groupBy, totals, ...page(rows, args) };
}

function cash(view, args) {
    const categories = new Map();
    let income = 0,
        expense = 0;
    for (const entry of view.cashbook) {
        const day = dayOf(entry);
        if (!day || day < args.from || day > args.to) continue;
        const { type, category } = entry;
        const id = JSON.stringify([type, category]);
        if (type === 'thu') income += n(entry.amount);
        else if (type === 'chi') expense += n(entry.amount);
        else continue;
        if (!categories.has(id)) categories.set(id, { type, category: label(category), amount: 0 });
        categories.get(id).amount += n(entry.amount);
    }
    const rows = [...categories.values()].sort((a, b) => b.amount - a.amount);
    return { income, expense, netCash: income - expense, ...page(rows, args) };
}

function inventory(view, args) {
    const { lookbackDays = 30, coverDays = 7, filter = 'all' } = args;
    const to = vn.format(new Date());
    const from = new Date(Date.parse(to) - (lookbackDays - 1) * dayMs).toISOString().slice(0, 10);
    const movement = new Map();
    for (const { doc, branch, sign } of bookings(view, { from, to })) {
        for (const item of doc.items || []) {
            const id = productKey(branch, item.code);
            const m = movement.get(id) || { sold: 0, netUnits: 0 };
            m.netUnits += sign * n(item.qty);
            if (sign > 0) m.sold += n(item.qty);
            movement.set(id, m);
        }
    }
    const rows = [];
    const query = foldText(args.product || '');
    let totalStock = 0,
        totalCost = 0,
        missingCosts = 0;
    for (const p of view.products) {
        if ((p.status && p.status !== 'active') || !matches(p, query)) continue;
        const branch = branchOf(p);
        const { sold = 0, netUnits = 0 } = movement.get(productKey(branch, p.code)) || {};
        const stock = n(p.stock);
        const restock = Math.max(
            0,
            Math.ceil((Math.max(0, netUnits) * coverDays) / lookbackDays) - stock
        );
        const cost = Number.isFinite(p.costPrice) ? p.costPrice * stock : null;
        const belowCost = cost !== null && Number.isFinite(p.price) && p.price < p.costPrice;
        if (filter === 'no_sales' && (sold || stock <= 0)) continue;
        if (filter === 'restock' && !restock) continue;
        if (filter === 'below_cost' && (!belowCost || stock <= 0)) continue;
        totalStock += stock;
        if (cost === null && stock) missingCosts++;
        totalCost += cost || 0;
        rows.push({
            branch,
            code: label(p.code),
            name: label(p.name),
            stock,
            cost,
            belowCost,
            sold,
            netUnits,
            restock
        });
    }
    rows.sort((a, b) => (filter === 'restock' ? b.restock - a.restock : b.cost - a.cost));
    return {
        from,
        to,
        lookbackDays,
        coverDays,
        totalStock,
        totalCost: missingCosts ? null : totalCost,
        missingCosts,
        ...page(rows, args)
    };
}

function imei(view, args, key, user, branches) {
    const serial = args.serial.trim().toUpperCase();
    const has = (item) =>
        [item.imei, ...(item.imeis || [])].some(
            (s) =>
                String(s ?? '')
                    .trim()
                    .toUpperCase() === serial
        );
    const rows = [];
    for (const table of ['imports', 'invoices', 'returns', 'import_returns', 'transfers']) {
        if (table === 'transfers' && !can(user, 'transfers')) continue;
        for (const doc of view[table]) {
            const item = (doc.items || []).find(has);
            if (!item) continue;
            const event = {
                type: table,
                time: label(doc.time || doc.createdAt),
                day: dayOf(doc),
                document: label(doc.code),
                product: label(item.code),
                status: label(doc.status)
            };
            if (table === 'transfers') {
                if (branches.has(doc.fromBranch)) event.from = doc.fromBranch;
                if (branches.has(doc.toBranch)) event.to = doc.toBranch;
                if (!event.from && !event.to) continue;
            } else event.branch = branchOf(doc);
            if (table === 'imports' && can(user, 'imports')) {
                event.unitCost = item.price ?? item.costPrice ?? null;
                if (can(user, 'suppliers')) event.supplier = label(doc.nccName || doc.nccCode);
            }
            rows.push(event);
        }
    }
    rows.sort((a, b) => b.day.localeCompare(a.day) || b.time.localeCompare(a.time));
    const stock = view.products
        .filter(has)
        .slice(0, 10)
        .map((p) => ({ branch: branchOf(p), code: label(p.code), name: label(p.name) }));
    return { stock, ...page(rows, args) };
}

// Bounded metadata only, never the query, serial, model response or source records.
function audit(user, key, result) {
    const d = db.getDb();
    const meta = 'tg_analysis_audit';
    const previous = d.prepare('SELECT value FROM app_meta WHERE key=?').get(meta)?.value;
    const log = previous ? JSON.parse(previous) : [];
    log.unshift({
        at: new Date().toISOString(),
        userId: user.id,
        scope: key,
        ok: !result.error,
        count: result.totalRows
    });
    d.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run(
        meta,
        JSON.stringify(log.slice(0, 200))
    );
    return result;
}

function execute(key, args, ctx, resolveBranches) {
    const { user, config } = ctx;
    if (!Object.hasOwn(reports, key)) return { error: 'Không hỗ trợ phân tích này.' };
    const finish = (result) => audit(user, key, result);
    const sandbox = ctx.sandbox === true && user.role === 'admin' && can(user, 'settings');
    const privateChat = ctx.telegramUserId && String(ctx.telegramUserId) === String(ctx.chatId);
    if (!allowed(user, config, key) || (!sandbox && !privateChat))
        return finish({ error: 'Không có quyền phân tích Cấp 3.' });
    const report = reports[key];
    if (!validArgs(report, args))
        return finish({
            error: 'Tham số không hợp lệ. Kỳ báo cáo dùng YYYY-MM-DD, tối đa 731 ngày; mỗi trang 1–25 dòng.'
        });
    const snapshot = db.readSnapshot();
    const scope = resolveBranches(user, snapshot, args.branch);
    if (scope.error) return finish({ error: scope.error });
    const branches = new Set(scope.branches);
    const view = application.project(snapshot, user);
    for (const table of [
        'products',
        'invoices',
        'returns',
        'imports',
        'import_returns',
        'cashbook'
    ]) {
        view[table] = view[table].filter((row) => branches.has(branchOf(row)));
    }
    return finish({
        branches: scope.branches,
        from: args.from,
        to: args.to,
        ...report.run(view, args, key, user, branches)
    });
}

module.exports = { definitions, execute };
