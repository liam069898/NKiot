'use strict';
require('./test-env');
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Readable } = require('node:stream');
const { JSDOM } = require('jsdom');

const db = require('../db');
const app = require('../application');
const server = require('../server');
const delivery = require('../delivery-service');
const vtp = require('../viettelpost-client');
const vtpConfig = require('../viettelpost-config');
const openApi = require('../open-api-service');
const backup = require('../backup');
const { hashPassword } = require('../security');
const { safeMediaUrl, RETAIL_CUSTOMER_CODE } = require('../constants');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const scripts = [
    'constants.js',
    'catalog-patch.js',
    'ui-safety.js',
    'client-store.js',
    'app-utils.js',
    'app-reports.js',
    'app-export.js',
    'app.js'
].map((name) =>
    fs
        .readFileSync(path.join(root, name), 'utf8')
        .replace("window.addEventListener('DOMContentLoaded', initApp);", '')
);

function reqRes(method, url, body, cookie = '', headers = {}) {
    return new Promise((resolve) => {
        const chunks = body !== undefined ? [Buffer.from(JSON.stringify(body))] : [];
        const req = Readable.from(chunks);
        req.method = method;
        req.url = url;
        req.socket = { remoteAddress: '127.0.0.1' };
        req.headers = {
            host: 'localhost:3000',
            ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
            ...(cookie ? { cookie } : {}),
            ...headers
        };
        let status = 200;
        const outHeaders = {};
        const outChunks = [];
        const res = {
            headersSent: false,
            setHeader(k, v) {
                outHeaders[k.toLowerCase()] = v;
            },
            writeHead(code, hdrs = {}) {
                status = code;
                for (const [k, v] of Object.entries(hdrs)) outHeaders[k.toLowerCase()] = v;
                this.headersSent = true;
            },
            end(data) {
                if (data) outChunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
                const text = Buffer.concat(outChunks).toString('utf8');
                let json = null;
                try {
                    json = JSON.parse(text);
                } catch {}
                resolve({ status, headers: outHeaders, body: text, json });
            }
        };
        server.handler(req, res);
    });
}

function seedCore() {
    db.initDb();
    server.__resetSessionCacheForTest();
    const data = db.getAllData();
    data.branches = [
        { id: 'A', code: 'CN01', name: 'A', address: '1 Lê Lợi', phone: '0901', isDefault: true },
        { id: 'B', code: 'CN02', name: 'B', address: '2 Lê Lợi', phone: '0902', isDefault: false }
    ];
    data.users = [
        {
            id: 'ADMIN',
            code: 'ADMIN',
            name: 'Admin',
            username: 'admin',
            password: hashPassword('Test-password-123'),
            phone: '',
            role: 'admin',
            status: 'active',
            permissions: {},
            branch: 'A',
            branches: ['A', 'B']
        },
        {
            id: 'STAFFA',
            code: 'STAFFA',
            name: 'Staff A',
            username: 'staffa',
            password: hashPassword('Test-password-123'),
            phone: '0911111111',
            role: 'cashier',
            status: 'active',
            permissions: {
                pos: true,
                invoices: true,
                imports: true,
                cashbook: true,
                reports: true,
                products: true,
                transfers: true
            },
            branch: 'A',
            branches: ['A']
        }
    ];
    data.products = [
        {
            id: 'SP1_A',
            code: 'SP1',
            name: 'Sản phẩm 1',
            category: 'Điện thoại',
            unit: 'Chiếc',
            costPrice: 100000,
            price: 150000,
            stock: 10,
            minStock: 1,
            branch: 'A',
            hasImei: false,
            imeis: [],
            imeiDetails: {},
            status: 'active'
        },
        {
            id: 'SP1_B',
            code: 'SP1',
            name: 'Sản phẩm 1',
            category: 'Điện thoại',
            unit: 'Chiếc',
            costPrice: 100000,
            price: 150000,
            stock: 5,
            minStock: 1,
            branch: 'B',
            hasImei: false,
            imeis: [],
            imeiDetails: {},
            status: 'active'
        }
    ];
    data.suppliers = [
        { id: 'NCC1', code: 'NCC1', name: 'NCC A', phone: '0988', debt: 0, totalBought: 0 }
    ];
    data.customers = [
        { id: 'KH0011', code: RETAIL_CUSTOMER_CODE, name: 'Khách lẻ', phone: '', debt: 0 }
    ];
    data.invoices = [];
    data.imports = [];
    data.returns = [];
    data.import_returns = [];
    data.exchanges = [];
    data.transfers = [];
    data.stocktakes = [];
    data.cashbook = [];
    data.delivery_orders = [];
    data.shared_products = [];
    data.settings = { storeName: 'NKiot', branch: 'A' };
    db.saveAllData(data);
    db.getDb().prepare("DELETE FROM app_meta WHERE key IN ('tenant_status','vtp_config')").run();
    return data;
}

