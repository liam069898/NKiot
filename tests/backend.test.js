'use strict';
require('./test-env');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
    os = require('node:os'),
    path = require('node:path'),
    crypto = require('node:crypto');
const { PassThrough } = require('node:stream');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minikiot-test-'));
process.env.NKIOT_DB_PATH = process.env.MINIKIOT_DB_PATH = path.join(dir, 'test.db');
process.env.NKIOT_UPLOADS_DIR = path.join(dir, 'uploads');
process.env.MINIKIOT_ADMIN_PASSWORD = 'Test-password-123';
const db = require('../db'),
    { hashPassword } = require('../security'),
    app = require('../application'),
    { handler } = require('../server'),
    deliveryService = require('../delivery-service');
const { defaultData } = require('../data');
let admin;
function fixture() {
    const d = JSON.parse(JSON.stringify(defaultData));
    for (const k of db.ENTITY_TABLES) d[k] = [];
    d.branches = [
        { id: 'A', code: 'A', name: 'A' },
        { id: 'B', code: 'B', name: 'B' }
    ];
    d.settings = { ...defaultData.settings, branch: 'A' };
    d.products = [
        {
            id: 'SP',
            code: 'SP',
            name: 'Product',
            branch: 'A',
            stock: 3,
            price: 100000,
            costPrice: 50000,
            unit: 'Chiếc',
            category: 'Test',
            status: 'active',
            hasImei: true,
            imeis: ['I1', 'I2', 'I3'],
            minStock: 0
        }
    ];
    d.customers = [
        { id: 'C', code: 'C', name: 'Customer', phone: '000', debt: 0, totalSpent: 0, points: 0 }
    ];
    d.suppliers = [{ id: 'S', code: 'S', name: 'Supplier', phone: '', debt: 0, totalBought: 0 }];
    d.users = [
        {
            id: 'ADMIN',
            code: 'ADMIN',
            name: 'Admin',
            username: 'admin',
            password: hashPassword('Test-password-123'),
            role: 'admin',
            status: 'active',
            permissions: {},
            branch: 'A',
            branches: ['A', 'B']
        }
    ];
    return d;
}
function command(
    type,
    payload,
    revision = app.revision(),
    requestId = crypto.randomUUID(),
    user = admin
) {
    return app.transact(user, { type, payload, revision, requestId });
}
const sell = (opts = {}) =>
    command('sale', {
        branch: 'A',
        items: [{ code: 'SP', qty: 1 }],
        discount: 0,
        given: 100000,
        paymentMethod: 'cash',
        ...opts
    }).result;
async function request(method, url, input, cookie, extraHeaders = {}) {
    return new Promise((resolve, reject) => {
        const req = new PassThrough();
        req.method = method;
        req.url = url;
        req.headers = {
            host: 'localhost',
            'content-type': 'application/json',
            ...(cookie ? { cookie } : {}),
            ...extraHeaders
        };
        req.socket = { remoteAddress: '127.0.0.1' };
        const headers = {};
        const res = {
            headersSent: false,
            setHeader(k, v) {
                headers[k.toLowerCase()] = v;
            },
            writeHead(status, h) {
                this.status = status;
                Object.assign(headers, h);
                this.headersSent = true;
            },
            end(body) {
                let json;
                try {
                    json = JSON.parse(body);
                } catch {}
                resolve({ status: this.status, headers, body, json });
            }
        };
        handler(req, res).catch(reject);
        req.end(input === undefined ? '' : JSON.stringify(input));
    });
}
before(() => db.initDb());
beforeEach(() => {
    db.saveAllData(fixture());
    db.getDb().exec('DELETE FROM processed_requests');
    admin = db.getAllData().users[0];
});
after(() => db.getDb().close());
test('POS health response has baseline security headers and report-only CSP', async () => {
    const response = await request('GET', '/health');
    assert.equal(response.status, 200);
    assert.equal(response.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(response.headers['X-Frame-Options'], 'DENY');
    assert.equal(response.headers['Referrer-Policy'], 'same-origin');
    assert.match(response.headers['Content-Security-Policy-Report-Only'], /default-src 'self'/);
    assert.equal(response.headers['Content-Security-Policy'], undefined);
});

test('POS accepts an authorized custom sale price while retaining list-price validation', () => {
    const data = db.getAllData();
    data.products[0].price = 0;
    data.users[0].permissions.posPrice = true;
    db.saveAllData(data);
    admin = db.getAllData().users[0];

    const invoice = sell({
        items: [{ code: 'SP', qty: 1, expectedPrice: 0, salePrice: 100000 }],
        given: 100000
    });
    assert.equal(invoice.items[0].price, 100000);
    assert.equal(invoice.total, 100000);
});
test('IMEI sale uses per-serial salePrice and snapshots both prices', () => {
    const data = db.getAllData();
    data.products[0].imeiDetails = {
        I1: { salePrice: 120000 },
        I2: { salePrice: 150000 },
        I3: { salePrice: 180000 }
    };
    db.saveAllData(data);
    const invoice = sell({
        items: [{ code: 'SP', qty: 2, imeis: ['I1', 'I2'] }],
        given: 270000
    });
    assert.equal(invoice.total, 270000);
    assert.deepEqual(invoice.items[0].imeis, ['I1', 'I2']);
    assert.deepEqual(invoice.items[0].imeiPrices, { I1: 120000, I2: 150000 });
    assert.equal(invoice.items[0].price, 135000);
});
test('returning one IMEI from a mixed-price line refunds that serial price exactly', () => {
    const data = db.getAllData();
    data.products[0].imeiDetails = {
        I1: { salePrice: 120000 },
        I2: { salePrice: 150000 },
        I3: { salePrice: 180000 }
    };
    db.saveAllData(data);
    const invoice = sell({
        items: [{ code: 'SP', qty: 2, imeis: ['I1', 'I2'] }],
        given: 270000
    });
    const ret = command('return', {
        invoiceId: invoice.id,
        items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        refundMethod: 'cash'
    }).result;
    assert.equal(ret.returnValue, 120000);
    assert.equal(ret.totalRefund, 120000);
    const cancelled = command('cancel', { invoiceId: invoice.id }).result;
    assert.equal(cancelled.returnValue, 150000);
    assert.equal(cashFund(), 0);
});
test('overriding an IMEI price requires posPrice while sending the stored price does not', () => {
    const data = db.getAllData();
    data.products[0].imeiDetails = { I1: { salePrice: 150000 } };
    const cashier = {
        ...admin,
        id: 'CASHIER_IMEI',
        code: 'CASHIER_IMEI',
        username: 'cashier_imei',
        role: 'cashier',
        branch: 'A',
        branches: ['A'],
        permissions: { pos: true }
    };
    data.users.push(cashier);
    db.saveAllData(data);

    // Thu ngân không có posPrice vẫn bán được đúng giá IMEI đã lưu.
    const invoice = command(
        'sale',
        {
            branch: 'A',
            items: [{ code: 'SP', qty: 1, imeis: ['I1'], imeiPrices: { I1: 150000 } }],
            given: 150000,
            paymentMethod: 'cash'
        },
        app.revision(),
        crypto.randomUUID(),
        cashier
    ).result;
    assert.equal(invoice.total, 150000);

    // Đổi giá khác giá lưu sẵn thì phải có quyền posPrice.
    assert.throws(
        () =>
            command(
                'sale',
                {
                    branch: 'A',
                    items: [{ code: 'SP', qty: 1, imeis: ['I2'], imeiPrices: { I2: 999999 } }],
                    given: 999999,
                    paymentMethod: 'cash'
                },
                app.revision(),
                crypto.randomUUID(),
                cashier
            ),
        { status: 403 }
    );
});
test('import stores salePrice per IMEI and cancelImport restores it', () => {
    const data = db.getAllData();
    data.products[0].imeiDetails = { I1: { salePrice: 100000 } };
    db.saveAllData(data);
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [
            {
                code: 'SP',
                qty: 1,
                price: 50000,
                salePrice: 175000,
                hasImei: true,
                imeis: ['NEW-PRICE'],
                imeiDetails: { 'NEW-PRICE': { salePrice: 225000 } }
            }
        ],
        paid: 50000,
        paymentMethod: 'cash'
    }).result;
    let product = db.getAllData().products.find((p) => p.code === 'SP');
    assert.equal(product.imeiDetails['NEW-PRICE'].salePrice, 225000);
    command('cancel_import', { importId: imported.id });
    product = db.getAllData().products.find((p) => p.code === 'SP');
    assert.equal(product.imeiDetails['NEW-PRICE'], undefined);
    assert.equal(product.imeiDetails.I1.salePrice, 100000);
});
test('import sets the sale price for a non-IMEI product and cancel restores it', () => {
    const data0 = db.getAllData();
    data0.products.push({
        ...data0.products[0],
        id: 'SP_PLAIN',
        code: 'SP_PLAIN',
        name: 'Phụ kiện',
        stock: 0,
        hasImei: false,
        imeis: [],
        price: 300000
    });
    db.saveAllData(data0);
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP_PLAIN', qty: 2, price: 100000, salePrice: 450000 }],
        paid: 200000,
        paymentMethod: 'cash'
    }).result;
    let product = db.getAllData().products.find((p) => p.code === 'SP_PLAIN');
    assert.equal(product.price, 450000);
    assert.equal(product.costPrice, 100000);
    command('cancel_import', { importId: imported.id });
    product = db.getAllData().products.find((p) => p.code === 'SP_PLAIN');
    assert.equal(product.price, 300000);
});
test('import applies a line sale price to every serial without an explicit price', () => {
    command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [
            {
                code: 'SP',
                qty: 2,
                price: 50000,
                salePrice: 275000,
                hasImei: true,
                imeis: ['LINE-PRICE-1', 'LINE-PRICE-2']
            }
        ],
        paid: 100000,
        paymentMethod: 'cash'
    });
    const product = db.getAllData().products.find((p) => p.code === 'SP');
    assert.equal(product.imeiDetails['LINE-PRICE-1'].salePrice, 275000);
    assert.equal(product.imeiDetails['LINE-PRICE-2'].salePrice, 275000);
});
test('POS rejects stale per-IMEI price even with posPrice and refuses a zero price', () => {
    const data = db.getAllData();
    data.products[0].imeiDetails = { I1: { salePrice: 120000 } };
    data.users[0].permissions.posPrice = true;
    db.saveAllData(data);
    admin = db.getAllData().users[0];
    assert.throws(
        () =>
            sell({
                items: [
                    {
                        code: 'SP',
                        qty: 1,
                        imeis: ['I1'],
                        expectedImeiPrices: { I1: 100000 },
                        imeiPrices: { I1: 100000 }
                    }
                ],
                given: 100000
            }),
        { status: 409, message: /Giá IMEI I1 đã đổi/ }
    );
    assert.throws(
        () =>
            sell({
                items: [
                    {
                        code: 'SP',
                        qty: 1,
                        imeis: ['I1'],
                        expectedImeiPrices: { I1: 120000 },
                        imeiPrices: { I1: 0 }
                    }
                ],
                given: 0
            }),
        { status: 422, message: /lớn hơn 0 cho IMEI I1/ }
    );
    // Giỏ cũ không gửi expectedImeiPrices vẫn bán được theo giá đã lưu.
    const sold = sell({ items: [{ code: 'SP', qty: 1, imeis: ['I1'] }], given: 120000 });
    assert.equal(sold.total, 120000);
});

test('returning and cancelling a legacy zero-priced IMEI line restores stock without error', () => {
    const data = db.getAllData();
    data.products[0].imeis = ['I2', 'I3'];
    data.products[0].stock = 2;
    data.products[0].imeiDetails = {};
    data.invoices.unshift({
        id: 'HD0',
        code: 'HD0',
        time: '01/01/2026 10:00',
        createdAt: '2026-01-01T03:00:00.000Z',
        customer: 'Khách lẻ',
        phone: 'Tại quầy',
        items: [
            {
                code: 'SP',
                name: 'Product',
                qty: 1,
                price: 0,
                total: 0,
                netTotal: 0,
                costPrice: 50000,
                hasImei: true,
                imeis: ['I1'],
                imeiPrices: { I1: 0 }
            }
        ],
        total: 0,
        discount: 0,
        paid: 0,
        payments: [],
        status: 'completed',
        returnedTotal: 0,
        paymentMethod: 'cash',
        branch: 'A'
    });
    db.saveAllData(data);
    const ret = command('return', {
        invoiceId: 'HD0',
        items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        refundMethod: 'cash'
    }).result;
    assert.equal(ret.returnValue, 0);
    let product = db.getAllData().products[0];
    assert.equal(product.stock, 3);
    assert.ok(product.imeis.includes('I1'));

    const data2 = db.getAllData();
    data2.invoices.unshift({
        ...data2.invoices.find((i) => i.id === 'HD0'),
        id: 'HD0B',
        code: 'HD0B'
    });
    data2.invoices = data2.invoices.filter((i) => i.id !== 'HD0');
    data2.products[0].imeis = ['I2', 'I3'];
    data2.products[0].stock = 2;
    db.saveAllData(data2);
    const cancelled = command('cancel', { invoiceId: 'HD0B' }).result;
    assert.equal(cancelled.returnValue, 0);
    product = db.getAllData().products[0];
    assert.equal(product.stock, 3);
    assert.ok(product.imeis.includes('I1'));
});

test('import only requires posPrice when the sale price actually changes', () => {
    const data = db.getAllData();
    const warehouse = {
        ...admin,
        id: 'WH_PRICE',
        code: 'WH_PRICE',
        username: 'wh_price',
        role: 'warehouse',
        branch: 'A',
        branches: ['A'],
        permissions: { imports: true }
    };
    data.users.push(warehouse);
    db.saveAllData(data);
    // Giá bán mặc định trùng giá sản phẩm -> nhân viên kho chỉ có quyền imports vẫn nhập được.
    command(
        'import',
        {
            branch: 'A',
            supplierCode: 'S',
            items: [
                {
                    code: 'SP',
                    qty: 1,
                    price: 50000,
                    salePrice: 100000,
                    hasImei: true,
                    imeis: ['WH-OK']
                }
            ],
            paid: 50000,
            paymentMethod: 'cash'
        },
        app.revision(),
        crypto.randomUUID(),
        warehouse
    );
    assert.throws(
        () =>
            command(
                'import',
                {
                    branch: 'A',
                    supplierCode: 'S',
                    items: [
                        {
                            code: 'SP',
                            qty: 1,
                            price: 50000,
                            salePrice: 120000,
                            hasImei: true,
                            imeis: ['WH-NO']
                        }
                    ],
                    paid: 50000,
                    paymentMethod: 'cash'
                },
                app.revision(),
                crypto.randomUUID(),
                warehouse
            ),
        { status: 403 }
    );
    const product = db.getAllData().products[0];
    assert.equal(product.imeiDetails['WH-OK'].salePrice, 100000);
    assert.equal(product.price, 100000);
});
test('POS rejects custom sale price without posPrice permission', () => {
    const data = db.getAllData();
    const cashier = {
        ...admin,
        id: 'CASHIER',
        code: 'CASHIER',
        username: 'cashier',
        role: 'cashier',
        branch: 'A',
        branches: ['A'],
        permissions: { pos: true }
    };
    data.users.push(cashier);
    db.saveAllData(data);
    assert.throws(
        () =>
            command(
                'sale',
                {
                    branch: 'A',
                    items: [{ code: 'SP', qty: 1, expectedPrice: 100000, salePrice: 90000 }],
                    given: 90000,
                    paymentMethod: 'cash'
                },
                app.revision(),
                crypto.randomUUID(),
                cashier
            ),
        { message: 'Bạn không có quyền thực hiện thao tác này.', status: 403 }
    );
});
test('POS still rejects stale list price when custom sale price is supplied', () => {
    assert.throws(
        () => sell({ items: [{ code: 'SP', qty: 1, expectedPrice: 0, salePrice: 100000 }] }),
        { message: 'Giá bán đã thay đổi. Hãy cập nhật sản phẩm trong giỏ.', status: 409 }
    );
});
test('empty catalog survives restart and passwords are migrated', () => {
    const d = db.getAllData();
    d.products = [];
    d.invoices = [{ id: 'KEEP', code: 'KEEP', items: [], total: 0 }];
    d.users[0].password = 'legacy';
    db.saveAllData(d);
    db.initDb();
    assert.equal(db.getAllData().invoices[0].id, 'KEEP');
    assert.match(db.getAllData().users[0].password, /^scrypt\$/);
});
test('all extended invoice/customer fields survive SQLite roundtrip', () => {
    const d = db.getAllData();
    d.invoices = [
        {
            id: 'I',
            code: 'I',
            items: [],
            paymentMethod: 'card',
            customerId: 'C',
            note: 'n',
            hasReturned: true,
            cancelReason: 'r',
            cancelTime: 't',
            returnedTotal: 123
        }
    ];
    d.customers[0].note = 'customer note';
    db.saveAllData(d);
    assert.equal(db.getAllData().invoices[0].returnedTotal, 123);
    assert.equal(db.getAllData().invoices[0].paymentMethod, 'card');
    assert.equal(db.getAllData().customers[0].note, 'customer note');
});
test('stale snapshot is rejected, preserving committed invoice', () => {
    const rev = app.revision(),
        old = app.project(db.getAllData(), admin);
    sell();
    old.customers[0].name = 'changed';
    assert.throws(
        () => command('edit', old, rev),
        (e) => e.status === 409
    );
    assert.equal(db.getAllData().invoices.length, 1);
});
test('same request retries once, different payload cannot reuse id', () => {
    const id = crypto.randomUUID(),
        rev = app.revision(),
        payload = {
            branch: 'A',
            items: [{ code: 'SP', qty: 1 }],
            discount: 0,
            given: 100000,
            paymentMethod: 'cash'
        };
    command('sale', payload, rev, id);
    assert.equal(command('sale', payload, rev, id).replayed, true);
    assert.equal(db.getAllData().invoices.length, 1);
    assert.throws(
        () => command('sale', { ...payload, given: 0 }, rev, id),
        (e) => e.status === 409
    );
});
test('stock and retail underpayment failures leave no partial changes', () => {
    assert.throws(() => sell({ items: [{ code: 'SP', qty: 4 }], given: 400000 }));
    assert.throws(() => sell({ given: 0 }));
    const d = db.getAllData();
    assert.equal(d.products[0].stock, 3);
    assert.equal(d.products[0].imeis.length, 3);
    assert.equal(d.invoices.length, 0);
    assert.equal(d.cashbook.length, 0);
});
test('sale snapshots serial and historic cost; discounted credit return settles debt first', () => {
    const inv = sell({ discount: 20000, given: 30000, customerId: 'C' });
    assert.deepEqual(inv.items[0].imeis, ['I1']);
    assert.equal(inv.items[0].costPrice, 50000);
    const r = command('return', {
        invoiceId: inv.id,
        items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        refundMethod: 'cash'
    }).result;
    assert.equal(r.totalRefund, 30000);
    assert.equal(r.returnValue, 80000);
    assert.equal(r.debtReduction, 50000);
    const d = db.getAllData();
    assert.equal(d.customers[0].debt, 0);
    assert.equal(d.customers[0].totalSpent, 0);
    assert.equal(d.products[0].stock, 3);
    assert.deepEqual(d.products[0].imeis.sort(), ['I1', 'I2', 'I3']);
    assert.throws(() => command('return', { invoiceId: inv.id, items: [{ code: 'SP', qty: 1 }] }));
    command('cancel', { invoiceId: inv.id });
    assert.equal(db.getAllData().products[0].stock, 3);
    assert.equal(db.getAllData().cashbook.filter((c) => c.type === 'chi').length, 1);
});
test('sale snapshots item note alongside price and serials', () => {
    const inv = sell({
        items: [{ code: 'SP', qty: 1, note: 'Bảo hành 12 tháng, tặng kèm cáp sạc' }],
        given: 100000
    });
    assert.equal(inv.items[0].note, 'Bảo hành 12 tháng, tặng kèm cáp sạc');
    command('cancel', { invoiceId: inv.id });
});
test('partial return then cancel refunds only remainder', () => {
    const inv = sell({ items: [{ code: 'SP', qty: 3 }], discount: 10000, given: 290000 });
    command('return', { invoiceId: inv.id, items: [{ code: 'SP', qty: 1, imeis: ['I1'] }] });
    command('cancel', { invoiceId: inv.id });
    const d = db.getAllData();
    assert.equal(
        d.cashbook.filter((c) => c.type === 'chi').reduce((s, c) => s + c.amount, 0),
        290000
    );
    assert.equal(d.products[0].stock, 3);
    assert.throws(() => command('cancel', { invoiceId: inv.id }));
});
test('cancellation reverses the remaining balance of each tender after a partial return', () => {
    const inv = sell({
        items: [{ code: 'SP', qty: 3 }],
        payments: [
            { method: 'transfer', amount: 150000 },
            { method: 'card', amount: 100000 },
            { method: 'cash', amount: 50000 }
        ]
    });
    command('return', {
        invoiceId: inv.id,
        items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        refundMethod: 'transfer'
    });
    const cancelled = command('cancel', { invoiceId: inv.id }).result;
    assert.equal(cancelled.totalRefund, 200000);
    assert.equal(cancelled.refundMethod, 'Nhiều hình thức');
    const data = db.getAllData();
    for (const method of ['Chuyển khoản', 'Tiền mặt', 'Thẻ']) {
        const vouchers = data.cashbook.filter((v) => v.invoiceId === inv.id && v.method === method);
        assert.ok(vouchers.length > 1);
        assert.equal(
            vouchers.reduce((sum, v) => sum + (v.type === 'thu' ? v.amount : -v.amount), 0),
            0
        );
    }
    assert.equal(data.invoices[0].paid, 0);
});
test('customer id prevents cancellation against another customer with same name', () => {
    const d = db.getAllData();
    d.customers.unshift({
        ...d.customers[0],
        id: 'OTHER',
        code: 'OTHER',
        phone: '999',
        debt: 300000
    });
    db.saveAllData(d);
    const inv = sell({ given: 0, customerId: 'C' });
    command('cancel', { invoiceId: inv.id });
    const after = db.getAllData();
    assert.equal(after.customers.find((c) => c.id === 'OTHER').debt, 300000);
    assert.equal(after.customers.find((c) => c.id === 'C').debt, 0);
});
test('debt collection allocates invoice payments and later cancel returns collected money', () => {
    const inv = sell({ given: 0, customerId: 'C' });
    command('debt', { branch: 'A', partnerId: 'C', type: 'thu', amount: 100000, method: 'cash' });
    assert.equal(db.getAllData().invoices[0].paid, 100000);
    command('cancel', { invoiceId: inv.id });
    assert.equal(db.getAllData().cashbook.find((c) => c.type === 'chi').amount, 100000);
});
test('receive assigns distinct product IDs to multiple new destination products', () => {
    const d = db.getAllData();
    d.products.push({
        ...d.products[0],
        id: 'SP2',
        code: 'SP2',
        name: 'Second product',
        hasImei: false,
        imeis: [],
        stock: 2
    });
    db.saveAllData(d);
    const transfer = command('transfer', {
        fromBranch: 'A',
        toBranch: 'B',
        items: [
            { code: 'SP', qty: 1 },
            { code: 'SP2', qty: 1 }
        ]
    }).result;
    command('receive', { id: transfer.id });
    const received = db
        .getAllData()
        .products.filter((p) => p.branch === 'B' && ['SP', 'SP2'].includes(p.code));
    assert.equal(received.length, 2);
    assert.equal(new Set(received.map((p) => p.id)).size, 2);
});

