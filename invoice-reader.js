'use strict';
const db = require('./db');
const { requirePermission, allowedBranches } = require('./security');
const { FALLBACK_BRANCH, ALL_BRANCHES, RETAIL_CUSTOMER_CODE } = require('./constants');
const { matchesDateFilter, foldText } = require('./app-utils');
const registered = new WeakSet();
const bad = (message, status = 400) => {
    throw Object.assign(new Error(message), { status });
};
function integer(value, fallback, min, max) {
    if (value === null) return fallback;
    if (!/^\d+$/.test(value)) bad('Tham số phân trang không hợp lệ.');
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < min || n > max) bad('Tham số phân trang ngoài giới hạn.');
    return n;
}

// Các trường của bộ lọc nâng cao do client gửi lên; mọi giá trị đều đi qua prepared statement.
const ADVANCED_PARAMS = ['code', 'product', 'customer', 'shipment', 'imei', 'note', 'itemNote'];
function advancedQuery(params) {
    const values = {};
    for (const key of ADVANCED_PARAMS) {
        const raw = params.get(key);
        if (raw === null) continue;
        const value = foldText(raw);
        if (!value) continue;
        if (value.length > 200) bad('Từ khóa quá dài.');
        values[key] = value;
    }
    return values;
}
function listInvoices(user, params) {
    requirePermission(user, 'invoices');
    const page = integer(params.get('page'), 1, 1, 1000000);
    const pageSize = integer(params.get('pageSize'), 50, 1, 100);
    const expectedRevision = integer(params.get('revision'), null, 0, Number.MAX_SAFE_INTEGER);
    const status = params.get('status') || 'all';
    const channel = params.get('channel') || 'all';
    const date = params.get('date') || 'all';
    const q = foldText(params.get('q') || '');
    if (q.length > 200) bad('Từ khóa quá dài.');
    const adv = advancedQuery(params);
    if (!['all', 'completed', 'returned', 'cancelled'].includes(status))
        bad('Trạng thái không hợp lệ.');
    if (!['all', 'counter', 'delivery'].includes(channel)) bad('Kênh bán không hợp lệ.');
    if (
        ![
            'all',
            'today',
            'yesterday',
            '7days',
            '30days',
            'this_month',
            'last_month',
            'this_quarter',
            'this_year'
        ].includes(date)
    )
        bad('Bộ lọc ngày không hợp lệ.');
    const d = db.getDb();
    if (!registered.has(d)) {
        d.function('nkiot_fold', { deterministic: true }, (value) => foldText(value));
        d.function('nkiot_matches_date', (time, filter) =>
            matchesDateFilter(time, filter) ? 1 : 0
        );
        registered.add(d);
    }
    d.exec('BEGIN');
    try {
        const revision = Number(
            d.prepare("SELECT value FROM app_meta WHERE key='revision'").get().value
        );
        if (expectedRevision !== null && expectedRevision !== revision)
            bad('Danh sách đã thay đổi. Đã quay về trang đầu; hãy kiểm tra lại.', 409);
        const branches = allowedBranches(user, {
            branches: d.prepare('SELECT name FROM branches').all()
        });
        const requested = params.get('branch') || user.branch || FALLBACK_BRANCH;
        if (requested !== ALL_BRANCHES && !branches.includes(requested))
            bad('Không được xem chi nhánh này.', 403);
        const scope = requested === ALL_BRANCHES ? branches : [requested];
        const where = [],
            args = [];
        if (!scope.length) where.push('0');
        else {
            where.push(
                `COALESCE(NULLIF(i.branch,''), '${FALLBACK_BRANCH.replace(/'/g, "''")}') IN (${scope.map(() => '?').join(',')})`
            );
            args.push(...scope);
        }
        const extraJson = `CASE WHEN json_valid(i.extra) THEN i.extra ELSE '{}' END`;
        const returned = `(i.status!='cancelled' AND (EXISTS(SELECT 1 FROM returns r WHERE r.invoiceCode=i.code) OR COALESCE(json_extract(${extraJson},'$.hasReturned'),0) != 0))`;
        const isDeliveryExpr = `(COALESCE(json_extract(${extraJson},'$.cod'),0) != 0 OR COALESCE(json_extract(${extraJson},'$.channel'),'counter')='delivery' OR EXISTS(SELECT 1 FROM delivery_orders d WHERE d.invoiceId=i.id))`;
        // JSON null denotes a guest. Only legacy invoices without the field may use contact details.
        const customerCode = `CASE
            WHEN json_type(${extraJson},'$.customerId') IS NOT NULL THEN
                (SELECT c.code FROM customers c WHERE c.id=json_extract(${extraJson},'$.customerId'))
            WHEN coalesce(i.phone,'') NOT IN ('','Tại quầy') THEN
                (SELECT min(c.code) FROM customers c WHERE c.phone=i.phone AND c.code!='${RETAIL_CUSTOMER_CODE}' HAVING count(*)=1)
            WHEN coalesce(i.customer,'')!='' THEN
                (SELECT min(c.code) FROM customers c WHERE c.name=i.customer AND c.code!='${RETAIL_CUSTOMER_CODE}' HAVING count(*)=1)
            END`;
        if (status === 'completed') where.push(`i.status='completed' AND NOT ${returned}`);
        if (status === 'returned') where.push(returned);
        if (status === 'cancelled') where.push("i.status='cancelled'");
        if (channel === 'delivery') where.push(isDeliveryExpr);
        if (channel === 'counter') where.push(`NOT ${isDeliveryExpr}`);
        if (q) {
            where.push(
                "(instr(nkiot_fold(i.code),?)>0 OR instr(nkiot_fold(i.customer),?)>0 OR instr(nkiot_fold(COALESCE(i.phone,'')),?)>0)"
            );
            args.push(q, q, q);
        }
        // Bộ lọc nâng cao: mọi trường phải cùng khớp (AND), bỏ dấu tiếng Việt.
        const jsons = () => `json_each(CASE WHEN json_valid(i.items) THEN i.items ELSE '[]' END)`;
        if (adv.code) {
            where.push('instr(nkiot_fold(i.code),?)>0');
            args.push(adv.code);
        }
        if (adv.product) {
            where.push(
                `EXISTS (SELECT 1 FROM ${jsons()} j WHERE instr(nkiot_fold(json_extract(j.value,'$.code')),?)>0 OR instr(nkiot_fold(json_extract(j.value,'$.name')),?)>0)`
            );
            args.push(adv.product, adv.product);
        }
        if (adv.customer) {
            where.push(
                `(instr(nkiot_fold(i.customer),?)>0 OR instr(nkiot_fold(COALESCE(i.phone,'')),?)>0
                  OR instr(nkiot_fold(COALESCE(${customerCode},'')),?)>0)`
            );
            args.push(...Array(3).fill(adv.customer));
        }
        if (adv.shipment) {
            where.push(
                `EXISTS (SELECT 1 FROM delivery_orders od WHERE od.invoiceId=i.id AND (instr(nkiot_fold(od.code),?)>0 OR instr(nkiot_fold(od.shipmentCode),?)>0 OR instr(nkiot_fold(od.orderNumber),?)>0))`
            );
            args.push(adv.shipment, adv.shipment, adv.shipment);
        }
        if (adv.imei) {
            where.push(
                `EXISTS (SELECT 1 FROM ${jsons()} j, json_each(CASE WHEN json_valid(json_extract(j.value,'$.imeis')) THEN json_extract(j.value,'$.imeis') ELSE '[]' END) s WHERE instr(nkiot_fold(s.value),?)>0)`
            );
            args.push(adv.imei);
        }
        if (adv.note) {
            where.push(`instr(nkiot_fold(json_extract(${extraJson},'$.note')),?)>0`);
            args.push(adv.note);
        }
        if (adv.itemNote) {
            where.push(
                `EXISTS (SELECT 1 FROM ${jsons()} j WHERE instr(nkiot_fold(json_extract(j.value,'$.note')),?)>0)`
            );
            args.push(adv.itemNote);
        }
        if (date !== 'all') {
            where.push('nkiot_matches_date(i.time,?)=1');
            args.push(date);
        }
        const clause = where.join(' AND ');
        const total = Number(
            d.prepare(`SELECT COUNT(*) AS n FROM invoices i WHERE ${clause}`).get(...args).n
        );
        const pages = Math.max(1, Math.ceil(total / pageSize));
        const actualPage = Math.min(page, pages);
        const rows = d
            .prepare(
                `SELECT i.id,i.code,i.time,i.customer,i.phone,i.total,i.paid,COALESCE(i.discount,0) AS discount,i.status,
            i.branch,i.redPaid,i.cashier,
            (SELECT r.code FROM returns r WHERE r.invoiceCode=i.code AND i.status!='cancelled' LIMIT 1) AS returnCode,
            (SELECT d.code FROM delivery_orders d WHERE d.invoiceId=i.id LIMIT 1) AS deliveryCode,
            ${customerCode} AS customerCode,
            ${isDeliveryExpr} AS isDelivery,
            ${returned} AS hasReturned FROM invoices i
            WHERE ${clause} ORDER BY i.rowid LIMIT ? OFFSET ?`
            )
            .all(...args, pageSize, (actualPage - 1) * pageSize)
            .map((row) => ({
                ...row,
                total: Number(row.total) || 0,
                paid: Number(row.paid) || 0,
                discount: Number(row.discount) || 0,
                redPaid: !!row.redPaid,
                isDelivery: !!row.isDelivery,
                channel: row.isDelivery ? 'delivery' : 'counter',
                deliveryCode: row.deliveryCode || '',
                hasReturned: !!row.hasReturned,
                returnCode: row.returnCode || '',
                customerCode: row.customerCode || ''
            }));
        d.exec('COMMIT');
        return { success: true, rows, total, page: actualPage, pageSize, pages, revision };
    } catch (error) {
        d.exec('ROLLBACK');
        throw error;
    }
}
module.exports = { listInvoices };
