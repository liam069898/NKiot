'use strict';
require('./test-env');
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
    os = require('node:os'),
    path = require('node:path'),
    vm = require('node:vm');
const { PassThrough } = require('node:stream');
const { JSDOM } = require('jsdom');
process.env.NKIOT_DB_PATH = process.env.MINIKIOT_DB_PATH = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'minikiot-integration-')),
    'test.db'
);
process.env.MINIKIOT_ADMIN_PASSWORD = 'Test-password-123';
const db = require('../db'),
    application = require('../application'),
    { handler } = require('../server');
const { hashPassword } = require('../security');
const seed = () => {
    const d = JSON.parse(JSON.stringify(require('../data').defaultData));
    for (const table of db.ENTITY_TABLES)
        if (!['branches', 'categories'].includes(table)) d[table] = [];
    d.products = [
        {
            id: 'P',
            code: 'P',
            name: 'Product',
            category: 'Test',
            price: 100000,
            costPrice: 50000,
            stock: 3,
            minStock: 0,
            unit: 'Chiếc',
            barcode: '',
            status: 'active',
            branch: 'Kalo HCM',
            hasImei: true,
            imeis: ['S1', 'S2', 'S3']
        }
    ];
    d.customers = [
        {
            id: 'C',
            code: 'C',
            name: 'Customer',
            phone: '000',
            address: '',
            debt: 0,
            totalSpent: 0,
            points: 0
        }
    ];
    d.suppliers = [
        { id: 'S', code: 'S', name: 'Supplier', phone: '', address: '', debt: 0, totalBought: 0 }
    ];
    d.users = [
        {
            id: 'ADMIN',
            code: 'ADMIN',
            name: 'Admin',
            username: 'admin',
            password: hashPassword('Test-password-123'),
            role: 'admin',
            roleName: 'Admin',
            phone: '',
            status: 'active',
            permissions: {},
            branch: 'Kalo HCM',
            branches: ['Kalo HCM', 'Chi nhánh Hà Nội']
        }
    ];
    return d;
};
before(() => db.initDb());
beforeEach(() => {
    db.saveAllData(seed());
    db.getDb().exec('DELETE FROM processed_requests');
});
after(() => db.getDb().close());
function browser() {
    const dom = new JSDOM(fs.readFileSync('index.html', 'utf8'), {
            url: 'http://localhost',
            runScripts: 'outside-only'
        }),
        w = dom.window;
    w.eval = (code) => vm.runInContext(code, dom.getInternalVMContext());
    w.confirm = () => true;
    w.prompt = () => null;
    w.print = () => {};
    let cookie = '';
    const bridge = { loseNextCommand: false, commands: [] };
    w.fetch = async (url, options = {}) =>
        new Promise((resolve, reject) => {
            const req = new PassThrough();
            req.method = options.method || 'GET';
            req.url = url;
            const extra = Object.fromEntries(
                Object.entries(options.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
            );
            req.headers = {
                ...extra,
                host: 'localhost',
                'content-type': 'application/json',
                cookie
            };
            req.socket = { remoteAddress: '127.0.0.1' };
            const response = {
                headersSent: false,
                setHeader(name, value) {
                    if (name.toLowerCase() === 'set-cookie') cookie = value.split(';')[0];
                },
                writeHead(status) {
                    this.status = status;
                    this.headersSent = true;
                },
                end(body) {
                    if (url === '/api/command') bridge.commands.push(JSON.parse(body));
                    if (url === '/api/command' && bridge.loseNextCommand) {
                        bridge.loseNextCommand = false;
                        reject(new Error('Response lost'));
                        return;
                    }
                    resolve({
                        ok: this.status < 400,
                        status: this.status,
                        json: async () => JSON.parse(body)
                    });
                }
            };
            handler(req, response).catch(reject);
            req.end(options.body || '');
        });
    for (const file of [
        'constants.js',
        'catalog-patch.js',
        'ui-safety.js',
        'client-store.js',
        'app-utils.js',
        'app-reports.js',
        'app-export.js',
        'app.js'
    ])
        w.eval(
            fs
                .readFileSync(file, 'utf8')
                .replace("window.addEventListener('DOMContentLoaded', initApp);", '')
        );
    return { dom, w, bridge, close: () => w.close() };
}
async function login(b) {
    await b.w.initApp();
    b.w.document.getElementById('login-username').value = 'admin';
    b.w.document.getElementById('login-password').value = 'Test-password-123';
    await b.w.handleLoginSubmit({ preventDefault() {} });
    assert.equal(b.w.eval('KVStore.user.username'), 'admin');
}
function setValue(w, id, value) {
    w.document.getElementById(id).value = value;
}
function cart(w) {
    w.eval('addPosCartItem(KVStore.data.products[0])');
}
test('product details edit one previously imported IMEI; reload and sell at its saved price', async () => {
    const b = browser();
    const { w } = b;
    const doc = w.document;
    try {
        await login(b);
        await w.eval(`KVStore.command('import', {
            branch:'Kalo HCM', supplierCode:'S', paid:0, paymentMethod:'cash',
            items:[{ code:'P', qty:2, price:50000, hasImei:true, imeis:['OLD-1','OLD-2'],
                imeiDetails:{'OLD-2':{condition:'good',conditionDetail:'Pin 97%'}} }]
        })`);
        const before = db.getAllData();
        w.switchView('products');
        setValue(w, 'product-search-input', 'old-2');
        w.renderProducts();
        doc.querySelector('#products-tbody .prod-detail-btn').click();
        doc.querySelector('[data-imei="OLD-2"]').click();
        doc.getElementById('prod-detail-edit-imei').click();
        const input = doc.querySelector('#prod-imeis-list [data-imei-sale-price]');
        assert.equal(input.dataset.imeiSalePrice, 'OLD-2');
        assert.equal(input.readOnly, false);
        assert.equal(doc.activeElement, input);
        const press = () =>
            input.dispatchEvent(new w.MouseEvent('mousedown', { button: 0, cancelable: true }));
        assert.equal(press(), false, 'first click must not collapse the autofocus selection');
        input.click();
        assert.equal(input.selectionStart, 0);
        assert.equal(input.selectionEnd, input.value.length);
        assert.equal(press(), true, 'subsequent clicks allow positioning the caret');
        input.setSelectionRange(2, 2);
        input.click();
        assert.equal(input.selectionStart, 2);
        input.value = '145.000';
        input.dispatchEvent(new w.Event('input'));
        await w.saveImeiDraft();
        const after = db.getAllData();
        assert.equal(after.products[0].imeiDetails['OLD-2'].salePrice, 145000);
        const query = '/api/imei-price-history?productId=P&serial=OLD-2';
        const { history } = await w.eval(`KVStore.request('${query}')`);
        assert.equal(history.length, 1);
        assert.equal(history[0].oldPrice, 100000);
        assert.equal(history[0].newPrice, 145000);
        assert.equal(history[0].changedBy, 'Admin');
        assert.ok(Date.parse(history[0].changedAt));
        assert.equal(after.products[0].imeiDetails['OLD-2'].conditionDetail, 'Pin 97%');
        assert.equal(after.products[0].imeiDetails['OLD-1']?.salePrice, undefined);
        assert.equal(after.products[0].price, 100000);
        assert.equal(after.products[0].costPrice, before.products[0].costPrice);
        assert.deepEqual(after.products[0].imeis, before.products[0].imeis);
        assert.deepEqual(after.imports, before.imports);
        assert.deepEqual(after.cashbook, before.cashbook);
        await w.closeModalWithCheck('product-imeis-modal');
        await w.eval('KVStore.fetchFromDatabase()');
        w.viewProductImeis('P');
        assert.equal(doc.querySelector('[data-imei-sale-price="OLD-2"]').value, '145.000');
        await w.closeModalWithCheck('product-imeis-modal');
        w.switchView('pos');
        w.eval("addPosCartItem(KVStore.data.products[0], 'OLD-2')");
        await w.checkoutPos();
        const invoice = db.getAllData().invoices[0];
        assert.equal(invoice.total, 145000);
        assert.deepEqual(invoice.items[0].imeis, ['OLD-2']);
    } finally {
        b.close();
    }
});

test('Open API reads saved IMEI price and description immediately, not the pending draft', async () => {
    const openApi = require('../open-api-service');
    const data = db.getAllData();
    const admin = data.users.find((user) => user.role === 'admin');
    const product = data.products[0];
    product.imeis = ['DEVICE-123456'];
    product.stock = 1;
    db.saveAllData(data);
    const key = openApi.createToken(admin, { name: 'Editor test', branch: product.branch });
    const b = browser();
    const { w } = b;
    const get = async (suffix) => {
        const response = await w.fetch('/api/v1/open/products' + suffix, {
            headers: { Authorization: `Bearer ${key.token}` }
        });
        assert.equal(response.status, 200);
        return (await response.json()).data;
    };
    try {
        await login(b);
        assert.equal((await get('/P')).price, 100000);
        w.viewProductImeis('P');
        w.document.querySelector('#prod-imeis-list .device-row').click();
        const set = (selector, value) => {
            const input = w.document.querySelector('#imei-info ' + selector);
            input.value = value;
            input.dispatchEvent(new w.Event('input'));
        };
        set('[data-imei-sale-price]', '145.000');
        set('[data-field="description"]', 'Máy đẹp, đủ hộp');
        assert.equal((await get('/P')).price, 100000);
        await w.saveImeiDraft();
        const updated = await get('/P');
        assert.equal(updated.price, 145000);
        assert.equal(updated.salePrice, 145000);
        assert.equal(updated.basePrice, 100000);
        assert.equal(updated.description, 'Máy đẹp, đủ hộp');
        assert.equal(updated.units[0].description, updated.description);
        assert.equal(updated.units[0].price, updated.price);
        assert.deepEqual((await get('?q=P&min_price=145000'))[0], updated);
        assert.doesNotMatch(JSON.stringify(updated), /DEVICE-123456|costPrice/);
    } finally {
        openApi.deleteToken(admin, key.id);
        b.close();
    }
});

test('An external client can reread a repriced machine even when SKU summary is unchanged', async () => {
    const api = require('../open-api-service');
    const data = db.getAllData();
    const admin = data.users.find((user) => user.role === 'admin');
    const product = data.products[0];
    product.imeis = ['TEST-11443', 'TEST-21443'];
    product.stock = 2;
    product.description = 'Thông tin chung';
    product.imeiDetails = {
        'TEST-11443': { salePrice: 105000, description: 'Mô tả cũ', internalNote: 'PRIVATE' },
        'TEST-21443': { salePrice: 90000, description: 'Máy khác' }
    };
    db.saveAllData(data);
    const key = api.createToken(admin, { name: 'Unit refresh test', branch: product.branch });
    const b = browser();
    const { w } = b;
    const read = async (suffix = '') => {
        const response = await w.fetch('/api/v1/open/products/P' + suffix, {
            headers: { Authorization: `Bearer ${key.token}` }
        });
        assert.equal(response.status, 200);
        return (await response.json()).data;
    };
    try {
        await login(b);
        const before = await read();
        assert.equal(before.units[0].serialMasked, before.units[1].serialMasked);
        const query = `?unitId=${before.units[0].id}`;
        assert.equal((await read(query)).price, 105000);
        w.viewProductImeis('P');
        w.document.querySelector('[data-imei-sale-price="TEST-11443"]').closest('tr').click();
        for (const [selector, value] of [
            ['[data-imei-sale-price]', '145.000'],
            ['[data-field="description"]', 'Mô tả mới']
        ]) {
            const field = w.document.querySelector('#imei-info ' + selector);
            field.value = value;
            field.dispatchEvent(new w.Event('input'));
        }
        await w.saveImeiDraft();
        const after = await read(query);
        assert.equal(after.price, 145000);
        assert.equal(after.description, 'Mô tả mới');
        assert.equal(after.units.length, 1);
        assert.equal(after.units[0].id, before.units[0].id);
        assert.doesNotMatch(JSON.stringify(after), /TEST-11443|Máy khác|PRIVATE|costPrice/);
        const summary = await read();
        assert.equal(summary.price, 90000);
        assert.equal(summary.description, 'Thông tin chung');
        assert.deepEqual(summary.units[1], before.units[1]);
    } finally {
        api.deleteToken(admin, key.id);
        b.close();
    }
});

test('device editor blocks partial uploads and retries only the failed file outside the active filter', async () => {
    const b = browser();
    const { w } = b;
    const doc = w.document;
    try {
        await login(b);
        w.viewProductImeis('P', 'S1');
        doc.querySelector('#prod-imeis-list .device-row').click();
        const files = doc.querySelector('[data-files]');
        w.eval(`window.uploads=[];
            uploadMediaFile=async file=>{
                window.uploads.push(file.name);
                if(file.name==='back.jpg' && window.uploads.length===2) throw Error('Mất kết nối');
                return '/uploads/'+file.name;
            }`);
        Object.defineProperty(files, 'files', {
            value: ['front.jpg', 'back.jpg', 'side.jpg'].map(
                (name) => new w.File(['test'], name, { type: 'image/jpeg' })
            )
        });
        await files.onchange();
        const requests = b.bridge.commands.length;
        assert.equal(doc.getElementById('imei-save').disabled, true);
        await w.saveImeiDraft();
        assert.equal(b.bridge.commands.length, requests);
        setValue(w, 'search-prod-imei', 'S2');
        w.filterProductImeisList();
        assert.match(doc.getElementById('imei-price-status').textContent, /S1: 1 tệp tải lỗi/);
        w.showDeviceError();
        const retry = doc.querySelector('[data-failed] button');
        assert.ok(retry);
        assert.equal(doc.activeElement, retry);
        await retry.onclick();
        assert.deepEqual(Array.from(w.uploads), ['front.jpg', 'back.jpg', 'side.jpg', 'back.jpg']);
        assert.equal(doc.getElementById('imei-save').disabled, false);
        await w.saveImeiDraft();
        assert.equal(b.bridge.commands.length, requests + 1);
        assert.deepEqual(db.getAllData().products[0].imeiDetails.S1.images, [
            '/uploads/front.jpg',
            '/uploads/side.jpg',
            '/uploads/back.jpg'
        ]);
    } finally {
        w.close();
    }
});

test('device editor saves multiple serials in one request and keeps internal notes private', async () => {
    const b = browser();
    const { w } = b;
    const doc = w.document;
    try {
        const initial = db.getAllData();
        initial.products[0].imeiDetails = {
            S1: {
                description: 'Đủ sạc và hộp',
                condition: 'good',
                conditionDetail: 'Pin 95%',
                internalNote: 'ONLY-IN-STORE'
            },
            S2: { conditionDetail: 'Vỏ trầy' }
        };
        db.saveAllData(initial);
        await login(b);
        await w.eval(`KVStore.command('shareProduct',{productId:'P'})`);
        w.viewProductImeis('P');
        const row = (serial) =>
            doc.querySelector(`[data-imei-sale-price="${serial}"]`).closest('tr');
        const set = (key, value) => {
            const el = doc.querySelector(`[data-field="${key}"]`);
            el.value = value;
            el.dispatchEvent(new w.Event('input'));
        };
        row('S1').click();
        assert.equal(doc.querySelectorAll('[data-imei-sale-price="S1"]').length, 1);
        assert.ok(doc.querySelector('#imei-info [data-imei-sale-price="S1"]'));
        assert.equal(doc.querySelectorAll('#prod-imeis-list tbody tr').length, 3);
        assert.equal(
            doc.querySelector('.device-panel [data-field="description"]').value,
            'Đủ sạc và hộp'
        );
        assert.equal(doc.querySelector('.device-panel [data-field="internalNote"]'), null);
        assert.equal(doc.querySelector('.device-panel [data-field="condition"]'), null);
        set('videoUrl', 'https://example.com/watch.mp4');
        const files = doc.querySelector('[data-files]');
        w.eval('uploadMediaFile = async file => "/uploads/" + file.name');
        const upload = async (...names) => {
            const images = names.map((name) => new w.File(['test'], name, { type: 'image/jpeg' }));
            Object.defineProperty(files, 'files', { value: images, configurable: true });
            await files.onchange();
        };
        await upload('front.jpg', 'back.jpg', 'side.jpg');
        doc.querySelectorAll('[data-cover]')[1].click();
        doc.querySelectorAll('[data-replace]')[1].click();
        await upload('new.jpg');
        doc.querySelectorAll('.device-gallery [data-delete]')[2].click();
        doc.querySelector('[data-done]').click();
        const price = row('S1').querySelector('[data-imei-sale-price]');
        price.value = '165000';
        price.dispatchEvent(new w.Event('input'));
        row('S2').querySelector('[data-description]').click();
        const description = doc.querySelector('[data-field="description"]');
        assert.equal(description.value, '');
        assert.equal(description.placeholder, 'Kiểm định cũ: Vỏ trầy');
        set('description', 'Vỏ trầy nhẹ');
        assert.equal(
            doc.querySelector('[data-serial="S2"] [data-description]').textContent,
            'Vỏ trầy nhẹ'
        );
        setValue(w, 'imei-filter-state', 'dirty');
        w.filterProductImeisList();
        assert.equal(doc.querySelectorAll('.device-row').length, 2);
        assert.equal(doc.getElementById('imei-save').textContent, 'Lưu thay đổi (2)');
        const requests = b.bridge.commands.length;
        await w.saveImeiDraft();
        assert.equal(b.bridge.commands.length, requests + 1);
        const data = db.getAllData();
        const { S1, S2, S3 } = data.products[0].imeiDetails;
        assert.deepEqual(S1.images, ['/uploads/back.jpg', '/uploads/new.jpg']);
        assert.equal(S1.salePrice, 165000);
        assert.equal(S1.condition, 'good');
        assert.equal(S1.conditionDetail, 'Pin 95%');
        assert.equal(S1.description, 'Đủ sạc và hộp');
        assert.equal(S1.internalNote, 'ONLY-IN-STORE');
        assert.equal(S1.videoUrl, 'https://example.com/watch.mp4');
        assert.equal(S2.conditionDetail, 'Vỏ trầy');
        assert.equal(S2.description, 'Vỏ trầy nhẹ');
        assert.equal(S3, undefined);
        assert.doesNotMatch(JSON.stringify(data.shared_products), /ONLY-IN-STORE/);
        assert.equal(data.shared_products[0].imeiDetails.S1.description, S1.description);
        await w.closeModalWithCheck('product-imeis-modal');
        await w.eval('KVStore.fetchFromDatabase()');
        w.eval(`addPosCartItem(KVStore.data.products[0]);openPosImeiSelector('P')`);
        assert.match(doc.getElementById('pos-imei-list-container').textContent, /Đủ sạc và hộp/);
        assert.doesNotMatch(
            doc.getElementById('pos-imei-list-container').textContent,
            /ONLY-IN-STORE/
        );
    } finally {
        b.close();
    }
});

test('real login -> POS -> discounted credit return persists correct inventory, money and serials', async () => {
    const b = browser();
    try {
        await login(b);
        cart(b.w);
        b.w.eval(
            'selectPosCustomer(KVStore.data.customers[0]);state.posTabs[0].discount=20000;state.posTabs[0].customerGiven=30000'
        );
        await b.w.checkoutPos();
        let d = db.getAllData();
        assert.equal(d.invoices.length, 1);
        assert.equal(d.customers[0].debt, 50000);
        assert.equal(d.products[0].stock, 2);
        b.w.openReturnModal(d.invoices[0].code);
        await b.w.submitReturnGoods();
        d = db.getAllData();
        assert.equal(d.products[0].stock, 3);
        assert.equal(d.customers[0].debt, 0);
        assert.equal(d.returns[0].totalRefund, 30000);
        assert.equal(d.returns[0].returnValue, 80000);
    } finally {
        b.close();
    }
});
test('command responses carry only changed rows and the browser ends with the exact server view', async () => {
    const b = browser();
    try {
        await login(b);
        const serverView = () => {
            const snap = db.readSnapshot();
            return JSON.stringify(
                application.project(
                    snap,
                    snap.users.find((u) => u.id === 'ADMIN')
                )
            );
        };
        cart(b.w);
        b.w.eval('selectPosCustomer(KVStore.data.customers[0])');
        await b.w.checkoutPos();
        b.w.openReturnModal(db.getAllData().invoices[0].code);
        await b.w.submitReturnGoods();
        assert.equal(b.bridge.commands.length, 2);
        for (const response of b.bridge.commands) {
            assert.ok(response.delta, 'delta response');
            assert.equal(response.data, undefined);
            assert.equal(response.revision, response.base + 1);
        }
        assert.ok(b.bridge.commands[0].delta.invoices.prepend);
        assert.equal(b.w.eval('JSON.stringify(KVStore._base)'), serverView());
        assert.equal(b.w.eval('KVStore.revision'), application.revision());
        // A delta that does not fit the local base must fall back to a full reload.
        await b.w.eval(
            "KVStore.adoptResult({user: KVStore.user, revision: KVStore.revision, base: KVStore.revision, delta: {invoices: {remove: ['NOPE'], length: 0}}})"
        );
        assert.equal(b.w.eval('JSON.stringify(KVStore._base)'), serverView());
    } finally {
        b.close();
    }
});
test('catalog add, settings save and staff create roundtrip through actual HTTP handler', async () => {
    const b = browser();
    try {
        await login(b);
        b.w.openAddProductModal();
        setValue(b.w, 'prod-code', 'NEW');
        setValue(b.w, 'prod-name', 'Name <img src=x onerror=alert(1)>');
        setValue(b.w, 'prod-description', 'Dây đeo thể thao');
        setValue(b.w, 'prod-price', '200000');
        await b.w.saveProductFromModal({ preventDefault() {} });
        assert.equal(db.getAllData().products.filter((p) => p.code === 'NEW').length, 2);
        assert.equal(
            db.getAllData().products.find((p) => p.code === 'NEW').description,
            'Dây đeo thể thao'
        );
        assert.equal(db.getAllData().products.length, 3);
        assert.equal(b.w.document.querySelector('#products-tbody img'), null);
        b.w.openSettingsPage('payment');
        setValue(b.w, 'set-bank-account', '00123456789');
        await b.w.saveSettingsPage({ preventDefault() {} });
        assert.equal(b.w.eval('state.currentView'), 'settings');
        assert.equal(b.w.settingsChanged(), false);
        assert.equal(
            b.w.document.getElementById('settings-tab-panel-payment').classList.contains('hidden'),
            false
        );
        assert.equal(db.getAllData().settings.bankAccount, '00123456789');
        b.w.openBillCustomModal();
        b.w.applyBillPreset('tech');
        await b.w.saveBillCustomConfig();
        const savedSettings = db.getAllData().settings;
        assert.ok(savedSettings.billConfig);
        const parsedBillCfg = JSON.parse(savedSettings.billConfig);
        assert.equal(parsedBillCfg.paperSize, 'k80');
        assert.equal(parsedBillCfg.showImei, true);
        b.w.openStaffFormModal();
        setValue(b.w, 'staff-input-name', 'New cashier');
        setValue(b.w, 'staff-input-username', 'newcashier');
        setValue(b.w, 'staff-input-password', 'New-password-123');
        b.w.document.querySelector('input[name="staff-branch-cb"]').checked = true;
        await b.w.saveStaffSubmit({ preventDefault() {} });
        assert.equal(db.getAllData().users.length, 2);
        assert.match(
            db.getAllData().users.find((u) => u.username === 'newcashier').password,
            /^scrypt\$/
        );
        assert.ok(!b.w.eval('JSON.stringify(KVStore.data)').includes('scrypt$'));
        for (let i = 0; i < b.w.localStorage.length; i++)
            assert.ok(
                !b.w.localStorage.getItem(b.w.localStorage.key(i)).includes('New-password-123')
            );
    } finally {
        b.close();
    }
});
test('committed sale with lost response is recovered exactly once and clears original cart', async () => {
    const b = browser();
    try {
        await login(b);
        cart(b.w);
        b.bridge.loseNextCommand = true;
        await b.w.checkoutPos();
        assert.equal(db.getAllData().invoices.length, 1);
        assert.equal(b.w.eval('KVStore.pending().length'), 1);
        assert.equal(b.w.eval('state.posTabs[0].cart.length'), 1);
        assert.equal(b.w.document.getElementById('pos-checkout-btn').disabled, true);
        await b.w.forceSyncDatabase();
        assert.equal(db.getAllData().invoices.length, 1);
        assert.equal(b.w.eval('KVStore.pending().length'), 0);
        assert.equal(b.w.eval('state.posTabs[0].cart.length'), 0);
        assert.equal(b.w.eval('state.posTabs[0].tenderEdited'), false);
        assert.equal(b.w.document.getElementById('pos-checkout-btn').disabled, false);
    } finally {
        b.close();
    }
});
test('two browser instances cannot overwrite each other and conflict keeps unsent cart', async () => {
    const a = browser(),
        b = browser();
    try {
        await login(a);
        await login(b);
        cart(a.w);
        cart(b.w);
        await a.w.checkoutPos();
        await b.w.checkoutPos();
        assert.equal(db.getAllData().invoices.length, 1);
        assert.equal(b.w.eval('state.posTabs[0].cart.length'), 1);
        assert.equal(b.w.eval('KVStore.recoveryData().rejected.length'), 1);
        await b.w.checkoutPos();
        assert.equal(db.getAllData().invoices.length, 2);
        assert.equal(db.getAllData().products[0].stock, 1);
    } finally {
        a.close();
        b.close();
    }
});
test('sensitive staff command never puts credentials in pending browser storage', async () => {
    const b = browser();
    try {
        await login(b);
        b.w.openStaffFormModal();
        setValue(b.w, 'staff-input-name', 'New user');
        setValue(b.w, 'staff-input-username', 'newuser');
        setValue(b.w, 'staff-input-password', 'Secret-test-123');
        b.w.document.querySelector('input[name="staff-branch-cb"]').checked = true;
        b.bridge.loseNextCommand = true;
        await b.w.saveStaffSubmit({ preventDefault() {} });
        assert.equal(db.getAllData().users.length, 2);
        for (let i = 0; i < b.w.localStorage.length; i++)
            assert.ok(
                !b.w.localStorage.getItem(b.w.localStorage.key(i)).includes('Secret-test-123')
            );
        b.w.eval('KVStore._volatilePending.clear()');
        await b.w.forceSyncDatabase();
        assert.equal(b.w.eval('KVStore.pending().length'), 0);
        assert.equal(db.getAllData().users.length, 2);
    } finally {
        b.close();
    }
});
test('product codes synchronize across all branches when created or when new branch is added', async () => {
    const b = browser();
    try {
        await login(b);
        b.w.openAddProductModal();
        setValue(b.w, 'prod-code', 'SP_SYNC_TEST');
        setValue(b.w, 'prod-name', 'Sản phẩm Test Đồng Bộ');
        setValue(b.w, 'prod-price', '150000');
        await b.w.saveProductFromModal({ preventDefault() {} });

        const prodsAfterAdd = db.getAllData().products.filter((p) => p.code === 'SP_SYNC_TEST');
        assert.equal(prodsAfterAdd.length, 2);
        const hcmProd = prodsAfterAdd.find((p) => (p.branch || 'Kalo HCM') === 'Kalo HCM');
        const hnProd = prodsAfterAdd.find((p) => p.branch === 'Chi nhánh Hà Nội');
        assert.ok(hcmProd);
        assert.ok(hnProd);
        assert.equal(hnProd.stock, 0);
        assert.deepEqual(hnProd.imeis, []);
        assert.equal(hnProd.name, 'Sản phẩm Test Đồng Bộ');

        b.w.openAddBranchModal();
        setValue(b.w, 'branch-code-input', 'CN_DN');
        setValue(b.w, 'branch-name-input', 'Chi nhánh Đà Nẵng');
        await b.w.saveBranchFromModal({ preventDefault() {} });

        const prodsAfterBranch = db.getAllData().products.filter((p) => p.code === 'SP_SYNC_TEST');
        assert.equal(prodsAfterBranch.length, 3);
        const dnProd = prodsAfterBranch.find((p) => p.branch === 'Chi nhánh Đà Nẵng');
        assert.ok(dnProd);
        assert.equal(dnProd.stock, 0);
        assert.deepEqual(dnProd.imeis, []);
    } finally {
        b.close();
    }
});

test('editing a created branch updates branch information and persists', async () => {
    const b = browser();
    try {
        await login(b);

        // 1. Create a new branch
        b.w.openAddBranchModal();
        setValue(b.w, 'branch-code-input', 'CN_HP');
        setValue(b.w, 'branch-name-input', 'Chi nhánh Hải Phòng');
        setValue(b.w, 'branch-phone-input', '0912345678');
        setValue(b.w, 'branch-address-input', '12 Lạch Tray, Hải Phòng');
        setValue(b.w, 'branch-note-input', 'Chi nhánh mới tạo');
        await b.w.saveBranchFromModal({ preventDefault() {} });

        let hpBranch = db.getAllData().branches.find((br) => br.code === 'CN_HP');
        assert.ok(hpBranch);
        assert.equal(hpBranch.name, 'Chi nhánh Hải Phòng');
        assert.equal(hpBranch.phone, '0912345678');
        assert.equal(hpBranch.address, '12 Lạch Tray, Hải Phòng');

        // 2. Edit the created branch
        b.w.openEditBranchModal('CN_HP');
        assert.equal(b.w.document.getElementById('branch-edit-id').value, 'CN_HP');
        assert.equal(b.w.document.getElementById('branch-name-input').value, 'Chi nhánh Hải Phòng');
        setValue(b.w, 'branch-name-input', 'Chi nhánh Hải Phòng - Lê Chân');
        setValue(b.w, 'branch-phone-input', '0988776655');
        setValue(b.w, 'branch-address-input', '99 Lê Chân, Hải Phòng');
        setValue(b.w, 'branch-note-input', 'Đã cập nhật địa chỉ');
        b.w.document.getElementById('branch-default-input').checked = true;
        await b.w.saveBranchFromModal({ preventDefault() {} });

        hpBranch = db.getAllData().branches.find((br) => br.code === 'CN_HP');
        assert.ok(hpBranch);
        assert.equal(hpBranch.name, 'Chi nhánh Hải Phòng - Lê Chân');
        assert.equal(hpBranch.phone, '0988776655');
        assert.equal(hpBranch.address, '99 Lê Chân, Hải Phòng');
        assert.equal(hpBranch.note, 'Đã cập nhật địa chỉ');
        assert.equal(hpBranch.isDefault, true);

        // Other branches should not be default
        const otherBranches = db.getAllData().branches.filter((br) => br.code !== 'CN_HP');
        assert.ok(otherBranches.every((br) => !br.isDefault));
    } finally {
        b.close();
    }
});

test('catalog save sends a small patch, retains pending payload and reconciles lost response', async () => {
    const b = browser();
    try {
        await login(b);
        const originalRequest = b.w.fetch;
        let envelope;
        b.w.fetch = (url, options) => {
            if (url === '/api/command') envelope = JSON.parse(options.body);
            return originalRequest(url, options);
        };
        b.w.eval("KVStore.data.customers[0].name='Patch customer'");
        b.bridge.loseNextCommand = true;
        await assert.rejects(b.w.eval('KVStore.save()'));
        assert.equal(envelope.type, 'catalogPatch');
        assert.deepEqual(Object.keys(envelope.payload.tables), ['customers']);
        assert.equal(JSON.stringify(envelope).includes('invoices'), false);
        const rev = application.revision();
        b.w.eval("KVStore.data.customers[0].name='Unsent later draft'");
        await b.w.forceSyncDatabase();
        assert.equal(application.revision(), rev);
        assert.equal(b.w.eval('KVStore.pending().length'), 0);
        assert.equal(db.getAllData().customers[0].name, 'Patch customer');
        assert.equal(b.w.eval('KVStore.data.customers[0].name'), 'Patch customer');
    } finally {
        b.close();
    }
});

test('concurrent catalog patches conflict instead of overwriting a newer change', async () => {
    const a = browser(),
        b = browser();
    try {
        await login(a);
        await login(b);
        a.w.eval("KVStore.data.customers[0].name='First writer'");
        b.w.eval("KVStore.data.customers[0].name='Stale writer'");
        await a.w.eval('KVStore.save()');
        await assert.rejects(b.w.eval('KVStore.save()'), { status: 409 });
        assert.equal(db.getAllData().customers[0].name, 'First writer');
        assert.equal(b.w.eval('KVStore.recoveryData().rejected.length'), 1);
    } finally {
        a.close();
        b.close();
    }
});

test('rejected staff patches never persist passwords and unchanged saves make no request', async () => {
    const b = browser();
    try {
        await login(b);
        let commands = 0;
        const fetch = b.w.fetch;
        b.w.fetch = (url, options) => {
            if (url === '/api/command') commands++;
            return fetch(url, options);
        };
        const rev = application.revision();
        await b.w.eval('KVStore.save()');
        assert.equal(commands, 0);
        assert.equal(application.revision(), rev);
        b.w.eval(
            "KVStore.data.users[0].password='Never-store-123'; KVStore.data.users[0].status='locked'"
        );
        await assert.rejects(b.w.eval('KVStore.save()'), { status: 422 });
        for (let i = 0; i < b.w.localStorage.length; i++)
            assert.ok(
                !b.w.localStorage.getItem(b.w.localStorage.key(i)).includes('Never-store-123')
            );
        assert.equal(b.w.eval('KVStore.recoveryData().rejected.length'), 1);
        b.w.eval('KVStore.isDbConnected=false');
        await assert.rejects(b.w.eval('KVStore.save()'), /Cần kết nối/);
    } finally {
        b.close();
    }
});

test('invoice paging uses real HTTP filters and refreshes full details before actions', async () => {
    const b = browser();
    try {
        await login(b);
        const data = db.getAllData();
        data.invoices = Array.from({ length: 65 }, (_, i) => ({
            id: `PAGE${i}`,
            code: `PAGE${i}`,
            branch: 'Kalo HCM',
            customer: 'Khách',
            phone: '090',
            time: '01/01/2026 10:00',
            status: 'completed',
            total: 100,
            paid: 100,
            items: [{ code: 'P', name: 'Product', qty: 1, price: 100, total: 100, costPrice: 50 }]
        }));
        db.saveAllData(data);
        db.getDb()
            .prepare("UPDATE app_meta SET value=CAST(value AS INTEGER)+1 WHERE key='revision'")
            .run();
        await b.w.renderInvoices();
        assert.equal(b.w.document.querySelectorAll('#invoice-tbody tr').length, 50);
        await b.w.changeInvoicePage(1);
        assert.equal(b.w.document.querySelectorAll('#invoice-tbody tr').length, 15);
        assert.ok(b.w.document.getElementById('invoice-tbody').textContent.includes('PAGE50'));
        await b.w.openInvoiceDetailByCode('PAGE50');
        assert.equal(b.w.eval('state.selectedInvoice.items.length'), 1);
        assert.equal(b.w.eval('KVStore.revision'), application.revision());
        b.w.document.getElementById('invoice-search-input').value = 'PAGE64';
        await b.w.renderInvoices();
        assert.equal(b.w.document.querySelectorAll('#invoice-tbody tr').length, 1);
    } finally {
        b.close();
    }
});

test('invoice advanced search sends every condition over real HTTP and pages from the first page', async () => {
    const b = browser();
    try {
        await login(b);
        const data = db.getAllData();
        data.invoices = [
            {
                id: 'ADV1',
                code: 'ADV1',
                branch: 'Kalo HCM',
                customer: 'Nguyễn Văn Đức',
                phone: '0911000001',
                time: '01/01/2026 10:00',
                status: 'completed',
                total: 100,
                paid: 100,
                note: 'Giao hành chính',
                items: [{ code: 'P1', name: 'Tai nghe', qty: 1, price: 100, total: 100 }]
            },
            {
                id: 'ADV2',
                code: 'ADV2',
                branch: 'Kalo HCM',
                customer: 'Trần Thị Bình',
                phone: '0911000002',
                time: '01/01/2026 11:00',
                status: 'completed',
                total: 200,
                paid: 200,
                note: 'Khách quen',
                items: [{ code: 'P2', name: 'Cáp sạc', qty: 1, price: 200, total: 200 }]
            }
        ];
        db.saveAllData(data);
        db.getDb()
            .prepare("UPDATE app_meta SET value=CAST(value AS INTEGER)+1 WHERE key='revision'")
            .run();

        await b.w.renderInvoices();
        assert.equal(b.w.document.querySelectorAll('#invoice-tbody tr').length, 2);

        // Ô tìm kiếm nhanh và điều kiện nâng cao cùng áp dụng (AND).
        b.w.document.getElementById('invoice-search-input').value = 'nguyen';
        b.w.applyAdvancedSearch('invoice-search-input', { note: 'hanh chinh' });
        await new Promise((resolve) => setTimeout(resolve, 400));
        let rows = [...b.w.document.querySelectorAll('#invoice-tbody tr')];
        assert.equal(rows.length, 1, 'chỉ còn hóa đơn khớp cả từ khóa nhanh và ghi chú');
        assert.match(rows[0].textContent, /ADV1/);

        // Đổi sang điều kiện không khớp thì bảng trống.
        b.w.document.getElementById('invoice-search-input').value = '';
        b.w.applyAdvancedSearch('invoice-search-input', { product: 'cap sac', note: 'hành chính' });
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(b.w.eval('invoicePage.pages'), 1, 'không khớp thì quay về một trang rỗng');
        assert.equal(b.w.document.querySelectorAll('#invoice-tbody tr').length, 1);

        // Xóa điều kiện nâng cao qua nút xóa dùng chung thì danh sách hiện lại đủ.
        b.w.clearAdvancedSearch('invoice-search-input');
        await b.w.renderInvoices();
        assert.equal(b.w.document.querySelectorAll('#invoice-tbody tr').length, 2);
    } finally {
        b.close();
    }
});

test('return UI submits the selected serial and excludes previously returned devices', async () => {
    const b = browser();
    try {
        await login(b);
        const inv = await b.w.eval(`KVStore.command('sale', {
            branch: 'Kalo HCM', items: [{code: 'P', qty: 2, imeis: ['S1', 'S2']}], given: 200000
        })`);
        b.w.openReturnModal(inv.code);
        const select = b.w.document.getElementById('ret-imeis-0');
        for (const option of select.options) option.selected = option.value === 'S2';
        select.dispatchEvent(new b.w.Event('change'));
        assert.equal(b.w.document.getElementById('ret-qty-0').value, '1');
        await b.w.submitReturnGoods();
        assert.deepEqual(db.getAllData().returns[0].items[0].imeis, ['S2']);
        assert.deepEqual(db.getAllData().products[0].imeis, ['S3', 'S2']);
        b.w.openReturnModal(inv.code);
        assert.deepEqual(
            Array.from(b.w.document.getElementById('ret-imeis-0').options, (o) => o.value),
            ['S1']
        );
    } finally {
        b.close();
    }
});

test('import workspace records selected devices and partial payment, then recovers a lost response once', async () => {
    const b = browser();
    try {
        await login(b);
        b.w.openCreateImportModal();
        b.w.document.getElementById('import-ncc-select').value = 'S';
        b.w.selectImportProduct('P');
        b.w.addImeisToItem('P', ['NEW-1', 'NEW-2']);
        b.w.updateImportItemPrice('P', 60000);
        b.w.document.getElementById('import-payment-state').value = 'partial';
        b.w.updateImportPayment();
        b.w.document.getElementById('import-paid-input').value = '20000';
        b.bridge.loseNextCommand = true;
        await b.w.saveNewImport();
        assert.equal(db.getAllData().imports.length, 1);
        assert.equal(db.getAllData().imports[0].paid, 20000);
        assert.equal(db.getAllData().suppliers[0].debt, 100000);
        assert.equal(b.w.document.getElementById('import-save').disabled, true);
        await b.w.saveNewImport();
        assert.equal(db.getAllData().imports.length, 1);
        await b.w.reconcileImport();
        assert.equal(db.getAllData().imports.length, 1);
        assert.equal(b.w.eval('currentImportItems.length'), 0);
        assert.equal(b.w.eval('KVStore.pending().length'), 0);
        assert.equal(db.getAllData().products[0].stock, 5);
    } finally {
        b.close();
    }
});

test('creating a product from import uses its selected receiving branch without changing navigation', async () => {
    const b = browser();
    try {
        await login(b);
        b.w.openCreateImportModal();
        const original = b.w.getCurrentBranch();
        const branch = b.w.document.getElementById('import-branch');
        branch.value = 'Chi nhánh Hà Nội';
        b.w.changeImportBranch();
        b.w.openAddProductFromImport();
        setValue(b.w, 'prod-code', 'IMPORT-NEW');
        setValue(b.w, 'prod-name', 'New receiving branch product');
        setValue(b.w, 'prod-price', '200000');
        await b.w.saveProductFromModal({ preventDefault() {} });
        assert.equal(b.w.getCurrentBranch(), original);
        assert.equal(b.w.getImportBranch(), 'Chi nhánh Hà Nội');
        assert.equal(b.w.eval('currentImportItems[0].code'), 'IMPORT-NEW');
        assert.ok(
            db
                .getAllData()
                .products.some((p) => p.code === 'IMPORT-NEW' && p.branch === 'Chi nhánh Hà Nội')
        );
    } finally {
        b.close();
    }
});