test('transfer carries serials, rejects receive twice, updates weighted cost', () => {
    const d = db.getAllData();
    d.products.push({
        ...d.products[0],
        id: 'BSP',
        branch: 'B',
        stock: 1,
        costPrice: 100000,
        imeis: ['B1']
    });
    db.saveAllData(d);
    const transfer = command('transfer', {
        fromBranch: 'A',
        toBranch: 'B',
        items: [{ code: 'SP', qty: 1 }]
    }).result;
    assert.equal(db.getAllData().products.find((p) => p.branch === 'A').imeis.length, 2);
    command('receive', { id: transfer.id });
    const dest = db.getAllData().products.find((p) => p.branch === 'B');
    assert.equal(dest.costPrice, 75000);
    assert.deepEqual(dest.imeis, ['B1', 'I1']);
    assert.throws(() => command('receive', { id: transfer.id }));
});
test('receiving a discontinued product keeps it discontinued at the destination', () => {
    const d = db.getAllData();
    d.products[0].status = 'archived';
    db.saveAllData(d);
    const transfer = command('transfer', {
        fromBranch: 'A',
        toBranch: 'B',
        items: [{ code: 'SP', qty: 1 }]
    }).result;
    // Legacy transfer without a status snapshot falls back to the source product.
    const legacy = command('transfer', {
        fromBranch: 'A',
        toBranch: 'B',
        items: [{ code: 'SP', qty: 1 }]
    }).result;
    const raw = db.getAllData();
    delete raw.transfers.find((t) => t.id === legacy.id).items[0].productSnapshot.status;
    db.saveAllData(raw);
    command('receive', { id: legacy.id });
    command('receive', { id: transfer.id });
    const dest = db.getAllData().products.find((p) => p.branch === 'B');
    assert.equal(dest.status, 'archived');
    assert.equal(dest.stock, 2);
    assert.throws(() => sell({ branch: 'B' }), /ngừng kinh doanh/);
});
test('stocktake draft cannot overwrite subsequent sales', () => {
    const st = command('stocktake', {
        branch: 'A',
        items: [{ code: 'SP', systemStock: 3, actualStock: 3 }],
        balance: false
    }).result;
    sell();
    assert.throws(
        () => command('stocktake', { id: st.id, balance: true }),
        (e) => e.status === 409
    );
    assert.equal(db.getAllData().products[0].stock, 2);
});
test('import rejects duplicate serial across warehouses and invalid amounts', () => {
    assert.throws(() =>
        command('import', {
            branch: 'A',
            supplierCode: 'S',
            items: [{ code: 'SP', qty: 1, price: 50000, hasImei: true, imeis: ['I1'] }],
            paid: 50000,
            paymentMethod: 'cash'
        })
    );
    assert.throws(() => sell({ discount: -1 }));
    assert.throws(() => sell({ given: Infinity }));
});
test('cancel_import reverses inventory, serials, supplier debt and issues cash receipt', () => {
    const initialProduct = db
        .getAllData()
        .products.find((p) => p.code === 'SP' && p.branch === 'A');
    const initialStock = initialProduct.stock;
    const initialCostPrice = initialProduct.costPrice;
    const initialSupplier = db.getAllData().suppliers.find((s) => s.code === 'S');
    const initialDebt = initialSupplier.debt;
    const initialBought = initialSupplier.totalBought;

    // 1. Create an import
    const imp = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [
            {
                code: 'SP',
                qty: 2,
                price: 50000,
                hasImei: true,
                imeis: ['NEW_IMEI_1', 'NEW_IMEI_2']
            }
        ],
        paid: 60000,
        paymentMethod: 'cash'
    }).result;

    assert.equal(
        db.getAllData().products.find((p) => p.code === 'SP' && p.branch === 'A').stock,
        initialStock + 2
    );
    assert.ok(
        db
            .getAllData()
            .products.find((p) => p.code === 'SP' && p.branch === 'A')
            .imeis.includes('NEW_IMEI_1')
    );

    // 2. Cancel the import
    command('cancel_import', { importId: imp.id, reason: 'Nhập nhầm hàng' });

    const after = db.getAllData();
    const prodAfter = after.products.find((p) => p.code === 'SP' && p.branch === 'A');
    assert.equal(prodAfter.stock, initialStock);
    assert.equal(prodAfter.costPrice, initialCostPrice);
    assert.ok(!prodAfter.imeis.includes('NEW_IMEI_1'));

    const supAfter = after.suppliers.find((s) => s.code === 'S');
    assert.equal(supAfter.debt, initialDebt);
    assert.equal(supAfter.totalBought, initialBought);

    const cancelledImp = after.imports.find((i) => i.id === imp.id);
    assert.equal(cancelledImp.status, 'cancelled');
    assert.equal(cancelledImp.cancelReason, 'Nhập nhầm hàng');

    // Cashbook voucher type 'thu' created to return paid money
    const refundVoucher = after.cashbook.find((c) => c.category === 'Hủy phiếu nhập');
    assert.ok(refundVoucher);
    assert.equal(refundVoucher.amount, 60000);
    assert.equal(refundVoucher.type, 'thu');
    assert.equal(refundVoucher.importId, imp.id);
    assert.equal(refundVoucher.importCode, imp.code);

    // 3. Cancelling again throws error
    assert.throws(() => command('cancel_import', { importId: imp.id }), /Phiếu nhập đã hủy/);
});
test('cancel_import refuses imports whose stock, cost or supplier balance changed later', () => {
    const importOne = (paymentMethod = 'cash') =>
        command('import', {
            branch: 'A',
            supplierCode: 'S',
            items: [{ code: 'SP', qty: 1, price: 80000, imeis: [crypto.randomUUID()] }],
            paid: 20000,
            paymentMethod
        }).result;
    const sold = importOne();
    sell();
    assert.throws(
        () => command('cancel_import', { importId: sold.id }),
        /Vui lòng trả hàng hoặc hủy hóa đơn trước khi hủy phiếu nhập/
    );
    const pendingSale = db.getAllData().invoices[0];
    command('cancel', { invoiceId: pendingSale.id });
    command('cancel_import', { importId: sold.id, reason: 'Nhập nhầm' });

    const paidDebt = importOne('bank');
    const data = db.getAllData();
    data.suppliers.find((s) => s.code === 'S').debt = 0;
    db.saveAllData(data);
    assert.throws(
        () => command('cancel_import', { importId: paidDebt.id }),
        /Công nợ hoặc tổng nhập nhà cung cấp đã thay đổi/
    );

    const unknownMethod = db.getAllData();
    const legacy = unknownMethod.imports.find((i) => i.id === paidDebt.id);
    legacy.paymentMethod = 'legacy';
    unknownMethod.suppliers.find((s) => s.code === 'S').debt = 1000000;
    db.saveAllData(unknownMethod);
    assert.throws(
        () => command('cancel_import', { importId: paidDebt.id }),
        /Phương thức thanh toán không hợp lệ/
    );
    const receipt = command('cancel_import', {
        importId: paidDebt.id,
        refundMethod: 'transfer'
    }).result;
    assert.equal(receipt.status, 'cancelled');
    assert.equal(
        db.getAllData().cashbook.find((c) => c.importId === paidDebt.id).method,
        'Chuyển khoản'
    );
});
test('cancel_import requires sold goods to be returned first, then allows cancellation', () => {
    const imp = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 2, price: 80000, hasImei: true, imeis: ['N1', 'N2'] }],
        paid: 50000,
        paymentMethod: 'cash'
    }).result;
    const inv = sell({ items: [{ code: 'SP', qty: 2, imeis: ['N1', 'N2'] }], given: 200000 });

    // 1. Hàng đã bán: chặn và chỉ rõ hóa đơn cần trả.
    assert.throws(
        () => command('cancel_import', { importId: imp.id }),
        (e) =>
            e.status === 409 &&
            e.message.includes(inv.code) &&
            /Vui lòng trả hàng hoặc hủy hóa đơn trước khi hủy phiếu nhập/.test(e.message)
    );

    // 2. Trả một phần: vẫn chặn vì còn hàng chưa trả.
    command('return', { invoiceId: inv.id, items: [{ code: 'SP', qty: 1, imeis: ['N1'] }] });
    assert.throws(
        () => command('cancel_import', { importId: imp.id }),
        /Vui lòng trả hàng hoặc hủy hóa đơn trước khi hủy phiếu nhập/
    );

    // 3. Trả hết: hủy phiếu nhập được, tồn/IMEI/giá vốn/công nợ về như trước khi nhập.
    command('return', { invoiceId: inv.id, items: [{ code: 'SP', qty: 1, imeis: ['N2'] }] });
    command('cancel_import', { importId: imp.id, reason: 'Nhập nhầm' });
    const after = db.getAllData();
    const p = after.products.find((x) => x.code === 'SP' && x.branch === 'A');
    assert.equal(p.stock, 3);
    assert.equal(p.costPrice, 50000);
    assert.deepEqual([...p.imeis].sort(), ['I1', 'I2', 'I3']);
    assert.equal(after.suppliers[0].debt, 0);
    assert.equal(after.suppliers[0].totalBought, 0);
    assert.equal(after.imports.find((i) => i.id === imp.id).status, 'cancelled');
    assert.equal(after.cashbook.find((c) => c.importId === imp.id).amount, 50000);
});
test('cancel_import still blocks returns of invoices older than the import', () => {
    const old = sell({ items: [{ code: 'SP', qty: 1, imeis: ['I1'] }] });
    const imp = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 1, price: 80000, hasImei: true, imeis: ['N9'] }],
        paid: 0,
        paymentMethod: 'cash'
    }).result;
    command('return', { invoiceId: old.id, items: [{ code: 'SP', qty: 1, imeis: ['I1'] }] });
    assert.throws(
        () => command('cancel_import', { importId: imp.id }),
        /Đã có chứng từ phát sinh sau phiếu nhập/
    );
});
test('sale and import accept a manual document time that also stamps the cash voucher', () => {
    const at = '2026-11-20T09:30';
    const inv = sell({ time: at });
    assert.equal(inv.time, '20/11/2026 09:30');
    assert.equal(inv.createdAt, new Date(2026, 10, 20, 9, 30).toISOString());
    assert.equal(inv.payments[0].time, '20/11/2026 09:30');
    const saleVoucher = db.getAllData().cashbook.find((c) => c.invoiceId === inv.id);
    assert.equal(saleVoucher.time, '20/11/2026 09:30');
    assert.equal(saleVoucher.createdAt, inv.createdAt);

    const imp = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 1, price: 50000, hasImei: true, imeis: ['N-TIME'] }],
        paid: 50000,
        paymentMethod: 'cash',
        time: at
    }).result;
    assert.equal(imp.time, '20/11/2026 09:30');
    assert.equal(imp.createdAt, new Date(2026, 10, 20, 9, 30).toISOString());
    const importVoucher = db.getAllData().cashbook.find((c) => c.note === `Nhập hàng ${imp.code}`);
    assert.equal(importVoucher.time, '20/11/2026 09:30');
    assert.equal(importVoucher.createdAt, imp.createdAt);

    // Không truyền thời gian thì giữ hành vi cũ: dùng giờ lưu.
    const auto = sell();
    assert.notEqual(auto.time, '20/11/2026 09:30');
});

