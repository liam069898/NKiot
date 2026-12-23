'use strict';

const crypto = require('node:crypto');
const db = require('./db');
const { allowedBranches, requirePermission } = require('./security');
const { FALLBACK_BRANCH } = require('./constants');
const { foldText } = require('./app-utils');
const searchConnections = new WeakSet();

const META_KEY = 'bank_sepay_config';

function fail(message, status = 400) {
    throw Object.assign(new Error(message), { status });
}
function now() {
    return new Date().toISOString();
}
function encrypt(value) {
    if (!value) return '';
    const key = crypto.createHash('sha256').update(encryptionSecret()).digest();
    const iv = crypto.randomBytes(12),
        cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
    return `enc:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${body.toString('hex')}`;
}
function decrypt(value) {
    if (!value || !value.startsWith('enc:')) return '';
    try {
        const [, iv, tag, body] = value.split(':'),
            key = crypto.createHash('sha256').update(encryptionSecret()).digest();
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
        decipher.setAuthTag(Buffer.from(tag, 'hex'));
        return Buffer.concat([
            decipher.update(Buffer.from(body, 'hex')),
            decipher.final()
        ]).toString();
    } catch {
        return '';
    }
}
function encryptionSecret() {
    if (process.env.NKIOT_BANK_ENC_KEY) return process.env.NKIOT_BANK_ENC_KEY;
    const d = db.getDb();
    let key = d.prepare("SELECT value FROM app_meta WHERE key='bank_enc_key'").get()?.value;
    if (!key) {
        key = crypto.randomBytes(32).toString('hex');
        d.prepare("INSERT OR REPLACE INTO app_meta(key,value) VALUES('bank_enc_key',?)").run(key);
    }
    return key;
}
function config() {
    const row = db.getDb().prepare('SELECT value FROM app_meta WHERE key=?').get(META_KEY);
    if (!row) return {};
    try {
        return JSON.parse(row.value) || {};
    } catch {
        return {};
    }
}
function adminOnly(user) {
    requirePermission(user, 'cashbook');
    if (user.role !== 'admin') fail('Chỉ quản trị viên được quản lý SePay.', 403);
}
function atomic(work) {
    const d = db.getDb();
    d.exec('BEGIN IMMEDIATE');
    try {
        const result = work(d);
        d.exec('COMMIT');
        return result;
    } catch (error) {
        d.exec('ROLLBACK');
        throw error;
    }
}
const API_BASE = 'https://my.sepay.vn/userapi';
function publicConfig(user) {
    adminOnly(user);
    const c = config();
    return {
        configured: Boolean(c.apiToken),
        baseUrl: API_BASE,
        webhookConfigured: Boolean(c.webhookSecret)
    };
}
function saveConfig(user, input = {}) {
    adminOnly(user);
    const old = config(),
        next = { ...old };
    if (input.baseUrl && input.baseUrl !== API_BASE) fail('Địa chỉ API SePay không hợp lệ.');
    delete next.baseUrl;
    if (typeof input.apiToken === 'string' && input.apiToken.trim())
        next.apiToken = encrypt(input.apiToken.trim());
    if (typeof input.webhookSecret === 'string' && input.webhookSecret.trim())
        next.webhookSecret = encrypt(input.webhookSecret.trim());
    db.getDb()
        .prepare('INSERT OR REPLACE INTO app_meta(key,value) VALUES(?,?)')
        .run(META_KEY, JSON.stringify(next));
    return publicConfig(user);
}
function scope(user) {
    requirePermission(user, 'cashbook');
    const branches = db.getDb().prepare('SELECT id,name FROM branches').all();
    const names = new Set(allowedBranches(user, { branches }));
    return new Map(branches.filter((b) => names.has(b.name)).map((b) => [b.id, b.name]));
}
function accountBranches(row) {
    const ids = JSON.parse(row.branchIds);
    return Array.isArray(ids) ? ids : [];
}
// A shared statement cannot be split safely until each transfer is reconciled.
function visibleAccount(allowed, row) {
    const ids = accountBranches(row);
    return ids.length > 0 && ids.every((id) => allowed.has(id));
}
function storedAccounts(user) {
    const allowed = scope(user);
    return db
        .getDb()
        .prepare(
            `SELECT a.*,s.lastSyncAt,o.openingDate,o.amount AS openingBalance,o.currentAt,
                    coalesce(o.id,0) AS openingVersion
        FROM bank_accounts a
        LEFT JOIN bank_opening_balances o ON o.id=(SELECT id FROM bank_opening_balances
            WHERE accountId=a.id ORDER BY id DESC LIMIT 1)
        LEFT JOIN bank_sync_state s ON s.accountId=a.id WHERE a.active=1 ORDER BY bankName,accountNumber`
        )
        .all()
        .filter((r) => visibleAccount(allowed, r))
        .map((r) => ({ ...r, branchIds: accountBranches(r) }));
}
function accounts(user) {
    // Older versions accepted free text here, including accidentally pasted API keys.
    return storedAccounts(user).map(({ providerAccountId, ...account }) => {
        if (account.openingBalance == null) return account;
        const flow = openingFlow(account.id, account.openingDate, account.currentAt);
        return {
            ...account,
            balance: calculatedBalance(account.openingBalance, flow),
            balanceAt: flow.latest || account.currentAt || `${account.openingDate} 00:00:00`
        };
    });
}