function cmd(user, requestId, type, payload) {
    return app.transact(user, {
        requestId: requestId.padEnd(20, '0'),
        revision: app.revision(),
        type,
        payload
    });
}

beforeEach(() => {
    seedCore();
});

after(() => {
    db.closeDb();
});

test('project() isolates cashbook, returns, import_returns, and exchanges by branch', () => {
    const data = db.getAllData();
    data.cashbook = [
        { id: 'CB1', code: 'PT1', type: 'thu', amount: 100, branch: 'A', time: '01/01/2026' },
        { id: 'CB2', code: 'PC2', type: 'chi', amount: 200, branch: 'B', time: '01/01/2026' }
    ];
    data.returns = [
        { id: 'R1', code: 'TH1', branch: 'A', items: [] },
        { id: 'R2', code: 'TH2', branch: 'B', items: [] }
    ];
    data.import_returns = [
        { id: 'IR1', code: 'PTN1', branch: 'A', items: [] },
        { id: 'IR2', code: 'PTN2', branch: 'B', items: [] }
    ];
    data.exchanges = [
        { id: 'EX1', code: 'DH1', branch: 'A', items: [] },
        { id: 'EX2', code: 'DH2', branch: 'B', items: [] }
    ];
    const staffA = data.users.find((u) => u.id === 'STAFFA');
    const view = app.project(data, staffA);
    assert.deepEqual(
        view.cashbook.map((x) => x.id),
        ['CB1']
    );
    assert.deepEqual(
        view.returns.map((x) => x.id),
        ['R1']
    );
    assert.deepEqual(
        view.import_returns.map((x) => x.id),
        ['IR1']
    );
    assert.deepEqual(
        view.exchanges.map((x) => x.id),
        ['EX1']
    );
});

test('cancelImport blocks cancellation after debt-only import_return (cashBack = 0)', () => {
    const admin = db.getAllData().users[0];
    const imp = cmd(admin, 'req-import-0001', 'import', {
        branch: 'A',
        supplierCode: 'NCC1',
        paid: 0,
        paymentMethod: 'cash',
        items: [{ code: 'SP1', qty: 4, price: 100000 }]
    }).result;
    cmd(admin, 'req-imp-ret-0001', 'return_import', {
        importId: imp.id,
        refundMethod: 'cash',
        items: [{ code: 'SP1', qty: 2 }],
        reason: 'Lỗi'
    });
    assert.throws(
        () => cmd(admin, 'req-imp-cancel-0001', 'cancel_import', { importId: imp.id }),
        /trả\/đổi hàng|đối soát/i
    );
});

test('suspended tenant rejects existing persistent sessions and empty username login is blocked', async () => {
    const blankLogin = await reqRes('POST', '/api/login', {
        username: '',
        password: 'Test-password-123'
    });
    assert.equal(blankLogin.status, 401);

    const login = await reqRes('POST', '/api/login', {
        username: 'admin',
        password: 'Test-password-123'
    });
    assert.equal(login.status, 200);
    const cookie = login.headers['set-cookie'].split(';')[0];

    const okBefore = await reqRes('GET', '/api/data', undefined, cookie);
    assert.equal(okBefore.status, 200);

    db.getDb()
        .prepare(
            "INSERT OR REPLACE INTO app_meta (key, value) VALUES ('tenant_status', 'suspended')"
        )
        .run();

    const blockedAfter = await reqRes('GET', '/api/data', undefined, cookie);
    assert.equal(blockedAfter.status, 401);
});

test('execute validates returnItems/exchangeItems and rejects null entries with 422 instead of 500', () => {
    const admin = db.getAllData().users[0];
    assert.throws(
        () =>
            cmd(admin, 'req-ex-null-0001', 'exchange_sale', {
                invoiceId: 'NONE',
                returnItems: [null],
                exchangeItems: []
            }),
        (err) => err.status === 400 || err.status === 422
    );
    assert.throws(
        () =>
            cmd(admin, 'req-ex-null-0002', 'exchange_import', {
                importId: 'NONE',
                returnItems: [],
                exchangeItems: [null]
            }),
        (err) => err.status === 400 || err.status === 422
    );
});