test('manual document time needs the editTime permission and cannot be in the future', () => {
    const staff = {
        ...admin,
        id: 'CASHIER2',
        code: 'CASHIER2',
        username: 'cashier2',
        role: 'cashier',
        branch: 'A',
        branches: ['A'],
        permissions: { pos: true, invoices: true }
    };
    const data = db.getAllData();
    data.users.push(staff);
    db.saveAllData(data);
    admin = db.getAllData().users[0];
    const payload = {
        branch: 'A',
        items: [{ code: 'SP', qty: 1 }],
        discount: 0,
        given: 100000,
        paymentMethod: 'cash',
        time: '2026-11-20T09:30'
    };
    assert.throws(() => command('sale', payload, app.revision(), crypto.randomUUID(), staff), {
        status: 403
    });
    assert.equal(db.getAllData().invoices.length, 0);

    // Thiếu quyền nhưng vẫn gửi giờ qua đường nhập hàng cũng bị chặn.
    assert.throws(
        () =>
            command(
                'import',
                {
                    branch: 'A',
                    supplierCode: 'S',
                    items: [{ code: 'SP', qty: 1, price: 50000, hasImei: true, imeis: ['N-PERM'] }],
                    paid: 0,
                    paymentMethod: 'cash',
                    time: '2026-11-20T09:30'
                },
                app.revision(),
                crypto.randomUUID(),
                staff
            ),
        { status: 403 }
    );

    const future = new Date(Date.now() + 3 * 60 * 60 * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    const futureValue = `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(future.getDate())}T${pad(future.getHours())}:${pad(future.getMinutes())}`;
    assert.throws(() => sell({ time: futureValue }), /không được ở tương lai/);
    assert.throws(() => sell({ time: '2026-11-20' }), /không hợp lệ/);
    assert.throws(() => sell({ time: '2026-02-31T10:00' }), /không tồn tại/);
    assert.throws(() => sell({ time: '1999-01-01T00:00' }), /quá cũ/);
    assert.equal(db.getAllData().invoices.length, 0);
});

test('generic edit cannot forge financial records or bypass table permissions', () => {
    const data = app.project(db.getAllData(), admin);
    data.invoices = [{ id: 'bad', items: 'not-json' }];
    assert.throws(
        () => command('edit', data),
        (e) => e.status === 403
    );
    assert.equal(db.getAllData().invoices.length, 0);
    const warehouse = {
        ...admin,
        id: 'W',
        role: 'warehouse',
        branch: 'A',
        branches: ['A'],
        permissions: { products: true },
        status: 'active',
        username: 'warehouse',
        code: 'W'
    };
    const withWarehouse = db.getAllData();
    withWarehouse.users.push(warehouse);
    db.saveAllData(withWarehouse);
    assert.throws(() => sell.call(null, { branch: 'B' }));
    assert.throws(
        () =>
            command(
                'sale',
                { branch: 'A', items: [] },
                app.revision(),
                crypto.randomUUID(),
                warehouse
            ),
        (e) => e.status === 403
    );
});
test('catalog edits preserve passwords and reject duplicate codes', () => {
    const input = app.project(db.getAllData(), admin);
    input.users[0].name = 'New name';
    command('edit', input);
    assert.match(db.getAllData().users[0].password, /^scrypt\$/);
    const dup = app.project(db.getAllData(), admin);
    dup.products.push({ ...dup.products[0], id: 'OTHER' });
    assert.throws(() => command('edit', dup));
});
test('product sync respects branch scope and uses the edited branch row as source', () => {
    const data = db.getAllData();
    data.products.push({
        ...data.products[0],
        id: 'SP-B',
        branch: 'B',
        name: 'B original',
        stock: 0,
        imeis: []
    });
    const worker = {
        ...admin,
        id: 'WORKER',
        code: 'WORKER',
        username: 'worker',
        role: 'warehouse',
        branch: 'A',
        branches: ['A'],
        permissions: { products: true }
    };
    data.users.push(worker);
    db.saveAllData(data);

    const priceOnly = app.project(db.getAllData(), worker);
    priceOnly.products[0].price = 120000;
    assert.throws(() => command('edit', priceOnly, app.revision(), crypto.randomUUID(), worker), {
        status: 403
    });
    const authorized = db.getAllData();
    authorized.users.find((u) => u.id === worker.id).permissions.posPrice = true;
    db.saveAllData(authorized);
    command('edit', priceOnly, app.revision(), crypto.randomUUID(), worker);
    assert.equal(db.getAllData().products.find((p) => p.id === 'SP-B').price, 100000);

    const shared = app.project(db.getAllData(), worker);
    shared.products[0].name = 'A changed';
    assert.throws(
        () => command('edit', shared, app.revision(), crypto.randomUUID(), worker),
        (error) => error.status === 403
    );
    assert.equal(db.getAllData().products.find((p) => p.id === 'SP').name, 'Product');

    const fromB = app.project(db.getAllData(), admin);
    fromB.products.reverse().find((p) => p.branch === 'B').name = 'From B';
    command('edit', fromB);
    assert.deepEqual(
        db
            .getAllData()
            .products.map((p) => p.name)
            .sort(),
        ['From B', 'From B']
    );
});
test('customer edits do not trigger product sync or product permission checks', () => {
    const data = db.getAllData();
    const cashier = {
        ...admin,
        id: 'CASHIER',
        code: 'CASHIER',
        username: 'cashier',
        role: 'cashier',
        branch: 'A',
        branches: ['A'],
        permissions: { customers: true }
    };
    data.users.push(cashier);
    db.saveAllData(data);
    const input = app.project(db.getAllData(), cashier);
    input.customers[0].name = 'Changed customer';
    command('edit', input, app.revision(), crypto.randomUUID(), cashier);
    assert.equal(db.getAllData().customers[0].name, 'Changed customer');
    assert.equal(db.getAllData().products.length, 1);
});
test('product IMEI mode cannot propagate to another branch with stock', () => {
    const data = db.getAllData();
    Object.assign(data.products[0], { stock: 0, imeis: [] });
    data.products.push({
        ...data.products[0],
        id: 'SP-B',
        branch: 'B',
        stock: 1,
        imeis: ['B1']
    });
    db.saveAllData(data);
    const input = app.project(db.getAllData(), admin);
    input.products.find((p) => p.branch === 'A').hasImei = false;
    assert.throws(() => command('edit', input), /IMEI/);
    assert.equal(db.getAllData().products.find((p) => p.branch === 'B').hasImei, true);
});
test('generated cross-branch product IDs cannot exceed 160 characters', () => {
    const input = app.project(db.getAllData(), admin);
    input.products.push({
        ...input.products[0],
        id: 'LONG',
        code: 'X'.repeat(159),
        stock: 0,
        imeis: []
    });
    assert.throws(() => command('edit', input), /quá dài/);
    assert.equal(db.getAllData().products.length, 1);
});
test('HTTP routes deny unauthenticated reads/writes and database downloads', async () => {
    for (const url of ['/api/data', '/api/status'])
        assert.equal((await request('GET', url)).status, 401);
    assert.equal((await request('POST', '/api/reset', {})).status, 401);
    for (const url of [
        '/minikiot.db',
        '/minikiot.db-wal',
        '/db.js',
        '/data.js.map',
        '/CODE_REVIEW.md'
    ])
        assert.equal((await request('GET', url)).status, 404);
    const script = await request('GET', '/data.js');
    assert.equal(script.status, 200);
    assert.ok(!script.body.toString().includes("password: '123'"));
});
test('login session hides credentials, enforces origin and invalidates after password change', async () => {
    const login = await request('POST', '/api/login', {
        username: 'admin',
        password: 'Test-password-123'
    });
    assert.equal(login.status, 200);
    assert.ok(!('password' in login.json.user));
    assert.ok(login.json.data.users.every((u) => !('password' in u)));
    const cookie = login.headers['set-cookie'].split(';')[0];
    assert.equal((await request('GET', '/api/data', undefined, cookie)).status, 200);
    assert.equal((await request('POST', '/api/command', {}, cookie)).status, 403);
    assert.equal(
        (
            await request('POST', '/api/command', {}, cookie, {
                origin: 'https://evil.example',
                'x-minikiot-csrf': login.json.csrfToken
            })
        ).status,
        403
    );
    assert.equal(
        (
            await request(
                'POST',
                '/api/password',
                { current: 'Test-password-123', next: 'Changed-password-456' },
                cookie,
                { 'x-minikiot-csrf': login.json.csrfToken }
            )
        ).status,
        200
    );
    assert.equal((await request('GET', '/api/data', undefined, cookie)).status, 401);
});

test('session survives a server restart because it is persisted to SQLite', async () => {
    const login = await request('POST', '/api/login', {
        username: 'admin',
        password: 'Test-password-123',
        remember: true
    });
    assert.equal(login.status, 200);
    const cookie = login.headers['set-cookie'].split(';')[0];
    const token = cookie.slice('minikiot_session='.length);
    assert.ok(token, 'cookie phải chứa token phiên');

    // Phiên đã được lưu vào SQLite ngay khi đăng nhập.
    const stored = db.readSession(token);
    assert.ok(stored, 'phiên phải được ghi xuống bảng sessions');
    assert.equal(stored.userId, admin.id);
    assert.equal(stored.csrfToken, login.json.csrfToken);
    assert.ok(stored.expires > Date.now(), 'phiên remember phải có thời hạn trong tương lai');

    // Mô phỏng "restart": xoá cache RAM toàn cục của server, chỉ còn dữ liệu SQLite.
    require('../server').__resetSessionCacheForTest();
    const again = await request('GET', '/api/data', undefined, cookie);
    assert.equal(again.status, 200, 'sau restart, phiên vẫn được khôi phục từ SQLite');
    assert.equal(again.json.user.username, 'admin');

    // Đăng xuất xoá phiên khỏi SQLite; token cũ không còn hợp lệ.
    const logout = await request('POST', '/api/logout', {}, cookie, {
        'x-nkiot-csrf': login.json.csrfToken
    });
    assert.equal(logout.status, 200);
    assert.equal(db.readSession(token), null);
    require('../server').__resetSessionCacheForTest();
    assert.equal((await request('GET', '/api/data', undefined, cookie)).status, 401);
});

test('branch permissions and revoked sessions are enforced by the server', async () => {
    const data = db.getAllData();
    const cashier = {
        ...admin,
        id: 'LIMITED',
        code: 'LIMITED',
        username: 'limited',
        role: 'cashier',
        branch: 'A',
        branches: ['A'],
        permissions: { pos: true, invoices: true }
    };
    data.users.push(cashier);
    data.products.push({ ...data.products[0], id: 'BSP', branch: 'B', imeis: ['B1', 'B2', 'B3'] });
    db.saveAllData(data);
    const projected = app.project(data, cashier);
    assert.equal(projected.products.length, 1);
    assert.equal(projected.users.length, 0);
    assert.throws(
        () =>
            command(
                'sale',
                {
                    branch: 'B',
                    items: [{ code: 'SP', qty: 1 }],
                    given: 100000,
                    paymentMethod: 'cash'
                },
                app.revision(),
                crypto.randomUUID(),
                cashier
            ),
        (e) => e.status === 403
    );
    const login = await request('POST', '/api/login', {
        username: 'limited',
        password: 'Test-password-123'
    });
    const cookie = login.headers['set-cookie'].split(';')[0];
    db.getDb().prepare("UPDATE users SET status='locked' WHERE id='LIMITED'").run();
    assert.equal((await request('GET', '/api/data', undefined, cookie)).status, 401);
});

test('staff managers cannot grant privileges or modify administrators', () => {
    const data = db.getAllData();
    const manager = {
        ...admin,
        id: 'M',
        code: 'M',
        username: 'manager',
        role: 'manager',
        branch: 'A',
        branches: ['A'],
        permissions: { users: true }
    };
    data.users.push(manager);
    db.saveAllData(data);
    const elevated = app.project(db.getAllData(), manager);
    elevated.users.find((u) => u.id === 'M').permissions.cashbook = true;
    assert.throws(
        () => command('edit', elevated, app.revision(), crypto.randomUUID(), manager),
        (e) => e.status === 403
    );
    const editAdmin = app.project(db.getAllData(), manager);
    editAdmin.users.find((u) => u.id === 'ADMIN').name = 'Changed';
    assert.throws(
        () => command('edit', editAdmin, app.revision(), crypto.randomUUID(), manager),
        (e) => e.status === 403
    );
    const noAdmin = app.project(db.getAllData(), admin);
    noAdmin.users[0].role = 'manager';
    assert.throws(() => command('edit', noAdmin));
    assert.equal(db.getAllData().users[0].role, 'admin');
});

test('in-transit serials cannot be recreated through import or catalog edits', () => {
    command('transfer', { fromBranch: 'A', toBranch: 'B', items: [{ code: 'SP', qty: 1 }] });
    assert.throws(() =>
        command('import', {
            branch: 'A',
            supplierCode: 'S',
            items: [{ code: 'SP', qty: 1, price: 50000, hasImei: true, imeis: ['I1'] }],
            paid: 50000,
            paymentMethod: 'cash'
        })
    );
    const edit = app.project(db.getAllData(), admin);
    edit.products[0].stock++;
    edit.products[0].imeis.push('I1');
    assert.throws(() => command('edit', edit));
    assert.equal(db.getAllData().products[0].stock, 2);
});

test('malformed legacy JSON stays intact and blocks mutations without crashing reads', () => {
    sell();
    db.getDb().prepare("UPDATE invoices SET items='bad-json'").run();
    assert.doesNotThrow(() => db.getAllData());
    assert.throws(
        () => sell(),
        (e) => e.status === 422
    );
    assert.equal(db.getDb().prepare('SELECT items FROM invoices').get().items, 'bad-json');
    db.getDb().prepare("UPDATE invoices SET items='[]'").run();
    db.getDb().prepare("UPDATE customers SET extra='bad-json'").run();
    assert.throws(
        () => sell(),
        (e) => e.status === 422
    );
    assert.equal(db.getDb().prepare('SELECT extra FROM customers').get().extra, 'bad-json');
});

test('backup captures WAL commits, is restorable, and refuses to overwrite files', () => {
    sell();
    const { backupDatabase } = require('../backup');
    const destination = path.join(dir, 'snapshot.db');
    backupDatabase(process.env.MINIKIOT_DB_PATH, destination);
    const restored = new (require('node:sqlite').DatabaseSync)(destination, { readOnly: true });
    try {
        assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
        assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM invoices').get().n, 1);
        assert.equal(restored.prepare('SELECT stock FROM products').get().stock, 2);
    } finally {
        restored.close();
    }
    assert.throws(() => backupDatabase(process.env.MINIKIOT_DB_PATH, destination));
});

test('backup CLI uses the same NKIOT_DB_PATH precedence as the server', () => {
    const destination = path.join(dir, 'cli-snapshot.db');
    const result = require('node:child_process').spawnSync(
        process.execPath,
        ['backup.js', destination],
        {
            cwd: path.join(__dirname, '..'),
            env: {
                ...process.env,
                NKIOT_DB_PATH: process.env.MINIKIOT_DB_PATH,
                MINIKIOT_DB_PATH: path.join(dir, 'missing.db')
            },
            encoding: 'utf8'
        }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(require('../backup').validateBackup(destination), true);
});

test('backup rotation validates every retained snapshot', () => {
    const { rotateBackups, validateBackup } = require('../backup');
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'minikiot-rotation-'));
    const first = rotateBackups(process.env.MINIKIOT_DB_PATH, directory, 1);
    assert.equal(validateBackup(first), true);
    const second = rotateBackups(process.env.MINIKIOT_DB_PATH, directory, 1);
    assert.equal(validateBackup(second), true);
    assert.equal(fs.readdirSync(directory).filter((name) => name.endsWith('.db')).length, 1);
});
test('status migration, createdAt and idempotency retention are applied', () => {
    db.getDb().exec("UPDATE products SET status='inactive' WHERE id='SP'");
    db.initDb();
    assert.equal(db.getAllData().products[0].status, 'archived');
    db.getDb().exec("UPDATE products SET status='active' WHERE id='SP'");
    const requestId = crypto.randomUUID();
    const { result } = command(
        'sale',
        { branch: 'A', items: [{ code: 'SP', qty: 1 }], given: 100000, paymentMethod: 'cash' },
        app.revision(),
        requestId
    );
    assert.match(result.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.match(result.time, /^\d\d\/\d\d\/\d{4} \d\d:\d\d$/);
    const database = db.getDb();
    database
        .prepare(
            'INSERT INTO processed_requests (id,userId,digest,result,createdAt) VALUES (?,?,?,?,?)'
        )
        .run('OLD', admin.id, 'digest', '{}', '2000-01-01T00:00:00.000Z');
    sell();
    assert.equal(
        database.prepare("SELECT 1 FROM processed_requests WHERE id='OLD'").get(),
        undefined
    );
    // Expired cached result: the audit row still blocks a second execution of the same request.
    database.prepare('DELETE FROM processed_requests WHERE id=?').run(requestId);
    assert.throws(
        () =>
            command(
                'sale',
                {
                    branch: 'A',
                    items: [{ code: 'SP', qty: 1 }],
                    given: 100000,
                    paymentMethod: 'cash'
                },
                app.revision(),
                requestId
            ),
        { status: 409 }
    );
    assert.equal(db.getAllData().invoices.length, 2);
});
test('deterministic fuzz keeps stock, serials and failed commands consistent', () => {
    let seed = 0x5eed;
    const random = (n) => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed % n;
    };
    const dump = () => JSON.stringify(db.getAllData());
    for (let step = 0; step < 150; step++) {
        const data = db.getAllData(),
            p = data.products[0],
            invoices = data.invoices.filter((i) => i.status !== 'cancelled'),
            before = dump();
        try {
            const kind = random(3);
            if (kind === 0)
                sell({
                    items: [{ code: 'SP', qty: 1 + random(3) }],
                    given: random(2) ? 1000000 : random(100000)
                });
            else if (kind === 1 && invoices.length)
                command('return', {
                    invoiceId: invoices[random(invoices.length)].id,
                    items: [{ code: 'SP', qty: 1 + random(2) }]
                });
            else
                command('import', {
                    branch: 'A',
                    supplierCode: 'S',
                    paymentMethod: 'cash',
                    paid: 0,
                    items: [
                        {
                            code: 'SP',
                            qty: 1,
                            price: 50000,
                            imeis: [random(4) ? `F${step}` : p.imeis[0] || `F${step}`]
                        }
                    ]
                });
        } catch (error) {
            assert.ok(error.status >= 400 && error.status < 500, error.stack);
            assert.equal(dump(), before, `step ${step} changed data after ${error.message}`);
        }
        const after = db.getAllData().products[0];
        assert.ok(after.stock >= 0);
        assert.equal(after.imeis.length, after.stock);
        assert.equal(new Set(after.imeis).size, after.imeis.length);
    }
});
test('IMEI discount rounding is cumulative per line even before a second product is returned', () => {
    const data = db.getAllData();
    data.products.push({
        ...data.products[0],
        id: 'B2',
        code: 'B2',
        hasImei: false,
        imeis: [],
        stock: 1
    });
    db.saveAllData(data);
    const inv = sell({
        items: [
            { code: 'SP', qty: 3 },
            { code: 'B2', qty: 1 }
        ],
        discount: 2,
        given: 400000
    });
    const amounts = ['I2', 'I3', 'I1'].map(
        (serial) =>
            command('return', {
                invoiceId: inv.id,
                items: [{ code: 'SP', qty: 1, imeis: [serial] }]
            }).result.totalRefund
    );
    assert.deepEqual(amounts, [100000, 99999, 100000]);
    const rest = command('cancel', { invoiceId: inv.id }).result;
    assert.equal(rest.totalRefund, 99999);
    assert.equal(db.getAllData().invoices[0].paid, 0);
});
test('discount rounding remains exact across partial returns of a large invoice', () => {
    const data = db.getAllData();
    data.products[0].price = 1000000000000001;
    db.saveAllData(data);
    const inv = sell({
        items: [{ code: 'SP', qty: 3 }],
        discount: 1000000000000000,
        given: 3000000000000003
    });
    for (let i = 0; i < 3; i++)
        command('return', {
            invoiceId: inv.id,
            items: [{ code: 'SP', qty: 1, imeis: [`I${i + 1}`] }]
        });
    const refunds = db.getAllData().returns.reduce((s, r) => s + r.totalRefund, 0);
    assert.equal(refunds, inv.total);
    assert.equal(db.getAllData().invoices[0].paid, 0);
});

test('JSON arrays and null are rejected as malformed API bodies', async () => {
    assert.equal((await request('POST', '/api/login', null)).status, 400);
    assert.equal((await request('POST', '/api/login', [])).status, 400);
});

test('read snapshot is frozen, shared, and refreshed after any write', () => {
    const first = db.readSnapshot();
    assert.equal(db.readSnapshot(), first);
    assert.ok(Object.isFrozen(first.products[0]));
    assert.throws(() => {
        first.products[0].stock = 99;
    }, TypeError);
    assert.equal(Object.isFrozen(db.getAllData().products[0]), false);
    db.getDb().prepare("UPDATE products SET minStock=7 WHERE id='SP'").run();
    assert.equal(db.readSnapshot().products[0].minStock, 7);
    sell();
    assert.equal(db.readSnapshot().products[0].stock, 2);
    assert.equal(db.readSnapshot().invoices.length, 1);
    const projected = app.project(db.readSnapshot(), admin);
    assert.equal(projected.users[0].password, undefined);
    assert.ok(db.readSnapshot().users[0].password);
});

test('static assets support gzip and ETag revalidation', async () => {
    const zlib = require('node:zlib');
    const plain = await request('GET', '/app.js');
    assert.equal(plain.status, 200);
    assert.equal(plain.headers['Content-Encoding'], undefined);
    const etag = plain.headers.ETag;
    assert.match(etag, /^"[\w-]+"$/);
    const zipped = await request('GET', '/app.js', undefined, undefined, {
        'accept-encoding': 'gzip, br'
    });
    assert.equal(zipped.headers['Content-Encoding'], 'gzip');
    assert.equal(zlib.gunzipSync(zipped.body).toString(), plain.body.toString());
    assert.ok(zipped.body.length < plain.body.length / 3);
    const revalidated = await request('GET', '/app.js', undefined, undefined, {
        'if-none-match': etag
    });
    assert.equal(revalidated.status, 304);
    assert.equal(revalidated.body, undefined);
});
test('local CSS and fonts are served with correct MIME types', async () => {
    for (const [url, type] of [
        ['/assets/tailwind.css', 'text/css'],
        ['/assets/inter.css', 'text/css'],
        ['/assets/inter-vietnamese-wght-normal.woff2', 'font/woff2'],
        ['/assets/inter-latin-ext-wght-normal.woff2', 'font/woff2'],
        ['/assets/inter-latin-wght-normal.woff2', 'font/woff2']
    ]) {
        const response = await request('GET', url);
        assert.equal(response.status, 200);
        assert.ok(response.headers['Content-Type'].startsWith(type));
        assert.ok(response.body.length > 100);
    }
    const html = (await request('GET', '/')).body.toString();
    assert.ok(!html.includes('cdn.tailwindcss.com'));
    assert.ok(!html.includes('fonts.googleapis.com'));
});
test('diff-based save stores exactly what a full rewrite stores', () => {
    const d = db.getDb();
    const dump = () =>
        Object.fromEntries(
            db.ENTITY_TABLES.map((t) => [t, d.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()])
        );
    // Same input saved both ways, each from the same starting state (rolled back in between).
    const saveBoth = (data) => {
        const out = [];
        for (const fullRewrite of [false, true]) {
            d.exec('BEGIN IMMEDIATE');
            try {
                db.saveAllData(structuredClone(data), true, { fullRewrite });
                out.push({ rows: dump(), read: db.getAllData() });
            } finally {
                d.exec('ROLLBACK');
            }
        }
        return out;
    };
    let seed = 7;
    const rand = (n) => (((seed = (seed * 1103515245 + 12345) % 2147483648) % n) + n) % n;
    const base = db.getAllData();
    for (let i = 0; i < 40; i++)
        base.invoices.push({
            id: `I${i}`,
            code: `HD${i}`,
            total: i * 1000,
            items: [],
            branch: 'A'
        });
    for (let i = 0; i < 20; i++)
        base.products.push({ id: `P${i}`, code: `P${i}`, name: `P${i}`, stock: i, branch: 'A' });
    db.saveAllData(base);
    const mutations = [
        (rows) => rows.unshift({ id: `NEW${rand(1e9)}`, code: 'N', total: 5, items: [] }),
        (rows) => rows.push({ id: `NEW${rand(1e9)}`, code: 'N', stock: 2 }),
        (rows) => rows.length && rows.splice(rand(rows.length), 1),
        (rows) => rows.length && Object.assign(rows[rand(rows.length)], { note: `x${rand(99)}` }),
        (rows) => rows.length && (rows[rand(rows.length)].code = `C${rand(99)}`),
        (rows) => rows.length > 2 && rows.splice(1, 0, { id: `MID${rand(1e9)}`, code: 'M' }),
        (rows) => rows.reverse(),
        (rows) => rows.length && rows.push({ ...rows[0] }) // duplicate id: both paths must fail
    ];
    for (let round = 0; round < 60; round++) {
        const data = db.getAllData();
        for (let k = 0; k < 3; k++) {
            const table = rand(2) ? 'invoices' : 'products';
            mutations[rand(mutations.length)](data[table]);
        }
        const dup = ['invoices', 'products'].some(
            (t) => new Set(data[t].map((r) => r.id)).size !== data[t].length
        );
        if (dup) {
            for (const fullRewrite of [false, true])
                assert.throws(() => db.saveAllData(structuredClone(data), false, { fullRewrite }));
            continue;
        }
        const [diff, full] = saveBoth(data);
        assert.deepEqual(diff.rows, full.rows, `round ${round}`);
        assert.deepEqual(diff.read, full.read, `round ${round}`);
        assert.deepEqual(
            diff.read.invoices.map((r) => r.id),
            data.invoices.map((r) => r.id)
        );
        db.saveAllData(data); // carry state forward so later rounds start from varied rowids
    }
    // Saving unchanged data must not touch any entity row.
    const before = d.prepare('SELECT total_changes() AS n').get().n;
    d.exec('BEGIN IMMEDIATE');
    try {
        const settingsRows = Object.keys(db.getAllData().settings).length;
        db.saveAllData(db.getAllData(), true);
        const written = d.prepare('SELECT total_changes() AS n').get().n - before;
        assert.equal(written, settingsRows * 2 + 1); // settings delete+insert, recentActivities
    } finally {
        d.exec('ROLLBACK');
    }
});
test('readForWrite returns a mutable copy of current data inside a transaction', () => {
    assert.throws(() => db.readForWrite(), /transaction/);
    const snap = db.readSnapshot();
    const d = db.getDb();
    d.exec('BEGIN IMMEDIATE');
    try {
        const copy = db.readForWrite();
        assert.deepEqual(copy, db.getAllData());
        assert.notEqual(copy, snap);
        copy.products[0].stock = 99;
        assert.equal(snap.products[0].stock, 3);
    } finally {
        d.exec('ROLLBACK');
    }
    // A write the snapshot has not seen must not be served from it.
    d.prepare("UPDATE products SET stock=8 WHERE id='SP'").run();
    d.exec('BEGIN IMMEDIATE');
    try {
        assert.equal(db.readForWrite().products[0].stock, 8);
    } finally {
        d.exec('ROLLBACK');
    }
});
test('JSON API responses are gzipped only when the client accepts it', async () => {
    const zlib = require('node:zlib');
    const login = await request('POST', '/api/login', {
        username: 'admin',
        password: 'Test-password-123'
    });
    const cookie = login.headers['set-cookie'].split(';')[0];
    const plain = await request('GET', '/api/data', undefined, cookie);
    assert.equal(plain.headers['Content-Encoding'], undefined);
    assert.equal(plain.headers.Vary, 'Accept-Encoding');
    const zipped = await request('GET', '/api/data', undefined, cookie, {
        'accept-encoding': 'gzip, deflate'
    });
    assert.equal(zipped.headers['Content-Encoding'], 'gzip');
    assert.equal(zipped.headers['Content-Length'], zipped.body.length);
    assert.deepEqual(JSON.parse(zlib.gunzipSync(zipped.body)), plain.json);
    const small = await request('GET', '/api/nope', undefined, cookie, {
        'accept-encoding': 'gzip'
    });
    assert.equal(small.status, 404);
    assert.equal(small.headers['Content-Encoding'], undefined);
});
test('view deltas rebuild the exact next view through the browser merge', () => {
    const vm = require('node:vm');
    const ctx = { FALLBACK_BRANCH: 'A', crypto: globalThis.crypto };
    vm.runInNewContext(
        fs.readFileSync(path.join(__dirname, '..', 'client-store.js'), 'utf8') +
            ';this.applyDelta = applyDelta;',
        Object.assign(ctx, { window: { addEventListener() {} } })
    );
    let seed = 11;
    const rand = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const row = (i) => ({ id: 'R' + i, v: rand(5) });
    let n = 0;
    for (let round = 0; round < 300; round++) {
        const prev = {
            settings: { a: rand(2) },
            t: Array.from({ length: rand(30) }, () => row(n++))
        };
        const next = { settings: { a: rand(2) }, t: prev.t.map((r) => ({ ...r })) };
        for (let k = rand(4); k >= 0; k--) {
            const op = rand(6),
                t = next.t;
            if (op === 0) t.unshift(row(n++));
            else if (op === 1) t.push(row(n++));
            else if (op === 2 && t.length) t.splice(rand(t.length), 1);
            else if (op === 3 && t.length) t[rand(t.length)].v = 9;
            else if (op === 4 && t.length > 1) t.splice(1, 0, row(n++));
            else if (op === 5) t.reverse();
        }
        const delta = app.diffViews(prev, next);
        const merged = ctx.applyDelta(prev, JSON.parse(JSON.stringify(delta)));
        assert.equal(JSON.stringify(merged), JSON.stringify(next), `round ${round}`);
    }
    assert.deepEqual(app.diffViews({ t: [{ id: 'X' }] }, { t: [{ id: 'X' }] }), {});
    assert.equal(app.diffViews({ a: 1 }, { b: 1 }), null);
    assert.throws(() => ctx.applyDelta({ t: [] }, { t: { remove: ['X'], length: 1 } }));
});
test('command response is a delta only when the client base matches the server revision', async () => {
    const login = await request('POST', '/api/login', {
        username: 'admin',
        password: 'Test-password-123'
    });
    const cookie = login.headers['set-cookie'].split(';')[0];
    const sale = (base, rev = app.revision()) =>
        request(
            'POST',
            '/api/command',
            {
                type: 'sale',
                requestId: crypto.randomUUID(),
                revision: rev,
                payload: {
                    branch: 'A',
                    items: [{ code: 'SP', qty: 1 }],
                    given: 100000,
                    paymentMethod: 'cash'
                }
            },
            cookie,
            {
                'x-minikiot-csrf': login.json.csrfToken,
                ...(base === undefined ? {} : { 'x-minikiot-base': String(base) })
            }
        );
    const rev = app.revision();
    const before = (await request('GET', '/api/data', undefined, cookie)).json.data;
    const withDelta = await sale(rev);
    assert.equal(withDelta.status, 200);
    assert.equal(withDelta.json.data, undefined);
    assert.equal(withDelta.json.base, rev);
    assert.equal(withDelta.json.revision, rev + 1);
    assert.equal(withDelta.json.delta.invoices.prepend.length, 1);
    assert.equal(withDelta.json.delta.products.update[0].stock, before.products[0].stock - 1);
    assert.ok(withDelta.json.result.code);
    const legacy = await sale(undefined);
    assert.ok(legacy.json.data && !legacy.json.delta);
    const stale = await sale(rev);
    assert.ok(stale.json.data && !stale.json.delta);
});