// SePay transactionDate uses local Vietnamese wall time (YYYY-MM-DD HH:mm:ss).
// Keep bank_accounts.balance untouched so removing an override is reversible.
function openingFlow(accountId, day, currentAt = null) {
    // A current balance already includes all activity through the saved second.
    // Compare bank timestamps, not the order in which SePay delivered the rows.
    const operator = currentAt ? '>' : '>=';
    return db
        .getDb()
        .prepare(
            `SELECT
        coalesce(sum(CASE WHEN transferType='in' THEN amount ELSE 0 END),0) AS incoming,
        coalesce(sum(CASE WHEN transferType='out' THEN amount ELSE 0 END),0) AS outgoing,
        count(*) AS count, max(transactionDate) AS latest
        FROM bank_transactions WHERE accountId=? AND transactionDate ${operator} ?`
        )
        .get(accountId, currentAt || `${day} 00:00:00`);
}
function calculatedBalance(amount, flow) {
    const net = flow.incoming - flow.outgoing;
    const result = amount + net;
    if (![flow.incoming, flow.outgoing, result].every(Number.isSafeInteger))
        fail('Số dư vượt giới hạn tính toán chính xác.', 422);
    return result;
}
function checkOpeningDay(day) {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
        new Date()
    );
    if (
        typeof day !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        day < '0001-01-01' ||
        day > today ||
        !Number.isFinite(Date.parse(day)) ||
        new Date(day).toISOString().slice(0, 10) !== day
    )
        fail('Chọn ngày hợp lệ, không sau hôm nay theo giờ Việt Nam.', 422);
}
function openingAccount(user, accountId) {
    adminOnly(user);
    const account = storedAccounts(user).find((a) => a.id === accountId);
    if (!account) fail('Không tìm thấy tài khoản ngân hàng đang hoạt động.', 404);
    return account;
}
function statementCount(accountId) {
    return db
        .getDb()
        .prepare('SELECT count(*) n FROM bank_transactions WHERE accountId=?')
        .get(accountId).n;
}
function previewOpeningBalance(user, accountId, day, mode = 'day') {
    const account = openingAccount(user, accountId);
    if (mode === 'current') {
        const balance =
            account.openingBalance == null
                ? account.balance
                : calculatedBalance(
                      account.openingBalance,
                      openingFlow(account.id, account.openingDate, account.currentAt)
                  );
        return { balance, count: statementCount(account.id), version: account.openingVersion };
    }
    if (mode !== 'day') fail('Cách nhập số dư không hợp lệ.', 422);
    checkOpeningDay(day);
    return { ...openingFlow(account.id, day), version: account.openingVersion };
}
function setOpeningBalance(user, input = {}) {
    return atomic((d) => {
        const account = openingAccount(user, input.accountId);
        if (input.version !== account.openingVersion)
            fail('Mốc số dư đã thay đổi. Tải lại danh sách tài khoản để kiểm tra.', 409);
        const clear = input.clear === true;
        if (clear && account.openingBalance == null) fail('Tài khoản chưa có mốc số dư.', 409);
        const mode = input.mode ?? 'day';
        if (!['day', 'current'].includes(mode)) fail('Cách nhập số dư không hợp lệ.', 422);
        const changedAt = now();
        const currentAt =
            !clear && mode === 'current'
                ? new Intl.DateTimeFormat('sv-SE', {
                      timeZone: 'Asia/Ho_Chi_Minh',
                      year: 'numeric',
                      month: '2-digit',
                      day: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                      hourCycle: 'h23'
                  }).format(new Date(changedAt))
                : null;
        const day = clear ? null : currentAt ? currentAt.slice(0, 10) : input.openingDate;
        const amount = clear ? null : input.amount;
        let balance = account.balance;
        if (!clear) {
            if (!Number.isSafeInteger(amount)) fail('Số dư phải là số nguyên đồng.', 422);
            if (currentAt) {
                if (input.statementCount !== statementCount(account.id))
                    fail(
                        'Có giao dịch mới. Kiểm tra lại số dư trên ứng dụng ngân hàng trước khi lưu.',
                        409
                    );
                if (
                    account.openingBalance != null &&
                    amount ===
                        calculatedBalance(
                            account.openingBalance,
                            openingFlow(account.id, account.openingDate, account.currentAt)
                        )
                )
                    fail('Số dư không thay đổi. Không cần đặt lại mốc.', 422);
                if (account.lastTransactionAt > currentAt)
                    fail('Sao kê có giao dịch sau giờ hiện tại. Kiểm tra thời gian máy chủ.', 409);
                balance = amount;
            } else {
                checkOpeningDay(day);
                balance = calculatedBalance(amount, openingFlow(account.id, day));
            }
            if (input.expectedBalance !== balance)
                fail('Sao kê đã thay đổi. Kiểm tra lại số dư dự kiến trước khi lưu.', 409);
        }
        const event = d
            .prepare(
                `INSERT INTO bank_opening_balances(accountId,openingDate,amount,changedBy,changedAt,currentAt)
            VALUES(?,?,?,?,?,?)`
            )
            .run(account.id, day, amount, user.id, changedAt, currentAt);
        return { balance, version: event.lastInsertRowid, currentAt };
    });
}
function selectedBranches(user, input) {
    const branchIds = Array.isArray(input.branchIds) ? [...new Set(input.branchIds)] : [];
    const allowed = scope(user);
    if (!branchIds.length || branchIds.some((id) => !allowed.has(id)))
        fail('Chọn chi nhánh hợp lệ.');
    return branchIds;
}
function bankKey(name) {
    const key = foldText(String(name ?? '')).replace(/[^a-z0-9]/g, '');
    const aliases = new Map([
        ['mbbank', 'mb'],
        ['vietcombank', 'vcb'],
        ['vietinbank', 'ctg'],
        ['techcombank', 'tcb'],
        ['acbbank', 'acb']
    ]);
    return aliases.get(key) || key;
}
function insertAccount(d, input, branchIds) {
    const number = String(input.accountNumber || '').trim();
    const name = String(input.bankName || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(number) || !name || name.length > 100)
        fail('Kiểm tra tên ngân hàng và số tài khoản.');
    const id = `BA-${crypto.randomUUID()}`,
        t = now();
    const provider = String(input.providerAccountId || '').trim();
    if (provider && !/^[1-9]\d{0,18}$/.test(provider)) fail('Mã tài khoản phải lấy từ SePay.');
    if (
        d
            .prepare('SELECT 1 FROM bank_accounts WHERE accountNumber=? OR providerAccountId=?')
            .get(number, provider)
    )
        fail('Tài khoản ngân hàng đã tồn tại.', 409);
    d.prepare(
        `INSERT INTO bank_accounts(id,connectionId,providerAccountId,accountNumber,bankName,bankCode,label,branchIds,createdAt,updatedAt)
            VALUES(?,?,?,?,?,?,?,?,?,?)`
    ).run(
        id,
        'default',
        provider || id,
        number,
        name,
        String(input.bankCode || '').trim(),
        String(input.label || '')
            .trim()
            .slice(0, 120),
        JSON.stringify(branchIds),
        t,
        t
    );
    return id;
}
function saveAccount(user, input = {}) {
    adminOnly(user);
    const id = atomic((d) => insertAccount(d, input, selectedBranches(user, input)));
    return accounts(user).find((a) => a.id === id);
}