test('safeMediaUrl rejects leading-dot /uploads/ paths', () => {
    assert.equal(safeMediaUrl('/uploads/..'), '');
    assert.equal(safeMediaUrl('/uploads/.'), '');
    assert.equal(safeMediaUrl('/uploads/.env'), '');
    assert.equal(safeMediaUrl('/uploads/valid-image_1.jpg'), '/uploads/valid-image_1.jpg');
});

test('vtp config encrypts webhookSecret and invalidates cached token on credential change', () => {
    vtpConfig.saveConfig({
        baseUrl: 'https://partnerdev.viettelpost.vn',
        username: 'acc1',
        password: 'pw1',
        webhookSecret: 'super-secret-wh'
    });
    vtpConfig.saveToken('cached-long-token');
    const rawStored = vtpConfig.getConfig();
    assert.ok(rawStored.webhookSecret.startsWith('enc:'), 'webhookSecret phải được mã hóa');
    assert.equal(vtpConfig.getResolvedConfig().webhookSecret, 'super-secret-wh');
    assert.equal(vtpConfig.getResolvedConfig().token, 'cached-long-token');

    vtpConfig.saveConfig({ username: 'acc2' });
    assert.equal(
        vtpConfig.getResolvedConfig().token,
        '',
        'đổi tài khoản phải xóa token dài hạn cũ'
    );
});