test('multi-method sale splits payments across transfer, cash and card and books remaining debt', () => {
    const data = db.getAllData();
    const cust = data.customers.find((c) => c.code !== 'KL');
    const initialDebt = cust.debt || 0;
    const prod = data.products.find((p) => (p.branch || 'A') === 'A' && p.stock >= 1);
    const oldPrice = prod.price;
    prod.price = 10000000;
    db.saveAllData(data);

    // 1. Retail customer underpayment with multi-payment is rejected
    assert.throws(
        () =>
            command('sale', {
                branch: 'A',
                items: [{ code: prod.code, qty: 1 }],
                payments: [
                    { method: 'transfer', amount: 2000000 },
                    { method: 'cash', amount: 2000000 },
                    { method: 'card', amount: 2000000 }
                ]
            }),
        /Khách lẻ chưa trả đủ tiền/
    );

    // 2. Exact user scenario: 10M total, 2M transfer, 2M cash, 2M card, 4M debt
    const invoice = command('sale', {
        branch: 'A',
        items: [{ code: prod.code, qty: 1 }],
        customerId: cust.id,
        payments: [
            { method: 'transfer', amount: 2000000 },
            { method: 'cash', amount: 2000000 },
            { method: 'card', amount: 2000000 }
        ]
    }).result;

    assert.equal(invoice.total, 10000000);
    assert.equal(invoice.paid, 6000000);
    assert.equal(invoice.redPaid, true);
    assert.equal(invoice.paymentMethod, 'multi');
    assert.equal(invoice.payments.length, 3);
    assert.deepEqual(
        invoice.payments.map((p) => ({ method: p.method, amount: p.amount })),
        [
            { method: 'transfer', amount: 2000000 },
            { method: 'card', amount: 2000000 },
            { method: 'cash', amount: 2000000 }
        ]
    );

    // Check customer debt increased by 4M
    const updatedCust = db.getAllData().customers.find((c) => c.id === cust.id);
    assert.equal(updatedCust.debt, initialDebt + 4000000);

    // Check cashbook vouchers: 3 vouchers created for this invoice
    const vouchers = db.getAllData().cashbook.filter((c) => c.invoiceId === invoice.id);
    assert.equal(vouchers.length, 3);
    const voucherMethods = vouchers.map((v) => ({ method: v.method, amount: v.amount }));
    assert.ok(voucherMethods.some((v) => v.method === 'Chuyển khoản' && v.amount === 2000000));
    assert.ok(voucherMethods.some((v) => v.method === 'Thẻ' && v.amount === 2000000));
    assert.ok(voucherMethods.some((v) => v.method === 'Tiền mặt' && v.amount === 2000000));

    // Cancel invoice safely reverts stock, customer debt, and refunds
    const cancelled = command('cancel', { invoiceId: invoice.id }).result;
    assert.equal(cancelled.totalRefund, 6000000);
    assert.equal(cancelled.debtReduction, 4000000);

    const revertedCust = db.getAllData().customers.find((c) => c.id === cust.id);
    assert.equal(revertedCust.debt, initialDebt);

    // Restore product price
    const resetData = db.getAllData();
    resetData.products.find((p) => p.code === prod.code).price = oldPrice;
    db.saveAllData(resetData);
});

test('all user operations record activity logs in recentActivities across commands and catalog edits', () => {
    // 1. Cash entry records activity
    command('cash', {
        type: 'thu',
        category: 'Thu tiền dịch vụ',
        amount: 250000,
        person: 'Khách hàng VIP',
        branch: 'A',
        method: 'cash'
    });
    let d = db.getAllData();
    assert.ok(d.recentActivities && d.recentActivities.length > 0);
    const cashAct = d.recentActivities[0];
    assert.equal(cashAct.type, 'cash_in');
    assert.equal(cashAct.val, '250000');
    assert.ok(cashAct.action.includes('Lập phiếu thu'));
    assert.equal(cashAct.branch, 'A');

    // 2. Catalog edit records activity
    const newProd = {
        id: 'SP_TEST_AUDIT',
        code: 'SP_TEST_AUDIT',
        name: 'Sản phẩm Test Audit Log',
        category: 'Test',
        costPrice: 100000,
        price: 150000,
        stock: 0,
        minStock: 1,
        unit: 'Chiếc',
        status: 'active',
        barcode: '893000999',
        branch: 'A',
        hasImei: false,
        imeis: []
    };
    const incomingData = {
        ...d,
        products: [newProd, ...d.products]
    };
    command('edit', incomingData);

    d = db.getAllData();
    const editAct = d.recentActivities[0];
    assert.equal(editAct.type, 'edit');
    assert.ok(editAct.action.includes('Thêm hàng hóa'));
    assert.ok(editAct.action.includes('Sản phẩm Test Audit Log'));
    assert.equal(editAct.branch, 'A');

    // Clean up test product
    incomingData.products = d.products.filter((p) => p.id !== 'SP_TEST_AUDIT');
    command('edit', incomingData);
});

test('cancel_import cleans up imeiDetails when reversing imported serials', () => {
    const importRes = command('import', {
        branch: 'A',
        supplierCode: 'S',
        paid: 0,
        paymentMethod: 'cash',
        items: [
            {
                code: 'SP',
                qty: 1,
                price: 50000,
                hasImei: true,
                imeis: ['IMEI_TEST_CLEANUP'],
                imeiDetails: {
                    IMEI_TEST_CLEANUP: { condition: 'like_new', conditionDetail: 'Pin 99%' }
                }
            }
        ]
    });
    let d = db.getAllData();
    let p = d.products.find((prod) => prod.code === 'SP' && prod.branch === 'A');
    assert.ok(p.imeis.includes('IMEI_TEST_CLEANUP'));
    assert.ok(p.imeiDetails && p.imeiDetails['IMEI_TEST_CLEANUP']);

    command('cancel_import', {
        importId: importRes.result.id,
        reason: 'Test cleanup imeiDetails'
    });

    d = db.getAllData();
    p = d.products.find((prod) => prod.code === 'SP' && prod.branch === 'A');
    assert.equal(p.imeis.includes('IMEI_TEST_CLEANUP'), false);
    assert.equal(p.imeiDetails?.['IMEI_TEST_CLEANUP'], undefined);
});

test('media upload accepts valid image magic bytes and rejects forged MIME', async () => {
    const login = await request('POST', '/api/login', {
        username: 'admin',
        password: 'Test-password-123'
    });
    const cookie = login.headers['set-cookie'].split(';')[0];
    const csrf = login.json.csrfToken;

    // Fake PNG with invalid magic bytes
    const fakePng = await request(
        'POST',
        '/api/upload-media',
        {
            data: 'data:image/png;base64,' + Buffer.from('not-a-real-png-image').toString('base64'),
            type: 'image/png'
        },
        cookie,
        { 'x-nkiot-csrf': csrf }
    );
    assert.equal(fakePng.status, 400);
    assert.match(fakePng.json.error, /Nội dung tệp không khớp/);

    // Valid 1x1 PNG header
    const validPngBytes = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52
    ]);
    const validPng = await request(
        'POST',
        '/api/upload-media',
        {
            data: 'data:image/png;base64,' + validPngBytes.toString('base64'),
            type: 'image/png'
        },
        cookie,
        { 'x-nkiot-csrf': csrf }
    );
    assert.equal(validPng.status, 200);
    assert.equal(validPng.json.success, true);
    assert.ok(validPng.json.url.startsWith('/uploads/'));
});

test('unsafe media edits and imports are rejected atomically', () => {
    const before = app.revision();
    const edit = app.project(db.getAllData(), admin);
    edit.products[0].images = ['javascript:alert(1)'];
    assert.throws(() => command('edit', edit), { status: 422 });
    assert.throws(
        () =>
            command('import', {
                branch: 'A',
                supplierCode: 'S',
                paid: 0,
                paymentMethod: 'cash',
                items: [
                    {
                        code: 'SP',
                        qty: 1,
                        price: 50000,
                        hasImei: true,
                        imeis: ['NEW'],
                        imeiDetails: { NEW: { images: ['x" onerror="alert(1)'] } }
                    }
                ]
            }),
        { status: 422 }
    );
    assert.equal(app.revision(), before);
    assert.equal(db.getAllData().products[0].stock, 3);
    assert.equal(db.getAllData().imports.length, 0);
});

function patchTable(table, upsert = [], remove = []) {
    return { tables: { [table]: { upsert, remove } }, settings: {} };
}
test('catalog patch preserves other rows, supports deletion, and replays exactly once', () => {
    const row = { ...db.getAllData().customers[0], name: 'Patched customer' };
    const requestId = crypto.randomUUID(),
        rev = app.revision();
    const payload = patchTable('customers', [row]);
    const before = db.getAllData();
    command('catalogPatch', payload, rev, requestId);
    assert.equal(db.getAllData().customers[0].name, row.name);
    assert.deepEqual(db.getAllData().products, before.products);
    assert.deepEqual(db.getAllData().suppliers, before.suppliers);
    assert.equal(command('catalogPatch', payload, rev, requestId).replayed, true);
    assert.equal(app.revision(), rev + 1);
    command('catalogPatch', patchTable('customers', [], [row.id]));
    assert.equal(db.getAllData().customers.length, 0);
});
test('catalog patch rejects stale revision, history deletion and protected tables atomically', () => {
    const rev = app.revision();
    sell();
    assert.throws(() => command('catalogPatch', patchTable('customers'), rev), { status: 409 });
    assert.throws(() => command('catalogPatch', patchTable('invoices')), { status: 403 });
    assert.throws(() => command('catalogPatch', patchTable('__proto__')), { status: 403 });
    assert.throws(() => command('catalogPatch', patchTable('products', [], ['SP'])), {
        status: 422
    });
    const customer = db.getAllData().customers[0];
    assert.throws(() => command('catalogPatch', patchTable('customers', [customer, customer])), {
        status: 422
    });
    assert.throws(
        () => command('catalogPatch', patchTable('customers', [customer], [customer.id])),
        { status: 422 }
    );
    assert.equal(app.revision(), rev + 1);
    assert.equal(db.getAllData().invoices.length, 1);
});
test('catalog patch enforces branch and table permissions including removals', () => {
    const data = db.getAllData();
    const staff = {
        ...data.users[0],
        id: 'STAFF',
        username: 'staff',
        role: 'custom',
        branch: 'A',
        branches: ['A'],
        permissions: { products: true }
    };
    data.users.push(staff);
    data.products.push({ ...data.products[0], id: 'OTHER', branch: 'B', stock: 0, imeis: [] });
    db.saveAllData(data);
    const run = (payload) =>
        command('catalogPatch', payload, app.revision(), crypto.randomUUID(), staff);
    assert.throws(() => run(patchTable('products', [{ ...data.products[1], price: 42 }])), {
        status: 403
    });
    assert.throws(() => run(patchTable('products', [], ['OTHER'])), { status: 403 });
    assert.throws(
        () => run(patchTable('customers', [{ ...data.customers[0], name: 'Forbidden' }])),
        { status: 403 }
    );
    assert.throws(() => run({ tables: {}, settings: { storeName: 'Forbidden' } }), { status: 403 });
    assert.throws(() => run(patchTable('products', [{ ...data.products[0], price: 42000 }])), {
        status: 403
    });
    const authorized = db.getAllData();
    authorized.users.find((u) => u.id === staff.id).permissions.posPrice = true;
    db.saveAllData(authorized);
    run(patchTable('products', [{ ...data.products[0], price: 42000 }]));
    assert.equal(db.getAllData().products.find((p) => p.id === 'SP').price, 42000);
    assert.equal(db.getAllData().products.find((p) => p.id === 'OTHER').price, 100000);
});
test('password-only catalog patch is hashed and cannot bypass user management restrictions', () => {
    const row = { ...require('../security').publicUser(admin), password: 'Changed-password-123' };
    command('catalogPatch', patchTable('users', [row]));
    assert.ok(
        require('../security').verifyPassword(
            'Changed-password-123',
            db.getAllData().users[0].password
        )
    );
    assert.throws(
        () => command('catalogPatch', patchTable('users', [{ ...row, status: 'locked' }])),
        { status: 422 }
    );
});
test('settings patch changes only supplied keys and cannot persist UI branch selection', () => {
    const before = db.getAllData().settings;
    command('catalogPatch', { tables: {}, settings: { storeName: 'New store' } });
    assert.deepEqual(db.getAllData().settings, { ...before, storeName: 'New store' });
    assert.throws(() => command('catalogPatch', { tables: {}, settings: { branch: 'B' } }), {
        status: 422
    });
});

test('branch-only patch renames linked empty products and user scopes on the server', () => {
    const data = db.getAllData();
    data.products[0].stock = 0;
    data.products[0].imeis = [];
    data.products[0].id = 'SP_A';
    db.saveAllData(data);
    command('catalogPatch', patchTable('branches', [{ ...data.branches[0], name: 'Renamed' }]));
    const next = db.getAllData();
    assert.equal(next.products.find((p) => p.branch === 'Renamed').id, 'SP_Renamed');
    assert.equal(next.users[0].branch, 'Renamed');
    assert.deepEqual(next.users[0].branches, ['Renamed', 'B']);
    assert.equal(next.settings.branch, 'Renamed');
});

function normalizeSaleComparison(value) {
    if (Array.isArray(value)) return value.map(normalizeSaleComparison);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
            key,
            ['time', 'createdAt', 'lastSyncAt', 'sharedAt'].includes(key)
                ? '<time>'
                : key === 'id' && typeof item === 'string' && item.startsWith('act_')
                  ? '<activity>'
                  : normalizeSaleComparison(item)
        ])
    );
}
test('direct sale matches snapshot writer for money, serials, sharing and successive document order', () => {
    const seed = db.getAllData();
    seed.products.push({
        ...seed.products[0],
        id: 'PLAIN',
        code: 'PLAIN',
        hasImei: false,
        imeis: [],
        stock: 10
    });
    seed.shared_products = [
        {
            id: 'SH',
            sourceProductId: 'SP',
            ownerUserId: 'ADMIN',
            ownerBranch: 'A',
            status: 'active',
            name: 'Product',
            price: 100000
        }
    ];
    const run = (mode) => {
        process.env.NKIOT_SALE_WRITE_MODE = mode;
        db.saveAllData(structuredClone(seed));
        db.getDb().exec(
            'DELETE FROM audit_log; DELETE FROM processed_requests; DELETE FROM hub_outbox'
        );
        sell({
            customerId: 'C',
            discount: 12345,
            payments: [
                { method: 'cash', amount: 20000 },
                { method: 'transfer', amount: 30000 }
            ]
        });
        sell({ items: [{ code: 'PLAIN', qty: 2 }], given: 200000 });
        sell({ customerId: 'C', given: 0, items: [{ code: 'SP', qty: 1, imeis: ['I3'] }] });
        return normalizeSaleComparison(db.getAllData());
    };
    const previousMode = process.env.NKIOT_SALE_WRITE_MODE;
    try {
        const legacy = run('snapshot');
        const direct = run('direct');
        assert.deepEqual(direct, legacy);
        assert.equal(direct.invoices.length, 3);
        assert.equal(direct.cashbook.length, 3);
        assert.deepEqual(direct.products[0].imeis, ['I2']);
    } finally {
        if (previousMode === undefined) delete process.env.NKIOT_SALE_WRITE_MODE;
        else process.env.NKIOT_SALE_WRITE_MODE = previousMode;
    }
});
test('direct sale writes neither historical documents nor unrelated tables', () => {
    sell();
    const d = db.getDb();
    d.exec(`CREATE TEMP TRIGGER no_old_invoice_update BEFORE UPDATE ON invoices BEGIN SELECT RAISE(ABORT,'old invoice touched'); END;
        CREATE TEMP TRIGGER no_old_invoice_delete BEFORE DELETE ON invoices BEGIN SELECT RAISE(ABORT,'old invoice deleted'); END;
        CREATE TEMP TRIGGER no_old_cash_update BEFORE UPDATE ON cashbook BEGIN SELECT RAISE(ABORT,'old cash touched'); END;
        CREATE TEMP TRIGGER no_settings_delete BEFORE DELETE ON settings BEGIN SELECT RAISE(ABORT,'settings touched'); END;`);
    try {
        sell();
        assert.equal(db.getAllData().invoices.length, 2);
    } finally {
        for (const name of [
            'no_old_invoice_update',
            'no_old_invoice_delete',
            'no_old_cash_update',
            'no_settings_delete'
        ])
            d.exec(`DROP TRIGGER ${name}`);
    }
});
test('failure after direct SQL writes rolls back stock, documents, audit and outbox', () => {
    const d = db.getDb(),
        before = db.readSnapshot(),
        rev = app.revision();
    const pending = d.prepare('SELECT COUNT(*) AS n FROM hub_outbox').get().n;
    d.exec(
        "CREATE TEMP TRIGGER reject_sale_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'forced audit failure'); END"
    );
    try {
        assert.throws(() => sell(), /forced audit failure/);
        assert.deepEqual(db.getAllData(), before);
        assert.equal(app.revision(), rev);
        assert.equal(d.prepare('SELECT COUNT(*) AS n FROM hub_outbox').get().n, pending);
        assert.equal(d.prepare('SELECT COUNT(*) AS n FROM processed_requests').get().n, 0);
        assert.equal(before.products[0].stock, 3);
    } finally {
        d.exec('DROP TRIGGER reject_sale_audit');
    }
    sell();
    assert.equal(db.getAllData().products[0].stock, 2);
});
test('selective sale draft shares frozen history but isolates mutable inventory', () => {
    sell();
    const snapshot = db.readSnapshot(),
        d = db.getDb();
    d.exec('BEGIN IMMEDIATE');
    try {
        const { base, data } = db.readSaleForWrite({
            branch: 'A',
            items: [{ code: 'SP' }],
            customerId: 'C'
        });
        assert.equal(base, snapshot);
        assert.equal(data.invoices[0], snapshot.invoices[0]);
        assert.notEqual(data.products[0], snapshot.products[0]);
        assert.notEqual(data.customers[0], snapshot.customers[0]);
        data.products[0].imeis.pop();
        assert.equal(snapshot.products[0].imeis.length, 2);
        assert.throws(() => {
            data.invoices[0].total = 0;
        }, TypeError);
    } finally {
        d.exec('ROLLBACK');
    }
});
test('direct sale observes another connection writes rather than reusing a stale snapshot', () => {
    db.readSnapshot();
    const other = new (require('node:sqlite').DatabaseSync)(process.env.MINIKIOT_DB_PATH);
    try {
        other.prepare("UPDATE products SET price=200000 WHERE id='SP'").run();
    } finally {
        other.close();
    }
    const result = sell({ given: 200000 });
    assert.equal(result.total, 200000);
    assert.equal(db.readSnapshot().products[0].stock, 2);
});
test('direct sale falls back safely for a legacy table with extra columns', () => {
    const d = db.getDb();
    d.exec("ALTER TABLE invoices ADD COLUMN legacyMarker TEXT DEFAULT 'kept'");
    try {
        sell();
        sell();
        assert.equal(db.getAllData().invoices.length, 2);
        assert.equal(
            d.prepare("SELECT COUNT(*) AS n FROM invoices WHERE legacyMarker='kept'").get().n,
            2
        );
    } finally {
        d.exec('ALTER TABLE invoices DROP COLUMN legacyMarker');
    }
});

test('invoice list route requires a session and invoice permission', async () => {
    assert.equal((await request('GET', '/api/invoices')).status, 401);
    const login = await request('POST', '/api/login', {
        username: 'admin',
        password: 'Test-password-123'
    });
    const cookie = login.headers['set-cookie'].split(';')[0];
    sell();
    const page = await request('GET', '/api/invoices?branch=A&pageSize=1', undefined, cookie);
    assert.equal(page.status, 200);
    assert.equal(page.json.rows.length, 1);
    assert.equal(page.json.rows[0].items, undefined);
    const data = db.getAllData();
    data.users[0].role = 'custom';
    data.users[0].permissions = { pos: true };
    db.saveAllData(data);
    assert.equal((await request('GET', '/api/invoices?branch=A', undefined, cookie)).status, 403);
});

test('manager cannot reset or move an existing employee from another branch', () => {
    const d = db.getAllData();
    const manager = {
        ...d.users[0],
        id: 'MA',
        code: 'MA',
        username: 'ma',
        role: 'manager',
        branch: 'A',
        branches: ['A'],
        permissions: { users: true }
    };
    const victim = {
        ...manager,
        id: 'VB',
        code: 'VB',
        username: 'vb',
        branch: 'B',
        branches: ['B'],
        permissions: {}
    };
    d.users.push(manager, victim);
    db.saveAllData(d);
    const before = db.getAllData();
    for (const changes of [
        { name: 'Changed' },
        { branch: 'A', branches: ['A'], password: 'Hijacked-password' }
    ]) {
        assert.throws(
            () =>
                command(
                    'catalogPatch',
                    {
                        tables: {
                            users: { upsert: [{ ...victim, password: '', ...changes }], remove: [] }
                        },
                        settings: {}
                    },
                    app.revision(),
                    crypto.randomUUID(),
                    manager
                ),
            { status: 403 }
        );
        assert.deepEqual(db.getAllData(), before);
    }
});