async function fetchSePayAccounts(token) {
    if (!token) fail('Nhập và lưu API Token SePay trước khi chọn tài khoản.', 422);
    let response, body;
    try {
        response = await fetch(`${API_BASE}/bankaccounts/list?limit=100`, {
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(14000)
        });
        if (response.ok) body = await response.json();
    } catch {
        fail('Không tải được tài khoản từ SePay. Vui lòng thử lại.', 502);
    }
    // Do not turn a provider authentication error into a POS session logout.
    const status = Number(response.ok ? (body?.status ?? 200) : response.status);
    if (status === 401 || status === 403)
        fail(
            'SePay từ chối API Token. Kiểm tra API Access và chế độ thật (không dùng Sandbox).',
            422
        );
    if (status === 429) fail('SePay giới hạn số lần gọi. Đợi vài giây rồi thử lại.', 429);
    if (
        !response.ok ||
        status !== 200 ||
        body?.error ||
        body?.messages?.success === false ||
        !Array.isArray(body?.bankaccounts)
    )
        fail('SePay không trả về danh sách tài khoản hợp lệ.', 502);
    const ids = new Set();
    return body.bankaccounts.map((row) => {
        const providerAccountId = String(row?.id ?? '').trim();
        const accountNumber = String(row?.account_number ?? '').trim();
        const bankName = String(
            row?.bank_short_name || row?.bank_full_name || row?.bank_code || ''
        ).trim();
        if (
            !/^[1-9]\d{0,18}$/.test(providerAccountId) ||
            (typeof row.id === 'number' && !Number.isSafeInteger(row.id)) ||
            ids.has(providerAccountId) ||
            !/^[a-zA-Z0-9_-]{1,64}$/.test(accountNumber) ||
            !bankName ||
            bankName.length > 100
        )
            fail('Thông tin tài khoản từ SePay không hợp lệ. Vui lòng tải lại.', 502);
        ids.add(providerAccountId);
        return {
            providerAccountId,
            accountNumber,
            bankName,
            bankCode: String(row.bank_code || '').trim(),
            label: String(row.label || '')
                .trim()
                .slice(0, 120),
            active: [true, 1, '1'].includes(row.active)
        };
    });
}