test('batchLabelUrl does not overwrite individual order printCodes', async () => {
    const now = new Date().toISOString();
    const d = db.getDb();
    for (const [id, br, code] of [
        ['GH-A', 'A', 'VP-A'],
        ['GH-B', 'B', 'VP-B']
    ]) {
        d.prepare(
            `INSERT INTO delivery_orders (id, invoiceId, branch, code, receiverName, receiverPhone, receiverAddress,
              paymentType, weightGram, productType, productTotal, prepaid, codRequested,
              shipmentReference, shipmentCode, status, createdAt, updatedAt, extra)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).run(
            id,
            `HD-${id}`,
            br,
            id,
            'Khách',
            '0901',
            'HCM',
            3,
            500,
            'HH',
            100000,
            0,
            100000,
            id,
            code,
            'submitted',
            now,
            now,
            JSON.stringify({ carrierType: 'viettelpost' })
        );
    }
    const orig = vtp.printingCode;
    vtp.printingCode = async () => ({ message: 'BATCH-SECRET-CODE' });
    process.env.NKIOT_VTP_BASE_URL = 'https://partnerdev.viettelpost.vn';
    try {
        const out = await delivery.batchLabelUrl(['GH-A', 'GH-B'], { size: 'A5' });
        assert.match(out.url, /bill=BATCH-SECRET-CODE/);
        const rowA = d.prepare('SELECT printCode FROM delivery_orders WHERE id=?').get('GH-A');
        assert.equal(rowA.printCode, '', 'không ghi đè printCode đơn lẻ bằng mã lô');
    } finally {
        vtp.printingCode = orig;
        delete process.env.NKIOT_VTP_BASE_URL;
    }
});

test('open API ignores empty min_price/max_price params instead of filtering <= 0', () => {
    const admin = db.getAllData().users[0];
    const created = openApi.createToken(admin, { name: 'T1', branchIds: ['A'] });
    const { tokenRecord } = openApi.authenticateOpenRequest({
        headers: { authorization: `Bearer ${created.token}` }
    });
    const res = openApi.getOpenProducts(tokenRecord, new URLSearchParams('min_price=&max_price='));
    assert.ok(res.data.length >= 1, 'tham số giá rỗng không được lọc thành <= 0');
});

test('backup pruneBackups returns removed list and validates both keep limits upfront', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nkiot-prune-reg-'));
    try {
        fs.writeFileSync(path.join(dir, 'daily-20261101.db'), 'x');
        fs.writeFileSync(path.join(dir, 'daily-20261102.db'), 'x');
        assert.throws(() => backup.pruneBackups(dir, { dailyKeep: 1, weeklyKeep: 0 }));
        assert.equal(fs.readdirSync(dir).length, 2, 'không xóa bản ngày khi weeklyKeep lỗi');

        const res = backup.pruneBackups(dir, { dailyKeep: 1, weeklyKeep: 1 });
        assert.deepEqual(res.removed, ['daily-20261101.db']);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('frontend security & UX regressions: XSS escaping, report CSV href, parseVND, POS discount & ALL_BRANCHES', () => {
    const dom = new JSDOM(html, { url: 'http://localhost:3000/', runScripts: 'outside-only' });
    const w = dom.window;
    w.eval = (code) => vm.runInContext(code, dom.getInternalVMContext());
    w.confirm = () => true;
    w.prompt = () => null;
    w.print = () => {};
    w.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ success: true, authenticated: false })
    });
    w.URL.createObjectURL = () => 'blob:mock-report-csv';
    w.URL.revokeObjectURL = () => {};
    try {
        for (const src of scripts) w.eval(src);

        // 1. renderHTML escapes single quotes even inside longer JS string literals
        const safeBtn = String(
            w.renderHTML`<button onclick="vtpOrderAction('GH1', 'cancel', { message: 'Hủy ${"VP1'});alert(1);//"}?' })">X</button>`
        );
        assert.match(safeBtn, /\\&#39;/, 'phải escape nháy đơn trong chuỗi JS lồng');

        // 2. renderProductDetailHtml escapes prod.unit and JS-escapes prod.code
        const detailHtml = String(
            w.renderProductDetailHtml({
                code: "SP');alert(1);//",
                name: 'Test',
                unit: '<img src=x onerror=alert(1)>',
                stock: 5,
                minStock: 2,
                price: 100000,
                costPrice: 50000,
                branch: 'A',
                hasImei: false,
                imeis: []
            })
        );
        assert.ok(!detailHtml.includes('<img src=x'), 'prod.unit không được chèn HTML thô');
        assert.match(detailHtml, /editProductFromDetail\('SP\\&#39;\)/);

        // 3. parseVND("-") returns 0 instead of NaN
        assert.equal(w.parseVND('-'), 0);
        assert.equal(w.parseVND('-100.000'), -100000);

        // 4. exportCurrentReport sets link.href before clicking
        w.document.getElementById('rep-table-thead').innerHTML = '<tr><th>Col</th></tr>';
        w.document.getElementById('rep-table-tbody').innerHTML = '<tr><td>Val</td></tr>';
        let clickedHref = '';
        const origCreate = w.document.createElement.bind(w.document);
        w.document.createElement = (tag) => {
            const el = origCreate(tag);
            if (String(tag).toLowerCase() === 'a') {
                el.click = () => {
                    clickedHref = el.getAttribute('href') || el.href;
                };
            }
            return el;
        };
        w.exportCurrentReport();
        assert.equal(clickedHref, 'blob:mock-report-csv');

        // 5. POS VND discount parses 100.000 as 100000 and clamps/recomputes on cart changes
        w.eval(`
            KVStore.user = { id: 'ADMIN', role: 'admin', permissions: { pos: true, posPrice: true } };
            KVStore.data = {
                branches: [{ id: 'A', name: 'A', isDefault: true }],
                products: [
                    {
                        id: 'SP1_A',
                        code: 'SP1',
                        name: 'SP1',
                        price: 500000,
                        costPrice: 300000,
                        stock: 10,
                        branch: 'A',
                        hasImei: false,
                        imeis: [],
                        status: 'active'
                    }
                ],
                customers: [],
                invoices: [],
                settings: { branch: ALL_BRANCHES }
            };
        `);
        // Entering POS from ALL_BRANCHES auto-switches to concrete branch
        w.switchView('pos');
        assert.equal(w.getCurrentBranch(), 'A');

        w.addPosCartItem(w.eval('KVStore.data.products[0]'));
        w.eval("posDiscountType = 'vnd'");
        w.handlePosDiscountInput('100.000');
        assert.equal(w.eval('state.posTabs[0].discount'), 100000);

        w.eval("posDiscountType = 'percent'");
        w.handlePosDiscountInput('10');
        assert.equal(w.eval('state.posTabs[0].discount'), 50000);
        w.changePosQty('SP1', 1);
        assert.equal(w.eval('state.posTabs[0].discount'), 100000, 'phải tính lại 10% khi tăng SL');
    } finally {
        w.close();
    }
});