test('partial serial return restores selected device and cancellation restores only remaining serials', () => {
    const inv = sell({ items: [{ code: 'SP', qty: 3 }], given: 300000 });
    const before = db.getAllData();
    for (const imeis of [undefined, ['OTHER'], ['I1', 'I1']]) {
        assert.throws(() =>
            command('return', { invoiceId: inv.id, items: [{ code: 'SP', qty: 1, imeis }] })
        );
        assert.deepEqual(db.getAllData(), before);
    }
    const ret = command('return', {
        invoiceId: inv.id,
        items: [{ code: 'SP', qty: 1, imeis: ['I2'] }]
    }).result;
    assert.deepEqual(ret.items[0].imeis, ['I2']);
    assert.deepEqual(db.getAllData().products[0].imeis, ['I2']);
    assert.throws(() =>
        command('return', { invoiceId: inv.id, items: [{ code: 'SP', qty: 1, imeis: ['I2'] }] })
    );
    const cancelled = command('cancel', { invoiceId: inv.id }).result;
    assert.deepEqual(cancelled.items[0].imeis, ['I1', 'I3']);
    assert.equal(db.getAllData().products[0].stock, 3);
});

test('return restores weighted historic cost and rejects missing historical cost atomically', () => {
    const inv = sell({ items: [{ code: 'SP', qty: 3 }], given: 300000 });
    command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 1, price: 300000, imeis: ['NEW'] }],
        paid: 300000,
        paymentMethod: 'cash'
    });
    command('return', { invoiceId: inv.id, items: [{ code: 'SP', qty: 1, imeis: ['I2'] }] });
    assert.equal(db.getAllData().products[0].costPrice, 175000);
    const d = db.getAllData();
    delete d.invoices[0].items[0].costPrice;
    db.saveAllData(d);
    const before = db.getAllData();
    assert.throws(() => command('cancel', { invoiceId: inv.id }), /giá vốn lịch sử/);
    assert.deepEqual(db.getAllData(), before);
});

test('shared catalog follows sale, return, catalog edits and only publishes in-stock serials', () => {
    const hub = require('../hub-client');
    const d = db.getAllData();
    d.products[0].imeiDetails = { I1: { images: [] }, I2: { images: [] }, I3: { images: [] } };
    db.saveAllData(d);
    command('shareProduct', { productId: 'SP' });
    const inv = sell({ items: [{ code: 'SP', qty: 3 }], given: 300000 });
    assert.deepEqual(hub.localCatalog(db.getAllData())[0].imeis, []);
    command('return', { invoiceId: inv.id, items: [{ code: 'SP', qty: 1, imeis: ['I2'] }] });
    let shared = hub.localCatalog(db.getAllData())[0];
    assert.equal(shared.availability, 'in_stock');
    assert.deepEqual(shared.imeis, ['I2']);
    assert.deepEqual(Object.keys(shared.imeiDetails), ['I2']);
    const p = db.getAllData().products[0];
    command('catalogPatch', {
        tables: { products: { upsert: [{ ...p, price: 250000, status: 'archived' }], remove: [] } },
        settings: {}
    });
    shared = hub.localCatalog(db.getAllData())[0];
    assert.equal(shared.price, 250000);
    assert.equal(shared.availability, 'out_of_stock');
    assert.deepEqual(shared.imeis, []);
});

test('shared availability updates after import, transfer, receive, stocktake and import cancellation', () => {
    const d = db.getAllData();
    Object.assign(d.products[0], { stock: 0, hasImei: false, imeis: [] });
    d.products.push({ ...d.products[0], id: 'BSP', branch: 'B' });
    db.saveAllData(d);
    command('shareProduct', { productId: 'SP' });
    command('shareProduct', { productId: 'BSP' });
    const availability = (id) =>
        db.getAllData().shared_products.find((s) => s.sourceProductId === id).availability;
    const payload = {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 1, price: 50000 }],
        paid: 50000,
        paymentMethod: 'cash'
    };
    const imp = command('import', payload).result;
    assert.equal(availability('SP'), 'in_stock');
    command('cancel_import', { importId: imp.id });
    assert.equal(availability('SP'), 'out_of_stock');
    command('import', payload);
    const transfer = command('transfer', {
        fromBranch: 'A',
        toBranch: 'B',
        items: [{ code: 'SP', qty: 1 }]
    }).result;
    assert.equal(availability('SP'), 'out_of_stock');
    command('receive', { id: transfer.id });
    assert.equal(availability('BSP'), 'in_stock');
    command('stocktake', {
        branch: 'B',
        items: [{ code: 'SP', systemStock: 1, actualStock: 0 }],
        balance: true
    });
    assert.equal(availability('BSP'), 'out_of_stock');
});

for (const type of ['edit', 'catalogPatch']) {
    test(`${type} cannot swap serials or change historical cost, including admin (round 2)`, () => {
        const invoice = sell({ items: [{ code: 'SP', qty: 1, imeis: ['I1'] }] });
        const before = db.getAllData();
        const revision = app.revision();
        const mutate = (fields) => {
            const data = app.project(db.getAllData(), admin);
            const row = { ...data.products[0], ...fields };
            if (type === 'catalogPatch') return command(type, patchTable('products', [row]));
            data.products[0] = row;
            return command(type, data);
        };
        assert.throws(() => mutate({ imeis: ['I1', 'I3'] }), /Thay đổi IMEI tồn kho/);
        assert.throws(() => mutate({ costPrice: 0 }), /giá vốn/);
        assert.deepEqual(db.getAllData(), before, 'failed commands must roll back');
        assert.equal(app.revision(), revision);
        mutate({ imeis: ['I3', 'I2'] }); // ordering alone is not an inventory mutation
        command('return', {
            invoiceId: invoice.id,
            items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
            refundMethod: 'cash'
        });
        assert.equal(db.getAllData().products[0].stock, 3);
        assert.equal(
            sell({ items: [{ code: 'SP', qty: 1, imeis: ['I1'] }] }).items[0].imeis[0],
            'I1'
        );
    });
}

test('existing opening stock serials cannot be replaced without a stock document', () => {
    const product = db.getAllData().products[0];
    assert.throws(
        () =>
            command(
                'catalogPatch',
                patchTable('products', [{ ...product, imeis: ['X', 'I2', 'I3'] }])
            ),
        /Thay đổi IMEI tồn kho/
    );
});

test('catalogPatch allows removing a private IMEI price to fall back to the shared price', () => {
    const product = db.getAllData().products[0];
    product.imeiDetails = { I1: { salePrice: 200000 }, I2: { salePrice: 150000 } };
    db.saveAllData({ ...db.getAllData(), products: [product] });
    const updated = {
        ...db.getAllData().products[0],
        imeiDetails: { I1: {}, I2: { salePrice: 150000 } }
    };
    command('catalogPatch', patchTable('products', [updated]));
    const after = db.getAllData().products[0];
    assert.equal(after.imeiDetails.I1.salePrice, undefined);
    assert.equal(after.imeiDetails.I2.salePrice, 150000);
    const sold = sell({ items: [{ code: 'SP', qty: 1, imeis: ['I1'] }], given: 100000 });
    assert.equal(sold.total, 100000);
    // Không được xóa giá riêng của máy đã bán/không còn tồn.
    const stale = {
        ...db.getAllData().products[0],
        imeiDetails: { I1: {}, I2: { salePrice: 150000 }, GONE: { salePrice: 90000 } }
    };
    assert.throws(() => command('catalogPatch', patchTable('products', [stale])), { status: 409 });
    assert.throws(
        () =>
            command(
                'catalogPatch',
                patchTable('products', [
                    { ...db.getAllData().products[0], imeiDetails: { I2: { salePrice: 0 } } }
                ])
            ),
        { status: 422 }
    );
});

test('IMEI history is branch scoped, records actual catalog changes and ignores replay', () => {
    const product = db.getAllData().products[0];
    const history = (user = admin) => app.imeiPriceHistory(user, product.id, 'I1');
    const initialCount = history().length;
    const payload = patchTable('products', [
        { ...product, imeiDetails: { I1: { salePrice: 170000 } } }
    ]);
    const requestId = crypto.randomUUID();
    const revision = app.revision();
    command('catalogPatch', payload, revision, requestId);
    command('catalogPatch', payload, revision, requestId);
    assert.equal(history().length, initialCount + 1);
    assert.equal(history()[0].oldPrice, product.price);
    assert.equal(history()[0].newPrice, 170000);
    const clerk = { ...admin, role: 'staff', branches: ['B'], permissions: { products: true } };
    assert.throws(() => history(clerk), { status: 404 });
    assert.throws(() => history({ ...clerk, branches: ['A'], permissions: { pos: true } }), {
        status: 403
    });
    const next = { ...db.getAllData().products[0], price: 125000 };
    command('catalogPatch', patchTable('products', [next]));
    assert.equal(history().length, initialCount + 1);
    assert.equal(app.imeiPriceHistory(admin, product.id, 'I2')[0].newPrice, 125000);
    command('catalogPatch', patchTable('products', [{ ...next, imeiDetails: {} }]));
    assert.equal(history()[0].oldPrice, 170000);
    assert.equal(history()[0].newPrice, 125000);
    assert.equal(history()[0].newPrivate, 0);
});

test('catalogPatch updates sale prices of in-stock IMEIs and requires posPrice to do so', () => {
    const product = db.getAllData().products[0];
    product.imeiDetails = {
        I1: { salePrice: 100000 },
        I2: { salePrice: 120000 },
        I3: { salePrice: 150000 }
    };
    db.saveAllData({ ...db.getAllData(), products: [product] });
    const updated = {
        ...db.getAllData().products[0],
        imeiDetails: {
            I1: { salePrice: 200000 },
            I2: { salePrice: 200000 },
            I3: { salePrice: 200000 }
        }
    };
    const data = db.getAllData();
    const clerk = {
        ...admin,
        id: 'CLERK_IMEI_PRICE',
        code: 'CLERK_IMEI_PRICE',
        username: 'clerk_imei_price',
        role: 'custom',
        permissions: { products: true }
    };
    data.users.push(clerk);
    db.saveAllData(data);
    assert.throws(
        () =>
            command(
                'catalogPatch',
                patchTable('products', [updated]),
                app.revision(),
                crypto.randomUUID(),
                clerk
            ),
        { status: 403 }
    );
    assert.equal(db.getAllData().products[0].imeiDetails.I1.salePrice, 100000);

    command('catalogPatch', patchTable('products', [updated]));
    const after = db.getAllData().products[0];
    assert.equal(after.imeiDetails.I1.salePrice, 200000);
    assert.equal(after.imeiDetails.I2.salePrice, 200000);
    assert.equal(after.imeiDetails.I3.salePrice, 200000);
    // Giá vốn/tồn/serial không đổi.
    assert.equal(after.stock, product.stock);
    assert.equal(after.costPrice, product.costPrice);
    assert.deepEqual(after.imeis, product.imeis);
    const sold = sell({ items: [{ code: 'SP', qty: 1, imeis: ['I1'] }], given: 200000 });
    assert.equal(sold.total, 200000);
});

test('import rejects metadata outside its serials and rolls back preceding lines', () => {
    const data = db.getAllData();
    data.products[0].imeiDetails = { I2: { images: ['/uploads/original.jpg'], condition: 'good' } };
    data.products.push({
        ...data.products[0],
        id: 'PLAIN',
        code: 'PLAIN',
        hasImei: false,
        imeis: [],
        imeiDetails: {}
    });
    db.saveAllData(data);
    const before = db.getAllData();
    const revision = app.revision();
    const input = {
        branch: 'A',
        supplierCode: 'S',
        paid: 0,
        paymentMethod: 'cash',
        items: [
            { code: 'PLAIN', qty: 1, price: 50000 },
            {
                code: 'SP',
                qty: 1,
                price: 50000,
                imeis: ['I4'],
                imeiDetails: { I4: { images: ['/uploads/new.jpg'] }, I2: { condition: 'fair' } }
            }
        ]
    };
    assert.throws(() => command('import', input), /chỉ được chứa các máy thuộc dòng nhập/);
    assert.deepEqual(db.getAllData(), before);
    assert.equal(app.revision(), revision);
    assert.throws(
        () =>
            command('import', {
                ...input,
                items: [
                    {
                        code: 'PLAIN',
                        qty: 1,
                        price: 50000,
                        imeiDetails: { I2: { condition: 'fair' } }
                    }
                ]
            }),
        /chỉ được chứa các máy thuộc dòng nhập/
    );
    delete input.items[1].imeiDetails.I2;
    command('import', input);
    const product = db.getAllData().products.find((p) => p.code === 'SP');
    assert.deepEqual(product.imeiDetails.I2, before.products[0].imeiDetails.I2);
    assert.deepEqual(product.imeiDetails.I4.images, ['/uploads/new.jpg']);
    assert.equal(product.stock, 4);
});

test('missing posPrice is denied consistently by sale, edit and catalogPatch', () => {
    const data = db.getAllData();
    const clerk = {
        ...admin,
        id: 'ROUND2',
        username: 'round2',
        role: 'custom',
        permissions: { products: true, pos: true }
    };
    data.users.push(clerk);
    db.saveAllData(data);
    const revision = app.revision();
    const run = (type, payload) =>
        command(type, payload, app.revision(), crypto.randomUUID(), clerk);
    assert.throws(
        () => run('sale', { branch: 'A', items: [{ code: 'SP', qty: 1, salePrice: 1 }], given: 1 }),
        { status: 403 }
    );
    const edited = app.project(db.getAllData(), clerk);
    edited.products[0].price = 1;
    assert.throws(() => run('edit', edited), { status: 403 });
    assert.throws(() => run('catalogPatch', patchTable('products', [edited.products[0]])), {
        status: 403
    });
    assert.equal(app.revision(), revision);
    assert.equal(db.getAllData().products[0].price, 100000);
    assert.equal(db.getAllData().invoices.length, 0);
});

test('catalog price change is forbidden when posPrice is explicitly false (F1)', () => {
    const data = db.getAllData();
    const clerk = {
        id: 'CLERK',
        username: 'clerk',
        role: 'custom',
        branch: 'A',
        branches: ['A'],
        permissions: { products: true, posPrice: false }
    };
    data.users.push(clerk);
    db.saveAllData(data);
    const run = (payload) =>
        command('catalogPatch', payload, app.revision(), crypto.randomUUID(), clerk);
    assert.throws(() => run(patchTable('products', [{ ...data.products[0], price: 1 }])), {
        status: 403
    });
});

test('delivery order books COD without customer debt and enforces one active shipment', () => {
    const data = db.getAllData();
    data.products[0] = { ...data.products[0], hasImei: false, imeis: [], stock: 5 };
    data.customers[0] = { ...data.customers[0], debt: 0 };
    db.saveAllData(data);
    const inv = command('sale', {
        branch: 'A',
        items: [{ code: 'SP', qty: 1 }],
        given: 0,
        paymentMethod: 'cash',
        customerId: 'C',
        cod: true
    }).result;
    assert.equal(inv.cod, true);
    assert.equal(db.getAllData().customers[0].debt, 0, 'COD không ghi công nợ khách');
    const delivery = command('delivery', {
        branch: 'A',
        invoiceId: inv.id,
        receiverName: 'Người nhận',
        receiverPhone: '0987654321',
        receiverAddress: 'Địa chỉ nhận',
        senderName: 'Cửa hàng',
        senderPhone: '0912345678',
        senderAddress: 'Địa chỉ gửi',
        paymentType: 3,
        weightGram: 500,
        carrierFee: 30000
    }).result;
    assert.equal(delivery.codRequested, inv.total);
    assert.equal(delivery.status, 'confirmed');
    assert.equal(db.getAllData().delivery_cod_records[0].status, 'unpaid');
    assert.equal(db.getAllData().delivery_tasks[0].action, 'create_order');
    assert.throws(
        () => command('delivery', { branch: 'A', invoiceId: inv.id, receiverPhone: '0987654321' }),
        /đã tồn tại/
    );
});

function selfDeliveryForReview(overrides = {}) {
    return command('deliverySale', {
        branch: 'A',
        carrierType: 'self',
        receiverName: 'Người nhận',
        receiverPhone: '0987654321',
        receiverAddress: 'Quận 1',
        items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        ...overrides
    }).result;
}

test('delivery fees and goods receipts use the same backdated timestamp', () => {
    const { invoice } = selfDeliveryForReview({
        time: '2024-02-29T15:05',
        given: 115000,
        shippingFeeToCustomer: 15000
    });
    const receipts = db.getAllData().cashbook.filter((v) => v.invoiceId === invoice.id);
    assert.equal(receipts.length, 2);
    assert.ok(
        receipts.every((v) => v.time === '29/02/2024 15:05' && v.createdAt === invoice.createdAt)
    );
});

test('COD settlement rechecks the invoice even if both shipping records were edited together', () => {
    const {
        delivery: { id }
    } = selfDeliveryForReview({ shippingFeeToCustomer: 15000, given: 20000 });
    command('updateDeliveryStatus', { id, status: 'handed_over' });
    const d = db.getDb();
    d.prepare('UPDATE delivery_orders SET codRequested=60000 WHERE id=?').run(id);
    d.prepare('UPDATE delivery_cod_records SET codRequested=60000 WHERE deliveryId=?').run(id);
    const before = db.getAllData();
    assert.throws(
        () => command('settleDeliveryCod', { id, settlementAmount: 60000 }),
        /không khớp/
    );
    assert.deepEqual(db.getAllData(), before);
});

test('carrier discrepancy requires explicit resolution and preserves the reported amount and note', () => {
    const {
        delivery: { id }
    } = selfDeliveryForReview({
        carrierType: 'viettelpost',
        manualShipment: true,
        shipmentCode: 'VP-DIFF'
    });
    deliveryService.handleWebhook({
        ORDER_NUMBER: 'VP-DIFF',
        ORDER_STATUS: 501,
        MONEY_COLLECTION: 90000
    });
    const before = db.getAllData();
    assert.equal(before.delivery_cod_records[0].status, 'disputed');
    const resolve = (extra) =>
        command('settleDeliveryCod', { id, settlementAmount: 100000, ...extra });
    assert.throws(() => resolve({}), { status: 409 });
    assert.throws(() => resolve({ resolutionReason: 'Kiểm tra', reportedAmount: 1 }), {
        status: 409
    });
    assert.deepEqual(db.getAllData(), before);
    resolve({ resolutionReason: 'Đã nhận đủ qua ngân hàng', reportedAmount: 90000 });
    const after = db.getAllData();
    const rec = after.delivery_cod_records[0];
    assert.equal(rec.codCollected, 90000);
    assert.equal(rec.settlementAmount, 100000);
    assert.ok(rec.note.includes(before.delivery_cod_records[0].note));
    assert.equal(after.delivery_orders[0].codResolution.userId, admin.id);
    assert.equal(after.cashbook.length, 1);
    assert.throws(() => resolve({}), { status: 409 });
});

test('VTP create reads items from SQLite, blocks cancellation in flight and preserves a faster webhook', async (t) => {
    const client = require('../viettelpost-client');
    t.mock.method(client, 'enabled', () => true);
    t.mock.method(client, 'availableServices', async () => [{ code: 'VCN', price: 1000 }]);
    const {
        delivery: { id }
    } = selfDeliveryForReview({
        carrierType: 'viettelpost',
        items: [{ code: 'SP', qty: 2, imeis: ['I1', 'I2'] }]
    });
    let sent, cancelError;
    t.mock.method(client, 'createOrderNlp', async (payload) => {
        sent = payload;
        try {
            command('cancelDelivery', { id });
        } catch (error) {
            cancelError = error;
        }
        deliveryService.handleWebhook({
            ORDER_REFERENCE: id,
            ORDER_NUMBER: 'VP-FAST',
            ORDER_STATUS: 200
        });
        return { data: { ORDER_NUMBER: 'VP-FAST' } };
    });
    await deliveryService.processPendingTasks();
    assert.equal(sent.PRODUCT_QUANTITY, 2);
    assert.equal(sent.LIST_ITEM[0].PRODUCT_QUANTITY, 2);
    assert.equal(sent.LIST_ITEM[0].PRODUCT_NAME, 'Product');
    assert.equal(cancelError?.status, 409);
    const after = db.getAllData();
    assert.equal(after.delivery_orders[0].status, 'handed_over');
    assert.equal(after.products[0].stock, 1);
    assert.equal(after.invoices[0].status, 'completed');
});

test('VTP cancellation restores shared IMEIs and Hub outbox exactly once', () => {
    const data = db.getAllData();
    data.shared_products = [
        {
            id: 'S1',
            sourceProductId: 'SP',
            code: 'SP',
            name: 'Product',
            status: 'active',
            availability: 'in_stock',
            price: 100000
        }
    ];
    db.saveAllData(data);
    selfDeliveryForReview({
        carrierType: 'viettelpost',
        manualShipment: true,
        shipmentCode: 'VP-CANCEL',
        items: [{ code: 'SP', qty: 3, imeis: ['I1', 'I2', 'I3'] }]
    });
    assert.equal(db.getAllData().shared_products[0].availability, 'out_of_stock');
    const hook = {
        ORDER_NUMBER: 'VP-CANCEL',
        ORDER_STATUS: 107,
        ORDER_STATUSDATE: '01/12/2026 12:00:00'
    };
    deliveryService.handleWebhook(hook);
    deliveryService.handleWebhook(hook);
    const after = db.getAllData();
    assert.equal(after.shared_products[0].availability, 'in_stock');
    assert.equal(after.products[0].stock, 3);
    const row = db
        .getDb()
        .prepare('SELECT payload FROM hub_outbox ORDER BY sequence DESC LIMIT 1')
        .get();
    assert.deepEqual(JSON.parse(row.payload).items[0].imeis, ['I1', 'I2', 'I3']);
});

test('exchange cannot reverse active shipments or delivered but unsettled COD', () => {
    const { invoice, delivery } = selfDeliveryForReview({ customerId: 'C' });
    const exchange = () =>
        command('exchange_sale', {
            invoiceId: invoice.id,
            returnItems: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
            exchangeItems: [{ code: 'SP', qty: 1, imeis: ['I2'] }]
        });
    for (const status of ['confirmed', 'handed_over', 'delivered']) {
        if (status !== 'confirmed') command('updateDeliveryStatus', { id: delivery.id, status });
        const before = db.getAllData();
        assert.throws(exchange, { status: 409 });
        assert.deepEqual(db.getAllData(), before);
    }
    command('settleDeliveryCod', { id: delivery.id });
    exchange();
    const after = db.getAllData();
    assert.equal(after.customers[0].debt, 0);
    assert.equal(after.cashbook.length, 1);
    assert.ok(after.products[0].imeis.includes('I1'));
});