function accountChoices(remote) {
    const local = db
        .getDb()
        .prepare('SELECT id, accountNumber, bankName, providerAccountId, active FROM bank_accounts')
        .all();
    const byNumber = new Map(local.map((a) => [a.accountNumber, a]));
    const byId = new Map(local.map((a) => [a.providerAccountId, a]));
    const numbers = new Set(),
        duplicates = new Set();
    for (const { accountNumber } of remote) {
        if (numbers.has(accountNumber)) duplicates.add(accountNumber);
        numbers.add(accountNumber);
    }
    return remote.map(({ providerAccountId, accountNumber, bankName, bankCode, label, active }) => {
        const existing = byNumber.get(accountNumber);
        const sameId = byId.get(providerAccountId);
        let action = 'add';
        if (!active) action = 'inactive';
        else if (duplicates.has(accountNumber) || (sameId && sameId !== existing))
            action = 'conflict';
        else if (existing) {
            const sameBank = [bankName, bankCode].some(
                (name) => bankKey(name) && bankKey(name) === bankKey(existing.bankName)
            );
            if (!existing.active) action = 'conflict';
            else if (sameId) action = 'linked';
            else action = sameBank ? 'repair' : 'conflict';
        }
        return { providerAccountId, accountNumber, bankName, label, action };
    });
}

async function discoverAccounts(user, input = {}) {
    adminOnly(user);
    const previous = config();
    const newToken = typeof input.apiToken === 'string' ? input.apiToken.trim() : '';
    const token = newToken || decrypt(previous.apiToken);
    const remote = await fetchSePayAccounts(token);
    return atomic(() => {
        const current = config();
        if (
            current.apiToken !== previous.apiToken ||
            current.webhookSecret !== previous.webhookSecret
        )
            fail('Cấu hình vừa thay đổi. Hãy tải lại.', 409);
        const choices = accountChoices(remote);
        const settings = newToken ? saveConfig(user, input) : publicConfig(user);
        return { config: settings, choices };
    });
}