test('guest recipient matching a customer stays a guest across reload and cancellation', () => {
    const data = db.getAllData();
    Object.assign(data.customers[0], { phone: '0987654321', totalSpent: 250000, points: 2 });
    db.saveAllData(data);
    const { delivery } = selfDeliveryForReview({ given: 100000 });
    assert.equal(db.getAllData().invoices[0].customerId, null);
    command('cancelDelivery', { id: delivery.id });
    assert.deepEqual(db.getAllData().customers, data.customers);
});

test('COD settlement rejects underpayment and overpayment before posting any receipt', () => {
    const { delivery } = selfDeliveryForReview();
    const id = delivery.id;
    command('updateDeliveryStatus', { id, status: 'handed_over' });
    const before = db.getAllData();
    for (const settlementAmount of [60000, 100001]) {
        assert.throws(() => command('settleDeliveryCod', { id, settlementAmount }), /phải bằng/);
        assert.deepEqual(db.getAllData(), before);
    }
    command('settleDeliveryCod', { id, settlementAmount: 100000 });
    const after = db.getAllData();
    assert.equal(after.invoices[0].paid, 100000);
    assert.equal(after.cashbook.length, 1);
    assert.equal(after.delivery_cod_records[0].status, 'settled');
});

test('shipping fee uses remaining tender after goods and refunds the same split on cancellation', () => {
    for (const card of [0, 35000]) {
        const { invoice, delivery } = selfDeliveryForReview({
            shippingFeeToCustomer: 10000,
            payments: [
                { method: 'transfer', amount: 70000 },
                { method: 'cash', amount: 40000 - card },
                { method: 'card', amount: card }
            ]
        });
        assert.equal(delivery.codRequested, 0);
        command('cancelDelivery', { id: delivery.id });
        const vouchers = db.getAllData().cashbook.filter((v) => v.invoiceId === invoice.id);
        for (const type of ['thu', 'chi']) {
            const sum = (method) =>
                vouchers
                    .filter((v) => v.type === type && v.method === method)
                    .reduce((n, v) => n + v.amount, 0);
            assert.equal(sum('Chuyển khoản'), 70000);
            assert.equal(sum('Tiền mặt'), 40000 - card);
            assert.equal(sum('Thẻ'), card);
        }
    }
});

test('delivery invoice cannot be independently reversed; shipping fee follows original card payment', () => {
    const { invoice, delivery } = command('deliverySale', {
        branch: 'A',
        carrierType: 'self',
        receiverName: 'Khách',
        receiverAddress: 'Quận 1',
        receiverPhone: '0987654321',
        items: [{ code: 'SP', qty: 1, imeis: ['I1'], salePrice: 90000 }],
        given: 110000,
        paymentMethod: 'card',
        shippingFeeToCustomer: 20000
    }).result;
    assert.equal(delivery.codRequested, 0);
    assert.equal(delivery.shippingPrepaid, 20000);
    assert.throws(() => command('cancel', { invoiceId: invoice.id }), { status: 409 });
    assert.throws(
        () =>
            command('return', {
                invoiceId: invoice.id,
                items: [{ code: 'SP', qty: 1, imeis: ['I1'] }]
            }),
        { status: 409 }
    );
    assert.equal(db.getAllData().products[0].stock, 2);
    command('cancelDelivery', { id: delivery.id });
    const after = db.getAllData();
    const refunds = after.cashbook.filter((v) => v.invoiceId === invoice.id && v.type === 'chi');
    assert.deepEqual(
        refunds.map((v) => v.amount).sort((a, b) => a - b),
        [20000, 90000]
    );
    assert.ok(refunds.every((v) => v.method === 'Thẻ'));
    assert.equal(after.products[0].stock, 3);
});
test('cancelDelivery only before handover and marks it cancelled', () => {
    const data = db.getAllData();
    data.products[0] = { ...data.products[0], hasImei: false, imeis: [], stock: 5 };
    db.saveAllData(data);
    const inv = command('sale', {
        branch: 'A',
        items: [{ code: 'SP', qty: 1 }],
        given: 0,
        cod: true
    }).result;
    const delivery = command('delivery', {
        branch: 'A',
        invoiceId: inv.id,
        receiverPhone: '0987654321',
        receiverName: 'Người nhận'
    }).result;
    const cancelled = command('cancelDelivery', { id: delivery.id }).result;
    assert.equal(cancelled.status, 'cancelled');
    assert.ok(cancelled.cancelledAt);
    assert.throws(() => command('cancelDelivery', { id: delivery.id }), /đã hủy/);
});

test('delivery requires shipping permission and valid receiver phone', () => {
    const data = db.getAllData();
    const worker = {
        ...admin,
        id: 'SHIPLESS',
        username: 'shipless',
        role: 'custom',
        branch: 'A',
        branches: ['A'],
        permissions: { pos: true }
    };
    data.users.push(worker);
    db.saveAllData(data);
    assert.throws(
        () =>
            command(
                'delivery',
                { branch: 'A', invoiceId: 'HDX', receiverPhone: '1' },
                app.revision(),
                crypto.randomUUID(),
                worker
            ),
        { status: 403 }
    );
});

test('copiedFrom/copiedBy traceability survives SQLite roundtrip for sale and import', () => {
    const inv = command('sale', {
        branch: 'A',
        items: [{ code: 'SP', qty: 1 }],
        given: 100000,
        paymentMethod: 'cash',
        copiedFrom: 'HD000001'
    }).result;
    assert.equal(inv.copiedFrom, 'HD000001');
    assert.ok(inv.copiedBy, 'phải ghi lại người sao chép');

    // Sản phẩm không IMEI để import không vướng ràng buộc serial.
    const data = db.getAllData();
    data.products.push({
        id: 'SP_NON_IMEI',
        code: 'SP_NON_IMEI',
        name: 'Sản phẩm không IMEI',
        branch: 'A',
        stock: 0,
        price: 80000,
        costPrice: 0,
        unit: 'Chiếc',
        category: 'Test',
        status: 'active',
        hasImei: false,
        imeis: []
    });
    db.saveAllData(data);

    const imp = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP_NON_IMEI', qty: 1, price: 50000 }],
        paid: 50000,
        paymentMethod: 'cash',
        copiedFrom: 'PN000001'
    }).result;
    assert.equal(imp.copiedFrom, 'PN000001');
    assert.ok(imp.copiedBy);

    const reloaded = db.getAllData();
    const savedInv = reloaded.invoices.find((i) => i.id === inv.id);
    const savedImp = reloaded.imports.find((i) => i.id === imp.id);
    assert.equal(savedInv.copiedFrom, 'HD000001');
    assert.equal(savedInv.copiedBy, inv.copiedBy);
    assert.equal(savedImp.copiedFrom, 'PN000001');
    assert.equal(savedImp.copiedBy, imp.copiedBy);
});

test('catalog stock and cost edits on products with transaction history are rejected (F2)', () => {
    sell(); // creates an invoice history for product SP in branch A
    const data = db.getAllData();
    const product = data.products.find((p) => p.code === 'SP' && p.branch === 'A');
    assert.throws(
        () => command('catalogPatch', patchTable('products', [{ ...product, stock: 999 }])),
        { status: 409 }
    );
    const worker = {
        id: 'WORKER',
        username: 'worker',
        role: 'custom',
        branch: 'A',
        branches: ['A'],
        permissions: { products: true }
    };
    data.users.push(worker);
    db.saveAllData(data);
    assert.throws(
        () =>
            command(
                'catalogPatch',
                patchTable('products', [{ ...product, costPrice: 0 }]),
                app.revision(),
                crypto.randomUUID(),
                worker
            ),
        { status: 403 }
    );
});

test('import cannot toggle a sold non-IMEI product to IMEI when history exists (F3)', () => {
    const data = db.getAllData();
    data.products.push({
        id: 'NON_IMEI',
        code: 'NON_IMEI',
        name: 'Simple Product',
        branch: 'A',
        stock: 1,
        price: 100000,
        costPrice: 50000,
        unit: 'Chiếc',
        category: 'Test',
        status: 'active',
        hasImei: false,
        imeis: []
    });
    db.saveAllData(data);
    sell({ items: [{ code: 'NON_IMEI', qty: 1 }] });
    assert.throws(
        () =>
            command('import', {
                branch: 'A',
                supplierCode: 'S',
                items: [
                    { code: 'NON_IMEI', qty: 1, price: 50000, hasImei: true, imeis: ['NEW_SN'] }
                ],
                paid: 50000
            }),
        /quản lý IMEI/
    );
});

test('transfer and receive into branch without existing product preserves metadata and media (F5)', () => {
    const data = db.getAllData();
    data.products[0].images = ['/uploads/watch.jpg'];
    data.products[0].videoUrl = '/uploads/watch.mp4';
    data.products[0].condition = 'good';
    data.products[0].conditionDetail = 'Mặt kính xước nhẹ';
    data.products[0].description = 'Mô tả chi tiết sản phẩm';
    db.saveAllData(data);
    const transfer = command('transfer', {
        fromBranch: 'A',
        toBranch: 'B',
        items: [{ code: 'SP', qty: 1 }]
    }).result;
    command('receive', { id: transfer.id });
    const received = db.getAllData().products.find((p) => p.code === 'SP' && p.branch === 'B');
    assert.ok(received);
    assert.deepEqual(received.images, ['/uploads/watch.jpg']);
    assert.equal(received.videoUrl, '/uploads/watch.mp4');
    assert.equal(received.condition, 'good');
    assert.equal(received.conditionDetail, 'Mặt kính xước nhẹ');
    assert.equal(received.description, 'Mô tả chi tiết sản phẩm');
});

test('deliverySale supports Viettel Post and self-delivery atomically and cancelDelivery restores IMEI & stock', () => {
    const data = db.getAllData();
    const shipStaff = {
        ...admin,
        id: 'SHIP_ONLY',
        username: 'shiponly',
        name: 'Nhân viên Ship',
        role: 'custom',
        branch: 'A',
        branches: ['A'],
        status: 'active',
        permissions: { shipping: true }
    };
    data.users.push(shipStaff);
    data.customers[0] = { ...data.customers[0], debt: 150000 };
    db.saveAllData(data);

    const projected = app.project(db.readSnapshot(), shipStaff);
    assert.ok(projected.products.length > 0, 'shipping permission must read products');
    assert.ok(projected.customers.length > 0, 'shipping permission must read customers');

    const initialStock = db.getAllData().products[0].stock;
    const targetImei = db.getAllData().products[0].imeis[0];
    const vtpRes = command(
        'deliverySale',
        {
            branch: 'A',
            items: [{ code: 'SP', qty: 1, imeis: [targetImei] }],
            customerId: 'C',
            given: 40000,
            paymentMethod: 'transfer',
            shippingFeeToCustomer: 35000,
            carrierType: 'viettelpost',
            service: 'VCN',
            paymentType: 3,
            weightGram: 250,
            receiverName: 'Nguyễn Văn Nhận',
            receiverPhone: '0909111222',
            receiverAddress: '123 Lê Lợi, Q1, TP.HCM'
        },
        app.revision(),
        crypto.randomUUID(),
        shipStaff
    ).result;

    assert.equal(vtpRes.invoice.channel, 'delivery');
    assert.equal(vtpRes.invoice.cod, true);
    assert.equal(vtpRes.invoice.status, 'completed');
    assert.equal(vtpRes.invoice.paid, 40000);
    assert.equal(vtpRes.delivery.carrierType, 'viettelpost');
    assert.equal(vtpRes.delivery.codRequested, vtpRes.invoice.total + 35000 - 40000);
    assert.equal(
        db.getAllData().delivery_tasks.some((t) => t.deliveryId === vtpRes.delivery.id),
        true
    );
    assert.equal(db.getAllData().customers[0].debt, 150000);

    command(
        'cancelDelivery',
        { id: vtpRes.delivery.id, reason: 'Khách đổi ý' },
        app.revision(),
        crypto.randomUUID(),
        shipStaff
    );
    const afterCancel = db.getAllData();
    assert.equal(afterCancel.products[0].stock, initialStock);
    assert.ok(afterCancel.products[0].imeis.includes(targetImei));
    assert.equal(afterCancel.invoices.find((i) => i.id === vtpRes.invoice.id).status, 'cancelled');
    assert.equal(afterCancel.customers[0].debt, 150000);
});

test('delivery status transitions are strict: no skipping steps, no COD before handover, no VTP cancel after submit', () => {
    const data = db.getAllData();
    const shipStaff = {
        ...admin,
        id: 'SHIP_STRICT',
        username: 'shipstrict',
        role: 'custom',
        branch: 'A',
        branches: ['A'],
        status: 'active',
        permissions: { shipping: true }
    };
    data.users.push(shipStaff);
    db.saveAllData(data);

    const makeOrder = () => {
        const imei = db.getAllData().products[0].imeis[0];
        return command(
            'deliverySale',
            {
                branch: 'A',
                items: [{ code: 'SP', qty: 1, imeis: [imei] }],
                given: 0,
                carrierType: 'self',
                receiverName: 'Khách Kiểm Thử',
                receiverPhone: '0988111222',
                receiverAddress: 'TP.HCM'
            },
            app.revision(),
            crypto.randomUUID(),
            shipStaff
        ).result.delivery;
    };

    // Không thể nhảy thẳng sang delivered từ confirmed.
    const o1 = makeOrder();
    assert.throws(
        () =>
            command(
                'updateDeliveryStatus',
                { id: o1.id, status: 'delivered' },
                app.revision(),
                crypto.randomUUID(),
                shipStaff
            ),
        /Không thể chuyển/
    );
    // Không thể nhảy thẳng sang returning từ confirmed.
    assert.throws(
        () =>
            command(
                'updateDeliveryStatus',
                { id: o1.id, status: 'returning' },
                app.revision(),
                crypto.randomUUID(),
                shipStaff
            ),
        /Không thể chuyển/
    );
    // Chưa bàn giao thì không được đối soát COD.
    assert.throws(
        () =>
            command(
                'settleDeliveryCod',
                { id: o1.id, method: 'cash' },
                app.revision(),
                crypto.randomUUID(),
                shipStaff
            ),
        /bàn giao/
    );

    // Đơn Viettel Post đã gửi hãng (submitted) không được hủy nội bộ trực tiếp.
    const o2 = makeOrder();
    db.getDb()
        .prepare(
            'UPDATE delivery_orders SET extra=\'{"carrierType":"viettelpost"}\', status=\'submitted\' WHERE id=?'
        )
        .run(o2.id);
    assert.throws(
        () =>
            command(
                'cancelDelivery',
                { id: o2.id },
                app.revision(),
                crypto.randomUUID(),
                shipStaff
            ),
        /hủy qua hãng/
    );
});

test('carrier cancellation webhook reverses the invoice and restores stock/IMEI', () => {
    const targetImei = db.getAllData().products[0].imeis[0];
    const initialStock = db.getAllData().products[0].stock;
    const res = command('deliverySale', {
        branch: 'A',
        items: [{ code: 'SP', qty: 1, imeis: [targetImei] }],
        given: 30000,
        paymentMethod: 'transfer',
        carrierType: 'viettelpost',
        receiverName: 'Người Nhận Webhook',
        receiverPhone: '0909111333',
        receiverAddress: 'Hà Nội'
    }).result;

    const order = res.delivery;
    assert.equal(order.status, 'confirmed');
    assert.ok(db.getAllData().products[0].imeis.includes(targetImei) === false);

    // Giả lập hãng đã cấp mã vận đơn rồi xác nhận hủy (107).
    db.getDb()
        .prepare('UPDATE delivery_orders SET shipmentCode=? WHERE id=?')
        .run('VP-CANCEL-1', order.id);
    const outcome = deliveryService.handleWebhook({
        DATA: {
            ORDER_NUMBER: 'VP-CANCEL-1',
            ORDER_STATUS: 107,
            STATUS_NAME: 'Hủy đơn hàng',
            ORDER_STATUSDATE: '11/11/2026 10:00:00'
        }
    });

    assert.equal(outcome.recorded, true);
    const after = db.getAllData();
    assert.equal(after.delivery_orders.find((o) => o.id === order.id).status, 'cancelled');
    assert.equal(
        after.invoices.find((i) => i.id === res.invoice.id).status,
        'cancelled',
        'Webhook hủy phải hủy luôn hóa đơn gốc'
    );
    assert.equal(after.products[0].stock, initialStock, 'Phải hoàn lại tồn kho');
    assert.ok(after.products[0].imeis.includes(targetImei), 'Phải hoàn lại IMEI');
});

test('return_import deducts stock, restores supplier debt and records a single receipt', () => {
    // Nhập 2 máy giá vốn 50.000; đã trả 40.000 nên còn nợ 60.000.
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 2, price: 50000, imeis: ['I4', 'I5'] }],
        paid: 40000,
        paymentMethod: 'bank',
        note: 'Nhập đợt 1'
    }).result;
    let data = db.getAllData();
    const imp = data.imports.find((row) => row.code === imported.code);
    const supplierBefore = data.suppliers.find((s) => s.code === 'S');
    assert.equal(supplierBefore.debt, 60000);
    assert.equal(supplierBefore.totalBought, 100000);
    const stockBefore = data.products.find((p) => p.code === 'SP').stock;

    // Trả 1 máy: 50.000 cấn trừ hết vào công nợ nên không phát sinh phiếu thu.
    const ret = command('return_import', {
        importId: imp.code,
        items: [{ code: 'SP', qty: 1, imeis: ['I5'] }],
        refundMethod: 'cash',
        reason: 'Máy lỗi'
    }).result;
    assert.equal(ret.totalRefund, 50000);
    assert.equal(ret.debtReduced, 50000);
    assert.equal(ret.cashBack, 0);

    data = db.getAllData();
    const product = data.products.find((p) => p.code === 'SP');
    assert.equal(product.stock, stockBefore - 1, 'phải trừ tồn kho');
    assert.deepEqual(product.imeis, ['I1', 'I2', 'I3', 'I4'], 'phải gỡ IMEI đã trả');
    assert.equal(data.suppliers.find((s) => s.code === 'S').debt, 10000);
    assert.equal(data.suppliers.find((s) => s.code === 'S').totalBought, 50000);
    assert.equal(data.import_returns.length, 1);
    assert.equal(data.import_returns[0].importCode, imp.code);
    assert.equal(
        data.cashbook.filter((c) => c.category === 'Trả hàng nhập').length,
        0,
        'bù công nợ không được sinh phiếu thu'
    );
});

test('return_import issues a receipt for the amount the supplier pays back', () => {
    // Nhập 2 máy, đã trả đủ nên công nợ 0; trả hàng sinh phiếu thu đúng giá trị.
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 2, price: 50000, imeis: ['I4', 'I5'] }],
        paid: 100000,
        paymentMethod: 'bank'
    }).result;
    assert.equal(db.getAllData().suppliers.find((s) => s.code === 'S').debt, 0);

    const ret = command('return_import', {
        importId: imported.code,
        items: [{ code: 'SP', qty: 1, imeis: ['I4'] }],
        refundMethod: 'transfer'
    }).result;
    assert.equal(ret.totalRefund, 50000);
    assert.equal(ret.debtReduced, 0);
    assert.equal(ret.cashBack, 50000);

    const data = db.getAllData();
    const receipts = data.cashbook.filter((c) => c.category === 'Trả hàng nhập');
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].type, 'thu');
    assert.equal(receipts[0].amount, 50000);
    assert.equal(data.suppliers.find((s) => s.code === 'S').debt, 0);
    assert.equal(data.suppliers.find((s) => s.code === 'S').totalBought, 50000);
});

test('return_import rejects over-return, sold IMEIs, cancelled imports and missing permission', () => {
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 2, price: 50000, imeis: ['I4', 'I5'] }],
        paid: 100000,
        paymentMethod: 'bank'
    }).result;
    // Bán I4 để IMEI không còn trong kho.
    command('sale', { branch: 'A', items: [{ code: 'SP', qty: 1, imeis: ['I4'] }], given: 100000 });

    assert.throws(
        () =>
            command('return_import', {
                importId: imported.code,
                items: [{ code: 'SP', qty: 3, imeis: [] }]
            }),
        /vượt số còn lại/
    );
    assert.throws(
        () =>
            command('return_import', {
                importId: imported.code,
                items: [{ code: 'SP', qty: 1, imeis: ['I4'] }]
            }),
        /IMEI đã xuất khỏi kho/
    );
    assert.throws(
        () => command('return_import', { importId: imported.code, items: [] }),
        /Chọn ít nhất một sản phẩm/
    );
    // Sai số lượng IMEI so với số lượng trả.
    assert.throws(
        () =>
            command('return_import', {
                importId: imported.code,
                items: [{ code: 'SP', qty: 1, imeis: [] }]
            }),
        /Chọn đúng IMEI chưa trả/
    );

    // Nhân viên không có quyền imports không được trả hàng nhập (phải là user thật trong DB,
    // vì transact đọc lại quyền từ database).
    const staffData = db.getAllData();
    staffData.users.push({
        ...staffData.users[0],
        id: 'STAFF',
        code: 'STAFF',
        username: 'staff-import-test',
        name: 'Nhân viên bán hàng',
        role: 'custom',
        permissions: { pos: true, invoices: true }
    });
    db.saveAllData(staffData);
    const cashier = db.getAllData().users.find((u) => u.id === 'STAFF');
    assert.throws(
        () =>
            command(
                'return_import',
                { importId: imported.code, items: [{ code: 'SP', qty: 1, imeis: ['I5'] }] },
                app.revision(),
                crypto.randomUUID(),
                cashier
            ),
        { status: 403 }
    );

    // Phiếu đã hủy thì không trả được.
    const second = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 1, price: 50000, imeis: ['I6'] }],
        paid: 50000,
        paymentMethod: 'bank'
    }).result;
    command('cancel_import', { importId: second.code, reason: 'Nhập nhầm' });
    assert.throws(
        () =>
            command('return_import', {
                importId: second.code,
                items: [{ code: 'SP', qty: 1 }]
            }),
        /đã hủy/
    );
});

test('return_import accumulates partial returns and caps at imported quantity', () => {
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 2, price: 50000, imeis: ['I4', 'I5'] }],
        paid: 100000,
        paymentMethod: 'bank'
    }).result;
    const first = command('return_import', {
        importId: imported.code,
        items: [{ code: 'SP', qty: 1, imeis: ['I4'] }]
    }).result;
    const second = command('return_import', {
        importId: imported.code,
        items: [{ code: 'SP', qty: 1, imeis: ['I5'] }]
    }).result;
    assert.notEqual(first.code, second.code, 'mỗi lần trả có mã riêng');
    const data = db.getAllData();
    assert.equal(data.import_returns.length, 2);
    // 3 máy ban đầu + 2 nhập - 2 trả = 3.
    assert.equal(data.products.find((p) => p.code === 'SP').stock, 3);
    assert.deepEqual(data.products.find((p) => p.code === 'SP').imeis, ['I1', 'I2', 'I3']);
    // Đã trả hết số đã nhập thì không trả thêm được.
    assert.throws(
        () =>
            command('return_import', {
                importId: imported.code,
                items: [{ code: 'SP', qty: 1, imeis: ['I5'] }]
            }),
        /vượt số còn lại/
    );
});

test('import return reduces supplier debt only against the remaining amount across multiple rounds', () => {
    // Nhập 2 máy, mỗi máy giá 50.000, đã trả 40.000 nên còn nợ 60.000.
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 2, price: 50000, imeis: ['I4', 'I5'] }],
        paid: 40000,
        paymentMethod: 'bank'
    }).result;
    assert.equal(db.getAllData().suppliers.find((s) => s.code === 'S').debt, 60000);

    // Đợt 1: trả 1 máy (50.000) cấn hết vào 60.000 nợ còn lại → NCC không hoàn tiền.
    const first = command('return_import', {
        importId: imported.code,
        items: [{ code: 'SP', qty: 1, imeis: ['I4'] }]
    }).result;
    assert.equal(first.debtReduced, 50000);
    assert.equal(first.cashBack, 0);
    assert.equal(db.getAllData().suppliers.find((s) => s.code === 'S').debt, 10000);

    // Đợt 2: trả máy còn lại (50.000). Chỉ còn 10.000 nợ để cấn, nên NCC hoàn 40.000.
    const second = command('return_import', {
        importId: imported.code,
        items: [{ code: 'SP', qty: 1, imeis: ['I5'] }],
        refundMethod: 'transfer'
    }).result;
    assert.equal(
        second.debtReduced,
        10000,
        'chỉ cấn phần nợ còn lại, không cấn lại phần đã trừ đợt 1'
    );
    assert.equal(second.cashBack, 40000);
    assert.equal(db.getAllData().suppliers.find((s) => s.code === 'S').debt, 0);

    // Tổng tiền NCC hoàn phải bằng tổng trả trừ phần đã thanh toán thực tế.
    const receipts = db.getAllData().cashbook.filter((c) => c.category === 'Trả hàng nhập');
    assert.equal(
        receipts.reduce((sum, c) => sum + c.amount, 0),
        40000
    );
});

test('exchange_sale returns the old item and sells a replacement with net settlement', () => {
    // Bán 1 máy I1 với giá 100.000. Sau đó đổi sang I2 (cùng SKU, ngang giá).
    const sold = command('sale', {
        branch: 'A',
        items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        given: 100000,
        paymentMethod: 'cash'
    }).result;

    const ex = command('exchange_sale', {
        invoiceId: sold.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        exchangeItems: [{ code: 'SP', qty: 1, imeis: ['I2'] }],
        method: 'cash',
        reason: 'Đổi màu khác'
    }).result;

    assert.equal(ex.type, 'sale');
    assert.equal(ex.sourceCode, sold.code);
    assert.equal(ex.returnValue, 100000);
    assert.equal(ex.exchangeValue, 100000);
    assert.equal(ex.net, 0);

    const data = db.getAllData();
    // Ban đầu 3 máy (I1,I2,I3). Bán I1 -> còn 2. Đổi: trả I1 (+1), bán I2 (-1) -> vẫn 2 máy,
    // gồm I1 (vừa trả về) và I3 (chưa bán). I2 đã bán đi.
    const product = data.products.find((p) => p.code === 'SP');
    assert.equal(product.stock, 2);
    assert.deepEqual(product.imeis.sort(), ['I1', 'I3'].sort());
    assert.equal(data.exchanges.length, 1);
    assert.equal(data.exchanges[0].code, ex.code);
    // Ngang giá nên không có phiếu thu/chi bù.
    assert.equal(data.cashbook.filter((c) => c.category.includes('đổi hàng')).length, 0);
});

test('exchange_import returns a faulty machine and receives a replacement with net settlement', () => {
    // Nhập 2 máy I4, I5 giá 50.000 mỗi máy, thanh toán đủ.
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 2, price: 50000, imeis: ['I4', 'I5'] }],
        paid: 100000,
        paymentMethod: 'bank'
    }).result;
    const beforeStock = db.getAllData().products.find((p) => p.code === 'SP').stock;

    const ex = command('exchange_import', {
        importId: imported.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I4'] }],
        exchangeItems: [{ code: 'SP', qty: 1, price: 50000, imeis: ['I6'] }],
        method: 'transfer',
        reason: 'Máy lỗi'
    }).result;

    assert.equal(ex.type, 'import');
    assert.equal(ex.returnValue, 50000);
    assert.equal(ex.exchangeValue, 50000);
    assert.equal(ex.net, 0);

    const data = db.getAllData();
    // Trả I4 (trừ kho), nhập I6 (cộng kho): tồn giữ nguyên.
    const product = data.products.find((p) => p.code === 'SP');
    assert.equal(product.stock, beforeStock);
    assert.ok(product.imeis.includes('I6'));
    assert.ok(!product.imeis.includes('I4'));
    assert.equal(data.exchanges.length, 1);
});

test('exchange_sale settles the difference as extra payment or refund', () => {
    // Thêm sản phẩm thứ hai có giá 60.000 (đắt hơn SP 100.000? Không — SP giá 100.000).
    // Đổi sang sản phẩm đắt hơn thì khách trả thêm; đổi sang rẻ hơn thì hoàn lại.
    const data0 = db.getAllData();
    data0.products.push({
        id: 'SP2',
        code: 'SP2',
        name: 'Product 2',
        branch: 'A',
        stock: 5,
        price: 150000,
        costPrice: 80000,
        unit: 'Chiếc',
        category: 'Test',
        status: 'active',
        hasImei: false,
        imeis: [],
        minStock: 0
    });
    db.saveAllData(data0);

    const sold = command('sale', {
        branch: 'A',
        items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        given: 100000,
        paymentMethod: 'cash'
    }).result;

    // Khách trả SP (100.000) đổi sang SP2 (150.000) -> thu thêm 50.000.
    const exUp = command('exchange_sale', {
        invoiceId: sold.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        exchangeItems: [{ code: 'SP2', qty: 1 }],
        method: 'cash',
        reason: 'Đổi máy tốt hơn'
    }).result;
    assert.equal(exUp.returnValue, 100000);
    assert.equal(exUp.exchangeValue, 150000);
    assert.equal(exUp.net, 50000);
    assert.equal(
        db.getAllData().cashbook.filter((c) => c.category === 'Thu bù đổi hàng').length,
        1
    );

    // Bán SP2 giá 150.000, đổi sang SP (100.000) -> hoàn lại 50.000.
    const sold2 = command('sale', {
        branch: 'A',
        items: [{ code: 'SP2', qty: 1 }],
        given: 150000,
        paymentMethod: 'cash'
    }).result;
    const exDown = command('exchange_sale', {
        invoiceId: sold2.code,
        returnItems: [{ code: 'SP2', qty: 1 }],
        exchangeItems: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        method: 'cash',
        reason: 'Đổi máy rẻ hơn'
    }).result;
    assert.equal(exDown.returnValue, 150000);
    assert.equal(exDown.exchangeValue, 100000);
    assert.equal(exDown.net, -50000);
    assert.equal(
        db.getAllData().cashbook.filter((c) => c.category === 'Hoàn tiền đổi hàng').length,
        1
    );
});
// Đổi hàng chỉ được ghi quỹ đúng phần chênh lệch thật; phần hàng trả là cấn trừ, không sinh
// phiếu thu/chi ảo và không được làm công nợ khách/NCC lệch khỏi dư nợ tính từ chứng từ.
const cashFund = () =>
    db.getAllData().cashbook.reduce((sum, c) => sum + (c.type === 'thu' ? c.amount : -c.amount), 0);
const customerDebtFromDocs = () =>
    db
        .getAllData()
        .invoices.reduce(
            (sum, i) => sum + Math.max(0, i.total - (i.returnedTotal || 0) - i.paid),
            0
        );
const supplierDebtFromDocs = () => {
    const data = db.getAllData();
    return data.imports.reduce((sum, i) => {
        const reduced = data.import_returns
            .filter((r) => r.importCode === i.code)
            .reduce((n, r) => n + (r.debtReduced || 0), 0);
        return sum + Math.max(0, i.needPay - i.paid - reduced);
    }, 0);
};

test('exchange_sale never books phantom refunds or debt for a paid invoice', () => {
    const sold = command('sale', {
        branch: 'A',
        customerId: 'C',
        items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        given: 100000,
        paymentMethod: 'cash'
    }).result;
    assert.equal(cashFund(), 100000);

    const ex = command('exchange_sale', {
        invoiceId: sold.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        exchangeItems: [{ code: 'SP', qty: 1, imeis: ['I2'] }],
        method: 'cash'
    }).result;

    assert.equal(ex.net, 0);
    // Không có khoản hoàn tiền nào vì khách chỉ đổi máy, không lấy lại tiền.
    assert.equal(cashFund(), 100000);
    assert.deepEqual(
        db.getAllData().cashbook.filter((c) => c.category.includes('đổi hàng')),
        []
    );
    const data = db.getAllData();
    assert.equal(data.customers.find((c) => c.id === 'C').debt, 0);
    const newInv = data.invoices.find((i) => i.code === ex.exchangeCode);
    assert.equal(newInv.paid, 100000);
    assert.equal(newInv.redPaid, false);
    assert.equal(data.customers.find((c) => c.id === 'C').debt, customerDebtFromDocs());
    assert.equal(ex.customerId, 'C');
});

test('exchange_sale charges only the difference on upgrade and refunds only the difference on downgrade', () => {
    const data0 = db.getAllData();
    data0.products.push({
        id: 'SP2',
        code: 'SP2',
        name: 'Product 2',
        branch: 'A',
        stock: 5,
        price: 150000,
        costPrice: 80000,
        unit: 'Chiếc',
        category: 'Test',
        status: 'active',
        hasImei: false,
        imeis: [],
        minStock: 0
    });
    db.saveAllData(data0);

    // Đổi lên: khách chỉ trả thêm 50.000, quỹ tăng đúng 50.000.
    const up = command('sale', {
        branch: 'A',
        items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        given: 100000,
        paymentMethod: 'cash'
    }).result;
    const exUp = command('exchange_sale', {
        invoiceId: up.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        exchangeItems: [{ code: 'SP2', qty: 1 }],
        method: 'cash'
    }).result;
    assert.equal(exUp.net, 50000);
    assert.equal(cashFund(), 150000);
    const newInv = db.getAllData().invoices.find((i) => i.code === exUp.exchangeCode);
    assert.equal(newInv.total, 150000);
    assert.equal(newInv.paid, 150000);
    assert.equal(newInv.redPaid, false);

    // Đổi xuống: chỉ hoàn 50.000, không hoàn lại toàn bộ 150.000 đã thu.
    const down = command('sale', {
        branch: 'A',
        items: [{ code: 'SP2', qty: 1 }],
        given: 150000,
        paymentMethod: 'cash'
    }).result;
    const exDown = command('exchange_sale', {
        invoiceId: down.code,
        returnItems: [{ code: 'SP2', qty: 1 }],
        exchangeItems: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        method: 'cash'
    }).result;
    assert.equal(exDown.net, -50000);
    // Quỹ: 100k (bán SP) + 50k (khách bù) + 150k (bán SP2) - 50k (hoàn) = 250k.
    assert.equal(cashFund(), 250000);
    const refunds = db.getAllData().cashbook.filter((c) => c.category === 'Hoàn tiền đổi hàng');
    assert.equal(refunds.length, 1);
    assert.equal(refunds[0].amount, 50000);
});

test('exchange_sale keeps customer debt equal to the debt of its documents', () => {
    // Hóa đơn gốc còn nợ 100.000, đổi máy ngang giá: khách vẫn nợ đúng 100.000 (không xóa nợ).
    const sold = command('sale', {
        branch: 'A',
        customerId: 'C',
        items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        given: 0,
        paymentMethod: 'cash'
    }).result;
    assert.equal(db.getAllData().customers.find((c) => c.id === 'C').debt, 100000);

    command('exchange_sale', {
        invoiceId: sold.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        exchangeItems: [{ code: 'SP', qty: 1, imeis: ['I2'] }],
        method: 'cash'
    });
    let cust = db.getAllData().customers.find((c) => c.id === 'C');
    assert.equal(cust.debt, 100000);
    assert.equal(cust.debt, customerDebtFromDocs());
    assert.equal(cashFund(), 0);

    // Đổi lên trên hóa đơn đã trả đủ: chỉ phần chênh lệch còn nợ, khớp hóa đơn gốc.
    const data0 = db.getAllData();
    data0.products.push({
        id: 'SP3',
        code: 'SP3',
        name: 'Product 3',
        branch: 'A',
        stock: 2,
        price: 150000,
        costPrice: 80000,
        unit: 'Chiếc',
        category: 'Test',
        status: 'active',
        hasImei: false,
        imeis: [],
        minStock: 0
    });
    db.saveAllData(data0);
    const paid = command('sale', {
        branch: 'A',
        customerId: 'C',
        items: [{ code: 'SP', qty: 1, imeis: ['I3'] }],
        given: 100000,
        paymentMethod: 'cash'
    }).result;
    command('exchange_sale', {
        invoiceId: paid.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I3'] }],
        exchangeItems: [{ code: 'SP3', qty: 1 }],
        method: 'cash'
    });
    cust = db.getAllData().customers.find((c) => c.id === 'C');
    assert.equal(cust.debt, 100000);
    assert.equal(cust.debt, customerDebtFromDocs());
});

test('exchange_import settles supplier debt with the difference only', () => {
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 2, price: 50000, imeis: ['I4', 'I5'] }],
        paid: 100000,
        paymentMethod: 'bank'
    }).result;
    assert.equal(cashFund(), -100000);

    // Ngang giá: quỹ và công nợ không đổi, không sinh phiếu thu/chi ảo.
    command('exchange_import', {
        importId: imported.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I4'] }],
        exchangeItems: [{ code: 'SP', qty: 1, price: 50000, imeis: ['I6'] }],
        method: 'transfer'
    });
    assert.equal(cashFund(), -100000);
    const supplier = db.getAllData().suppliers.find((s) => s.id === 'S');
    assert.equal(supplier.debt, 0);
    assert.equal(supplier.debt, supplierDebtFromDocs());
    assert.deepEqual(
        db.getAllData().cashbook.filter((c) => c.category.includes('đổi hàng')),
        []
    );
});

test('exchange_import charges or receives only the difference and keeps supplier debt consistent', () => {
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 2, price: 50000, imeis: ['I4', 'I5'] }],
        paid: 100000,
        paymentMethod: 'bank'
    }).result;

    // Máy đổi giá cao hơn 20.000: chỉ chi thêm 20.000.
    command('exchange_import', {
        importId: imported.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I4'] }],
        exchangeItems: [{ code: 'SP', qty: 1, price: 70000, imeis: ['I6'] }],
        method: 'transfer'
    });
    assert.equal(cashFund(), -120000);
    let supplier = db.getAllData().suppliers.find((s) => s.id === 'S');
    assert.equal(supplier.debt, 0);
    assert.equal(supplier.debt, supplierDebtFromDocs());

    // Phiếu nhập còn nợ: đổi ngang giá không được xóa nợ cũ.
    const unpaid = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 1, price: 50000, imeis: ['I7'] }],
        paid: 0,
        paymentMethod: 'bank'
    }).result;
    assert.equal(db.getAllData().suppliers.find((s) => s.id === 'S').debt, 50000);
    command('exchange_import', {
        importId: unpaid.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I7'] }],
        exchangeItems: [{ code: 'SP', qty: 1, price: 50000, imeis: ['I8'] }],
        method: 'transfer'
    });
    supplier = db.getAllData().suppliers.find((s) => s.id === 'S');
    assert.equal(supplier.debt, 50000);
    assert.equal(supplier.debt, supplierDebtFromDocs());
    assert.equal(cashFund(), -120000);
});
test('supplier debt payment skips the part of an import already offset by a return', () => {
    const first = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 2, price: 50000, imeis: ['I4', 'I5'] }],
        paid: 0,
        paymentMethod: 'cash'
    }).result;
    command('return_import', {
        importId: first.code,
        items: [{ code: 'SP', qty: 1, imeis: ['I4'] }]
    });
    const second = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 2, price: 50000, imeis: ['I6', 'I7'] }],
        paid: 0,
        paymentMethod: 'cash'
    }).result;
    assert.equal(db.getAllData().suppliers.find((s) => s.id === 'S').debt, 150000);

    command('debt', { type: 'chi', branch: 'A', partnerId: 'S', amount: 100000, method: 'cash' });
    let data = db.getAllData();
    // Phiếu đầu chỉ còn nợ 50.000 sau khi trả hàng: không được trả thừa vào đó.
    assert.equal(data.imports.find((i) => i.code === first.code).paid, 50000);
    assert.equal(data.imports.find((i) => i.code === second.code).paid, 50000);
    assert.equal(data.suppliers.find((s) => s.id === 'S').debt, 50000);
    assert.equal(data.suppliers.find((s) => s.id === 'S').debt, supplierDebtFromDocs());

    // Trả hết nợ xong vẫn trả hàng được cho phiếu thứ hai (trước đây bị chặn vì lệch công nợ).
    command('debt', { type: 'chi', branch: 'A', partnerId: 'S', amount: 50000, method: 'cash' });
    const ret = command('return_import', {
        importId: second.code,
        items: [{ code: 'SP', qty: 1, imeis: ['I6'] }]
    }).result;
    assert.equal(ret.debtReduced, 0);
    assert.equal(ret.cashBack, 50000);
    data = db.getAllData();
    assert.equal(data.suppliers.find((s) => s.id === 'S').debt, 0);
    assert.equal(supplierDebtFromDocs(), 0);
});
test('customer debt collection never allocates into COD delivery invoices', () => {
    const delivery = command('deliverySale', {
        branch: 'A',
        customerId: 'C',
        items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        given: 0,
        carrierType: 'self',
        receiverName: 'Người nhận',
        receiverPhone: '0901234567',
        receiverAddress: '1 Lê Lợi'
    }).result;
    const owed = sell({
        given: 0,
        customerId: 'C',
        items: [{ code: 'SP', qty: 1, imeis: ['I2'] }]
    });
    assert.equal(db.getAllData().customers.find((c) => c.id === 'C').debt, 100000);

    command('debt', { type: 'thu', branch: 'A', partnerId: 'C', amount: 100000, method: 'cash' });
    let data = db.getAllData();
    assert.equal(data.invoices.find((i) => i.id === owed.id).paid, 100000);
    assert.equal(data.invoices.find((i) => i.id === delivery.invoice.id).paid, 0);
    assert.equal(data.customers.find((c) => c.id === 'C').debt, 0);

    // Đối soát COD sau đó vẫn ghi đúng phần tiền hàng vào hóa đơn giao hàng.
    command('updateDeliveryStatus', { id: delivery.delivery.id, status: 'handed_over' });
    command('settleDeliveryCod', { id: delivery.delivery.id, method: 'cash' });
    data = db.getAllData();
    assert.equal(data.invoices.find((i) => i.id === delivery.invoice.id).paid, 100000);
    assert.equal(cashFund(), 200000);
});
test('exchange_import stamps every document with the manual exchange time', () => {
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 2, price: 50000, imeis: ['I4', 'I5'] }],
        paid: 100000,
        paymentMethod: 'cash'
    }).result;
    const ex = command('exchange_import', {
        importId: imported.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I4'] }],
        exchangeItems: [{ code: 'SP', qty: 1, price: 70000, imeis: ['I6'] }],
        method: 'cash',
        time: '2026-11-20T09:30'
    }).result;
    const createdAt = new Date(2026, 10, 20, 9, 30).toISOString();
    const data = db.getAllData();
    const ret = data.import_returns.find((r) => r.code === ex.returnCode);
    const newImp = data.imports.find((i) => i.code === ex.exchangeCode);
    const extra = data.cashbook.find((c) => c.category === 'Chi bù đổi hàng NCC');
    for (const doc of [ex, ret, newImp, extra]) {
        assert.equal(doc.time, '20/11/2026 09:30');
        assert.equal(doc.createdAt, createdAt);
    }

    // Thiếu quyền editTime thì không được gửi giờ tùy chỉnh qua đổi hàng NCC.
    const staff = {
        ...admin,
        id: 'WH',
        code: 'WH',
        username: 'wh',
        role: 'warehouse',
        branch: 'A',
        branches: ['A'],
        permissions: { imports: true }
    };
    const withStaff = db.getAllData();
    withStaff.users.push(staff);
    db.saveAllData(withStaff);
    assert.throws(
        () =>
            command(
                'exchange_import',
                {
                    importId: imported.code,
                    returnItems: [{ code: 'SP', qty: 1, imeis: ['I5'] }],
                    exchangeItems: [{ code: 'SP', qty: 1, price: 50000, imeis: ['I7'] }],
                    method: 'cash',
                    time: '2026-11-20T09:30'
                },
                app.revision(),
                crypto.randomUUID(),
                staff
            ),
        { status: 403 }
    );
});
test('exchange_sale honours an edited sale price and requires the posPrice permission', () => {
    const sold = command('sale', {
        branch: 'A',
        items: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        given: 100000,
        paymentMethod: 'cash'
    }).result;
    const data0 = db.getAllData();
    data0.products.push({
        id: 'SP2',
        code: 'SP2',
        name: 'Product 2',
        branch: 'A',
        stock: 5,
        price: 150000,
        costPrice: 80000,
        unit: 'Chiếc',
        category: 'Test',
        status: 'active',
        hasImei: false,
        imeis: [],
        minStock: 0
    });
    db.saveAllData(data0);

    // Sửa giá đổi thành 120.000: hóa đơn mới ghi đúng giá đó, khách chỉ bù 20.000.
    const ex = command('exchange_sale', {
        invoiceId: sold.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I1'] }],
        exchangeItems: [{ code: 'SP2', qty: 1, salePrice: 120000 }],
        method: 'cash'
    }).result;
    assert.equal(ex.exchangeValue, 120000);
    assert.equal(ex.net, 20000);
    assert.equal(cashFund(), 120000);
    const newInv = db.getAllData().invoices.find((i) => i.code === ex.exchangeCode);
    assert.equal(newInv.items[0].price, 120000);
    assert.equal(newInv.items[0].total, 120000);
    assert.equal(newInv.paid, 120000);

    // Nhân viên không có quyền `posPrice` không được tự đổi giá.
    const cashier = {
        ...admin,
        id: 'CASHIER2',
        code: 'CASHIER2',
        username: 'cashier2',
        role: 'cashier',
        branch: 'A',
        branches: ['A'],
        permissions: { invoices: true, pos: true }
    };
    const data1 = db.getAllData();
    data1.users.push(cashier);
    db.saveAllData(data1);
    const savedAdmin = admin;
    admin = db.getAllData().users.find((u) => u.id === 'CASHIER2');
    try {
        const sold2 = command('sale', {
            branch: 'A',
            items: [{ code: 'SP', qty: 1, imeis: ['I2'] }],
            given: 100000,
            paymentMethod: 'cash'
        }).result;
        assert.throws(
            () =>
                command('exchange_sale', {
                    invoiceId: sold2.code,
                    returnItems: [{ code: 'SP', qty: 1, imeis: ['I2'] }],
                    exchangeItems: [{ code: 'SP2', qty: 1, salePrice: 100000 }],
                    method: 'cash'
                }),
            { status: 403 }
        );
    } finally {
        admin = savedAdmin;
    }
});