async function linkAccounts(user, input) {
    adminOnly(user);
    const selected = input?.selected;
    if (
        !Array.isArray(selected) ||
        !selected.length ||
        selected.length > 100 ||
        new Set(selected.map((s) => s?.providerAccountId)).size !== selected.length
    )
        fail('Chọn một hoặc nhiều tài khoản khác nhau.');
    const previous = config();
    const remote = await fetchSePayAccounts(decrypt(previous.apiToken));
    return atomic((d) => {
        if (config().apiToken !== previous.apiToken)
            fail('API Token đã đổi. Tải lại danh sách tài khoản.', 409);
        const choices = accountChoices(remote);
        let added = 0,
            repaired = 0;
        for (const pick of selected) {
            const row = choices.find((a) => a.providerAccountId === pick?.providerAccountId);
            if (
                !row ||
                row.accountNumber !== pick.accountNumber ||
                row.bankName !== pick.bankName ||
                row.action !== pick.action ||
                !['add', 'repair'].includes(row.action)
            )
                fail('Tài khoản đã thay đổi hoặc không thể liên kết. Hãy tải lại danh sách.', 409);
            const { bankCode } = remote.find((r) => r.providerAccountId === row.providerAccountId);
            if (row.action === 'repair') {
                const change = d
                    .prepare(
                        'UPDATE bank_accounts SET providerAccountId=?, bankCode=?, updatedAt=? WHERE active=1 AND accountNumber=?'
                    )
                    .run(row.providerAccountId, bankCode, now(), row.accountNumber);
                if (change.changes !== 1) fail('Không xác định được tài khoản cần cập nhật.', 409);
                repaired++;
            } else {
                insertAccount(d, { ...row, bankCode }, selectedBranches(user, input));
                added++;
            }
        }
        return { added, repaired };
    });
}
function dashboard(user, params = new URLSearchParams()) {
    const branch = params.get('branch');
    const visible = accounts(user).filter((a) => !branch || a.branchIds.includes(branch));
    const selected = params.get('accountId');
    const ids = visible.filter((a) => !selected || a.id === selected).map((a) => a.id);
    const where = ['t.accountId IN (SELECT value FROM json_each(?))'];
    const args = [JSON.stringify(ids)];
    for (const [key, column] of [
        ['status', 'status'],
        ['direction', 'transferType']
    ]) {
        const value = params.get(key);
        if (!value || value === 'all') continue;
        if (key === 'status' && value === 'pending')
            where.push("t.status IN ('unmatched','partial')");
        else {
            where.push(`t.${column}=?`);
            args.push(value);
        }
    }
    for (const key of ['from', 'to']) {
        const day = params.get(key);
        if (!day) continue;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) fail('Ngày lọc không hợp lệ.');
        where.push(`substr(t.transactionDate,1,10) ${key === 'from' ? '>=' : '<='} ?`);
        args.push(day);
    }
    const q = foldText(params.get('q'));
    if (q) {
        const connection = db.getDb();
        if (!searchConnections.has(connection)) {
            connection.function('bank_fold', { deterministic: true }, (value) => foldText(value));
            searchConnections.add(connection);
        }
        where.push(
            `instr(bank_fold(t.content||' '||t.description||' '||t.referenceCode||' '||t.providerCode||' '||t.providerId),?)>0`
        );
        args.push(q);
    }
    const voucher = params.get('cashbookId');
    if (voucher) {
        where.push(
            'EXISTS (SELECT 1 FROM bank_transaction_allocations b WHERE b.transactionId=t.id AND b.cashbookId=?)'
        );
        args.push(voucher);
    }
    const source = `FROM bank_transactions t WHERE ${where.join(' AND ')}`;
    const d = db.getDb();
    const totals = d
        .prepare(
            `SELECT count(*) AS count,
        coalesce(sum(CASE WHEN transferType='in' THEN amount ELSE 0 END),0) AS incoming,
        coalesce(sum(CASE WHEN transferType='out' THEN amount ELSE 0 END),0) AS outgoing,
        count(CASE WHEN status IN ('unmatched','partial') THEN 1 END) AS unmatched ${source}`
        )
        .get(...args);
    totals.net = totals.incoming - totals.outgoing;
    const limit = 50;
    const offset = Math.min(
        Math.max(0, parseInt(params.get('offset'), 10) || 0),
        Math.max(0, Math.floor((totals.count - 1) / limit) * limit)
    );
    const rows = d
        .prepare(
            `SELECT t.*,coalesce((SELECT sum(amount) FROM bank_transaction_allocations
        WHERE transactionId=t.id),0) AS allocatedAmount ${source}
        ORDER BY transactionDate DESC,length(providerId) DESC,providerId DESC,id DESC LIMIT ? OFFSET ?`
        )
        .all(...args, limit, offset);
    const byId = new Map(visible.map((a) => [a.id, a]));
    const transactions = rows.map((r) => ({
        ...r,
        accountNumber: byId.get(r.accountId).accountNumber,
        bankName: byId.get(r.accountId).bankName,
        remainingAmount: r.amount - r.allocatedAmount
    }));
    const syncedAt =
        visible
            .filter((a) => ids.includes(a.id))
            .map((a) => a.lastSyncAt)
            .filter(Boolean)
            .sort()
            .at(-1) || null;
    return { accounts: visible, transactions, totals, syncedAt, offset, limit };
}
function listTransactions(user, params) {
    return dashboard(user, params).transactions;
}
function transactionForUser(user, transactionId) {
    const allowed = scope(user);
    const tx = db
        .getDb()
        .prepare(
            `SELECT t.*,a.accountNumber,a.bankName,a.branchIds
        FROM bank_transactions t JOIN bank_accounts a ON a.id=t.accountId WHERE t.id=? AND a.active=1`
        )
        .get(String(transactionId || ''));
    if (!tx) fail('Không tìm thấy giao dịch ngân hàng.', 404);
    if (!visibleAccount(allowed, tx)) fail('Giao dịch ngoài phạm vi chi nhánh.', 403);
    tx.branches = accountBranches(tx).map((id) => allowed.get(id));
    tx.version = db
        .getDb()
        .prepare(
            'SELECT coalesce(max(id),0) AS version FROM bank_reconciliation_history WHERE transactionId=?'
        )
        .get(tx.id).version;
    return tx;
}
function eligible(tx, voucher) {
    return (
        tx.branches.includes(voucher.branch || FALLBACK_BRANCH) &&
        voucher.type === (tx.transferType === 'in' ? 'thu' : 'chi') &&
        /^(transfer|bank|vietqr|chuyển khoản|chuyen khoan|ngân hàng|ngan hang)$/i.test(
            String(voucher.method).trim()
        )
    );
}
function reconciliation(user, transactionId) {
    const tx = transactionForUser(user, transactionId),
        d = db.getDb();
    const links = d
        .prepare(
            `SELECT a.id,a.cashbookId,a.amount,a.createdBy,a.createdAt,c.code,c.branch
        FROM bank_transaction_allocations a LEFT JOIN cashbook c ON c.id=a.cashbookId WHERE transactionId=?`
        )
        .all(tx.id);
    tx.allocatedAmount = links.reduce((sum, link) => sum + link.amount, 0);
    tx.remainingAmount = tx.amount - tx.allocatedAmount;
    const options =
        !tx.remainingAmount || tx.status === 'ignored'
            ? []
            : d
                  .prepare(
                      `SELECT c.id,c.code,c.person,c.note,c.type,c.method,c.time,c.branch,c.amount,c.category,
        c.amount-coalesce(sum(a.amount),0) AS availableAmount
        FROM cashbook c LEFT JOIN bank_transaction_allocations a ON a.cashbookId=c.id
        WHERE c.type=? GROUP BY c.id HAVING availableAmount>0 ORDER BY c.rowid`
                  )
                  .all(tx.transferType === 'in' ? 'thu' : 'chi')
                  .filter((row) => eligible(tx, row))
                  .sort(
                      (a, b) =>
                          Number(b.availableAmount === tx.remainingAmount) -
                          Number(a.availableAmount === tx.remainingAmount)
                  );
    return { transaction: tx, links, options };
}
function addAllocation(d, user, tx, input) {
    if (tx.status === 'ignored') fail('Khôi phục giao dịch trước khi đối soát.', 409);
    const cashbook = d
        .prepare('SELECT * FROM cashbook WHERE id=?')
        .get(String(input.cashbookId || ''));
    if (!cashbook) fail('Không tìm thấy phiếu thu/chi để đối soát.', 404);
    if (!eligible(tx, cashbook))
        fail('Phiếu phải cùng chi nhánh, đúng chiều thu/chi và là chuyển khoản.', 403);
    const allocated =
        d
            .prepare(
                'SELECT COALESCE(SUM(amount),0) AS total FROM bank_transaction_allocations WHERE transactionId=?'
            )
            .get(tx.id).total || 0;
    const existing = d
        .prepare(
            'SELECT * FROM bank_transaction_allocations WHERE transactionId=? AND cashbookId=?'
        )
        .get(tx.id, cashbook.id);
    const cashbookAllocated =
        d
            .prepare(
                'SELECT COALESCE(SUM(amount),0) AS total FROM bank_transaction_allocations WHERE cashbookId=?'
            )
            .get(cashbook.id).total || 0;
    const amount = input.amount;
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount + allocated > tx.amount)
        fail('Số tiền phân bổ không hợp lệ.');
    if (amount + cashbookAllocated > Number(cashbook.amount || 0))
        fail('Số tiền gắn vượt quá giá trị phiếu thu/chi.');
    const t = now();
    if (existing) {
        d.prepare(
            'UPDATE bank_transaction_allocations SET amount=?,note=?,createdBy=?,createdAt=? WHERE id=?'
        ).run(
            Number(existing.amount) + amount,
            String(input.note || existing.note || ''),
            user.name || user.username || user.id,
            t,
            existing.id
        );
    } else {
        d.prepare(
            `INSERT INTO bank_transaction_allocations(id,transactionId,cashbookId,amount,note,createdBy,createdAt) VALUES(?,?,?,?,?,?,?)`
        ).run(
            crypto.randomUUID(),
            tx.id,
            cashbook.id,
            amount,
            String(input.note || ''),
            user.name || user.username || user.id,
            t
        );
    }
    return { cashbookId: cashbook.id, amount };
}
function change(user, input, action) {
    return atomic((d) => {
        const tx = transactionForUser(user, input.transactionId);
        if (input.version !== tx.version)
            fail('Đối soát đã thay đổi. Mở lại giao dịch để kiểm tra.', 409);
        let link,
            reason = '';
        if (action === 'allocate') link = addAllocation(d, user, tx, input);
        else if (action === 'unlink') {
            link = d
                .prepare(
                    'DELETE FROM bank_transaction_allocations WHERE id=? AND transactionId=? RETURNING cashbookId,amount'
                )
                .get(String(input.linkId || ''), tx.id);
            if (!link) fail('Không tìm thấy liên kết.', 404);
        } else if (action === 'ignore' && tx.status === 'unmatched') {
            reason = String(input.reason || '').trim();
            if (!reason || reason.length > 300) fail('Nhập lý do bỏ qua (tối đa 300 ký tự).');
        } else if (action !== 'restore' || tx.status !== 'ignored')
            fail('Không thể thay đổi trạng thái này.', 409);
        const { total } = d
            .prepare(
                'SELECT coalesce(sum(amount),0) total FROM bank_transaction_allocations WHERE transactionId=?'
            )
            .get(tx.id);
        const status =
            total === tx.amount ? 'matched' : total ? 'partial' : reason ? 'ignored' : 'unmatched';
        const time = now();
        d.prepare(
            'UPDATE bank_transactions SET status=?,ignoredReason=?,updatedAt=? WHERE id=?'
        ).run(status, reason, time, tx.id);
        const event = d
            .prepare(
                `INSERT INTO bank_reconciliation_history(transactionId,action,cashbookId,amount,reason,userId,createdAt) VALUES(?,?,?,?,?,?,?)`
            )
            .run(tx.id, action, link?.cashbookId ?? null, link?.amount ?? 0, reason, user.id, time);
        return {
            transactionId: tx.id,
            status,
            remaining: tx.amount - total,
            version: event.lastInsertRowid
        };
    });
}
function allocate(user, input) {
    return change(user, input, 'allocate');
}
function review(user, input) {
    if (!['ignore', 'restore', 'unlink'].includes(input.action)) fail('Thao tác không hợp lệ.');
    return change(user, input, input.action);
}
function normalizeTransaction(input, accountId) {
    const type = input.transferType;
    if (!['in', 'out'].includes(type)) fail('Chiều giao dịch không hợp lệ.');
    const amount = vnd(input.transferAmount);
    if (amount <= 0) fail('Số tiền giao dịch không hợp lệ.');
    const providerId = String(input.id ?? '');
    if (
        !/^\d{1,32}$/.test(providerId) ||
        (typeof input.id === 'number' && !Number.isSafeInteger(input.id))
    )
        fail('Thiếu mã giao dịch SePay.');
    const date = String(input.transactionDate || '');
    // Round-trip the local wall time without changing its time zone. Date.parse alone rolls Feb 30 forward.
    const wallTime = new Date(date.replace(' ', 'T') + 'Z');
    if (
        !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(date) ||
        date.startsWith('0000-') ||
        !Number.isFinite(wallTime.getTime()) ||
        wallTime.toISOString().slice(0, 19).replace('T', ' ') !== date
    )
        fail('Ngày giao dịch không hợp lệ.');
    const accumulated =
        input.accumulated == null || input.accumulated === '' ? null : vnd(input.accumulated);
    return {
        id: `${accountId}:${providerId}`,
        accountId,
        providerId,
        transactionDate: date,
        transferType: type,
        amount,
        accumulated,
        content: String(input.content || input.transaction_content || ''),
        description: String(input.description || ''),
        referenceCode: String(input.referenceCode || input.reference_number || ''),
        providerCode: String(input.code || ''),
        status: 'unmatched',
        createdAt: now(),
        updatedAt: now()
    };
}
function vnd(value) {
    if (
        !['string', 'number'].includes(typeof value) ||
        !/^-?\d+(?:\.0+)?$/.test(String(value)) ||
        !Number.isSafeInteger(Number(value))
    )
        fail('Số tiền không hợp lệ.');
    return Number(value);
}
function storeTransaction(input, accountId) {
    const row = normalizeTransaction(input, accountId),
        d = db.getDb();
    const existing = d
        .prepare(
            'SELECT id,amount,transferType,accumulated FROM bank_transactions WHERE accountId=? AND providerId=?'
        )
        .get(accountId, row.providerId);
    if (existing) {
        if (existing.amount !== row.amount || existing.transferType !== row.transferType)
            fail('Mã SePay trùng nhưng số tiền hoặc chiều khác nhau.', 409);
        if (existing.accumulated == null && row.accumulated != null)
            d.prepare('UPDATE bank_transactions SET accumulated=? WHERE id=?').run(
                row.accumulated,
                row.id
            );
        return { duplicate: true, id: existing.id };
    }
    d.prepare(
        `INSERT INTO bank_transactions(id,accountId,providerId,transactionDate,transferType,amount,accumulated,content,description,referenceCode,providerCode,status,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
        row.id,
        row.accountId,
        row.providerId,
        row.transactionDate,
        row.transferType,
        row.amount,
        row.accumulated,
        row.content,
        row.description,
        row.referenceCode,
        row.providerCode,
        row.status,
        row.createdAt,
        row.updatedAt
    );
    return { duplicate: false, id: row.id };
}
function updateBalance(d, accountId) {
    const latest = d
        .prepare(
            `SELECT accumulated,transactionDate FROM bank_transactions WHERE accountId=?
        ORDER BY transactionDate DESC,length(providerId) DESC,providerId DESC LIMIT 1`
        )
        .get(accountId);
    const time = now();
    if (latest)
        d.prepare(
            'UPDATE bank_accounts SET balance=?,balanceAt=?,lastTransactionAt=?,updatedAt=? WHERE id=?'
        ).run(
            latest.accumulated,
            latest.accumulated == null ? null : latest.transactionDate,
            latest.transactionDate,
            time,
            accountId
        );
    d.prepare(
        `INSERT INTO bank_sync_state(accountId,lastSyncAt,updatedAt) VALUES(?,?,?)
        ON CONFLICT(accountId) DO UPDATE SET lastSyncAt=excluded.lastSyncAt,updatedAt=excluded.updatedAt`
    ).run(accountId, time, time);
    return time;
}
function handleWebhook(input, authHeader = '') {
    const secret = decrypt(config().webhookSecret);
    const expected = Buffer.from(secret),
        sent = Buffer.from(/^apikey\s+(.+)$/i.exec(authHeader)?.[1] || '');
    if (!secret || sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected))
        fail('Webhook chưa được xác thực.', 401);
    const outcome = atomic((d) => {
        const rows = d
            .prepare(
                'SELECT id,bankName,bankCode,providerAccountId,accountNumber,branchIds FROM bank_accounts WHERE active=1 AND accountNumber=?'
            )
            .all(String(input?.accountNumber || ''));
        if (rows.length !== 1) fail('Không xác định được tài khoản ngân hàng.', 404);
        const [account] = rows;
        if (input.gateway != null) {
            const gateway = bankKey(input.gateway);
            if (
                !gateway ||
                ![account.bankName, account.bankCode].some((name) => bankKey(name) === gateway)
            )
                fail('Ngân hàng trong webhook không khớp với tài khoản SePay.', 409);
        }
        for (const id of [input.bankAccountId, input.bank_account_id]) {
            if (id != null && String(id) !== account.providerAccountId)
                fail('Mã tài khoản trong webhook không khớp với tài khoản SePay.', 409);
        }
        const result = storeTransaction(input, rows[0].id);
        updateBalance(d, rows[0].id);
        return { ...result, account };
    });
    if (!outcome.duplicate) {
        try {
            const dir = input.transferType === 'out' ? 'TIỀN RA (-)' : 'TIỀN VÀO (+)';
            const amt = Number(input.transferAmount || 0).toLocaleString('vi-VN');
            const content = String(input.content || input.transaction_content || '')
                .trim()
                .slice(0, 180);
            const branchIds = accountBranches(outcome.account);
            let branchName = '';
            if (branchIds.length === 1) {
                branchName =
                    db.getDb().prepare('SELECT name FROM branches WHERE id=?').get(branchIds[0])
                        ?.name || '';
            }
            const tg = require('./telegram-ai-service');
            void tg.notifyAlert({
                title: `🏦 Biến động ngân hàng (${dir})`,
                body: `• Tài khoản: ${outcome.account.bankName} — ${outcome.account.accountNumber}\n• Số tiền: ${input.transferType === 'out' ? '-' : '+'}${amt}đ${content ? `\n• Nội dung: ${content}` : ''}`,
                branch: branchName
            });
        } catch {}
    }
    return { duplicate: outcome.duplicate, id: outcome.id };
}
async function sync(user, accountId) {
    adminOnly(user);
    const account = storedAccounts(user).find((a) => a.id === accountId);
    if (!account) fail('Không tìm thấy tài khoản.', 404);
    const c = config(),
        token = decrypt(c.apiToken);
    if (!token) fail('Chưa cấu hình API Token SePay.', 422);
    const url = `${API_BASE}/transactions/list?account_number=${encodeURIComponent(account.accountNumber)}&limit=5000`;
    let response, body;
    try {
        response = await fetch(url, {
            headers: { Authorization: `Bearer ${token}` },
            redirect: 'error',
            signal: AbortSignal.timeout(14000)
        });
        if (response.ok) body = await response.json();
    } catch {
        fail('Không thể tải lịch sử từ SePay.', 502);
    }
    if (!response.ok) fail(`SePay trả HTTP ${response.status}.`, 502);
    if (
        !Array.isArray(body?.transactions) ||
        body.error ||
        (body.status != null && Number(body.status) !== 200)
    )
        fail('SePay không trả về danh sách hợp lệ.', 502);
    return atomic((d) => {
        if (config().apiToken !== c.apiToken) fail('Cấu hình vừa thay đổi. Hãy đồng bộ lại.', 409);
        let added = 0;
        for (const item of body.transactions) {
            if (
                String(item.account_number) !== account.accountNumber ||
                (account.providerAccountId !== account.id &&
                    String(item.bank_account_id) !== account.providerAccountId)
            )
                fail(
                    'Tài khoản không khớp. Vào Tài khoản → Chọn từ SePay để kiểm tra liên kết.',
                    409
                );
            const incoming = vnd(item.amount_in),
                outgoing = vnd(item.amount_out);
            if (incoming < 0 || outgoing < 0 || Boolean(incoming) === Boolean(outgoing))
                fail('Chiều giao dịch SePay không hợp lệ.', 502);
            const row = {
                ...item,
                transactionDate: item.transaction_date,
                transferType: outgoing ? 'out' : 'in',
                transferAmount: incoming || outgoing
            };
            if (!storeTransaction(row, account.id).duplicate) added++;
        }
        return { added, total: body.transactions.length, syncedAt: updateBalance(d, account.id) };
    });
}
module.exports = {
    previewOpeningBalance,
    setOpeningBalance,
    discoverAccounts,
    linkAccounts,
    publicConfig,
    saveConfig,
    accounts,
    saveAccount,
    listTransactions,
    reconciliation,
    dashboard,
    handleWebhook,
    sync,
    allocate,
    review
};