test('exchange on a partly-unpaid document only moves real money', () => {
    const data0 = db.getAllData();
    for (const [code, price] of [
        ['X100', 100000],
        ['X150', 150000]
    ])
        data0.products.push({
            id: code,
            code,
            name: code,
            branch: 'A',
            stock: 5,
            price,
            costPrice: 10000,
            unit: 'Chiếc',
            category: 'Test',
            status: 'active',
            hasImei: false,
            imeis: [],
            minStock: 0
        });
    db.saveAllData(data0);

    // Hóa đơn 150k còn nợ toàn bộ, đổi xuống 100k: không được chi tiền cho khách.
    const unpaid = command('sale', {
        branch: 'A',
        customerId: 'C',
        items: [{ code: 'X150', qty: 1 }],
        given: 0,
        paymentMethod: 'cash'
    }).result;
    command('exchange_sale', {
        invoiceId: unpaid.code,
        returnItems: [{ code: 'X150', qty: 1 }],
        exchangeItems: [{ code: 'X100', qty: 1 }],
        method: 'cash'
    });
    assert.equal(cashFund(), 0);
    assert.equal(db.getAllData().customers.find((c) => c.id === 'C').debt, 100000);
    assert.equal(customerDebtFromDocs(), 100000);

    // Hóa đơn 150k đã trả 50k, đổi xuống 100k: không hoàn tiền, khách còn nợ 50k của hóa đơn mới.
    const partial = command('sale', {
        branch: 'A',
        customerId: 'C',
        items: [{ code: 'X150', qty: 1 }],
        given: 50000,
        paymentMethod: 'cash'
    }).result;
    command('exchange_sale', {
        invoiceId: partial.code,
        returnItems: [{ code: 'X150', qty: 1 }],
        exchangeItems: [{ code: 'X100', qty: 1 }],
        method: 'cash'
    });
    assert.equal(cashFund(), 50000);
    assert.equal(db.getAllData().customers.find((c) => c.id === 'C').debt, 150000);
    assert.equal(customerDebtFromDocs(), 150000);
});

test('exchange_import on an unpaid import never books a supplier refund', () => {
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 1, price: 50000, imeis: ['I4'] }],
        paid: 0,
        paymentMethod: 'bank'
    }).result;
    command('exchange_import', {
        importId: imported.code,
        returnItems: [{ code: 'SP', qty: 1, imeis: ['I4'] }],
        exchangeItems: [{ code: 'SP', qty: 1, price: 30000, imeis: ['I6'] }],
        method: 'transfer'
    });
    assert.equal(cashFund(), 0);
    const supplier = db.getAllData().suppliers.find((s) => s.id === 'S');
    assert.equal(supplier.debt, 30000);
    assert.equal(supplier.debt, supplierDebtFromDocs());
});

test('return_import ignores a client-supplied settleInCash flag', () => {
    const imported = command('import', {
        branch: 'A',
        supplierCode: 'S',
        items: [{ code: 'SP', qty: 1, price: 50000, imeis: ['I4'] }],
        paid: 50000,
        paymentMethod: 'bank'
    }).result;
    command('return_import', {
        importId: imported.code,
        items: [{ code: 'SP', qty: 1, imeis: ['I4'] }],
        refundMethod: 'cash',
        settleInCash: false
    });
    // NCC phải hoàn 50k và phải có phiếu thu, kể cả khi client cố tắt.
    assert.equal(cashFund(), 0);
    assert.equal(db.getAllData().cashbook.filter((c) => c.category === 'Trả hàng nhập').length, 1);
});

test('a normal partial return keeps the invoice paid amount and customer debt consistent', () => {
    const data0 = db.getAllData();
    data0.products[0].hasImei = false;
    data0.products[0].imeis = [];
    db.saveAllData(data0);
    const sold = command('sale', {
        branch: 'A',
        customerId: 'C',
        items: [{ code: 'SP', qty: 2 }],
        given: 40000,
        paymentMethod: 'cash'
    }).result;
    command('return', {
        invoiceId: sold.code,
        items: [{ code: 'SP', qty: 1 }],
        refundMethod: 'cash'
    });
    const inv = db.getAllData().invoices.find((i) => i.code === sold.code);
    assert.equal(inv.paid, 40000);
    assert.equal(db.getAllData().customers.find((c) => c.id === 'C').debt, 60000);
    assert.equal(customerDebtFromDocs(), 60000);
});

test('self-delivery lifecycle: no VTP task, COD settlement books cashbook receipt, returnDelivery restores IMEI, and /api/invoices filters channel', async () => {
    const targetImei = db.getAllData().products[0].imeis[0];
    const selfRes = command('deliverySale', {
        branch: 'A',
        items: [{ code: 'SP', qty: 1, imeis: [targetImei] }],
        given: 0,
        carrierType: 'self',
        carrierName: 'Grab / Ahamove / XanhSM',
        shipperName: 'Anh Tài Xế',
        shipperPhone: '0911222333',
        shipmentCode: 'GRAB-8899',
        shippingFeeToCustomer: 25000,
        receiverName: 'Trần Thị Khách',
        receiverPhone: '0988777666',
        receiverAddress: '45 Nguyễn Huệ, Q1'
    }).result;

    assert.equal(selfRes.delivery.carrierType, 'self');
    assert.equal(selfRes.delivery.shipmentCode, 'GRAB-8899');
    assert.equal(
        db.getAllData().delivery_tasks.some((t) => t.deliveryId === selfRes.delivery.id),
        false
    );

    command('updateDeliveryStatus', { id: selfRes.delivery.id, status: 'handed_over' });
    const settled = command('settleDeliveryCod', {
        id: selfRes.delivery.id,
        method: 'transfer'
    }).result;
    assert.equal(settled.status, 'delivered');
    assert.equal(settled.codStatus, 'settled');
    const codVoucher = db
        .getAllData()
        .cashbook.find((c) => c.invoiceId === selfRes.invoice.id && c.category === 'Thu hộ COD');
    assert.ok(codVoucher);
    assert.equal(codVoucher.amount, selfRes.delivery.codRequested);

    const secondImei = db.getAllData().products[0].imeis[0];
    const retOrder = command('deliverySale', {
        branch: 'A',
        items: [{ code: 'SP', qty: 1, imeis: [secondImei] }],
        given: 30000,
        paymentMethod: 'cash',
        carrierType: 'self',
        receiverName: 'Khách Hoàn Hàng',
        receiverPhone: '0977000111',
        receiverAddress: 'Hà Nội'
    }).result.delivery;
    command('updateDeliveryStatus', { id: retOrder.id, status: 'handed_over' });
    command('updateDeliveryStatus', { id: retOrder.id, status: 'returning' });
    const returned = command('returnDelivery', { id: retOrder.id }).result;
    assert.equal(returned.status, 'returned');
    assert.ok(db.getAllData().products[0].imeis.includes(secondImei));

    sell();
    const login = await request('POST', '/api/login', {
        username: 'admin',
        password: 'Test-password-123'
    });
    const cookie = login.headers['set-cookie'].split(';')[0];
    const onlyCounter = await request(
        'GET',
        '/api/invoices?branch=A&channel=counter',
        undefined,
        cookie
    );
    const onlyDelivery = await request(
        'GET',
        '/api/invoices?branch=A&channel=delivery',
        undefined,
        cookie
    );
    assert.equal(onlyCounter.status, 200);
    assert.equal(onlyDelivery.status, 200);
    assert.ok(onlyCounter.json.rows.length >= 1);
    assert.ok(onlyDelivery.json.rows.length >= 2);
    assert.ok(onlyCounter.json.rows.every((r) => r.channel === 'counter'));
    assert.ok(onlyDelivery.json.rows.every((r) => r.channel === 'delivery'));
});

test('Viettel Post config saves over the real API and webhook always answers 200', async () => {
    const login = await request('POST', '/api/login', {
        username: 'admin',
        password: 'Test-password-123'
    });
    const cookie = login.headers['set-cookie'].split(';')[0];
    const csrf = { 'x-nkiot-csrf': login.json.csrfToken };
    const saved = await request(
        'POST',
        '/api/vtp/config',
        {
            baseUrl: 'https://partnerdev.viettelpost.vn',
            username: '0933177454',
            password: 'pw-secret',
            webhookSecret: 'wh-secret'
        },
        cookie,
        csrf
    );
    assert.equal(saved.status, 200, saved.body);
    assert.equal(saved.json.config.configured, true);
    assert.ok(!saved.body.includes('pw-secret'), 'không trả mật khẩu về trình duyệt');

    // "Kiểm tra kết nối" của hãng có thể gửi body rỗng: vẫn phải nhận 200.
    const empty = await request('POST', '/api/vtp/webhook');
    assert.equal(empty.status, 200);
    assert.equal(empty.json.recorded, false);
    const bad = await request('POST', '/api/vtp/webhook', {
        DATA: { ORDER_NUMBER: 'X', ORDER_STATUS: 200 },
        TOKEN: 'wrong'
    });

    test('deliverySale falls back to branch address when sender address is empty', () => {
        const data = db.getAllData();
        data.branches.find((b) => b.id === 'A').address = '12 Lê Lợi, Q1';
        data.branches.find((b) => b.id === 'A').phone = '0911111111';
        db.saveAllData(data);
        const res = command('deliverySale', {
            branch: 'A',
            items: [{ code: 'SP', qty: 1 }],
            carrierType: 'viettelpost',
            receiverName: 'Khách',
            receiverPhone: '0987654321',
            receiverAddress: 'Đường Nguyễn Huệ, Q1'
        }).result;
        assert.equal(res.delivery.senderAddress, '12 Lê Lợi, Q1');
        assert.equal(res.delivery.senderPhone, '0911111111');
        assert.equal(res.delivery.senderName, 'A');
    });

    test('requeue endpoint resets a failed create_order task and answers 200', async () => {
        const res = command('deliverySale', {
            branch: 'A',
            items: [{ code: 'SP', qty: 1 }],
            carrierType: 'viettelpost',
            receiverName: 'Khách',
            receiverPhone: '0987654321',
            receiverAddress: 'Đường Nguyễn Huệ, Q1'
        }).result;
        const deliveryId = res.delivery.id;
        db.getDb()
            .prepare(
                "UPDATE delivery_tasks SET status='failed', lastError='Sender address is required' WHERE deliveryId=?"
            )
            .run(deliveryId);
        const login = await request('POST', '/api/login', {
            username: 'admin',
            password: 'Test-password-123'
        });
        const cookie = login.headers['set-cookie'].split(';')[0];
        const requeued = await request('POST', '/api/vtp/requeue', { id: deliveryId }, cookie, {
            'x-nkiot-csrf': login.json.csrfToken
        });
        assert.equal(requeued.status, 200, requeued.body);
        const task = db
            .getDb()
            .prepare('SELECT status, lastError FROM delivery_tasks WHERE deliveryId=?')
            .get(deliveryId);
        assert.equal(task.status, 'pending');
        assert.equal(task.lastError, '');
    });

    assert.equal(bad.status, 200);
    assert.equal(bad.json.reason, 'invalid_secret');
    const ok = await request('POST', '/api/vtp/webhook', {
        DATA: { ORDER_NUMBER: 'NOPE', ORDER_STATUS: 200 },
        TOKEN: 'wh-secret'
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.reason, 'unknown_shipment');

    test('Viettel Post label and action endpoints validate the delivery order', async () => {
        const login = await request('POST', '/api/login', {
            username: 'admin',
            password: 'Test-password-123'
        });
        const cookie = login.headers['set-cookie'].split(';')[0];
        const csrf = { 'x-nkiot-csrf': login.json.csrfToken };

        // Đơn không tồn tại
        const missingLabel = await request('POST', '/api/vtp/label', { id: 'NOPE' }, cookie, csrf);
        assert.equal(missingLabel.status, 404);
        const missingAction = await request(
            'POST',
            '/api/vtp/action',
            { id: 'NOPE', action: 'cancel' },
            cookie,
            csrf
        );
        assert.equal(missingAction.status, 409);
        assert.match(missingAction.json.error, /Không tìm thấy vận đơn/);

        // Thao tác không hợp lệ
        const badAction = await request(
            'POST',
            '/api/vtp/action',
            { id: 'NOPE', action: 'bogus' },
            cookie,
            csrf
        );
        assert.equal(badAction.status, 409);

        // Đơn VTP chưa có mã vận đơn: không in nhãn / không hủy qua hãng được
        const res = command('deliverySale', {
            branch: 'A',
            items: [{ code: 'SP', qty: 1 }],
            carrierType: 'viettelpost',
            receiverName: 'Khách',
            receiverPhone: '0987654321',
            receiverAddress: 'Đường Nguyễn Huệ, Q1'
        }).result;
        const deliveryId = res.delivery.id;
        const labelNoCode = await request(
            'POST',
            '/api/vtp/label',
            { id: deliveryId },
            cookie,
            csrf
        );
        assert.equal(labelNoCode.status, 409);
        assert.match(labelNoCode.json.error, /chưa có mã vận đơn/);
        const cancelNoCode = await request(
            'POST',
            '/api/vtp/action',
            { id: deliveryId, action: 'cancel' },
            cookie,
            csrf
        );
        assert.equal(cancelNoCode.status, 409);
        assert.match(cancelNoCode.json.error, /chưa có mã vận đơn/);
    });

    test('Viettel Post quote, edit and batch label endpoints respond safely', async () => {
        const login = await request('POST', '/api/login', {
            username: 'admin',
            password: 'Test-password-123'
        });
        const cookie = login.headers['set-cookie'].split(';')[0];
        const csrf = { 'x-nkiot-csrf': login.json.csrfToken };
        const H = [cookie, csrf];

        // Chưa cấu hình VTP: trả 200 với quote null thay vì lỗi chặn bán hàng
        const quote = await request(
            'POST',
            '/api/vtp/quote',
            { senderAddress: 'A', receiverAddress: 'B', weightGram: 200, service: 'VCN' },
            ...H
        );
        assert.equal(quote.status, 200);
        assert.equal(quote.json.success, true);
        assert.equal(quote.json.quote, null);

        // Sửa vận đơn không tồn tại
        const edit = await request('POST', '/api/vtp/edit', { id: 'NOPE', note: 'x' }, ...H);
        assert.equal(edit.status, 409);
        assert.match(edit.json.error, /Không tìm thấy vận đơn/);

        // In hàng loạt khi không có đơn nào có mã
        const batch = await request('POST', '/api/vtp/label-batch', { ids: [] }, ...H);
        assert.equal(batch.status, 409);
        assert.match(batch.json.error, /Không có vận đơn nào/);
    });

    test('delivery status history is append-only and older rows survive snapshot saves', () => {
        const d = db.getDb();
        d.exec('DELETE FROM delivery_status_history');
        const ins = d.prepare(
            'INSERT INTO delivery_status_history (id, deliveryId, orderNumber, statusCode, statusName, statusDate, receivedAt) VALUES (?,?,?,?,?,?,?)'
        );
        d.exec('BEGIN');
        for (let i = 0; i < 2200; i++)
            ins.run(`H${i}`, 'GHX', 'VPX', 200, `s${i}`, String(i), String(i));
        d.exec('COMMIT');
        const count = () => d.prepare('SELECT COUNT(*) AS n FROM delivery_status_history').get().n;
        assert.equal(count(), 2200);

        // Lưu snapshot (như mỗi giao dịch POS) không được xoá lịch sử cũ
        db.saveAllData(db.getAllData());
        assert.equal(count(), 2200, 'không được cắt bớt lịch sử khi lưu snapshot');
        assert.ok(
            d.prepare("SELECT 1 FROM delivery_status_history WHERE id='H0'").get(),
            'dòng cũ nhất vẫn còn'
        );
        const newest = db.getAllData().delivery_status_history[0];
        assert.equal(newest.id, 'H2199', 'vẫn đọc mới nhất trước');
    });

    test('Viettel Post delivery APIs reject an order from another branch', async () => {
        // Nhân viên chỉ thuộc chi nhánh B
        const data = db.getAllData();
        data.users.push({
            id: 'SHIPB',
            code: 'SHIPB',
            name: 'Ship B',
            username: 'shipb',
            password: hashPassword('Test-password-123'),
            role: 'staff',
            status: 'active',
            permissions: { shipping: true },
            branch: 'B',
            branches: ['B']
        });
        db.saveAllData(data);

        // Đơn thuộc chi nhánh A
        const order = command('deliverySale', {
            branch: 'A',
            items: [{ code: 'SP', qty: 1 }],
            carrierType: 'viettelpost',
            receiverName: 'Khách',
            receiverPhone: '0987654321',
            receiverAddress: 'Đường Nguyễn Huệ, Q1'
        }).result.delivery;

        const login = await request('POST', '/api/login', {
            username: 'shipb',
            password: 'Test-password-123'
        });
        const cookie = login.headers['set-cookie'].split(';')[0];
        const csrf = { 'x-nkiot-csrf': login.json.csrfToken };
        for (const [path, payload] of [
            ['/api/vtp/label', { id: order.id }],
            ['/api/vtp/edit', { id: order.id, note: 'x' }],
            ['/api/vtp/action', { id: order.id, action: 'cancel' }],
            ['/api/vtp/requeue', { id: order.id }],
            ['/api/vtp/label-batch', { ids: [order.id] }]
        ]) {
            const res = await request('POST', path, payload, cookie, csrf);
            assert.equal(res.status, 403, `${path} phải chặn chi nhánh khác: ${res.body}`);
        }
    });

    test('manual Viettel Post shipment keeps the entered code and skips create-order task', () => {
        const res = command('deliverySale', {
            branch: 'A',
            items: [{ code: 'SP', qty: 1 }],
            carrierType: 'viettelpost',
            manualShipment: true,
            shipmentCode: '157254127143',
            receiverName: 'Khách',
            receiverPhone: '0987654321',
            receiverAddress: 'Đường Nguyễn Huệ, Q1'
        }).result;
        const order = res.delivery;
        assert.equal(order.carrierType, 'viettelpost');
        assert.equal(order.status, 'confirmed', 'đơn nhập tay bắt đầu ở Chờ lấy hàng');
        assert.equal(order.shipmentCode, '157254127143');
        assert.equal(order.manualShipment, true);
        assert.equal(
            db.getAllData().delivery_tasks.some((t) => t.deliveryId === order.id),
            false,
            'không tạo tác vụ tạo vận đơn'
        );

        // Thiếu mã vận đơn khi chọn Viettel Post nhập tay
        assert.throws(
            () =>
                command('deliverySale', {
                    branch: 'A',
                    items: [{ code: 'SP', qty: 1 }],
                    carrierType: 'viettelpost',
                    manualShipment: true,
                    receiverName: 'Khách',
                    receiverPhone: '0987654321',
                    receiverAddress: 'Q1'
                }),
            /mã vận đơn/i
        );

        // Trùng mã vận đơn với đơn đang hoạt động
        assert.throws(
            () =>
                command('deliverySale', {
                    branch: 'A',
                    items: [{ code: 'SP', qty: 1 }],
                    carrierType: 'viettelpost',
                    manualShipment: true,
                    shipmentCode: '157254127143',
                    receiverName: 'Khách',
                    receiverPhone: '0987654321',
                    receiverAddress: 'Q1'
                }),
            /đã dùng/
        );
    });
});
