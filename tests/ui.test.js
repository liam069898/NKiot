'use strict';
const { test } = require('node:test'),
    assert = require('node:assert/strict'),
    fs = require('node:fs');
const { JSDOM } = require('jsdom');
function browser() {
    const dom = new JSDOM(fs.readFileSync('index.html', 'utf8'), {
        url: 'http://localhost',
        runScripts: 'outside-only'
    });
    const w = dom.window;
    w.eval = (code) => require('node:vm').runInContext(code, dom.getInternalVMContext());
    w.confirm = () => true;
    w.prompt = () => null;
    w.print = () => {};
    w.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'login' }) });
    w.eval(fs.readFileSync('constants.js', 'utf8'));
    w.eval(fs.readFileSync('catalog-patch.js', 'utf8'));
    w.eval(fs.readFileSync('ui-safety.js', 'utf8'));
    w.eval(fs.readFileSync('client-store.js', 'utf8'));
    for (const file of ['app-utils.js', 'app-reports.js', 'app-export.js', 'app.js']) {
        w.eval(
            fs
                .readFileSync(file, 'utf8')
                .replace("window.addEventListener('DOMContentLoaded', initApp);", '')
        );
    }
    const d = JSON.parse(JSON.stringify(require('../data').defaultData));
    d.users = d.users.map(({ password, ...u }) => u);
    w.fixtureData = d;
    w.eval(
        'KVStore.data=fixtureData;KVStore._base=copyData(fixtureData);KVStore.user=fixtureData.users[0];KVStore.revision=1;KVStore.isDbConnected=true;'
    );
    return dom;
}
test('System sidebar has one Settings entry; staff management keeps its own permissions', () => {
    const w = browser().window;
    try {
        const doc = w.document;
        const group = doc.querySelector('[data-sidebar-group="system"]');
        assert.equal(group.querySelector('.sidebar-section-hdr').textContent, 'Hệ thống');
        assert.equal(group.querySelectorAll('.nav-btn').length, 1);
        assert.equal(group.querySelector('#nav-settings .sidebar-label').textContent, 'Thiết lập');
        assert.equal(doc.querySelector('#nav-staff, #btn-menu-staff-mgmt'), null);
        const staff = doc.querySelector('#settings-tab-panel-system #settings-staff');
        w.eval("KVStore.user = {role:'manager', permissions:{users:true}}");
        w.applyUserPermissionsToUI();
        w.switchView('settings');
        assert.equal(w.eval('state.currentView'), 'settings');
        assert.equal(staff.hidden, false);
        assert.equal(
            doc.querySelector('#settings-tab-panel-system').classList.contains('hidden'),
            false
        );
        assert.ok([...doc.querySelectorAll('[data-settings-only]')].every((el) => el.hidden));
        w.switchSettingsTab('payment');
        assert.equal(
            doc.querySelector('#settings-tab-panel-payment').classList.contains('hidden'),
            true
        );
        assert.equal(doc.querySelector('#settings-save').disabled, true);
        w.eval("KVStore.user = {role:'manager', permissions:{settings:true}}");
        w.applyUserPermissionsToUI();
        assert.equal(staff.hidden, true);
        assert.equal(doc.querySelector('#settings-form .settings-tabs').hidden, false);
    } finally {
        w.close();
    }
});

test('Settings is a permission-guarded view and preserves edits until discarded', async () => {
    const w = browser().window;
    try {
        const doc = w.document;
        w.eval(`KVStore.request = async () => ({config:{}}); KVStore.user.role='admin';`);
        w.switchView('settings');
        const page = doc.querySelector('#app-main-content > main#view-settings');
        assert.ok(page.contains(doc.getElementById('settings-form')));
        assert.equal(page.classList.contains('hidden'), false);
        assert.equal(page.closest('.kv-modal'), null);
        assert.equal(doc.querySelector('#btn-header-settings, #btn-menu-settings'), null);
        assert.equal(doc.getElementById('settings-save').form.id, 'settings-form');
        const field = doc.getElementById('set-store-name');
        field.value = 'Draft name';
        w.switchSettingsTab('payment');
        w.refreshCurrentView();
        assert.equal(field.value, 'Draft name');
        assert.equal(w.settingsChanged(), true);
        const cancelled = w.switchView('dashboard');
        doc.getElementById('action-dialog-cancel').click();
        await cancelled;
        assert.equal(w.eval('state.currentView'), 'settings');
        assert.equal(field.value, 'Draft name');
        const leaving = w.switchView('dashboard');
        doc.getElementById('action-dialog-confirm').click();
        await leaving;
        assert.equal(w.eval('state.currentView'), 'dashboard');
        assert.equal(w.settingsChanged(), false);
        w.eval("KVStore.user = {role:'staff', permissions:{dashboard:true}}");
        w.openSettingsPage('payment');
        assert.equal(w.eval('state.currentView'), 'dashboard');
        assert.equal(page.classList.contains('hidden'), true);
    } finally {
        w.close();
    }
});

test('delivery actions separate a 505 request from a 504 shipment and protect COD edits', () => {
    const w = browser().window;
    try {
        const order = {
            id: 'T',
            code: 'T',
            carrierType: 'viettelpost',
            shipmentCode: 'V1',
            status: 'handed_over',
            returnRequestId: 'WH1',
            codRequested: 100000
        };
        w.eval('KVStore.data').delivery_orders = [order];
        const buttons = () => w.buildDeliveryDetailActionButtons(order, order.id, 'unpaid');
        assert.match(buttons(), /redeliver/);
        assert.doesNotMatch(buttons(), /promptSettleDeliveryCod|confirmReturnPosDelivery/);
        order.status = 'returning';
        order.returnRequestId = null;
        assert.doesNotMatch(buttons(), /redeliver|approve_return|promptSettleDeliveryCod/);
        assert.match(buttons(), /confirmReturnPosDelivery/);
        order.status = 'submitted';
        w.openVtpEditModal(order.id);
        assert.equal(w.document.getElementById('vtp-edit-cod').readOnly, true);
    } finally {
        w.close();
    }
});

test('invoice exchange stays disabled until delivery and COD settlement; guests have no customer code', () => {
    const w = browser().window;
    try {
        const data = w.eval('KVStore.data');
        data.customers = [
            { id: 'c1', code: 'KH1', name: 'An', phone: '0901' },
            { id: 'c2', code: 'KH2', name: 'An', phone: '0902' }
        ];
        const inv = {
            id: 'sale1',
            code: 'HD1',
            status: 'completed',
            customer: 'An',
            phone: '0901',
            customerId: null,
            total: 100,
            paid: 0,
            items: [{ code: 'sp', name: 'SP', price: 100, qty: 1, total: 100 }]
        };
        assert.equal(w.customerCodeOf(inv), '');
        assert.equal(w.customerCodeOf({ ...inv, customerId: 'c2' }), 'KH2');
        assert.equal(w.customerCodeOf({ customer: 'An' }), '');
        const order = {
            invoiceId: inv.id,
            status: 'confirmed',
            codRequested: 100,
            codStatus: 'unpaid'
        };
        data.delivery_orders = [order];
        data.invoices = [inv];
        const render = () => w.renderInvoiceDetailHtml(inv);
        assert.match(render(), /Chờ giao hàng/);
        order.status = 'delivered';
        assert.doesNotMatch(render(), /openExchangeModal/);
        order.codStatus = 'settled';
        assert.match(render(), /openExchangeModal/);
    } finally {
        w.close();
    }
});

test('bank picker opens after saving a token and sends only selected accounts and branches', async () => {
    const w = browser().window;
    try {
        const get = (key) => w.document.getElementById(`bank-${key}`);
        const store = w.eval('KVStore');
        store.user.role = 'admin';
        store.data.branches = [
            { id: 'A', name: 'Huế' },
            { id: 'B', name: 'Hà Nội' }
        ];
        store.data.settings.branch = 'Huế';
        w.eval("state.currentView='bank'");
        let configured = false;
        const sent = [];
        const choices = ['add', 'add', 'linked', 'inactive', 'repair'].map((action, i) => ({
            action,
            bankName: 'Test',
            label: '<b>Test</b>',
            accountNumber: `0012${i}`,
            providerAccountId: String(i + 1)
        }));
        store.request = async (url, opts) => {
            if (url.startsWith('/api/bank/dashboard')) return { accounts: [], transactions: [] };
            if (url === '/api/bank/config') {
                if (opts?.method === 'POST') configured = true;
                return { config: { configured }, choices };
            }
            if (url === '/api/bank/sepay-accounts') return { choices };
            if (url === '/api/bank/accounts') {
                sent.push(JSON.parse(opts.body));
                return { added: 2, repaired: 0 };
            }
            throw Error(url);
        };
        await w.switchBankTab('accounts');
        assert.equal(get('account-provider-id'), null);
        assert.equal(get('manual'), null);
        assert.equal(get('account-number'), null);
        assert.equal(get('account-bank'), null);
        assert.ok(get('add-account').hidden);
        assert.ok(!get('config-fields').hidden);
        assert.ok(get('sepay-token').required);
        get('sepay-token').value = 'fixture';
        await w.saveBankConfig();
        assert.equal(get('sepay-token').value, '');
        assert.match(get('discovery-status').textContent, /Đã lưu cấu hình SePay/);
        assert.equal(get('account-modal').classList.contains('hidden'), false);
        assert.ok(get('config-fields').hidden && get('config-fields').disabled);
        assert.ok(!get('add-account').hidden);
        assert.equal(get('picks').querySelector('b'), null);
        const boxes = get('picks').querySelectorAll('input');
        assert.equal(boxes.length, 5);
        assert.ok(boxes[2].disabled && boxes[3].disabled);
        assert.ok(get('account-submit').disabled);
        boxes[0].checked = boxes[1].checked = true;
        get('account-branches').querySelectorAll('input')[1].checked = true;
        w.refreshBankSelection();
        assert.ok(!get('account-submit').disabled);
        await w.saveBankAccount();
        assert.deepEqual(sent, [{ selected: choices.slice(0, 2), branchIds: ['A', 'B'] }]);
        assert.ok(get('account-modal').classList.contains('hidden'));
        await w.openBankAccountForm();
        assert.doesNotMatch(get('discovery-status').textContent, /Đã lưu cấu hình SePay/);
        get('picks').querySelectorAll('input')[4].checked = true;
        w.refreshBankSelection();
        assert.ok(get('branch-group').hidden);
        assert.ok(!get('repair-note').hidden);
        assert.equal(get('account-submit').disabled, false);
        w.showLoginScreen(true);
        assert.equal(get('picks').children.length, 0);
    } finally {
        w.close();
    }
});

test('bank saved credentials show account selection, not a blank credentials form', async () => {
    const w = browser().window;
    try {
        const get = (k) => w.document.getElementById(`bank-${k}`);
        const store = w.eval('KVStore');
        store.user.role = 'admin';
        const calls = [];
        store.request = async (url, opts) => {
            if (url.startsWith('/api/bank/dashboard')) return { accounts: [], transactions: [] };
            if (url === '/api/bank/config')
                return { config: { configured: true, webhookConfigured: true } };
            if (url === '/api/bank/sepay-accounts') {
                calls.push(opts.body);
                return { choices: [] };
            }
            throw Error(url);
        };
        await w.switchBankTab('accounts');
        assert.ok(get('config-fields').hidden && get('config-fields').disabled);
        assert.match(get('config-status').textContent, /đã lưu/);
        assert.ok(!get('add-account').hidden && !get('add-account').disabled);
        assert.match(get('accounts-list').textContent, /Chọn từ SePay/);
        assert.ok(get('sync-btn').hidden);
        w.toggleBankConfig();
        assert.equal(get('config-toggle').getAttribute('aria-expanded'), 'true');
        assert.ok(!get('config-fields').disabled && !get('config-fields').hidden);
        assert.ok(get('webhook-url').closest('label').hidden);
        get('sepay-token').value = 'not-saved';
        w.toggleBankConfig();
        assert.equal(get('sepay-token').value, '');
        await w.openBankAccountForm();
        assert.deepEqual(calls, ['{}']);
        assert.match(get('discovery-status').textContent, /chưa có tài khoản/);
        assert.ok(!get('retry').hidden);
    } finally {
        w.close();
    }
});

test('bank opening editor previews signed amounts, saves the new date and is admin-only', async () => {
    const w = browser().window;
    try {
        const get = (k) => w.document.getElementById('bank-' + k);
        const store = w.eval('KVStore');
        store.user.role = 'admin';
        const account = {
            id: 'MB',
            accountNumber: '0001234',
            bankName: 'MB',
            branchIds: [],
            openingVersion: 8,
            openingBalance: 0,
            openingDate: '2026-01-01',
            balance: 30000
        };
        const requests = [];
        store.request = async (url, opts) => {
            if (url.startsWith('/api/bank/dashboard'))
                return { accounts: [account], transactions: [] };
            if (url === '/api/bank/config') return { config: { configured: true } };
            if (url.startsWith('/api/bank/opening-balance?'))
                return {
                    preview: {
                        version: 8,
                        balance: 45000,
                        incoming: 50000,
                        outgoing: 20000,
                        count: 2
                    }
                };
            if (url === '/api/bank/opening-balance') {
                requests.push(JSON.parse(opts.body));
                return { result: { balance: 20000, version: 9 } };
            }
            throw Error(url);
        };
        await w.switchBankTab('accounts');
        assert.match(get('accounts-list').textContent, /Tự tính từ 01\/01\/2026/);
        const open = get('accounts-list').querySelector('[aria-label^="Sửa số dư"]');
        await open.onclick();
        assert.ok(get('opening-date').disabled && get('opening-date-group').hidden);
        assert.equal(get('opening-amount').value, '45.000');
        assert.equal(get('opening-total').textContent, '45.000 đ');
        assert.ok(get('opening-save').disabled);
        get('opening-amount').value = '5.000.000';
        assert.deepEqual(JSON.parse(JSON.stringify(w.renderBankOpening())), {
            mode: 'current',
            amount: 5000000,
            expectedBalance: 5000000,
            statementCount: 2
        });
        assert.equal(get('opening-total').textContent, '5.000.000 đ');
        await w.switchBankOpeningMode('day');
        assert.ok(!get('opening-date').disabled && !get('opening-date-group').hidden);
        assert.equal(get('opening-amount').value, '0');
        assert.equal(get('opening-total').textContent, '30.000 đ');
        assert.ok(get('opening-save').disabled);
        get('opening-amount').value = '1.5';
        await w.saveBankOpening();
        assert.equal(requests.length, 0);
        get('opening-date').value = '2026-01-02';
        get('opening-amount').value = '-10.000';
        await w.previewBankOpening();
        assert.equal(get('opening-total').textContent, '20.000 đ');
        await w.saveBankOpening();
        assert.deepEqual(requests, [
            {
                accountId: 'MB',
                version: 8,
                openingDate: '2026-01-02',
                amount: -10000,
                expectedBalance: 20000
            }
        ]);
        assert.ok(get('opening-modal').classList.contains('hidden'));
        store.user.role = 'custom';
        store.user.permissions = { cashbook: true };
        await w.switchBankTab('accounts');
        assert.equal(get('accounts-list').querySelector('button'), null);
    } finally {
        w.close();
    }
});

test('bank reconciliation limits allocation to the smaller remaining balance and sends the version', async () => {
    const w = browser().window;
    try {
        const get = (key) => w.document.getElementById(`bank-${key}`);
        const tx = {
            id: 'tx1',
            version: 7,
            bankName: 'VCB',
            accountNumber: '00123',
            transferType: 'in',
            status: 'partial',
            amount: 200000,
            allocatedAmount: 50000,
            remainingAmount: 150000,
            content: '<b>PT01</b>'
        };
        const sent = [];
        w.eval('KVStore.user.role="admin"');
        w.eval('KVStore').request = async (url, opts) => {
            if (url.startsWith('/api/bank/reconcile-options?'))
                return {
                    transaction: tx,
                    links: [],
                    options: [
                        {
                            id: 'v1',
                            code: 'PT01',
                            availableAmount: 80000,
                            person: 'Thu Hà',
                            branch: 'A'
                        }
                    ]
                };
            if (url === '/api/bank/allocate') {
                sent.push(JSON.parse(opts.body));
                throw Object.assign(new Error('Mở lại giao dịch.'), { status: 409 });
            }
            assert.match(url, /status=pending/);
            return { transactions: [tx], accounts: [], totals: { count: 1 }, limit: 50, offset: 0 };
        };
        await w.switchBankTab('reconcile');
        assert.ok(get('transactions-tbody').querySelector('button'));
        assert.equal(get('transactions-tbody').querySelector('b'), null);
        await w.openBankReconcileModal('tx1');
        get('find').value = 'thu ha';
        w.filterBankOptions();
        get('reconcile-cashbook').value = 'v1';
        w.chooseBankVoucher();
        assert.equal(get('reconcile-amount').value, '80.000');
        get('reconcile-amount').value = '80.001';
        await w.submitBankAllocation();
        assert.equal(sent.length, 0);
        get('reconcile-amount').value = '60.000';
        await w.submitBankAllocation();
        assert.deepEqual(sent, [
            { transactionId: 'tx1', version: 7, cashbookId: 'v1', amount: 60000 }
        ]);
        assert.match(get('reconcile-error').textContent, /Mở lại/);
        w.showLoginScreen(true);
        assert.equal(get('reconcile-summary').textContent, '');
    } finally {
        w.close();
    }
});
test('bank voucher lookup preserves the clicked receipt after switching branches in cashbook', async () => {
    const w = browser().window;
    try {
        const store = w.eval('KVStore');
        store.user.role = 'admin';
        store.data.branches = [
            { id: 'B1', name: 'Huế' },
            { id: 'B2', name: 'Hà Nội' }
        ];
        store.data.settings.branch = 'Huế';
        const requests = [];
        store.request = async (url) => {
            requests.push(new URL(url, 'http://localhost').searchParams);
            return { transactions: [], accounts: [], totals: { count: 0 }, limit: 50, offset: 0 };
        };
        await w.switchBankTab('transactions');
        assert.equal(requests[0].get('branch'), 'B1');
        store.data.settings.branch = 'Hà Nội';
        store.data.cashbook = [
            {
                id: 'r2',
                code: 'PT002',
                type: 'thu',
                amount: 80000,
                branch: 'Hà Nội',
                method: 'Chuyển khoản',
                category: 'Bán hàng'
            }
        ];
        w.renderCashbook();
        w.document.querySelector('#cashbook-tbody .bank-link').click();
        const query = requests.at(-1);
        assert.equal(query.get('branch'), 'B2');
        assert.equal(query.get('cashbookId'), 'r2');
        assert.match(w.document.getElementById('bank-voucher').textContent, /PT002/);
    } finally {
        w.close();
    }
});
test('login screen and modals are top-level so a closed modal can never hide the app', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        const login = doc.getElementById('login-screen');
        assert.ok(login, 'login screen exists');
        assert.equal(login.parentElement, doc.body, 'login screen must be a direct child of body');
        for (const modal of doc.querySelectorAll('.kv-modal')) {
            const nested = modal.parentElement.closest('.kv-modal');
            assert.equal(
                nested,
                null,
                `#${modal.id || '(no id)'} is nested inside #${nested?.id || '(no id)'}`
            );
        }
    } finally {
        w.close();
    }
});
test('cleanup removes the unreachable database modal but preserves POS reconciliation and backup', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        assert.equal(w.document.getElementById('db-info-modal'), null);
        assert.equal(typeof w.showDbInfoModal, 'undefined');
        w.eval('window.syncCalls=0;KVStore.syncToDatabase=async()=>{window.syncCalls++};');
        await w.forceSyncDatabase();
        assert.equal(w.syncCalls, 1);
        assert.ok(w.document.querySelector('[onclick="KVStore.exportJSON()"]'));
        assert.equal(w.eval('typeof KVStore.exportJSON'), 'function');
    } finally {
        w.close();
    }
});

test('product modal locks existing cost and unauthorized price and resets for creation', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval("KVStore.user={...KVStore.user,role:'custom',permissions:{products:true}};");
        const code = w.eval('KVStore.data.products[0].code');
        w.openAddProductModal(code);
        assert.equal(w.document.getElementById('prod-price').readOnly, true);
        assert.equal(w.document.getElementById('prod-cost').readOnly, true);
        assert.equal(w.document.getElementById('prod-stock').readOnly, true);
        w.eval('KVStore.user.permissions.posPrice=true;');
        w.openAddProductModal(code);
        assert.equal(w.document.getElementById('prod-price').readOnly, false);
        assert.equal(w.document.getElementById('prod-cost').readOnly, true);
        w.openAddProductModal();
        assert.equal(w.document.getElementById('prod-cost').readOnly, false);
        assert.equal(w.document.getElementById('prod-stock').readOnly, false);
    } finally {
        w.close();
    }
});

test('Separated Counter POS, Delivery POS (Viettel Post & Self-Delivery), and Shipments view', async () => {
    const dom = browser(),
        w = dom.window,
        doc = w.document;
    try {
        // 1. Counter POS no longer embeds delivery toggle; nav has a single "Bán hàng" button
        assert.equal(doc.getElementById('pos-delivery-toggle'), null);
        assert.equal(doc.getElementById('pos-delivery-nav-btn'), null);
        assert.equal(doc.getElementById('nav-pos-delivery-mobile'), null);
        w.eval("KVStore.user={...KVStore.user,role:'custom',permissions:{pos:true}};");
        w.applyUserPermissionsToUI();
        assert.equal(doc.getElementById('pos-nav-btn').style.display, '');
        assert.ok(doc.getElementById('pos-nav-btn').textContent.includes('Bán hàng'));
        assert.equal(doc.getElementById('nav-delivery').style.display, 'none');

        // Without shipping permission, openDeliveryPos is blocked and stays out of delivery mode
        w.openDeliveryPos();
        assert.notEqual(w.eval('state.posMode'), 'delivery');

        // Grant shipping permission -> Shipments (Vận đơn) nav appears; Delivery POS still opens cleanly
        w.eval('KVStore.user.permissions.shipping=true;');
        w.applyUserPermissionsToUI();
        assert.equal(doc.getElementById('nav-delivery').style.display, '');

        // Counter cart and Delivery cart are isolated
        w.openCounterPos();
        const sampleProd = w.eval(
            'KVStore.data.products.find(p => !p.hasImei && p.stock > 0) || {...KVStore.data.products[0], hasImei:false, stock:5}'
        );
        w.eval(
            'KVStore.data.products[0].hasImei = false; KVStore.data.products[0].imeis = []; KVStore.data.products[0].stock = 5;'
        );
        w.addPosCartItem(w.eval('KVStore.data.products[0]'));
        assert.equal(w.eval('state.posTabs[0].cart.length'), 1);

        w.openDeliveryPos();
        assert.equal(w.eval('state.posMode'), 'delivery');
        assert.equal(
            w.eval('state.posTabs[0].cart.length'),
            0,
            'Delivery POS has isolated cart tabs'
        );
        assert.equal(
            doc.getElementById('pos-counter-checkout-section').classList.contains('hidden'),
            true
        );
        assert.equal(
            doc.getElementById('pos-delivery-checkout-section').classList.contains('hidden'),
            false
        );

        // Switch between Viettel Post and Self-delivery modes & compute live COD
        w.addPosCartItem(w.eval('KVStore.data.products[0]'));
        w.setPosDeliveryCarrierType('self');
        assert.equal(doc.getElementById('pos-dlv-self-fields').classList.contains('hidden'), false);
        assert.equal(doc.getElementById('pos-dlv-vtp-fields').classList.contains('hidden'), true);
        w.handlePosDeliveryMoneyInput('shippingFeeToCustomer', '30000');
        w.handlePosDeliveryMoneyInput('prepaid', '100000');
        const prodPrice = w.eval('KVStore.data.products[0].price');
        assert.ok(
            doc
                .getElementById('pos-dlv-cod-amount')
                .textContent.includes(w.formatVND(prodPrice + 30000 - 100000))
        );

        // Submit Delivery POS dispatches single atomic deliverySale command
        w.eval(`
            window._sentCmd = null;
            KVStore.command = async (type, payload) => {
                window._sentCmd = { type, payload };
                return {
                    invoice: { id: 'HD999', code: 'HD999', total: ${prodPrice}, paid: 100000, items: [] },
                    delivery: { id: 'GH999', code: 'GH999', carrierName: 'Nhân viên tự giao' }
                };
            };
        `);
        doc.getElementById('pos-dlv-receiver-name').value = 'Anh Minh';
        doc.getElementById('pos-dlv-receiver-phone').value = '0912345678';
        doc.getElementById('pos-dlv-receiver-address').value = '10 Hai Bà Trưng, Q1';
        await w.checkoutPos();
        assert.equal(w._sentCmd.type, 'deliverySale');
        assert.equal(w._sentCmd.payload.carrierType, 'self');
        assert.equal(w._sentCmd.payload.shippingFeeToCustomer, 30000);
        assert.equal(w._sentCmd.payload.given, 100000);

        // Shipments view (Vận đơn) renders Viettel Post & Self orders, filters, and expands inline
        w.eval(`
            KVStore.data.delivery_orders = [
                { id:'GH1', code:'GH1', invoiceCode:'HD1', branch: getCurrentBranch(), carrierType:'viettelpost', shipmentCode:'VP1', receiverName:'Nguyễn A', receiverPhone:'0901', receiverAddress:'HCM', productTotal:1000000, prepaid:200000, codRequested:800000, status:'handed_over', createdAt: new Date().toISOString(), items:[{code:'SP1',name:'Máy A',qty:1,price:1000000,imeis:['IMEI111']}] },
                { id:'GH2', code:'GH2', invoiceCode:'HD2', branch: getCurrentBranch(), carrierType:'self', carrierName:'GrabExpress', shipperName:'Tài Xế B', shipmentCode:'GRAB2', receiverName:'Trần B', receiverPhone:'0902', receiverAddress:'HN', productTotal:500000, prepaid:0, codRequested:500000, status:'confirmed', createdAt: new Date().toISOString(), items:[] }
            ];
        `);
        w.switchView('delivery');
        const tbody = doc.getElementById('delivery-tbody');
        assert.ok(tbody.textContent.includes('GH1'));
        assert.ok(tbody.textContent.includes('VP1'));
        assert.ok(tbody.textContent.includes('GH2'));
        assert.ok(tbody.textContent.includes('GrabExpress'));

        // Expand inline detail row
        w.toggleDeliveryRowDetail('GH1');
        const detail = doc.getElementById('dlv-detail-GH1');
        assert.ok(detail, 'Delivery row expands inline');
        assert.ok(detail.textContent.includes('IMEI111'));

        // Filter by carrierType = self
        doc.getElementById('delivery-carrier-filter').value = 'self';
        w.renderDelivery();
        assert.ok(!tbody.textContent.includes('VP1'));
        assert.ok(tbody.textContent.includes('GH2'));
    } finally {
        w.close();
    }
});

test('POS catalog, search and scanner exclude archived products', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            const original = KVStore.data.products[0];
            KVStore.data.products = [
                {...original, id:'ACTIVE', code:'ACTIVE', name:'Active', status:'active'},
                {...original, id:'ARCHIVE', code:'ARCHIVE', name:'Archived', status:'archived', barcode:'ARCHIVE-BAR'}
            ];
        `);
        w.renderPosCatalog();
        assert.ok(w.document.getElementById('pos-product-grid').textContent.includes('Active'));
        assert.ok(!w.document.getElementById('pos-product-grid').textContent.includes('Archived'));
        w.searchPosProducts('ARCHIVE');
        assert.ok(
            !w.document.getElementById('pos-product-dropdown').textContent.includes('Archived')
        );
        w.document.getElementById('pos-search-input').value = 'ARCHIVE-BAR';
        w.handlePosSearchKeydown({ key: 'Enter', preventDefault() {} });
        assert.equal(w.eval('state.posTabs[state.activePosTab].cart.length'), 0);
        w.eval('addPosCartItem(KVStore.data.products[1])');
        assert.equal(w.eval('state.posTabs[state.activePosTab].cart.length'), 0);
    } finally {
        w.close();
    }
});
test('all views render with the shipped data', () => {
    const dom = browser();
    dom.window.renderAllViews();
    dom.window.renderBranchSelector();
    dom.window.renderCategorySelectOptions();
    dom.window.renderStaffTable();
    assert.ok(dom.window.document.querySelector('#products-tbody tr'));
    dom.window.close();
});
test('catalog and report rendering escape stored HTML and attribute injection', () => {
    const dom = browser(),
        w = dom.window;
    w.eval(
        `KVStore.data.products[0].name='<img src=x onerror="window.pwned=1">';KVStore.data.products[0].category='"><svg onload="window.pwned=1">';KVStore.data.customers[0].name='<script>window.pwned=1</script>';KVStore.data.users[0].name='<img src=x onerror="window.pwned=1">';`
    );
    w.renderAllViews();
    w.renderStaffTable();
    assert.equal(w.document.querySelector('#products-tbody img'), null);
    assert.equal(w.document.querySelector('#customers-tbody script'), null);
    assert.equal(w.document.querySelector('#staff-table-tbody img'), null);
    assert.ok(w.document.querySelector('#products-tbody').textContent.includes('<img'));
    dom.window.close();
});
test('legacy malicious identifiers cannot escape quoted inline arguments', () => {
    const dom = browser(),
        w = dom.window;
    w.eval(`KVStore.data.products[0].code="SP');window.pwned=1;//";`);
    w.renderProducts();
    const button = w.document.querySelector('#products-tbody button');
    const handler = button.getAttribute('onclick');
    let code;
    w.viewProductImeis = (value) => (code = value);
    w.openBarcodeModal = (value) => (code = value);
    w.eval(handler);
    assert.equal(w.pwned, undefined);
    assert.equal(code, "SP');window.pwned=1;//");
    dom.window.close();
});
test('POS revenue uses line value and historic costs, cash is categorized correctly', () => {
    const dom = browser(),
        w = dom.window;
    w.eval(
        `KVStore.data.invoices=[{id:'TEST',code:'TEST',branch:'Kalo HCM',status:'completed',time:getCurrentDateTimeString(),customer:'Test',total:100000,paid:100000,discount:0,paymentMethod:'cash',items:[{code:'SP001',name:'Test',qty:1,price:100000,costPrice:50000,total:100000,netTotal:100000}]}];KVStore.data.returns=[];KVStore.data.products[0].costPrice=80000;`
    );
    const cards = {};
    let breakdown;
    w.updateKpiCard = (idx, icon, label, value) => (cards[label] = value);
    w.renderBreakdownBars = (id, items) => (breakdown = items);
    w.eval("renderProductsReportTab(KVStore.data,'Kalo HCM',KVStore.data.products,'all')");
    assert.equal(cards['Doanh thu sản phẩm'], '100.000 đ');
    assert.equal(cards['Lợi nhuận hàng hóa'], '50.000 đ');
    w.eval("renderSalesReportTab(KVStore.data,'Kalo HCM',KVStore.data.products,'all')");
    assert.equal(cards['Lợi nhuận gộp'], '50.000 đ');
    assert.equal(breakdown.find((b) => b.label === 'Tiền mặt').value, 100000);
    dom.window.close();
});
test('print chooses only the requested document and clears previous content', () => {
    const dom = browser(),
        w = dom.window;
    w.document.getElementById('printable-return-receipt').textContent = 'RETURN-TEST';
    w.printReturnReceipt();
    assert.equal(w.document.querySelector('#print-root').textContent, 'RETURN-TEST');
    w.document.getElementById('view-reports').textContent = 'REPORT-TEST';
    w.printCurrentReport();
    assert.equal(w.document.querySelectorAll('#print-root').length, 1);
    assert.equal(w.document.querySelector('#print-root').textContent, 'REPORT-TEST');
    dom.window.close();
});
test('network failure preserves exact pending request for retry, blocks a second transaction', async () => {
    const dom = browser(),
        w = dom.window;
    w.fetch = async () => {
        throw new Error('offline');
    };
    await assert.rejects(w.eval("KVStore.command('sale',{branch:'Kalo HCM',items:[]})"));
    const pending = w.eval('JSON.stringify(KVStore.pending())');
    assert.ok(JSON.parse(pending).length === 1);
    await assert.rejects(w.eval("KVStore.command('sale',{branch:'Kalo HCM',items:[]})"));
    assert.equal(w.eval('JSON.stringify(KVStore.pending())'), pending);
    dom.window.close();
});

test('legacy missing costs never show fabricated profit or margin in reports', () => {
    const dom = browser(),
        w = dom.window;
    w.eval(
        `KVStore.data.invoices=[{id:'OLD',code:'OLD',branch:'Kalo HCM',status:'completed',time:getCurrentDateTimeString(),total:100000,paid:100000,items:[{code:'constructor',name:'Old product',qty:1,price:100000,total:100000}]}];KVStore.data.returns=[];`
    );
    w.eval("renderProductsReportTab(KVStore.data,'Kalo HCM',KVStore.data.products,'all')");
    assert.ok(w.document.getElementById('rep-margin').textContent.includes('—'));
    assert.ok(
        w.document
            .getElementById('rep-main-chart-container')
            .querySelector('[title]')
            .title.includes('Thiếu giá vốn lịch sử')
    );
    assert.ok(w.document.getElementById('rep-table-tbody').textContent.includes('Chưa xác định'));
    dom.window.close();
});

test('cancellation in a later period preserves original sale and books reversal on return date', () => {
    const dom = browser(),
        w = dom.window;
    w.eval(
        `KVStore.data.invoices=[{id:'I',code:'I',bookingVersion:2,branch:'Kalo HCM',status:'cancelled',time:'01/01/2025 10:00',total:100000,paid:0,returnedTotal:100000,paymentMethod:'cash',items:[{code:'P',name:'Product',qty:1,price:100000,costPrice:50000,netTotal:100000}]}];KVStore.data.returns=[{id:'R',invoiceCode:'I',branch:'Kalo HCM',time:getCurrentDateTimeString(),returnValue:100000,totalRefund:100000,items:[{code:'P',name:'Product',qty:1,total:100000,costPrice:50000}]}];`
    );
    const cards = {};
    w.updateKpiCard = (idx, icon, label, value) => (cards[label] = value);
    w.eval("renderSalesReportTab(KVStore.data,'Kalo HCM',KVStore.data.products,'today')");
    assert.equal(cards['Doanh thu thuần'], '-100.000 đ');
    assert.equal(cards['Lợi nhuận gộp'], '-50.000 đ');
    w.eval("renderSalesReportTab(KVStore.data,'Kalo HCM',KVStore.data.products,'all')");
    assert.equal(cards['Doanh thu thuần'], '0 đ');
    assert.equal(cards['Lợi nhuận gộp'], '0 đ');
    dom.window.close();
});

test('P&L report computes net profit before tax and excludes inventory and debt payments', () => {
    const dom = browser(),
        w = dom.window;
    w.eval(
        `KVStore.data.invoices=[{id:'I1',code:'I1',branch:'Kalo HCM',status:'completed',time:getCurrentDateTimeString(),total:1000000,paid:1000000,discount:0,paymentMethod:'cash',items:[{code:'SP',name:'Product',qty:1,price:1000000,costPrice:600000,total:1000000,netTotal:1000000}]}];
         KVStore.data.returns=[];
         KVStore.data.cashbook=[
             {code:'PC1',time:getCurrentDateTimeString(),type:'chi',amount:100000,category:'Chi phí mặt bằng',branch:'Kalo HCM'},
             {code:'PC2',time:getCurrentDateTimeString(),type:'chi',amount:50000,category:'Chi phí lương nhân viên',branch:'Kalo HCM'},
             {code:'PC3',time:getCurrentDateTimeString(),type:'chi',amount:200000,category:'Nhập hàng',branch:'Kalo HCM'},
             {code:'PC4',time:getCurrentDateTimeString(),type:'chi',amount:300000,category:'Chi trả nợ NCC',branch:'Kalo HCM'},
             {code:'PC5',time:getCurrentDateTimeString(),type:'chi',amount:40000,category:'Chi chưa rõ',branch:'Kalo HCM'},
             {code:'PC6',time:getCurrentDateTimeString(),type:'chi',amount:80000,category:'Trả hàng bán',branch:'Kalo HCM'},
             {code:'PC7',time:getCurrentDateTimeString(),type:'chi',amount:60000,category:'Hủy hóa đơn',branch:'Kalo HCM'},
             {code:'PC8',time:getCurrentDateTimeString(),type:'chi',amount:20000,category:'Hoàn phí giao hàng',branch:'Kalo HCM'}
         ];`
    );
    const exp = w.eval("computeOperatingExpenses(KVStore.data,'Kalo HCM','all','','')");
    assert.equal(exp.classified, 150000);
    assert.equal(exp.unclassified, 40000);
    assert.equal(exp.total, 190000);
    const cards = {};
    w.updateKpiCard = (idx, icon, label, value) => (cards[label] = value);
    w.eval("renderPnlReportTab(KVStore.data,'Kalo HCM',KVStore.data.products,'all','','')");
    assert.equal(cards['Doanh thu thuần'], '1.000.000 đ');
    assert.equal(cards['Lợi nhuận gộp'], '400.000 đ');
    assert.equal(cards['Chi phí hoạt động'], '190.000 đ');
    assert.equal(cards['Lợi nhuận trước thuế (tạm tính)'], '210.000 đ');
    const tbodyText = w.document.getElementById('rep-table-tbody').textContent;
    assert.match(tbodyText, /Lợi nhuận trước thuế \(tạm tính\)/);
    assert.match(tbodyText, /Chi chưa phân loại/);
    assert.match(tbodyText, /Chi phí mặt bằng/);
    assert.ok(!tbodyText.includes('Nhập hàng'), 'nhập hàng không được là chi phí hoạt động');
    assert.ok(!tbodyText.includes('Chi trả nợ NCC'), 'trả nợ NCC không được là chi phí hoạt động');
    assert.ok(
        !tbodyText.includes('Trả hàng bán'),
        'hoàn tiền trả hàng không được tính trùng thành chi phí'
    );
    assert.ok(
        !tbodyText.includes('Hủy hóa đơn'),
        'hoàn tiền hủy đơn không được tính trùng thành chi phí'
    );
    assert.ok(
        !tbodyText.includes('Hoàn phí giao hàng'),
        'hoàn phí ship không được tính trùng thành chi phí'
    );
    const footerText = w.document.getElementById('rep-table-footer').textContent;
    assert.match(footerText, /tạm tính/);
    assert.match(footerText, /chưa phân loại/);
    dom.window.close();
});

test('P&L report flags missing historical cost instead of fabricating a profit', () => {
    const dom = browser(),
        w = dom.window;
    w.eval(
        `KVStore.data.invoices=[{id:'OLD',code:'OLD',branch:'Kalo HCM',status:'completed',time:getCurrentDateTimeString(),total:1000000,paid:1000000,items:[{code:'SP',name:'Old',qty:1,price:1000000,total:1000000}]}];
         KVStore.data.returns=[];KVStore.data.cashbook=[{code:'PC1',time:getCurrentDateTimeString(),type:'chi',amount:50000,category:'Chi phí mặt bằng',branch:'Kalo HCM'}];`
    );
    const cards = {};
    w.updateKpiCard = (idx, icon, label, value) => (cards[label] = value);
    w.eval("renderPnlReportTab(KVStore.data,'Kalo HCM',KVStore.data.products,'all','','')");
    assert.equal(cards['Lợi nhuận gộp'], 'Thiếu giá vốn lịch sử');
    assert.equal(cards['Lợi nhuận trước thuế (tạm tính)'], 'Thiếu giá vốn lịch sử');
    const tbodyText = w.document.getElementById('rep-table-tbody').textContent;
    assert.match(tbodyText, /Chưa xác định/);
    dom.window.close();
});

test('exchange modal collects return and replacement items and shows the net settlement', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            KVStore.data.invoices = [{
                id: 'I1', code: 'I1', branch: 'Kalo HCM', status: 'completed',
                time: '18/11/2026 10:00', customer: 'Khách', phone: '090', total: 100000, paid: 100000,
                items: [{ code: 'SP1', name: 'Máy A', qty: 1, price: 100000, netTotal: 100000, total: 100000 }]
            }];
            KVStore.data.returns = [];
            KVStore.data.products = [
                { id: 'SP1', code: 'SP1', name: 'Máy A', branch: 'Kalo HCM', status: 'active', price: 100000, costPrice: 60000, hasImei: false, stock: 5 },
                { id: 'SP2', code: 'SP2', name: 'Máy B', branch: 'Kalo HCM', status: 'active', price: 150000, costPrice: 90000, hasImei: false, stock: 5 }
            ];
            openExchangeModal('I1');
        `);
        const modal = doc.getElementById('exchange-modal');
        assert.equal(modal.classList.contains('hidden'), false, 'modal đổi hàng phải mở');
        assert.equal(doc.getElementById('ex-src-code').textContent, 'I1');

        doc.getElementById('ex-ret-chk-0').checked = true;
        doc.getElementById('ex-exch-qty-SP2').value = '1';
        w.recalculateExchange();
        assert.match(doc.getElementById('ex-return-value').textContent, /100\.000/);
        assert.match(doc.getElementById('ex-exchange-value').textContent, /150\.000/);
        assert.match(doc.getElementById('ex-net-value').textContent, /\+50\.000/);

        const returnItems = w.collectExchangeReturnItems();
        const exchangeItems = w.collectExchangeItems();
        assert.equal(returnItems.length, 1);
        assert.equal(returnItems[0].code, 'SP1');
        assert.equal(exchangeItems.length, 1);
        assert.equal(exchangeItems[0].code, 'SP2');
    } finally {
        w.close();
    }
});
test('exchange modal shows only real cash for a partly-unpaid invoice', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            KVStore.data.invoices = [{
                id: 'I1', code: 'I1', branch: 'Kalo HCM', status: 'completed', customerId: 'C',
                time: '18/11/2026 10:00', customer: 'Khách', phone: '090', total: 150000, paid: 50000,
                items: [{ code: 'SP2', name: 'Máy B', qty: 1, price: 150000, netTotal: 150000, total: 150000 }]
            }];
            KVStore.data.returns = [];
            KVStore.data.products = [
                { id: 'SP1', code: 'SP1', name: 'Máy A', branch: 'Kalo HCM', status: 'active', price: 100000, costPrice: 60000, hasImei: false, stock: 5 },
                { id: 'SP2', code: 'SP2', name: 'Máy B', branch: 'Kalo HCM', status: 'active', price: 150000, costPrice: 90000, hasImei: false, stock: 5 }
            ];
            openExchangeModal('I1');
        `);
        doc.getElementById('ex-ret-chk-0').checked = true;
        doc.getElementById('ex-exch-qty-SP1').value = '1';
        w.recalculateExchange();
        // Chênh lệch giá trị -50k nhưng khách mới trả 50k nên không được hoàn tiền mặt.
        assert.match(doc.getElementById('ex-net-value').textContent, /-50\.000/);
        assert.match(doc.getElementById('ex-settle-value').textContent, /50\.000/);
        assert.match(doc.getElementById('ex-cash-label').textContent, /Thu\/chi ngay/);
        assert.equal(doc.getElementById('ex-cash-value').textContent, 'Không thu/chi');
        assert.match(doc.getElementById('ex-unpaid-value').textContent, /50\.000/);
        assert.match(doc.getElementById('ex-submit-btn').textContent, /Không thu\/chi/);
        doc.getElementById('ex-exch-qty-SP1').value = '2';
        w.recalculateExchange();
        assert.match(doc.getElementById('ex-cash-value').textContent, /Thu khách 50\.000/);
        assert.match(doc.getElementById('ex-unpaid-value').textContent, /100\.000/);
        assert.equal(doc.getElementById('ex-unpaid-row').classList.contains('hidden'), false);
    } finally {
        w.close();
    }
});

test('exchange modal renders IMEI pills for replacement products and collects chosen serials', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            KVStore.data.invoices = [{
                id: 'I1', code: 'I1', branch: 'Kalo HCM', status: 'completed',
                time: '18/11/2026 10:00', customer: 'Khách', phone: '090', total: 100000, paid: 100000,
                items: [{ code: 'SP1', name: 'Máy A', qty: 1, price: 100000, netTotal: 100000, total: 100000 }]
            }];
            KVStore.data.returns = [];
            KVStore.data.products = [
                { id: 'SPIMEI', code: 'SPIMEI', name: 'Máy IMEI', branch: 'Kalo HCM', status: 'active', price: 200000, costPrice: 120000, hasImei: true, imeis: ['S1','S2','S3'], stock: 3 }
            ];
            openExchangeModal('I1');
        `);
        const container = doc.getElementById('ex-exch-imeis-SPIMEI');
        assert.ok(container, 'sản phẩm IMEI phải có khối chọn serial');
        const pills = container.querySelectorAll('button[data-serial]');
        assert.equal(pills.length, 3, 'phải hiển thị 3 serial đang có');

        // Bấm chọn 2 serial.
        pills[0].click();
        pills[1].click();
        const qty = doc.getElementById('ex-exch-qty-SPIMEI');
        assert.equal(qty.value, '2', 'ô số lượng phải bằng số serial đã chọn');

        const items = w.collectExchangeItems();
        assert.equal(items.length, 1);
        assert.equal(items[0].code, 'SPIMEI');
        assert.equal(items[0].qty, 2);
        assert.deepEqual(JSON.parse(JSON.stringify(items[0].imeis)), ['S1', 'S2']);
    } finally {
        w.close();
    }
});

test('exchange modal lets price be edited and sends salePrice for the replacement item', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            KVStore.user = { id: 'ADMIN', role: 'admin', permissions: {} };
            KVStore.data.invoices = [{
                id: 'I1', code: 'I1', branch: 'Kalo HCM', status: 'completed',
                time: '18/11/2026 10:00', customer: 'Khách', phone: '090', total: 100000, paid: 100000,
                items: [{ code: 'SP1', name: 'Máy A', qty: 1, price: 100000, netTotal: 100000, total: 100000 }]
            }];
            KVStore.data.returns = [];
            KVStore.data.products = [
                { id: 'SP1', code: 'SP1', name: 'Máy A', branch: 'Kalo HCM', status: 'active', price: 100000, costPrice: 60000, hasImei: false, stock: 5 },
                { id: 'SP2', code: 'SP2', name: 'Máy B', branch: 'Kalo HCM', status: 'active', price: 150000, costPrice: 90000, hasImei: false, stock: 5 }
            ];
            openExchangeModal('I1');
        `);
        doc.getElementById('ex-ret-chk-0').checked = true;
        doc.getElementById('ex-exch-qty-SP2').value = '1';
        w.recalculateExchange();

        const priceEl = doc.getElementById('ex-exch-price-SP2');
        assert.ok(priceEl, 'phải có ô sửa giá bán cho sản phẩm đổi');
        assert.equal(priceEl.readOnly, false, 'admin phải sửa được giá bán');

        // Giá mặc định = giá niêm yết, chưa gửi salePrice.
        assert.equal(w.collectExchangeItems()[0].salePrice, undefined);

        // Sửa giá 120.000: tổng đổi và chênh lệch cập nhật, payload gửi salePrice.
        priceEl.value = '120.000';
        priceEl.oninput();
        assert.equal(doc.getElementById('ex-exch-price-SP2'), priceEl);
        assert.match(doc.getElementById('ex-exchange-value').textContent, /120\.000/);
        assert.match(doc.getElementById('ex-net-value').textContent, /\+20\.000/);
        assert.equal(w.collectExchangeItems()[0].salePrice, 120000);
        priceEl.value = '';
        priceEl.oninput();
        assert.equal(doc.getElementById('ex-submit-btn').disabled, true);
        priceEl.value = '0';
        priceEl.oninput();
        assert.equal(w.collectExchangeItems()[0].salePrice, 0);
        assert.equal(doc.getElementById('ex-submit-btn').disabled, false);
        assert.ok(
            doc.querySelector('[data-reset-exch-price="SP2"]'),
            'phải có nút về giá niêm yết'
        );

        // Bấm về giá niêm yết thì bỏ giá tùy chỉnh.
        doc.querySelector('[data-reset-exch-price="SP2"]').click();
        assert.equal(w.collectExchangeItems()[0].salePrice, undefined);
        assert.match(doc.getElementById('ex-exchange-value').textContent, /150\.000/);
    } finally {
        w.close();
    }
});

test('exchange modal keeps the price readonly without the posPrice permission', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            KVStore.user = { id: 'CASHIER', role: 'cashier', permissions: { invoices: true }, branch: 'Kalo HCM', branches: ['Kalo HCM'] };
            KVStore.data.invoices = [{
                id: 'I1', code: 'I1', branch: 'Kalo HCM', status: 'completed',
                time: '18/11/2026 10:00', customer: 'Khách', phone: '090', total: 100000, paid: 100000,
                items: [{ code: 'SP1', name: 'Máy A', qty: 1, price: 100000, netTotal: 100000, total: 100000 }]
            }];
            KVStore.data.returns = [];
            KVStore.data.products = [
                { id: 'SP2', code: 'SP2', name: 'Máy B', branch: 'Kalo HCM', status: 'active', price: 150000, costPrice: 90000, hasImei: false, stock: 5 }
            ];
            openExchangeModal('I1');
        `);
        const priceEl = doc.getElementById('ex-exch-price-SP2');
        assert.equal(priceEl.readOnly, true, 'không có posPrice thì không sửa được giá');
        w.setExchangeItemPrice('SP2', '1');
        assert.equal(w.collectExchangeItems()[0]?.salePrice ?? undefined, undefined);
        assert.match(doc.getElementById('ex-price-hint').textContent, /không có quyền sửa giá/);
    } finally {
        w.close();
    }
});

test('staff form starts without a default password and preserves separate user-management permission', () => {
    const dom = browser(),
        w = dom.window;
    w.openStaffFormModal();
    assert.equal(w.document.getElementById('staff-input-password').value, '');
    w.eval('KVStore.data.users[1].permissions.users=true');
    w.openStaffFormModal(w.eval('KVStore.data.users[1].id'));
    assert.equal(w.document.getElementById('perm-users').checked, true);
    dom.window.close();
});

test('10% UI scaling, Xoá button title, and item notes work in POS', () => {
    const dom = browser(),
        w = dom.window;
    // 1. Verify 10% zoom in CSS
    const styleContent = Array.from(w.document.querySelectorAll('style'))
        .map((s) => s.textContent)
        .join('\n');
    assert.ok(styleContent.includes('zoom: 1.1'));

    // 2. Add an item to POS cart and check render
    w.eval(
        "state.posTabs[0].cart = [{ code: 'SP001', name: 'Đồng hồ Garmin', price: 6000000, stock: 10, qty: 1, note: '' }];"
    );
    w.renderPosScreen();

    // Check delete button title is 'Xoá'
    const delBtn = w.document.querySelector('[onclick*="removePosItem"]');
    assert.ok(delBtn);
    assert.equal(delBtn.getAttribute('title'), 'Xoá');
    assert.equal(delBtn.getAttribute('aria-label'), 'Xoá');

    // Check note input exists
    const noteInput = w.document.querySelector('input[data-note-code="SP001"]');
    assert.ok(noteInput);
    w.updatePosItemNote('SP001', 'Quà tặng kèm dock sạc');
    assert.equal(w.eval('state.posTabs[0].cart[0].note'), 'Quà tặng kèm dock sạc');

    // Check inline invoice detail table header is "Tên hàng hóa"
    const detailHtml = w.renderInvoiceDetailHtml({
        code: 'HD-CHK',
        items: [{ code: 'SP001', name: 'Test', qty: 1, price: 100000 }],
        total: 100000,
        paid: 100000
    });
    assert.ok(detailHtml.includes('Tên hàng hóa'));

    dom.window.close();
});

test('Vietnamese name and address normalization standardizes input to proper Title Case', () => {
    const dom = browser(),
        w = dom.window;
    w.eval('KVStore.save = async () => {}');

    assert.equal(w.normalizeTitleCase('nguyễn văn an'), 'Nguyễn Văn An');
    assert.equal(w.normalizeTitleCase('  trần   thị   hoa  '), 'Trần Thị Hoa');
    assert.equal(
        w.normalizeTitleCase('103 võ văn tần, p.6, quận 3, tp.hcm'),
        '103 Võ Văn Tần, P.6, Quận 3, TP.HCM'
    );

    // Customer save normalizes customer name and address
    w.document.getElementById('cust-code').value = 'KH_TEST_01';
    w.document.getElementById('cust-name').value = '  lê hoàng nam  ';
    w.document.getElementById('cust-phone').value = '0988112233';
    w.document.getElementById('cust-address').value = '12 nguyễn du, q.1, tp.hcm';
    w.saveCustomerFromModal({ preventDefault() {} });

    const saved = w.eval("KVStore.data.customers.find((c) => c.code === 'KH_TEST_01')");
    assert.ok(saved);
    assert.equal(saved.name, 'Lê Hoàng Nam');
    assert.equal(saved.address, '12 Nguyễn Du, Q.1, TP.HCM');

    dom.window.close();
});

test('Custom bill in configuration saves and updates receipt preview and print layout', async () => {
    const dom = browser(),
        w = dom.window;
    w.eval('KVStore.save = async () => {}');

    // Default bill config
    const def = w.getBillConfig();
    assert.equal(def.paperSize, 'k80');
    assert.equal(def.title, 'HÓA ĐƠN BÁN HÀNG');
    assert.equal(def.showNote, true);

    // Open custom bill modal, verify live preview and tab switching
    w.openBillCustomModal();
    const modal = w.document.getElementById('bill-custom-modal');
    assert.ok(!modal.classList.contains('hidden'));
    const previewPaper = w.document.getElementById('bill-preview-paper');
    assert.ok(previewPaper);

    // Test tab switching
    w.switchBillCustomTab('store');
    assert.ok(!w.document.getElementById('bill-tab-content-store').classList.contains('hidden'));
    assert.ok(w.document.getElementById('bill-tab-content-format').classList.contains('hidden'));

    w.switchBillCustomTab('items');
    assert.ok(!w.document.getElementById('bill-tab-content-items').classList.contains('hidden'));

    w.switchBillCustomTab('footer');
    assert.ok(!w.document.getElementById('bill-tab-content-footer').classList.contains('hidden'));

    w.switchBillCustomTab('format');
    assert.ok(!w.document.getElementById('bill-tab-content-format').classList.contains('hidden'));

    // Set deep customization values including multiline content with line breaks (\n)
    w.document.getElementById('bill-opt-paper-k58').checked = true;
    w.document.getElementById('bill-custom-font-family').value = 'sans';
    w.document.getElementById('bill-custom-font-size').value = 'large';
    w.document.getElementById('bill-custom-title').value = 'PHIẾU TÍNH TIỀN\n(KIÊM PHIẾU XUẤT KHO)';
    w.document.getElementById('bill-custom-footer').value =
        'Hẹn gặp lại quý khách!\nHotline khiếu nại: 0988.112.233';
    w.document.getElementById('bill-custom-slogan').value =
        'Uy tín tạo nên thương hiệu\nChuyên sỉ & lẻ toàn quốc';
    w.document.getElementById('bill-custom-store-name').value = 'TIỆM CÔNG NGHỆ PRO\nCHI NHÁNH 1';
    w.document.getElementById('bill-custom-address').value =
        'CS1: 103 Võ Văn Tần, Q.3\nCS2: 456 CMT8, Q.10';
    w.document.getElementById('bill-custom-show-stt').checked = true;
    w.document.getElementById('bill-custom-show-item-unit').checked = true;
    w.document.getElementById('bill-custom-policy').value =
        '- Hàng mua rồi miễn đổi trả sau 3 ngày\n- Vui lòng giữ nguyên tem mác';
    w.document.getElementById('bill-custom-show-signatures').checked = true;

    // Trigger live preview update
    w.onBillConfigChange();

    // Verify live preview renders custom values and preserves multiline content
    assert.ok(previewPaper.textContent.includes('PHIẾU TÍNH TIỀN\n(KIÊM PHIẾU XUẤT KHO)'));
    assert.ok(previewPaper.textContent.includes('TIỆM CÔNG NGHỆ PRO\nCHI NHÁNH 1'));
    assert.ok(
        previewPaper.textContent.includes('Uy tín tạo nên thương hiệu\nChuyên sỉ & lẻ toàn quốc')
    );
    assert.ok(previewPaper.textContent.includes('CS1: 103 Võ Văn Tần, Q.3\nCS2: 456 CMT8, Q.10'));
    assert.ok(
        previewPaper.textContent.includes(
            '- Hàng mua rồi miễn đổi trả sau 3 ngày\n- Vui lòng giữ nguyên tem mác'
        )
    );
    assert.ok(
        previewPaper.textContent.includes('Hẹn gặp lại quý khách!\nHotline khiếu nại: 0988.112.233')
    );
    assert.ok(previewPaper.textContent.includes('Người mua hàng'));

    // Test print test bill template
    w.printTestBillTemplate();
    const testPrintRoot = w.document.getElementById('print-root');
    assert.ok(testPrintRoot);
    assert.equal(testPrintRoot.dataset.paper, 'k58');
    assert.ok(testPrintRoot.textContent.includes('TIỆM CÔNG NGHỆ PRO\nCHI NHÁNH 1'));

    // Save bill custom config
    await w.saveBillCustomConfig();

    const updated = w.getBillConfig();
    assert.equal(updated.paperSize, 'k58');
    assert.equal(updated.fontFamily, 'sans');
    assert.equal(updated.fontSize, 'large');
    assert.equal(updated.title, 'PHIẾU TÍNH TIỀN\n(KIÊM PHIẾU XUẤT KHO)');
    assert.equal(updated.footer, 'Hẹn gặp lại quý khách!\nHotline khiếu nại: 0988.112.233');
    assert.equal(updated.slogan, 'Uy tín tạo nên thương hiệu\nChuyên sỉ & lẻ toàn quốc');
    assert.equal(updated.customStoreName, 'TIỆM CÔNG NGHỆ PRO\nCHI NHÁNH 1');
    assert.equal(updated.customAddress, 'CS1: 103 Võ Văn Tần, Q.3\nCS2: 456 CMT8, Q.10');
    assert.equal(updated.showStt, true);
    assert.equal(updated.showItemUnit, true);
    assert.equal(
        updated.policy,
        '- Hàng mua rồi miễn đổi trả sau 3 ngày\n- Vui lòng giữ nguyên tem mác'
    );
    assert.equal(updated.showSignatures, true);

    // Open receipt modal and check custom title, footer, item note, slogan and paper size
    const testInv = {
        code: 'HD000099',
        time: '21/10/2026 10:00',
        customer: 'Nguyễn Văn An',
        customerAddress: '123 Đường Số 1, Q.1',
        customerDebt: 500000,
        cashier: 'Thu ngân 1',
        items: [
            {
                code: 'SP01',
                name: 'Sản phẩm mẫu',
                unit: 'Cái',
                qty: 2,
                price: 50000,
                note: 'Bảo hành 6 tháng'
            }
        ],
        total: 100000,
        paid: 100000
    };
    w.openReceiptModal(testInv);
    assert.equal(
        w.document.getElementById('receipt-title').textContent,
        'PHIẾU TÍNH TIỀN\n(KIÊM PHIẾU XUẤT KHO)'
    );
    assert.equal(
        w.document.getElementById('receipt-footer').textContent,
        'Hẹn gặp lại quý khách!\nHotline khiếu nại: 0988.112.233'
    );
    assert.equal(
        w.document.getElementById('receipt-store-name').textContent,
        'TIỆM CÔNG NGHỆ PRO\nCHI NHÁNH 1'
    );
    assert.equal(
        w.document.getElementById('receipt-slogan').textContent,
        'Uy tín tạo nên thương hiệu\nChuyên sỉ & lẻ toàn quốc'
    );
    assert.ok(
        w.document.getElementById('receipt-items-tbody').textContent.includes('Bảo hành 6 tháng')
    );
    assert.ok(w.document.getElementById('receipt-items-tbody').textContent.includes('Cái'));
    assert.equal(w.document.getElementById('printable-receipt').dataset.paper, 'k58');
    assert.ok(!w.document.getElementById('receipt-signatures').classList.contains('hidden'));

    // Test printReceipt uses paperSize k58
    w.printReceipt();
    const printRoot = w.document.getElementById('print-root');
    assert.ok(printRoot);
    assert.equal(printRoot.dataset.paper, 'k58');

    dom.window.close();
});

test('Invoice printing supports A4 and A5 formats with in-words currency, responsive dialog and sheet layout', async () => {
    const dom = browser(),
        w = dom.window;
    w.eval('KVStore.save = async () => {}');

    const testInv = {
        code: 'HD-A5-TEST',
        time: '25/10/2026 14:30',
        customer: 'Công ty TNHH Giải Pháp Công Nghệ',
        customerPhone: '0909.888.999',
        customerAddress: 'Số 88 đường Nam Kỳ Khởi Nghĩa, Q.1, TP.HCM',
        customerPoints: 200,
        customerOldDebt: 1000000,
        cashier: 'Nguyễn Văn Thu Ngân',
        items: [
            {
                code: 'MACBOOK-M3',
                name: 'MacBook Pro 14 M3 18GB/512GB',
                unit: 'Máy',
                qty: 1,
                price: 45000000,
                imeis: ['C02XYZ123456'],
                note: 'Bảo hành chính hãng 12 tháng tại Apple Care'
            }
        ],
        total: 45000000,
        paid: 40000000
    };

    // Open receipt modal with test invoice
    w.openReceiptModal(testInv);
    const modal = w.document.getElementById('receipt-modal');
    assert.ok(!modal.classList.contains('hidden'));

    // 1. Switch to A5 format
    w.setReceiptPaperPreview('a5');
    const printable = w.document.getElementById('printable-receipt');
    assert.equal(printable.dataset.paper, 'a5');

    const dialog = w.document.getElementById('receipt-modal-dialog');
    assert.ok(dialog.classList.contains('max-w-2xl'));
    assert.ok(!dialog.classList.contains('max-w-sm'));
    assert.ok(!dialog.classList.contains('max-w-4xl'));

    const btnA5 = w.document.getElementById('receipt-btn-a5');
    assert.ok(btnA5.className.includes('text-[#E04F16]'));

    // Check Vietnamese in-words amount
    const inWordsEl = w.document.getElementById('receipt-words-total');
    assert.ok(inWordsEl);
    assert.ok(inWordsEl.textContent.includes('Bốn mươi lăm triệu đồng'));

    // Check 3-column signatures in A5
    const sigsEl = w.document.getElementById('receipt-signatures');
    assert.ok(sigsEl.textContent.includes('Người mua hàng'));
    assert.ok(sigsEl.textContent.includes('Người giao hàng'));
    assert.ok(sigsEl.textContent.includes('Người lập hóa đơn / Thủ kho'));

    // Check printReceipt for A5
    w.printReceipt();
    const printRootA5 = w.document.getElementById('print-root');
    assert.ok(printRootA5);
    assert.equal(printRootA5.dataset.paper, 'a5');
    assert.equal(printRootA5.dataset.thermal, 'false');

    // 2. Switch to A4 format
    w.setReceiptPaperPreview('a4');
    assert.equal(printable.dataset.paper, 'a4');
    assert.ok(dialog.classList.contains('max-w-4xl'));
    assert.ok(!dialog.classList.contains('max-w-2xl'));

    const btnA4 = w.document.getElementById('receipt-btn-a4');
    assert.ok(btnA4.className.includes('text-[#E04F16]'));

    // Check printReceipt for A4
    w.printReceipt();
    const printRootA4 = w.document.getElementById('print-root');
    assert.ok(printRootA4);
    assert.equal(printRootA4.dataset.paper, 'a4');
    assert.equal(printRootA4.dataset.thermal, 'false');

    // 3. Test bill custom configuration with A4 and A5
    w.openBillCustomModal();
    const radA5 = w.document.getElementById('bill-opt-paper-a5');
    assert.ok(radA5);
    radA5.checked = true;
    w.onBillConfigChange();

    const previewPaper = w.document.getElementById('bill-preview-paper');
    assert.ok(previewPaper.textContent.includes('Người giao hàng'));
    assert.ok(previewPaper.textContent.includes('Số tiền viết bằng chữ:'));

    // Test print test bill template for A5
    w.printTestBillTemplate();
    const printRootTestA5 = w.document.getElementById('print-root');
    assert.ok(printRootTestA5);
    assert.equal(printRootTestA5.dataset.paper, 'a5');
    assert.equal(printRootTestA5.dataset.thermal, 'false');

    // Switch to A4 in custom modal and save
    const radA4 = w.document.getElementById('bill-opt-paper-a4');
    radA4.checked = true;
    w.onBillConfigChange();
    await w.saveBillCustomConfig();

    const savedCfg = w.getBillConfig();
    assert.equal(savedCfg.paperSize, 'a4');

    dom.window.close();
});

test('Customer phone number renders on actual invoices, drafts and previews across thermal and sheet formats', async () => {
    const dom = browser(),
        w = dom.window;
    w.eval('KVStore.save = async () => {}');

    // 1. Test actual invoice from POS (which stores customer: string, phone: string)
    const realInv = {
        id: 'HD009999',
        code: 'HD009999',
        time: '05/11/2026 16:30',
        customer: 'Nguyễn Văn Đạt',
        phone: '0857927778',
        items: [
            {
                code: 'SP001',
                name: 'Đồng hồ thông minh Garmin MarQ II',
                qty: 1,
                price: 6000000,
                total: 6000000
            }
        ],
        total: 6000000,
        paid: 6000000,
        cashier: 'Thu ngân Test'
    };

    // Open receipt modal in default thermal (K80) format
    w.openReceiptModal(realInv);
    const modal = w.document.getElementById('receipt-modal');
    assert.ok(!modal.classList.contains('hidden'));

    // Check thermal layout displays customer phone
    const phoneEl = w.document.getElementById('receipt-cust-phone');
    const phoneRow = w.document.getElementById('receipt-row-cust-phone');
    assert.ok(phoneEl, 'Customer phone element should exist in thermal layout');
    assert.equal(phoneEl.textContent, '0857927778');
    assert.ok(!phoneRow.classList.contains('hidden'), 'Customer phone row should be visible');

    // Switch to A4 sheet format and verify customer phone
    w.setReceiptPaperPreview('a4');
    const sheetPhoneEl = w.document.getElementById('receipt-cust-phone');
    const sheetPhoneRow = w.document.getElementById('receipt-row-cust-phone');
    assert.ok(sheetPhoneEl, 'Customer phone element should exist in sheet layout');
    assert.equal(sheetPhoneEl.textContent, '0857927778');
    assert.ok(
        !sheetPhoneRow.classList.contains('hidden'),
        'Customer phone row should be visible in sheet'
    );

    // Switch to A5 sheet format and verify customer phone
    w.setReceiptPaperPreview('a5');
    assert.equal(w.document.getElementById('receipt-cust-phone').textContent, '0857927778');

    // 2. Test customer lookup via customerId from KVStore.data.customers
    // Customer KH0002 has name 'Chị Thuý', phone '0946745931'
    const custLookupInv = {
        code: 'HD-LOOKUP',
        time: '05/11/2026 17:00',
        customer: 'Chị Thuý',
        customerId: 'KH0002',
        items: [{ name: 'Tai nghe', qty: 1, price: 100000 }],
        total: 100000,
        paid: 100000
    };
    w.openReceiptModal(custLookupInv);
    assert.equal(w.document.getElementById('receipt-cust-phone').textContent, '0946745931');

    // 3. Test retail customer (Khách lẻ with phone 'Tại quầy') does not show phone row
    const retailInv = {
        code: 'HD-RETAIL',
        time: '05/11/2026 17:05',
        customer: 'Khách lẻ',
        phone: 'Tại quầy',
        items: [{ name: 'Phụ kiện', qty: 1, price: 50000 }],
        total: 50000,
        paid: 50000
    };
    w.openReceiptModal(retailInv);
    const retailPhoneRow = w.document.getElementById('receipt-row-cust-phone');
    assert.ok(
        retailPhoneRow.classList.contains('hidden'),
        'Retail invoice without phone should hide phone row'
    );

    // 4. Test bill custom configuration toggle for showCustomerPhone
    w.openBillCustomModal();
    const custPhoneCb = w.document.getElementById('bill-custom-show-cust-phone');
    assert.ok(custPhoneCb, 'Checkbox bill-custom-show-cust-phone should exist in modal');
    assert.equal(custPhoneCb.checked, true, 'Default showCustomerPhone should be true');

    // Uncheck customer phone toggle
    custPhoneCb.checked = false;
    w.onBillConfigChange();

    // Verify phone row is hidden in live preview
    const livePreviewPhoneRow = w.document.querySelector(
        '#bill-preview-paper #receipt-row-cust-phone'
    );
    assert.ok(livePreviewPhoneRow);
    assert.ok(
        livePreviewPhoneRow.classList.contains('hidden'),
        'Live preview should hide customer phone row'
    );

    // Save with phone unchecked and verify openReceiptModal respects saved config
    await w.saveBillCustomConfig();
    assert.equal(w.getBillConfig().showCustomerPhone, false);

    w.openReceiptModal(realInv);
    assert.ok(
        w.document.getElementById('receipt-row-cust-phone').classList.contains('hidden'),
        'Receipt modal should hide customer phone when showCustomerPhone is false'
    );

    // Re-check customer phone and save
    w.openBillCustomModal();
    w.document.getElementById('bill-custom-show-cust-phone').checked = true;
    w.onBillConfigChange();
    await w.saveBillCustomConfig();

    const savedCfg = w.getBillConfig();
    assert.equal(savedCfg.showCustomerPhone, true);

    w.openReceiptModal(realInv);
    assert.ok(
        !w.document.getElementById('receipt-row-cust-phone').classList.contains('hidden'),
        'Receipt modal should show customer phone when showCustomerPhone is true'
    );

    // 5. Test draft POS invoice with selected customer
    w.switchView('pos');
    const sampleCust = w.eval(
        'KVStore.data.customers.find(c => c.phone && c.phone !== "Tại quầy")'
    );
    assert.ok(sampleCust);
    w.selectPosCustomer(sampleCust);
    const sampleProd = w.eval('KVStore.data.products.find(p => p.stock > 0)');
    w.addPosCartItem(sampleProd);
    w.printCurrentPosDraft();

    const draftModal = w.document.getElementById('receipt-modal');
    assert.ok(!draftModal.classList.contains('hidden'));
    assert.equal(w.document.getElementById('receipt-cust-phone').textContent, sampleCust.phone);

    dom.window.close();
});

test('VietQR code generates and displays on invoices across cash, transfer, debt and draft formats with custom bank support', async () => {
    const dom = browser(),
        w = dom.window;
    w.eval('KVStore.save = async () => {}');

    // 1. Setup store bank settings
    w.eval(`
        if (!KVStore.data.settings) KVStore.data.settings = {};
        KVStore.data.settings.bankCode = 'VCB';
        KVStore.data.settings.bankAccount = '1028889999';
        KVStore.data.settings.bankOwner = 'TRAN VAN NHAT';
        KVStore.data.settings.storeName = 'Kalo HCM';
    `);

    // 2. Test cash invoice (previously would NOT show QR because transferAmount === 0 and isPreview === false)
    const cashInv = {
        id: 'HD-CASH-TEST',
        code: 'HD-CASH-TEST',
        time: '05/11/2026 17:30',
        customer: 'Nguyễn Văn Mua Hàng',
        phone: '0912345678',
        items: [{ code: 'SP01', name: 'Sản phẩm Test', qty: 1, price: 5000000, total: 5000000 }],
        total: 5000000,
        paid: 5000000,
        paymentMethod: 'cash',
        payments: [{ method: 'cash', amount: 5000000 }],
        cashier: 'Thu ngân'
    };

    w.openReceiptModal(cashInv);
    const modal = w.document.getElementById('receipt-modal');
    assert.ok(!modal.classList.contains('hidden'));

    // Verify QR code is rendered in thermal K80 layout
    const qrWrap = w.document.getElementById('receipt-qr-wrap');
    assert.ok(qrWrap);
    assert.ok(!qrWrap.classList.contains('hidden'), 'QR wrap should be visible');

    const qrImg = w.document.getElementById('receipt-qr-img');
    assert.ok(qrImg);
    assert.equal(qrImg.tagName, 'IMG', 'QR element should be an img tag, not placeholder div');
    assert.ok(
        qrImg.src.includes('VCB-1028889999-compact.jpg'),
        'QR src should contain bank code and account'
    );
    assert.ok(qrImg.src.includes('amount=5000000'), 'QR src should encode the bill total amount');
    assert.ok(qrImg.src.includes('HD-CASH-TEST'), 'QR src should encode invoice code');

    // 3. Verify Sheet A4 and A5 layouts also display VietQR
    w.setReceiptPaperPreview('a4');
    const sheetQrImg = w.document.getElementById('receipt-qr-img');
    assert.ok(sheetQrImg);
    assert.equal(sheetQrImg.tagName, 'IMG');
    assert.ok(sheetQrImg.src.includes('VCB-1028889999-compact.jpg'));

    w.setReceiptPaperPreview('a5');
    const a5QrImg = w.document.getElementById('receipt-qr-img');
    assert.ok(a5QrImg);
    assert.equal(a5QrImg.tagName, 'IMG');
    assert.ok(a5QrImg.src.includes('VCB-1028889999-compact.jpg'));

    // 4. Test debt invoice: QR encodes remaining debt amount
    const debtInv = {
        code: 'HD-DEBT-TEST',
        time: '05/11/2026 17:40',
        customer: 'Khách Ghi Nợ',
        items: [{ code: 'SP02', name: 'Máy Laptop', qty: 1, price: 10000000, total: 10000000 }],
        total: 10000000,
        paid: 3000000,
        payments: [{ method: 'cash', amount: 3000000 }]
    };
    w.openReceiptModal(debtInv);
    const debtQrImg = w.document.getElementById('receipt-qr-img');
    assert.ok(debtQrImg);
    assert.ok(
        debtQrImg.src.includes('amount=7000000'),
        'QR src should encode remaining debt 7,000,000'
    );

    // 5. Test Custom Bank in Custom Bill settings modal
    w.openBillCustomModal();
    const bankCodeInput = w.document.getElementById('bill-custom-bank-code');
    const bankAccountInput = w.document.getElementById('bill-custom-bank-account');
    const bankOwnerInput = w.document.getElementById('bill-custom-bank-owner');
    assert.ok(bankCodeInput, 'Custom bank code input should exist');
    assert.ok(bankAccountInput, 'Custom bank account input should exist');
    assert.ok(bankOwnerInput, 'Custom bank owner input should exist');

    bankCodeInput.value = 'MB';
    bankAccountInput.value = '999988887777';
    bankOwnerInput.value = 'NGUYEN VAN MB';
    w.onBillConfigChange();

    // Verify live preview renders custom bank VietQR
    const previewQrImg = w.document.querySelector('#bill-preview-paper #receipt-qr-img');
    assert.ok(previewQrImg);
    assert.equal(previewQrImg.tagName, 'IMG');
    assert.ok(previewQrImg.src.includes('MB-999988887777-compact.jpg'));
    assert.ok(previewQrImg.src.includes('NGUYEN%20VAN%20MB'));

    // Save custom configuration
    await w.saveBillCustomConfig();
    const savedBillCfg = w.getBillConfig();
    assert.equal(savedBillCfg.customBankCode, 'MB');
    assert.equal(savedBillCfg.customBankAccount, '999988887777');
    assert.equal(savedBillCfg.customBankOwner, 'NGUYEN VAN MB');

    // Actual bill now renders with the saved MB bank info
    w.openReceiptModal(cashInv);
    assert.ok(
        w.document.getElementById('receipt-qr-img').src.includes('MB-999988887777-compact.jpg')
    );

    // 6. Test toggling showQr = false hides the QR block
    w.openBillCustomModal();
    w.document.getElementById('bill-custom-show-qr').checked = false;
    w.onBillConfigChange();
    await w.saveBillCustomConfig();

    w.openReceiptModal(cashInv);
    assert.ok(w.document.getElementById('receipt-qr-wrap').classList.contains('hidden'));

    // 7. Re-enable QR code
    w.openBillCustomModal();
    w.document.getElementById('bill-custom-show-qr').checked = true;
    w.onBillConfigChange();
    await w.saveBillCustomConfig();
    w.openReceiptModal(cashInv);
    assert.ok(!w.document.getElementById('receipt-qr-wrap').classList.contains('hidden'));

    // 8. Test when bank account is missing: renders fallback notice
    w.eval(`
        KVStore.data.settings.bankAccount = '';
        const curCfg = JSON.parse(KVStore.data.settings.billConfig || '{}');
        curCfg.customBankAccount = '';
        KVStore.data.settings.billConfig = JSON.stringify(curCfg);
    `);
    w.openReceiptModal(cashInv);
    const fallbackEl = w.document.getElementById('receipt-qr-img');
    assert.ok(fallbackEl);
    assert.notEqual(fallbackEl.tagName, 'IMG');
    assert.ok(fallbackEl.textContent.includes('Chưa cài STK'));

    dom.window.close();
});

test('SQL badge removed and toast popup slides down from top', async () => {
    const dom = browser(),
        w = dom.window;

    // Check DB status badge is removed
    const dbBadge = w.document.getElementById('db-status-badge');
    assert.equal(dbBadge, null);

    // Check toast container initial position and styling
    const toast = w.document.getElementById('kv-toast');
    assert.ok(toast);
    assert.ok(toast.classList.contains('top-4'));
    assert.ok(toast.classList.contains('left-1/2'));
    assert.ok(toast.classList.contains('-translate-x-1/2'));
    assert.ok(toast.classList.contains('-translate-y-24'));
    assert.ok(toast.classList.contains('opacity-0'));

    // Verify #kv-toast CSS rules exist in <style>
    const styleContent = Array.from(w.document.querySelectorAll('style'))
        .map((s) => s.textContent)
        .join('\n');
    assert.ok(styleContent.includes('#kv-toast {'));
    assert.ok(styleContent.includes('left: 50% !important;'));
    assert.ok(styleContent.includes('transform: translate(-50%, -150%) !important;'));
    assert.ok(styleContent.includes('#kv-toast.translate-y-0 {'));
    assert.ok(styleContent.includes('transform: translate(-50%, 0) !important;'));

    // Trigger toast notification
    w.showToast('Test thông báo', 'success');
    assert.ok(toast.classList.contains('translate-y-0'));
    assert.ok(toast.classList.contains('opacity-100'));
    assert.ok(!toast.classList.contains('-translate-y-24'));
    assert.equal(w.document.getElementById('kv-toast-msg').textContent, 'Test thông báo');

    dom.window.close();
});

test('Admin can select and view Toàn bộ chi nhánh across views', async () => {
    const dom = browser(),
        w = dom.window;
    w.eval('KVStore.save = async () => {}');

    // Setup admin user
    w.eval(
        "KVStore.user = { id: 'u_admin', username: 'admin', role: 'admin', branches: ['Kalo HCM', 'Kalo Hà Nội'] }"
    );

    // Add branches and products in both branches
    w.eval(`
        KVStore.data.branches = [
            { id: 'b1', name: 'Kalo HCM', isDefault: true },
            { id: 'b2', name: 'Kalo Hà Nội' }
        ];
        KVStore.data.products = [
            { id: 'p1', code: 'SP001', name: 'Áo thun HCM', branch: 'Kalo HCM', stock: 10, price: 100000, costPrice: 60000, status: 'active' },
            { id: 'p2', code: 'SP002', name: 'Áo thun HN', branch: 'Kalo Hà Nội', stock: 5, price: 120000, costPrice: 70000, status: 'active' }
        ];
        KVStore.data.invoices = [
            { id: 'inv1', code: 'HD000001', branch: 'Kalo HCM', total: 100000, paid: 100000, status: 'completed', time: '21/10/2026 09:00', items: [{ code: 'SP001', name: 'Áo thun HCM', qty: 1, price: 100000 }] },
            { id: 'inv2', code: 'HD000002', branch: 'Kalo Hà Nội', total: 120000, paid: 120000, status: 'completed', time: '21/10/2026 10:00', items: [{ code: 'SP002', name: 'Áo thun HN', qty: 1, price: 120000 }] }
        ];
    `);

    // Render branch selector as admin
    w.renderBranchSelector();
    const branchContainer = w.document.getElementById('branch-list-container');
    assert.ok(branchContainer);
    assert.ok(branchContainer.textContent.includes('Toàn bộ chi nhánh'));

    // Admin selects Toàn bộ chi nhánh
    await w.selectActiveBranch(w.ALL_BRANCHES);
    assert.equal(w.getCurrentBranch(), w.ALL_BRANCHES);
    assert.equal(w.document.getElementById('top-branch-name').textContent, w.ALL_BRANCHES);

    // Products table displays products from both branches
    w.renderProducts();
    const prodTbody = w.document.getElementById('products-tbody');
    assert.ok(prodTbody.textContent.includes('SP001'));
    assert.ok(prodTbody.textContent.includes('SP002'));
    assert.ok(prodTbody.textContent.includes('Kalo HCM'));
    assert.ok(prodTbody.textContent.includes('Kalo Hà Nội'));

    // Invoices table displays invoices from both branches
    w.renderInvoiceRows(w.eval('KVStore.data.invoices'), w.ALL_BRANCHES);
    const invTbody = w.document.getElementById('invoice-tbody');
    assert.ok(invTbody.textContent.includes('HD000001'));
    assert.ok(invTbody.textContent.includes('HD000002'));

    // Non-admin user cannot select Toàn bộ chi nhánh
    w.eval(
        "KVStore.user = { id: 'u_staff', username: 'staff1', role: 'staff', branches: ['Kalo HCM'] }"
    );
    w.renderBranchSelector();
    assert.ok(!branchContainer.textContent.includes('Toàn bộ chi nhánh'));
    await w.selectActiveBranch(w.ALL_BRANCHES);
    assert.notEqual(w.getCurrentBranch(), w.ALL_BRANCHES);

    dom.window.close();
});

test('Toàn bộ chi nhánh aggregates products with same SKU across branches and does not double rows or stock', async () => {
    const dom = browser(),
        w = dom.window;
    w.eval('KVStore.save = async () => {}');

    w.eval(
        "KVStore.user = { id: 'u_admin', username: 'admin', role: 'admin', branches: ['Kalo HCM', 'Kalo Hà Nội'] }"
    );

    w.eval(`
        KVStore.data.branches = [
            { id: 'b1', name: 'Kalo HCM', isDefault: true },
            { id: 'b2', name: 'Kalo Hà Nội' }
        ];
        KVStore.data.products = [
            { id: 'p1_hcm', code: 'SP001', name: 'iPhone 15', branch: 'Kalo HCM', stock: 1, minStock: 2, price: 20000000, costPrice: 15000000, status: 'active', hasImei: true, imeis: ['IMEI_HCM_1'] },
            { id: 'p1_hn', code: 'SP001', name: 'iPhone 15', branch: 'Kalo Hà Nội', stock: 0, minStock: 2, price: 20000000, costPrice: 15000000, status: 'active', hasImei: true, imeis: [] }
        ];
    `);

    // Switch to Toàn bộ chi nhánh
    await w.selectActiveBranch(w.ALL_BRANCHES);
    assert.equal(w.getCurrentBranch(), w.ALL_BRANCHES);

    // 1. In products list: exactly 1 row rendered for SP001, total stock is 1 (not duplicated)
    w.renderProducts();
    const rows = w.document.querySelectorAll('#products-tbody tr');
    assert.equal(rows.length, 1);
    const countEl = w.document.getElementById('products-total-count');
    assert.equal(countEl.textContent, 'Hiển thị 1 hàng hóa');
    assert.ok(rows[0].textContent.includes('iPhone 15'));

    // 2. viewProductImeis aggregates imeis across branches
    w.viewProductImeis('SP001');
    assert.equal(
        w.document.getElementById('prod-imeis-sub').textContent.includes('Tồn kho: 1'),
        true
    );

    // 3. Reports inventory tab
    w.eval("currentReportTab = 'inventory'");
    w.renderReports();
    const repRows = w.document.querySelectorAll('#rep-table-tbody tr');
    assert.equal(repRows.length, 1);

    dom.window.close();
});

test('Product table renders Chi tiết button and expands product detail inline without popup', async () => {
    const dom = browser(),
        w = dom.window;
    w.eval('KVStore.save = async () => {}');

    w.renderProducts();
    const actionBtn = w.document.querySelector('#products-tbody tr td:last-child button');
    assert.ok(actionBtn);
    assert.equal(actionBtn.textContent.trim(), 'Chi tiết');

    // Click Chi tiết button -> expands inline accordion downward without popup
    actionBtn.click();
    const detailRow = w.document.querySelector(
        '#products-tbody tr.expand-detail-row[data-detail-key="SP001"]'
    );
    assert.ok(detailRow, 'Product SP001 detail row must expand inline');
    assert.equal(
        w.document.getElementById('product-detail-modal'),
        null,
        'Legacy product-detail-modal must be removed'
    );
    assert.equal(detailRow.querySelector('#prod-detail-code').textContent, 'SP001');
    assert.ok(detailRow.textContent.includes('In mã'));
    assert.ok(detailRow.textContent.includes('Chỉnh sửa'));
    assert.ok(detailRow.textContent.includes('Xóa'));

    dom.window.close();
});

test('Import cancellation updates UI, hides cancel button, shows status banner and filters', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                const imp = KVStore.data.imports.find((i) => i.code === payload.importId);
                if (imp) {
                    imp.status = 'cancelled';
                    imp.cancelReason = payload.reason;
                    imp.cancelTime = '21/10/2026 15:30';
                }
                KVStore._base = copyData(KVStore.data);
                return { result: imp };
            };
        `);

        // 1. Initial render of imports
        w.renderImports();
        const initialRows = w.document.querySelectorAll('#import-tbody tr');
        assert.ok(initialRows.length > 0);

        // 2. Open inline import detail accordion for first import
        const targetCode = w.eval('KVStore.data.imports[0].code');
        w.toggleImportRowDetail(targetCode);
        let detailRow = w.document.querySelector(
            `#import-tbody tr.expand-detail-row[data-detail-key="${targetCode}"]`
        );
        assert.ok(detailRow, 'Import detail row must expand inline');
        assert.ok(!detailRow.textContent.includes('ĐÃ HỦY'));
        assert.ok(detailRow.textContent.includes('Hủy phiếu'));

        // 3. User cancels import through accessible dialog
        const pending = w.cancelImport(targetCode);
        const dialog = w.document.getElementById('action-dialog');
        assert.ok(!dialog.classList.contains('hidden'));
        assert.equal(dialog.getAttribute('role'), 'dialog');
        const paid = w.eval('KVStore.data.imports[0].paid') || 0;
        assert.equal(
            w.document.getElementById('action-dialog-method-wrap').classList.contains('hidden'),
            paid <= 0
        );
        w.document.getElementById('action-dialog-input').value = '';
        w.document.getElementById('action-dialog-form').requestSubmit();
        assert.ok(!w.document.getElementById('action-dialog-error').classList.contains('hidden'));
        w.document.getElementById('action-dialog-input').value = 'Hàng lỗi kỹ thuật';
        w.document.getElementById('action-dialog-method').value = 'transfer';
        w.document.getElementById('action-dialog-form').requestSubmit();
        await pending;

        const commanded = w.eval('window.commanded');
        assert.equal(commanded.cmd, 'cancel_import');
        assert.equal(commanded.payload.importId, targetCode);
        assert.equal(commanded.payload.reason, 'Hàng lỗi kỹ thuật');
        assert.equal(commanded.payload.refundMethod, paid > 0 ? 'transfer' : undefined);

        // 4. Import is marked cancelled
        assert.equal(w.eval('KVStore.data.imports[0].status'), 'cancelled');

        // 5. Open inline detail of cancelled import
        w.renderImports();
        detailRow = w.document.querySelector(
            `#import-tbody tr.expand-detail-row[data-detail-key="${targetCode}"]`
        );
        if (!detailRow) {
            w.toggleImportRowDetail(targetCode);
            detailRow = w.document.querySelector(
                `#import-tbody tr.expand-detail-row[data-detail-key="${targetCode}"]`
            );
        }
        assert.ok(detailRow);
        assert.ok(detailRow.textContent.includes('Hàng lỗi kỹ thuật'));
        assert.ok(!detailRow.textContent.includes('Hủy phiếu'));

        // 6. Test status filter in imports view
        const statusFilter = w.document.getElementById('import-status-filter');
        assert.ok(statusFilter);

        statusFilter.value = 'imported';
        w.renderImports();
        let rows = w.document.querySelectorAll('#import-tbody tr');
        assert.ok(!Array.from(rows).some((r) => r.textContent.includes(targetCode)));

        statusFilter.value = 'cancelled';
        w.renderImports();
        rows = w.document.querySelectorAll('#import-tbody tr');
        assert.ok(
            Array.from(rows).some(
                (r) => r.textContent.includes(targetCode) && r.textContent.includes('Đã hủy')
            )
        );

        statusFilter.value = 'all';
        w.renderImports();
        rows = w.document.querySelectorAll('#import-tbody tr');
        assert.ok(Array.from(rows).some((r) => r.textContent.includes(targetCode)));
    } finally {
        dom.window.close();
    }
});

test('Import cancellation asks to return sold goods first, then allows cancel after full return', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                return { result: null };
            };
            KVStore.data.imports = [{
                id: 'PN900001', code: 'PN900001', time: '01/01/2026 08:00',
                createdAt: '2026-01-01T08:00:00.000Z', nccCode: 'S', nccName: 'NCC',
                items: [{ code: 'SPX', name: 'Máy X', qty: 2, price: 100, total: 200 }],
                needPay: 200, paid: 0, status: 'imported', branch: FALLBACK_BRANCH
            }];
            KVStore.data.invoices = [{
                id: 'HD900001', code: 'HD900001', createdAt: '2026-01-02T08:00:00.000Z',
                items: [{ code: 'SPX', name: 'Máy X', qty: 2, price: 150 }],
                total: 300, paid: 300, status: 'completed', branch: FALLBACK_BRANCH
            }];
            KVStore.data.returns = [{
                id: 'TH900001', code: 'TH900001', invoiceCode: 'HD900001',
                createdAt: '2026-01-03T08:00:00.000Z', items: [{ code: 'SPX', qty: 1 }],
                branch: FALLBACK_BRANCH
            }];
        `);
        // 1. Còn 1 máy chưa trả: chặn, không mở hộp thoại, không gửi lệnh.
        await w.cancelImport('PN900001');
        assert.equal(w.eval('window.commanded'), null);
        assert.ok(w.document.getElementById('action-dialog').classList.contains('hidden'));
        const toast = w.document.getElementById('kv-toast-msg').textContent;
        assert.match(toast, /HD900001/);
        assert.match(toast, /Vui lòng trả hàng hoặc hủy hóa đơn trước khi hủy phiếu nhập/);

        // 2. Trả hết: mở hộp thoại hủy và gửi lệnh cancel_import.
        w.eval(`KVStore.data.returns.push({
            id: 'TH900002', code: 'TH900002', invoiceCode: 'HD900001',
            createdAt: '2026-01-04T08:00:00.000Z', items: [{ code: 'SPX', qty: 1 }],
            branch: FALLBACK_BRANCH
        });`);
        const pending = w.cancelImport('PN900001');
        assert.ok(!w.document.getElementById('action-dialog').classList.contains('hidden'));
        w.document.getElementById('action-dialog-form').requestSubmit();
        await pending;
        assert.equal(w.eval('window.commanded.cmd'), 'cancel_import');
        assert.equal(w.eval('window.commanded.payload.importId'), 'PN900001');
    } finally {
        dom.window.close();
    }
});

test('import list shows the current supplier name and phone after a supplier edit', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            KVStore.data.suppliers = [
                { id:'NCC1', code:'NCC1', name:'Nhà cung cấp cũ', phone:'0900000001', address:'', debt:0, totalBought:0, note:'' }
            ];
            KVStore.data.imports = [{
                id:'PN1', code:'PN1', supplierId:'NCC1', nccCode:'NCC1', nccName:'Nhà cung cấp cũ',
                branch:getCurrentBranch(), status:'imported', items:[], needPay:0, paid:0,
                time:'01/11/2026 08:00', creator:'Admin', note:'', paymentMethod:'bank'
            }];
        `);
        // Trước khi sửa: hiển thị tên/SĐT cũ.
        assert.equal(
            w.importSupplierInfo(w.eval('KVStore.data.imports[0]')).name,
            'Nhà cung cấp cũ'
        );
        // Sửa tên và SĐT nhà cung cấp.
        w.eval(`
            const s = KVStore.data.suppliers.find((x) => x.id === 'NCC1');
            s.name = 'Nhà cung cấp mới';
            s.phone = '0909999999';
        `);
        const info = w.importSupplierInfo(w.eval('KVStore.data.imports[0]'));
        assert.equal(info.name, 'Nhà cung cấp mới', 'danh sách phiếu phải hiện tên mới');
        assert.equal(info.phone, '0909999999', 'danh sách phiếu phải hiện SĐT mới');

        // Danh sách phiếu render ra tên + SĐT mới.
        w.renderImports();
        const row = w.document.querySelector('#import-tbody tr');
        const rowText = row?.textContent || '';
        assert.match(rowText, /Nhà cung cấp mới/);
        assert.match(rowText, /0909999999/);
        // SĐT phải là phần tử HTML thật, không bị escape thành chuỗi "<div ...>" trên màn hình.
        assert.ok(
            !rowText.includes('<div'),
            'không được hiển thị thẻ HTML thô trong ô nhà cung cấp'
        );
        assert.ok(
            row.querySelector('div.font-mono')?.textContent.includes('0909999999'),
            'SĐT phải nằm trong phần tử con, không phải text escape'
        );

        // Tìm kiếm theo tên/SĐT mới phải ra phiếu; theo tên cũ thì không.
        const matchNew = w.eval(
            `matchesDocumentFilter(KVStore.data.imports[0], { kind:'imports', q:'nhà cung cấp mới' })`
        );
        const matchPhone = w.eval(
            `matchesDocumentFilter(KVStore.data.imports[0], { kind:'imports', q:'0909999999' })`
        );
        const matchOld = w.eval(
            `matchesDocumentFilter(KVStore.data.imports[0], { kind:'imports', q:'nhà cung cấp cũ' })`
        );
        assert.equal(matchNew, true, 'tìm theo tên mới phải khớp');
        assert.equal(matchPhone, true, 'tìm theo SĐT mới phải khớp');
        assert.equal(matchOld, false, 'tên cũ không còn khớp');
    } finally {
        dom.window.close();
    }
});

test('copy cancelled import and cancelled invoice prefill new receipt/POS cart', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        // --- 1. Sao chép phiếu nhập đã hủy ---
        w.eval(`
            KVStore.data.imports = [{
                id: 'PN_DUP', code: 'PN_DUP', branch: getCurrentBranch(), status: 'cancelled',
                nccCode: 'S', nccName: 'Supplier', supplierId: 'S',
                needPay: 60000, paid: 20000, paymentMethod: 'transfer',
                note: 'Ghi chú nhập cũ',
                items: [{
                    code: 'SP_DUP', name: 'Sản phẩm nhập', qty: 2, price: 30000, hasImei: true,
                    imeis: ['DUP-IMEI-1', 'DUP-IMEI-2'],
                    imeiDetails: { 'DUP-IMEI-1': { images: ['/uploads/a.png'], condition: 'good' } },
                    images: [], videoUrl: '', condition: 'new', conditionDetail: ''
                }]
            }];
            KVStore.data.suppliers = [{ id: 'S', code: 'S', name: 'Supplier', phone: '', debt: 0, totalBought: 0 }];
            KVStore.data.products = [{ id: 'SP_DUP', code: 'SP_DUP', name: 'Sản phẩm nhập', branch: getCurrentBranch(), costPrice: 25000, hasImei: true, imeis: [] }];
            currentImportItems = [];
        `);
        w.copyCancelledImport('PN_DUP');
        const importModal = w.document.getElementById('create-import-modal');
        assert.ok(!importModal.classList.contains('hidden'), 'Import modal phải mở khi sao chép');
        assert.equal(w.document.getElementById('import-ncc-select').value, 'S');
        // Thanh toán không được tự điền lại từ phiếu cũ (tránh ghi kép phiếu chi).
        assert.equal(w.document.getElementById('import-payment-state').value, 'unpaid');
        assert.equal(w.document.getElementById('import-paid-input').value, '0');
        assert.equal(w.document.getElementById('import-note').value, 'Ghi chú nhập cũ');
        const copied = w.eval('currentImportItems[0]');
        assert.equal(copied.code, 'SP_DUP');
        assert.deepEqual(Array.from(copied.imeis), ['DUP-IMEI-1', 'DUP-IMEI-2']);
        assert.equal(copied.imeiDetails['DUP-IMEI-1'].condition, 'good');
        assert.equal(w.eval('importCopiedFrom'), 'PN_DUP');

        // --- 2. Sao chép hóa đơn đã hủy sang POS ---
        w.eval(`
            KVStore.data.invoices = [{
                id: 'HD_DUP', code: 'HD_DUP', branch: getCurrentBranch(), status: 'cancelled',
                channel: 'counter', cod: false, discount: 10000, note: 'Ghi chú bán cũ',
                customerId: null, customer: 'Khách lẻ', phone: 'Tại quầy',
                items: [{ code: 'SP_POS', name: 'Hàng bán', qty: 1, price: 90000, note: 'Gói quà' }]
            }];
            KVStore.data.products = [{ id: 'SP_POS', code: 'SP_POS', name: 'Hàng bán', branch: getCurrentBranch(), price: 90000, costPrice: 50000, stock: 5, hasImei: false, imeis: [], status: 'active' }];
        `);
        w.copyCancelledInvoice('HD_DUP');
        assert.equal(w.eval('state.posMode'), 'counter');
        const tab = w.eval('state.posTabs[state.activePosTab]');
        assert.equal(tab.cart.length, 1);
        assert.equal(tab.cart[0].code, 'SP_POS');
        assert.equal(tab.cart[0].price, 90000);
        assert.equal(tab.cart[0].note, 'Gói quà');
        assert.equal(tab.discount, 10000);
        assert.equal(tab.note, 'Ghi chú bán cũ');
        assert.equal(tab.customerGiven, 0);
        assert.equal(tab.copiedFrom, 'HD_DUP');
    } finally {
        dom.window.close();
    }
});

test('POS manual invoice time is visible only with editTime and is sent with the sale', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                return {
                    id: 'HD8888', code: 'HD8888', time: '20/11/2026 09:30',
                    items: payload.items, total: 100000, paid: 100000,
                    returnedTotal: 0, payments: [{ method: 'cash', amount: 100000 }],
                    paymentMethod: 'cash', branch: getCurrentBranch()
                };
            };
            state.currentView = 'pos';
            state.posMode = 'counter';
            const t = state.posTabs[state.activePosTab];
            KVStore.data.products = [{code:'SP001', name:'Garmin', price:100000, branch:getCurrentBranch(), stock:1, status:'active',hasImei:false}];
            t.cart = [{ code: 'SP001', name: 'Garmin', qty: 1, price: 100000, listPrice: 100000, hasImei: false }];
            t.customerGiven = 100000;
        `);

        // 1. Không có quyền editTime: ô thời gian bị ẩn (dùng tài khoản không phải admin).
        w.eval(`
            KVStore.user.role = 'staff';
            KVStore.user.permissions = { pos: true, invoices: true, customers: true };
        `);
        w.renderPosScreen();
        const row = w.document.getElementById('pos-invoice-time-row');
        assert.ok(row.classList.contains('hidden'), 'Ô thời gian phải ẩn khi thiếu quyền');

        // 2. Có quyền: ô hiện, chọn giờ và gửi kèm khi thanh toán.
        w.eval('KVStore.user.permissions.editTime = true;');
        w.renderPosScreen();
        assert.ok(!row.classList.contains('hidden'), 'Ô thời gian phải hiện khi có quyền');
        w.updatePosInvoiceTime('2026-11-20T09:30');
        assert.equal(w.eval('state.posTabs[state.activePosTab].invoiceTime'), '2026-11-20T09:30');
        await w.checkoutPos();
        const commanded = w.eval('window.commanded');
        assert.equal(commanded.cmd, 'sale');
        assert.equal(commanded.payload.time, '2026-11-20T09:30');
        // Sau khi bán, thời gian được reset để hóa đơn kế tiếp dùng giờ hiện tại.
        assert.equal(w.eval('state.posTabs[state.activePosTab].invoiceTime'), '');
    } finally {
        dom.window.close();
    }
});

test('POS rejects a future invoice time and allows resetting to now', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            KVStore.user.permissions.editTime = true;
            state.currentView = 'pos';
            state.posMode = 'counter';
            const t = state.posTabs[state.activePosTab];
            t.cart = [{ code: 'SP001', name: 'Garmin', qty: 1, price: 100000, listPrice: 100000, hasImei: false }];
        `);
        w.renderPosScreen();
        const later = new Date(Date.now() + 5 * 60 * 60 * 1000);
        w.updatePosInvoiceTime(w.toDateTimeLocalValue(later));
        assert.equal(w.eval('state.posTabs[state.activePosTab].invoiceTime'), undefined);
        assert.match(
            w.document.getElementById('kv-toast-msg').textContent,
            /không được ở tương lai/
        );

        w.updatePosInvoiceTime('2026-11-20T09:30');
        assert.equal(w.eval('state.posTabs[state.activePosTab].invoiceTime'), '2026-11-20T09:30');
        assert.equal(w.document.getElementById('pos-invoice-time-badge').textContent, 'Ghi bù');
        assert.equal(
            w.document.getElementById('pos-invoice-time-reset-btn').classList.contains('hidden'),
            false
        );
        assert.ok(
            w.document
                .getElementById('pos-invoice-time-note')
                .textContent.includes('20/11/2026 09:30')
        );
        assert.equal(w.document.getElementById('pos-invoice-time-badge').textContent, 'Ghi bù');
        assert.equal(
            w.document.getElementById('pos-invoice-time-reset-btn').classList.contains('hidden'),
            false
        );
        assert.ok(
            w.document
                .getElementById('pos-invoice-time-note')
                .textContent.includes('20/11/2026 09:30')
        );
        w.resetPosInvoiceTime();
        assert.equal(w.eval('state.posTabs[state.activePosTab].invoiceTime'), '');
        assert.equal(w.document.getElementById('pos-invoice-time-badge').textContent, 'Hiện tại');
        assert.equal(
            w.document.getElementById('pos-invoice-time-reset-btn').classList.contains('hidden'),
            true
        );
    } finally {
        dom.window.close();
    }
});

test('Create import modal sends the manual import time only when allowed and picked', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                return { code: 'PN-TIME-001', ...payload };
            };
            KVStore.user.permissions.editTime = false;
            KVStore.user.role = 'staff';
            KVStore.user.permissions = { imports: true, products: true, suppliers: true };
        `);
        w.openCreateImportModal();
        const wrap = w.document.getElementById('import-time-field');
        assert.ok(wrap.classList.contains('hidden'), 'Ô thời gian nhập phải ẩn khi thiếu quyền');

        w.eval('KVStore.user.permissions.editTime = true;');
        w.openCreateImportModal();
        assert.ok(!wrap.classList.contains('hidden'), 'Ô thời gian nhập phải hiện khi có quyền');

        // Chọn hàng + NCC rồi lưu kèm thời gian nhập tay.
        w.selectImportProduct('SP002');
        w.document.getElementById('import-ncc-select').selectedIndex = 1;
        w.document.getElementById('import-time-input').value = '2026-11-19T14:05';
        w.handleImportTimeChange();
        assert.ok(wrap.classList.contains('is-custom'));
        assert.equal(w.document.getElementById('import-time-badge').textContent, 'Ghi bù');
        assert.equal(
            w.document.getElementById('import-time-reset-btn').classList.contains('hidden'),
            false
        );
        assert.ok(
            w.document.getElementById('import-time-hint').textContent.includes('19/11/2026 14:05')
        );
        await w.saveNewImport();
        const commanded = w.eval('window.commanded');
        assert.equal(commanded.cmd, 'import');
        assert.equal(commanded.payload.time, '2026-11-19T14:05');

        // Thời gian chọn ở tương lai bị chặn ngay trên form và hiện cảnh báo inline.
        w.openCreateImportModal();
        w.selectImportProduct('SP002');
        w.document.getElementById('import-ncc-select').selectedIndex = 1;
        const later = new Date(Date.now() + 5 * 60 * 60 * 1000);
        w.document.getElementById('import-time-input').value = w.toDateTimeLocalValue(later);
        w.handleImportTimeChange();
        assert.ok(wrap.classList.contains('is-invalid'));
        assert.equal(w.document.getElementById('import-time-badge').textContent, 'Không hợp lệ');
        w.eval('window.commanded = null;');
        await w.saveNewImport();
        assert.equal(w.eval('window.commanded'), null, 'Không được gửi lệnh khi thời gian sai');
        assert.match(
            w.document.getElementById('import-form-status').textContent,
            /Thời gian nhập không hợp lệ/
        );
        w.resetImportTime();
        assert.equal(w.document.getElementById('import-time-input').value, '');
        assert.equal(wrap.classList.contains('is-invalid'), false);
        assert.equal(w.document.getElementById('import-time-badge').textContent, 'Giờ lưu phiếu');
    } finally {
        dom.window.close();
    }
});

test('Import exchange modal sends the manual exchange time only when allowed and picked', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                return { code: 'DH-TIME-001' };
            };
            KVStore.data.products.push({
                id: 'p_imex_t', code: 'SP_IMEX_T', name: 'Phụ kiện', branch: 'Kalo HCM',
                status: 'active', price: 100000, costPrice: 50000, stock: 5, hasImei: false, imeis: []
            });
            KVStore.data.imports = [{
                id: 'PN_TIME', code: 'PN_TIME', branch: 'Kalo HCM', status: 'imported', nccName: 'NCC A',
                needPay: 100000, paid: 100000,
                items: [{ code: 'SP_IMEX_T', name: 'Phụ kiện', qty: 2, price: 50000 }]
            }];
            KVStore.data.import_returns = [];
            KVStore.user.role = 'staff';
            KVStore.user.permissions = { imports: true, products: true, suppliers: true };
        `);
        w.openImportExchangeModal('PN_TIME');
        const wrap = doc.getElementById('imex-time-field');
        assert.ok(
            wrap.classList.contains('hidden'),
            'Ô thời gian đổi hàng phải ẩn khi thiếu quyền'
        );

        w.eval('KVStore.user.permissions.editTime = true;');
        w.openImportExchangeModal('PN_TIME');
        assert.ok(
            !wrap.classList.contains('hidden'),
            'Ô thời gian đổi hàng phải hiện khi có quyền'
        );
        doc.getElementById('imex-ret-chk-0').checked = true;
        doc.getElementById('imex-exch-qty-SP_IMEX_T').value = '1';
        w.recalculateImportExchange();

        // Thời gian ở tương lai bị chặn, không gửi lệnh.
        const later = new Date(Date.now() + 5 * 60 * 60 * 1000);
        doc.getElementById('imex-time-input').value = w.toDateTimeLocalValue(later);
        w.updateImportExchangeTimeState();
        assert.match(doc.getElementById('imex-time-hint').textContent, /tương lai/);
        await w.submitImportExchange();
        assert.equal(w.eval('window.commanded'), null, 'Không được gửi lệnh khi thời gian sai');

        doc.getElementById('imex-time-input').value = '2026-11-19T14:05';
        w.updateImportExchangeTimeState();
        assert.equal(doc.getElementById('imex-time-reset-btn').classList.contains('hidden'), false);
        assert.match(doc.getElementById('imex-time-hint').textContent, /19\/11\/2026 14:05/);
        await w.submitImportExchange();
        const commanded = w.eval('window.commanded');
        assert.equal(commanded.cmd, 'exchange_import');
        assert.equal(commanded.payload.time, '2026-11-19T14:05');

        // Mở lại modal: ô thời gian về mặc định (giờ lưu phiếu).
        w.openImportExchangeModal('PN_TIME');
        assert.equal(doc.getElementById('imex-time-input').value, '');
        assert.equal(doc.getElementById('imex-time-reset-btn').classList.contains('hidden'), true);
    } finally {
        dom.window.close();
    }
});

test('Create import modal searches products, adds non-IMEI and IMEI items, and saves new import receipt', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                return { code: 'PN-TEST-001', ...payload };
            };
        `);

        // 1. Open create import modal
        w.openCreateImportModal();
        const modal = w.document.getElementById('create-import-modal');
        assert.ok(!modal.classList.contains('hidden'), 'Modal should be visible');
        const searchInput = w.document.getElementById('import-modal-search-input');
        assert.ok(searchInput, 'Search input should exist');
        assert.equal(searchInput.value, '', 'Search input should be cleared');

        // 2. Search for non-IMEI product (SP002)
        w.handleImportProductSearch('Shokz');
        const dropdown = w.document.getElementById('import-search-dropdown');
        assert.ok(
            !dropdown.classList.contains('hidden'),
            'Dropdown should be visible after search'
        );
        assert.ok(dropdown.children.length > 0, 'Dropdown should have matching items');

        // 3. Select non-IMEI product into import
        w.selectImportProduct('SP002');
        const itemsContainer = w.document.getElementById('import-items-container');
        assert.ok(
            itemsContainer.textContent.includes('SP002'),
            'Product SP002 should be in items container'
        );

        // 4. Search and select IMEI product (SP001)
        w.selectImportProduct('SP001');
        assert.ok(
            itemsContainer.textContent.includes('SP001'),
            'Product SP001 should be in items container'
        );

        // 5. Add IMEI to SP001
        const imeiInput = w.document.getElementById('inline-imei-input-SP001');
        assert.ok(imeiInput, 'IMEI input should be present for IMEI-managed product');
        imeiInput.value = 'GARMIN_TEST_SERIAL_01';
        w.addInlineImeiFromInput('SP001');

        // 6. Verify total and paid inputs
        const totalCalc = w.document.getElementById('import-total-calc');
        assert.ok(totalCalc.textContent.includes('đ'), 'Total should have currency format');
        const paidInput = w.document.getElementById('import-paid-input');
        assert.equal(Number(paidInput.value), 0, 'New receipt defaults to unpaid');
        w.document.getElementById('import-payment-state').value = 'full';
        w.updateImportPayment();
        assert.ok(Number(paidInput.value) > 0);

        // 7. Verify supplier selection
        const nccSelect = w.document.getElementById('import-ncc-select');
        assert.equal(nccSelect.value, '', 'Supplier must be explicitly selected');
        nccSelect.selectedIndex = 1;

        // 8. Save import
        await w.saveNewImport();
        assert.ok(w.window.commanded, 'KVStore.command should be called');
        assert.equal(w.window.commanded.cmd, 'import');
        assert.equal(w.window.commanded.payload.items.length, 2);
        assert.equal(w.window.commanded.payload.items[1].imeis[0], 'GARMIN_TEST_SERIAL_01');
        assert.ok(
            modal.classList.contains('hidden'),
            'Modal should be hidden after successful save'
        );
    } finally {
        dom.window.close();
    }
});

test('POS multi-method payment splits tender, computes debt/change and checks out with payments payload', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                if (cmd === 'sale') {
                    const inv = {
                        id: 'HD0099',
                        code: 'HD0099',
                        time: '22/10/2026 10:00',
                        customer: payload.customerId ? 'Khách VIP' : 'Khách lẻ',
                        phone: '0901234567',
                        items: payload.items,
                        total: 10000000,
                        discount: payload.discount || 0,
                        paid: payload.given || 6000000,
                        returnedTotal: 0,
                        redPaid: true,
                        status: 'completed',
                        paymentMethod: payload.paymentMethod,
                        payments: payload.payments || [{ amount: 6000000, method: 'multi' }]
                    };
                    KVStore.data.invoices.unshift(inv);
                    return inv;
                }
                return {};
            };
        `);

        // 1. Switch to POS and add a product
        w.switchView('pos');
        const prod = w.eval('KVStore.data.products.find(p => p.stock > 0)');
        w.addPosCartItem(prod);
        // Set price to 10,000,000
        w.setPosItemPrice(prod.code, '10000000');
        assert.equal(w.document.getElementById('pos-grand-total').textContent, '10.000.000');

        // 2. Select customer (Khách VIP)
        const cust = w.eval('KVStore.data.customers.find(c => c.code !== "KL")');
        w.selectPosCustomer(cust);

        // 3. Switch payment method to 'multi' (Phối hợp)
        w.setPosPaymentMethod('multi');
        const singleContainer = w.document.getElementById('pos-single-pay-container');
        const multiContainer = w.document.getElementById('pos-multi-pay-panel');
        assert.ok(singleContainer.classList.contains('hidden'));
        assert.ok(!multiContainer.classList.contains('hidden'));

        // 4. Enter amounts: Chuyển khoản 2M, Tiền mặt 2M, Quẹt thẻ 2M
        w.handleMultiPaymentInput('transfer', '2000000');
        w.handleMultiPaymentInput('cash', '2000000');
        w.handleMultiPaymentInput('card', '2000000');

        assert.equal(w.document.getElementById('pos-multi-total-paid').textContent, '6.000.000 đ');
        const summaryText = w.document.getElementById('pos-multi-summary').textContent;
        assert.ok(summaryText.includes('4.000.000'));
        assert.ok(summaryText.includes('Ghi nợ'));

        // 5. Test fill remainder button on cash
        w.fillMultiPaymentRemainder('cash');
        // Total is 10M, transfer=2M, card=2M -> cash becomes 6M
        assert.equal(w.document.getElementById('pos-multi-pay-cash').value, '6.000.000');
        assert.equal(w.document.getElementById('pos-multi-total-paid').textContent, '10.000.000 đ');

        // Set back to 2M cash for 4M debt test
        w.handleMultiPaymentInput('cash', '2000000');
        assert.equal(w.document.getElementById('pos-multi-total-paid').textContent, '6.000.000 đ');

        // 6. Checkout
        const invoice = await w.checkoutPos();
        assert.ok(invoice);
        assert.equal(invoice.code, 'HD0099');

        const commanded = w.eval('window.commanded');
        assert.equal(commanded.cmd, 'sale');
        assert.equal(commanded.payload.paymentMethod, 'multi');
        assert.equal(commanded.payload.given, 6000000);
        assert.deepEqual(JSON.parse(JSON.stringify(commanded.payload.payments)), [
            { method: 'transfer', amount: 2000000 },
            { method: 'cash', amount: 2000000 },
            { method: 'card', amount: 2000000 }
        ]);

        // 7. Verify receipt modal displays payment breakdown and debt
        const receiptModal = w.document.getElementById('receipt-modal');
        assert.ok(!receiptModal.classList.contains('hidden'));
        assert.equal(w.document.getElementById('receipt-debt').textContent, '4.000.000 đ');
        assert.ok(!w.document.getElementById('receipt-row-debt').classList.contains('hidden'));
        const receiptBreakdown = w.document.getElementById('receipt-payments-breakdown');
        assert.ok(!receiptBreakdown.classList.contains('hidden'));
        assert.ok(receiptBreakdown.textContent.includes('Chuyển khoản'));
        assert.ok(receiptBreakdown.textContent.includes('Tiền mặt'));
        assert.ok(receiptBreakdown.textContent.includes('Quẹt thẻ'));

        // 8. Verify inline invoice detail displays payment breakdown, debt, and note
        const detailHtmlNoNote = w.renderInvoiceDetailHtml(invoice);
        assert.ok(detailHtmlNoNote.includes('4.000.000 đ'));
        assert.ok(detailHtmlNoNote.includes('Chuyển khoản'));
        assert.ok(detailHtmlNoNote.includes('Tiền mặt'));
        assert.ok(detailHtmlNoNote.includes('Quẹt thẻ'));
        assert.ok(detailHtmlNoNote.includes('Không có'));

        const detailHtmlWithNote = w.renderInvoiceDetailHtml({
            ...invoice,
            note: 'Giao hàng sau 18h'
        });
        assert.ok(detailHtmlWithNote.includes('Giao hàng sau 18h'));
    } finally {
        dom.window.close();
    }
});

test('POS displays negative change with minus sign, removes warning line, and requires selecting IMEI to checkout', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                return { code: 'HD0100', items: payload.items };
            };
        `);

        w.switchView('pos');
        // Find product with IMEI
        const imeiProd = w.eval('KVStore.data.products.find(p => p.hasImei && p.stock > 0)');
        assert.ok(imeiProd, 'Must have at least one product with IMEI and stock');
        w.addPosCartItem(imeiProd);

        // 1. Verify cart item does NOT have the warning line "Chưa chọn IMEI (Bắt buộc chọn thủ công)"
        const cartHtml = w.document.getElementById('pos-cart-list').innerHTML;
        assert.ok(!cartHtml.includes('Chưa chọn IMEI (Bắt buộc chọn thủ công)'));

        // 2. Customer pays 30.000 for total > 30.000 -> change starts with '-' and has no 'Thiếu'
        w.setPosCustomerGiven(30000);
        const changeEl = w.document.getElementById('pos-change');
        assert.ok(changeEl.textContent.startsWith('-'));
        assert.ok(!changeEl.textContent.includes('Thiếu'));

        // 3. Checkout without selecting IMEI is blocked: returns undefined, no sale command sent
        w.eval('window._testEnforceManualImei = true');
        const blockedInvoice = await w.checkoutPos();
        assert.equal(blockedInvoice, undefined);
        assert.equal(w.eval('window.commanded'), null);

        // 4. Select IMEI and checkout succeeds
        const curTab = w.eval('state.posTabs[state.activePosTab]');
        curTab.cart[0].selectedImeis = [imeiProd.imeis[0]];
        const invoice = await w.checkoutPos();
        assert.ok(invoice);
        assert.equal(w.eval('window.commanded.cmd'), 'sale');
    } finally {
        dom.window.close();
    }
});

test('Dashboard renders rich recent activities stream with badges, actions, amounts and branch scope', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            KVStore.data.recentActivities = [
                {
                    id: 'act_1',
                    type: 'sale',
                    title: 'Trần Văn Nhất',
                    action: 'Vừa bán đơn hàng HD0010 cho Khách VIP',
                    val: 1500000,
                    branch: 'Kalo HCM',
                    time: '22/10/2026 16:30'
                },
                {
                    id: 'act_2',
                    type: 'return',
                    title: 'Trần Văn Nhất',
                    action: 'Trả hàng đơn HD0009',
                    val: -300000,
                    branch: 'Kalo HCM',
                    time: '22/10/2026 16:25'
                },
                {
                    id: 'act_3',
                    type: 'edit',
                    title: 'Quản lý',
                    action: 'Thêm hàng hóa mới: Apple Watch Ultra',
                    val: '',
                    branch: 'Kalo HCM',
                    time: '22/10/2026 16:20'
                }
            ];
            renderDashboard();
        `);

        const actContainer = w.document.getElementById('dash-recent-activities');
        assert.ok(actContainer);
        const text = actContainer.textContent;
        assert.ok(text.includes('Vừa bán đơn hàng HD0010'));
        assert.ok(text.includes('1.500.000 đ'));
        assert.ok(text.includes('Trả hàng đơn HD0009'));
        assert.ok(text.includes('-300.000 đ'));
        assert.ok(text.includes('Thêm hàng hóa mới: Apple Watch Ultra'));

        // Test in Toàn bộ chi nhánh: branch name appears in activity item
        w.eval(`
            KVStore.data.settings.branch = ALL_BRANCHES;
            renderDashboard();
        `);
        const allText = w.document.getElementById('dash-recent-activities').textContent;
        assert.ok(allText.includes('Kalo HCM'));
    } finally {
        dom.window.close();
    }
});

test('product details treat legacy IMEI and media as data, not executable markup', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            const p = KVStore.data.products[0];
            KVStore.data.settings.branch = p.branch || FALLBACK_BRANCH;
            p.hasImei = true;
            p.imeis = ['<img src=x onerror="window.pwned=1">'];
            p.images = ['x" onerror="window.pwned=1', '/uploads/safe.png'];
            p.videoUrl = 'javascript:alert(1)';
            p.imeiDetails = {};
            toggleProductRowDetail(p.code);
        `);
        const list = w.document.getElementById('prod-detail-imei-list');
        assert.equal(list.querySelector('img'), null);
        assert.ok(list.textContent.includes('<img'));
        assert.equal(list.querySelector('button').getAttribute('onclick'), null);
        list.querySelector('button').click();
        const media = w.document.getElementById('prod-detail-images-list');
        assert.ok(media, 'media markup must exist');
        assert.equal(media.querySelectorAll('img').length, 1);
        assert.equal(media.querySelector('[onerror]'), null);
        assert.ok(
            w.document.getElementById('prod-detail-video-container').classList.contains('hidden')
        );
    } finally {
        w.close();
    }
});

test('partner details open with safe media and never fabricate a phone number', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            partnerCatalog.items = [{id:'partner-review', name:'Partner product', code:'P', price:1,
                images:['/uploads/safe.png', 'x" onerror="alert(1)'],
                videoUrl:'javascript:alert(1)', imeiDetails: {'<img src=x onerror="alert(1)">': {}}}];
            showContactPartnerModal('partner-review');
        `);
        const modal = w.document.getElementById('contact-partner-modal');
        assert.ok(modal && !modal.classList.contains('hidden'));
        assert.equal(modal.querySelector('[onerror]'), null);
        assert.equal(modal.querySelector('#contact-imei-pills img'), null);
        assert.equal(
            w.document.getElementById('contact-owner-phone').textContent,
            'Chưa có số liên hệ'
        );
        assert.equal(w.document.getElementById('call-partner-link').hasAttribute('href'), false);
        assert.equal(w.document.querySelectorAll('#contact-thumbnails-strip img').length, 1);
    } finally {
        w.close();
    }
});

test('IMEI editor and import inspection preserve markup as text and safe event arguments', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            const serial = "serial');window.pwned=1;//<img src=x>";
            currentImportItems = [{code:'SP',name:'Product',qty:1,price:10,total:10,hasImei:true,imeis:[serial],imeiDetails:{}}];
            renderImportItemsTable();
        `);
        const inspection = w.document.getElementById('import-items-container');
        assert.ok(
            inspection.querySelector('.import-device'),
            'inspection markup must not be escaped as a string'
        );
        assert.equal(inspection.querySelector('img'), null);
        const select = inspection.querySelector('select');
        assert.ok(select);
        assert.equal(select.getAttribute('onchange'), null);
        select.value = 'good';
        select.dispatchEvent(new w.Event('change'));
        assert.equal(w.pwned, undefined);
        assert.equal(
            w.eval('currentImportItems[0].imeiDetails[currentImportItems[0].imeis[0]].condition'),
            'good'
        );
    } finally {
        w.close();
    }
});

test('POS uses per-IMEI sale prices, shows them in the cart and sends imeiPrices on checkout', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                return { code: 'HD_IMEI_PRICE', total: 270000, items: payload.items };
            };
            KVStore.data.products = [{
                id: 'P_USED_PRICE', code: 'P_USED_PRICE', name: 'Máy cũ theo IMEI',
                branch: 'Kalo HCM', status: 'active', stock: 2, costPrice: 5000000,
                price: 6000000, hasImei: true, imeis: ['IMEI-P1', 'IMEI-P2'],
                imeiDetails: {
                    'IMEI-P1': { salePrice: 12000000, condition: 'good' },
                    'IMEI-P2': { salePrice: 15000000, condition: 'like_new' }
                }
            }];
            KVStore.user.role = 'admin';
            state.currentView = 'pos';
            state.posMode = 'counter';
            state.posTabs[0].cart = [{ code: 'P_USED_PRICE', name: 'Máy cũ theo IMEI', price: 6000000, listPrice: 6000000, qty: 1, stock: 2, hasImei: true, selectedImeis: [], imeiPrices: {} }];
        `);
        w.openPosImeiSelector('P_USED_PRICE');
        const priceInputs = doc.querySelectorAll('#pos-imei-list-container [data-imei-price]');
        assert.equal(priceInputs.length, 2);
        assert.equal(priceInputs[0].value, '12000000');
        assert.equal(priceInputs[1].value, '15000000');

        // Chọn cả hai máy với hai giá khác nhau.
        const rows = doc.querySelectorAll('#pos-imei-list-container label');
        for (const row of rows) {
            const cb = row.querySelector('input[type="checkbox"]');
            cb.checked = true;
            cb.dispatchEvent(new w.Event('change'));
        }
        w.savePosSelectedImeis();
        assert.deepEqual(
            JSON.parse(JSON.stringify(w.eval('state.posTabs[0].cart[0].imeiPrices'))),
            { 'IMEI-P1': 12000000, 'IMEI-P2': 15000000 }
        );
        assert.equal(w.eval('posCartItemTotal(state.posTabs[0].cart[0])'), 27000000);
        // Giỏ hiển thị giá riêng từng máy.
        assert.match(doc.getElementById('pos-cart-list').textContent, /IMEI-P1 · 12\.000\.000 đ/);
        assert.match(doc.getElementById('pos-cart-list').textContent, /IMEI-P2 · 15\.000\.000 đ/);

        // Thanh toán gửi đúng giá từng IMEI lên server, không gửi salePrice dòng chung.
        w.setPosCustomerGiven(27000000);
        w.handlePosTenderInput('27000000');
        await w.checkoutPos();
        const sent = w.eval('window.commanded');
        assert.equal(sent.cmd, 'sale');
        assert.equal(sent.payload.items[0].salePrice, undefined);
        assert.deepEqual(JSON.parse(JSON.stringify(sent.payload.items[0].imeiPrices)), {
            'IMEI-P1': 12000000,
            'IMEI-P2': 15000000
        });
    } finally {
        dom.window.close();
    }
});

test('Thiết lập giá replaces duplicate shortcuts and respects branch and price permissions', async () => {
    const dom = browser(),
        w = dom.window,
        doc = w.document;
    try {
        w.openAddProductModal('SP001');
        assert.equal(doc.getElementById('prod-edit-imei-prices'), null);
        await w.closeModalWithCheck('product-modal');
        await w.selectActiveBranch(w.ALL_BRANCHES);
        w.renderProducts();
        assert.equal(doc.querySelector('#products-tbody [data-stock-prices]'), null);
        w.toggleProductRowDetail('SP001');
        const link = doc.getElementById('prod-detail-edit-imei');
        assert.equal(link.textContent, 'Thiết lập giá');
        link.click();
        assert.ok(!doc.getElementById('product-imeis-modal').classList.contains('hidden'));
        const price = () => doc.querySelector('#prod-imeis-list [data-imei-sale-price]');
        const picker = doc.getElementById('imei-editor-branch');
        assert.ok(price().readOnly);
        assert.ok(!picker.parentElement.classList.contains('hidden'));
        w.eval("selectedCatalogItems.set('draft', {name:'Máy đã chọn'})");
        picker.value = 'Kalo HCM';
        await picker.onchange();
        assert.equal(w.getCurrentBranch(), w.ALL_BRANCHES);
        assert.equal(w.eval('imeiDraft.branch'), 'Kalo HCM');
        assert.equal(w.eval('selectedCatalogItems.size'), 1);
        assert.ok(!price().readOnly);
        await w.closeModalWithCheck('product-imeis-modal');
        await w.selectActiveBranch('Kalo HCM');
        w.eval("KVStore.user = {...KVStore.user, role:'staff', permissions:{products:true}}");
        w.viewProductImeis('SP001');
        assert.ok(price().readOnly);
        assert.match(doc.getElementById('imei-rights').textContent, /Chỉ xem giá/);
        assert.ok(doc.getElementById('prod-imeis-bulk-price-wrap').classList.contains('hidden'));
        doc.querySelector('#prod-imeis-list [data-serial-link]').click();
        assert.equal(doc.querySelector('.device-panel [data-field="internalNote"]'), null);
        const input = doc.querySelector('.device-panel [data-field="description"]');
        input.value = 'Chỉ cập nhật mô tả';
        input.dispatchEvent(new w.Event('input'));
        assert.equal(doc.getElementById('imei-save').disabled, false);
        assert.equal(price().readOnly, true);
    } finally {
        dom.window.close();
    }
});

test('device rows toggle details without intercepting prices, selection or serial copy', () => {
    const dom = browser(),
        w = dom.window,
        doc = w.document;
    try {
        w.eval('copyTextToClipboard = serial => { window.copied = serial; }');
        w.viewProductImeis('SP001');
        const rows = () => doc.querySelectorAll('#prod-imeis-list .device-row');
        const first = rows()[0],
            serial = first.dataset.serial;
        const panel = doc.getElementById('imei-info');
        assert.equal(
            doc.querySelector('#imei-filter-condition, #prod-imeis-list [data-expand]'),
            null
        );
        first.querySelector('input[type=checkbox]').click();
        first
            .querySelector('[data-copy] svg')
            .dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        first.querySelector('[data-imei-sale-price]').click();
        assert.equal(w.copied, serial);
        assert.equal(w.eval('imeiDraft.selected.size'), 1);
        assert.equal(panel.hidden, true);
        first.click();
        assert.equal(panel.hidden, false);
        assert.equal(panel.querySelector('[data-imei-sale-price]').dataset.imeiSalePrice, serial);
        const input = panel.querySelector('textarea[data-field=description]');
        input.value = 'Máy đẹp, đủ hộp';
        input.dispatchEvent(new w.Event('input'));
        rows()[1].click();
        assert.equal(
            panel.querySelector('[data-imei-sale-price]').dataset.imeiSalePrice,
            rows()[1].dataset.serial
        );
        rows()[1].click();
        assert.equal(panel.hidden, true);
        assert.equal(rows()[0].querySelector('[data-description]').textContent, input.value);
        assert.equal(rows()[0].querySelector('input[type=checkbox]').checked, true);
        assert.equal(doc.activeElement, rows()[1].querySelector('[data-serial-link]'));
    } finally {
        w.close();
    }
});

test('warehouse IMEI list lets an authorized user edit a per-IMEI sale price', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                return { saved: true };
            };
            KVStore.user.role = 'admin';
            KVStore.data.products = [{
                id: 'P_USED_EDIT', code: 'P_USED_EDIT', name: 'Máy cũ kho',
                branch: 'Kalo HCM', status: 'active', stock: 1, costPrice: 3000000,
                price: 5000000, hasImei: true, imeis: ['IMEI-EDIT-1'],
                imeiDetails: { 'IMEI-EDIT-1': { salePrice: 5000000, condition: 'good' } }
            }];
        `);
        w.viewProductImeis('P_USED_EDIT');
        const input = doc.querySelector('#prod-imeis-list [data-imei-sale-price]');
        assert.ok(input, 'phải có ô giá bán cho từng IMEI trong kho');
        assert.equal(input.value, '5.000.000');
        input.value = '6500000';
        input.dispatchEvent(new w.Event('input'));
        await w.saveImeiDraft();
        const sent = w.eval('window.commanded');
        assert.equal(sent.cmd, 'catalogPatch');
        assert.equal(
            sent.payload.tables.products.upsert[0].imeiDetails['IMEI-EDIT-1'].salePrice,
            6500000
        );
    } finally {
        dom.window.close();
    }
});

test('device editor protects stored and draft prices by default across 14 serials', async () => {
    const dom = browser(),
        w = dom.window,
        doc = w.document;
    try {
        w.eval(`
            KVStore.user.role = 'admin';
            KVStore.data.products = [{
                id:'P', code:'P', name:'Đồng hồ', branch:'Kalo HCM', status:'active',
                stock:14, price:22000000, costPrice:12300000, hasImei:true,
                imeis:Array.from({length:14},(_,i)=>'SN-'+(i+1)),
                imeiDetails:{'SN-2':{salePrice:18600000}}
            }];
            KVStore.command = async (type, payload) => { window.saved = payload.tables.products.upsert[0]; };
        `);
        w.viewProductImeis('P', 'SN-1');
        assert.equal(doc.querySelectorAll('.device-row').length, 1);
        const price = doc.querySelector('[data-imei-sale-price]');
        price.value = '19300000';
        price.dispatchEvent(new w.Event('input'));
        w.clearDeviceFilters();
        w.toggleDeviceBulk();
        const scope = doc.getElementById('imei-scope');
        scope.value = 'all';
        scope.dispatchEvent(new w.Event('change'));
        assert.equal(doc.getElementById('imei-overwrite').checked, false);
        assert.equal(doc.getElementById('imei-overwrite-count').textContent, '2');
        const bulkPrice = doc.getElementById('prod-imeis-bulk-price');
        bulkPrice.value = '20000000';
        bulkPrice.dispatchEvent(new w.Event('input'));
        assert.match(
            doc.getElementById('imei-bulk-preview').textContent,
            /12 máy sẽ cập nhật · 2 máy giữ nguyên/
        );
        assert.equal(w.eval('imeiDraft.changes.size'), 1);
        doc.getElementById('imei-bulk-form').dispatchEvent(new w.Event('submit'));
        assert.equal(doc.getElementById('imei-save').textContent, 'Lưu thay đổi (13)');
        assert.equal(w.saved, undefined);
        await w.saveImeiDraft();
        const details = w.saved.imeiDetails;
        assert.equal(details['SN-1'].salePrice, 19300000);
        assert.equal(details['SN-2'].salePrice, 18600000);
        assert.equal(Object.values(details).filter((d) => d.salePrice === 20000000).length, 12);
    } finally {
        w.close();
    }
});

test('device editor keeps drafts when discard is cancelled and restores only the requested machine', async () => {
    const dom = browser(),
        w = dom.window,
        doc = w.document;
    try {
        w.eval("KVStore.user.role='admin'");
        w.viewProductImeis('SP001');
        const reset = doc.getElementById('imei-reset');
        assert.equal(reset.hidden, true);
        const [one, two] = doc.querySelectorAll('[data-imei-sale-price]');
        const serial = one.dataset.imeiSalePrice;
        const original = one.value;
        for (const input of [one, two]) {
            input.value = '7777777';
            input.dispatchEvent(new w.Event('input'));
        }
        assert.equal(reset.hidden, false);
        const cancel = w.discardDevices();
        doc.getElementById('action-dialog-cancel').click();
        await cancel;
        assert.equal(w.eval('imeiDraft.changes.size'), 2);
        for (const target of [serial, undefined]) {
            const discard = w.discardDevices(target);
            doc.getElementById('action-dialog-form').dispatchEvent(new w.Event('submit'));
            await discard;
            assert.equal(w.eval('imeiDraft.changes.size'), target ? 1 : 0);
            assert.equal(doc.querySelector('[data-imei-sale-price]').value, original);
        }
        assert.equal(reset.hidden, true);
    } finally {
        w.close();
    }
});

test('device editor previews low prices and discards a cancelled bulk action without changing the draft', () => {
    const dom = browser(),
        w = dom.window,
        doc = w.document;
    try {
        w.eval(
            `KVStore.user.role='admin'; KVStore.data.products=[{id:'P',code:'P',name:'Máy',branch:'Kalo HCM',hasImei:true,stock:2,price:200000,costPrice:100000,imeis:['X','Y'],imeiDetails:{Y:{salePrice:150000}}}]`
        );
        w.viewProductImeis('P');
        doc.querySelector('.device-row input[type=checkbox]').click();
        const dialog = doc.getElementById('prod-imeis-bulk-price-wrap');
        assert.ok(dialog.classList.contains('hidden'));
        w.toggleDeviceBulk();
        assert.equal(doc.getElementById('imei-scope').value, 'selected');
        const input = doc.getElementById('prod-imeis-bulk-price');
        input.value = '200000';
        input.dispatchEvent(new w.Event('input'));
        assert.ok(doc.getElementById('imei-apply').disabled);
        input.value = '90000';
        input.dispatchEvent(new w.Event('input'));
        assert.match(
            doc.getElementById('imei-bulk-preview').textContent,
            /1 máy sẽ bán dưới giá vốn/
        );
        w.closeDeviceBulk();
        assert.equal(w.eval('imeiDraft.changes.size'), 0);
        assert.equal(w.eval('imeiDraft.selected.size'), 1);
        assert.equal(input.value, '');
        w.editDevice('Y');
        doc.querySelector('#imei-info [data-default]').click();
        assert.equal(doc.getElementById('device-current-price').value, '200.000');
        w.editDevice('Y');
        assert.equal(doc.querySelector('[data-imei-sale-price="Y"]').value, '200.000');
        assert.equal(w.eval('imeiDraft.changes.size'), 1);
    } finally {
        w.close();
    }
});

test('warehouse IMEI modal applies one sale price to every in-stock IMEI', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                return { saved: true };
            };
            KVStore.user.role = 'admin';
            KVStore.data.products = [{
                id: 'P_BULK', code: 'P_BULK', name: 'Máy cũ kho',
                branch: 'Kalo HCM', status: 'active', stock: 2, costPrice: 3000000,
                price: 5000000, hasImei: true, imeis: ['BULK-1', 'BULK-2'],
                imeiDetails: {
                    'BULK-1': { salePrice: 5000000, condition: 'good' },
                    'BULK-2': { salePrice: 6200000, condition: 'fair' }
                }
            }];
        `);
        w.viewProductImeis('P_BULK');
        const wrap = doc.getElementById('prod-imeis-bulk-price-wrap');
        assert.ok(wrap.classList.contains('hidden'));
        w.toggleDeviceBulk();
        assert.ok(!wrap.classList.contains('hidden'), 'phải hiện ô áp giá hàng loạt');
        doc.getElementById('imei-scope').value = 'all';
        doc.getElementById('imei-scope').dispatchEvent(new w.Event('change'));
        assert.equal(doc.getElementById('imei-apply').disabled, true);
        doc.getElementById('imei-overwrite').checked = true;
        doc.getElementById('prod-imeis-bulk-price').value = '7500000';
        doc.getElementById('prod-imeis-bulk-price').dispatchEvent(new w.Event('input'));
        assert.equal(doc.getElementById('imei-apply').disabled, false);
        await w.applyBulkImeiSalePrice();
        await w.saveImeiDraft();
        const sent = w.eval('window.commanded');
        assert.equal(sent.cmd, 'catalogPatch');
        const details = sent.payload.tables.products.upsert[0].imeiDetails;
        assert.equal(details['BULK-1'].salePrice, 7500000);
        assert.equal(details['BULK-2'].salePrice, 7500000);
        // Giữ nguyên thông tin khác của từng máy.
        assert.equal(details['BULK-1'].condition, 'good');
        assert.equal(details['BULK-2'].condition, 'fair');
    } finally {
        dom.window.close();
    }
});

test('product edit modal can push the new sale price to all in-stock IMEIs', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                return { saved: true };
            };
            KVStore.user.role = 'admin';
            KVStore.data.products = [{
                id: 'P_SYNC', code: 'P_SYNC', name: 'Máy cũ đồng bộ',
                branch: 'Kalo HCM', status: 'active', stock: 2, costPrice: 3000000,
                price: 5000000, hasImei: true, imeis: ['SYNC-1', 'SYNC-2'],
                imeiDetails: {
                    'SYNC-1': { salePrice: 5000000 },
                    'SYNC-2': { salePrice: 6000000 }
                }
            }];
        `);
        w.openAddProductModal('P_SYNC');
        const wrap = doc.getElementById('prod-sync-imei-price-wrap');
        assert.ok(!wrap.classList.contains('hidden'), 'phải hiện tùy chọn đồng bộ giá IMEI');
        doc.getElementById('prod-price').value = '7000000';
        doc.getElementById('prod-sync-imei-price').checked = true;
        await w.saveProductFromModal({ preventDefault() {} });
        const sent = w.eval('window.commanded');
        assert.equal(sent.cmd, 'catalogPatch');
        const row = sent.payload.tables.products.upsert.find((r) => r.code === 'P_SYNC');
        assert.ok(row, 'phải lưu sản phẩm P_SYNC');
        assert.equal(row.imeiDetails['SYNC-1'].salePrice, 7000000);
        assert.equal(row.imeiDetails['SYNC-2'].salePrice, 7000000);
        assert.equal(row.price, 7000000);

        // Không tích checkbox thì giữ nguyên giá riêng từng máy.
        w.eval(`
            window.commanded = null;
            KVStore.data.products = [{
                id: 'P_SYNC', code: 'P_SYNC', name: 'Máy cũ đồng bộ',
                branch: 'Kalo HCM', status: 'active', stock: 2, costPrice: 3000000,
                price: 5000000, hasImei: true, imeis: ['SYNC-1', 'SYNC-2'],
                imeiDetails: { 'SYNC-1': { salePrice: 5000000 }, 'SYNC-2': { salePrice: 6000000 } }
            }];
        `);
        w.openAddProductModal('P_SYNC');
        assert.equal(doc.getElementById('prod-sync-imei-price').checked, false);
        doc.getElementById('prod-price').value = '5500000';
        await w.saveProductFromModal({ preventDefault() {} });
        const sent2 = w.eval('window.commanded');
        const row2 = sent2.payload.tables.products.upsert.find((r) => r.code === 'P_SYNC');
        assert.equal(row2.imeiDetails['SYNC-1'].salePrice, 5000000);
        assert.equal(row2.imeiDetails['SYNC-2'].salePrice, 6000000);
    } finally {
        dom.window.close();
    }
});

test('import workspace can enter a sale price and per-IMEI sale price', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.openCreateImportModal();
        w.selectImportProduct('SP002');
        const saleInput = doc.querySelector('#import-items-container [data-import-sale-price]');
        assert.ok(saleInput, 'phải có ô Giá bán trong dòng nhập hàng');
        saleInput.value = '199000';
        saleInput.dispatchEvent(new w.Event('change'));
        assert.equal(w.eval('currentImportItems[0].salePrice'), 199000);

        w.selectImportProduct('SP001');
        w.addImeisToItem('SP001', ['IMPORT-PRICE-1']);
        const detailSelect = doc.querySelector('#import-items-container details select');
        assert.ok(detailSelect, 'phần chi tiết IMEI phải được hiển thị');
        const imeiSaleInput = doc.querySelector(
            '#import-items-container [data-imei-sale-price], #import-items-container input[aria-label^="Giá bán IMEI"]'
        );
        assert.ok(imeiSaleInput, 'mỗi IMEI phải có ô giá bán riêng');
        imeiSaleInput.value = '250000';
        imeiSaleInput.dispatchEvent(new w.Event('change'));
        assert.equal(
            w.eval('currentImportItems[1].imeiDetails["IMPORT-PRICE-1"].salePrice'),
            250000
        );
        // Giá dòng chỉ là mặc định: máy đã chỉnh riêng không bị ghi đè.
        w.selectImportProduct('SP001');
        w.addImeisToItem('SP001', ['IMPORT-PRICE-2']);
        w.updateImportImeiSalePrice('SP001', 'IMPORT-PRICE-1', '410000');
        w.updateImportItemSalePrice('SP001', '390000');
        assert.equal(
            w.eval('currentImportItems[1].imeiDetails["IMPORT-PRICE-1"].salePrice'),
            410000
        );
        assert.equal(
            w.eval('currentImportItems[1].imeiDetails["IMPORT-PRICE-2"].salePrice'),
            390000
        );
        // Giá 0/trống bị từ chối, giữ nguyên giá cũ.
        w.updateImportItemSalePrice('SP001', '');
        w.updateImportImeiSalePrice('SP001', 'IMPORT-PRICE-1', '0');
        assert.equal(w.eval('currentImportItems[1].salePrice'), 390000);
        assert.equal(
            w.eval('currentImportItems[1].imeiDetails["IMPORT-PRICE-1"].salePrice'),
            410000
        );
    } finally {
        dom.window.close();
    }
});

test('warehouse price grid rejects an empty price and keeps other IMEIs unchanged', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                return { saved: true };
            };
            KVStore.user.role = 'admin';
            KVStore.data.products = [{
                id: 'P_EMPTY', code: 'P_EMPTY', name: 'Máy cũ kho',
                branch: 'Kalo HCM', status: 'active', stock: 2, costPrice: 3000000,
                price: 5000000, hasImei: true, imeis: ['EMPTY-1', 'EMPTY-2'],
                imeiDetails: {
                    'EMPTY-1': { salePrice: 5200000, condition: 'good' },
                    'EMPTY-2': { salePrice: 6300000, condition: 'fair' }
                }
            }];
        `);
        w.viewProductImeis('P_EMPTY');
        const inputs = doc.querySelectorAll('#prod-imeis-list [data-imei-sale-price]');
        inputs[0].value = '';
        inputs[0].dispatchEvent(new w.Event('input'));
        assert.equal(doc.getElementById('imei-save').disabled, true);
        assert.match(doc.getElementById('imei-price-status').textContent, /lớn hơn 0/);
        await w.saveImeiDraft();
        assert.equal(w.eval('window.commanded'), null, 'không được gửi giá rỗng/0');
        // Bỏ trống rồi nhập lại đúng giá cũ -> không còn thay đổi, không cần lưu.
        inputs[0].value = '5200000';
        inputs[0].dispatchEvent(new w.Event('input'));
        assert.equal(doc.getElementById('imei-save').disabled, true);
        // Chỉ sửa máy thứ hai, máy đầu giữ nguyên giá riêng.
        inputs[1].value = '6800000';
        inputs[1].dispatchEvent(new w.Event('input'));
        await w.saveImeiDraft();
        const sent = w.eval('window.commanded');
        assert.equal(sent.cmd, 'catalogPatch');
        const details = sent.payload.tables.products.upsert[0].imeiDetails;
        assert.equal(details['EMPTY-1'].salePrice, 5200000);
        assert.equal(details['EMPTY-2'].salePrice, 6800000);
        assert.equal(details['EMPTY-1'].condition, 'good');
    } finally {
        dom.window.close();
    }
});

test('POS refreshes a changed non-IMEI list price only after confirmation', async () => {
    const w = browser().window;
    try {
        w.eval(`KVStore.data.products=[{code:'P',name:'Dây',branch:getCurrentBranch(),price:125000,status:'active',stock:2}];
            state.posTabs[0].cart=[{code:'P',name:'Dây',price:100000,listPrice:100000,qty:2,hasImei:false}];`);
        const tab = w.eval('state.posTabs[0]');
        const review = w.reviewPosImeiPrices(tab);
        assert.equal(tab.cart[0].price, 100000);
        w.document.getElementById('action-dialog-form').dispatchEvent(new w.Event('submit'));
        assert.equal(await review, false);
        assert.equal(tab.cart[0].price, 125000);
        assert.equal(tab.cart[0].listPrice, 125000);
        assert.equal(await w.reviewPosImeiPrices(tab), true);
    } finally {
        w.close();
    }
});
test('return and exchange previews deduct prior IMEI refunds before rounding', () => {
    const w = browser().window;
    try {
        const item = {
            code: 'SP',
            qty: 3,
            total: 300000,
            netTotal: 299999,
            price: 100000,
            imeiPrices: { I1: 100000, I2: 100000, I3: 100000 }
        };
        const inv = { code: 'HD', total: 299999, items: [item] };
        w.eval(
            `KVStore.data.returns=[{invoiceCode:'HD',items:[{code:'SP',qty:1,imeis:['I2'],total:100000}]}]`
        );
        assert.equal(w.returnLineRefundPreview(inv, item, 1, ['I3']), 99999);
        assert.equal(w.exchangeReturnLineValue(inv, item, 1, 1, ['I3']), 99999);
        assert.equal(w.returnLineRefundPreview(inv, item, 2, ['I3', 'I1']), 199999);
    } finally {
        w.close();
    }
});
test('POS asks before using a changed stock price and keeps a cashier override', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            window.commanded = null;
            KVStore.command = async (cmd, payload) => {
                window.commanded = { cmd, payload };
                return { code: 'HD_IMEI_CHANGE', total: 13000000, items: payload.items };
            };
            KVStore.data.products = [{
                id: 'P_CHG', code: 'P_CHG', name: 'Máy cũ đổi giá',
                branch: 'Kalo HCM', status: 'active', stock: 2, costPrice: 5000000,
                price: 10000000, hasImei: true, imeis: ['CHG-1', 'CHG-2'],
                imeiDetails: { 'CHG-1': { salePrice: 10000000 }, 'CHG-2': { salePrice: 11000000 } }
            }];
            KVStore.user.role = 'admin';
            state.currentView = 'pos';
            state.posMode = 'counter';
            state.posTabs[0].cart = [{
                code: 'P_CHG', name: 'Máy cũ đổi giá', price: 10000000, listPrice: 10000000,
                qty: 1, stock: 2, hasImei: true, selectedImeis: ['CHG-1'],
                imeiPrices: { 'CHG-1': 10000000 }, expectedImeiPrices: { 'CHG-1': 10000000 }
            }];
        `);
        // Giá kho đổi trong lúc giỏ đang mở.
        w.eval("KVStore.data.products[0].imeiDetails['CHG-1'].salePrice = 12000000;");
        const attempt = w.checkoutPos();
        assert.ok(!doc.getElementById('action-dialog').classList.contains('hidden'));
        assert.match(
            doc.getElementById('action-dialog-message').textContent,
            /CHG-1: 10\.000\.000 → 12\.000\.000/
        );
        doc.getElementById('action-dialog-form').dispatchEvent(new w.Event('submit'));
        await attempt;
        assert.equal(
            w.eval('window.commanded'),
            null,
            'phải dừng để kiểm tra lại sau khi cập nhật'
        );
        assert.equal(w.eval("state.posTabs[0].cart[0].imeiPrices['CHG-1']"), 12000000);

        // Đồng ý cập nhật rồi thanh toán lại theo giá mới.
        w.setPosCustomerGiven(12000000);
        w.handlePosTenderInput('12000000');
        await w.checkoutPos();
        const sent = w.eval('window.commanded');
        assert.equal(sent.cmd, 'sale');
        assert.deepEqual(JSON.parse(JSON.stringify(sent.payload.items[0].imeiPrices)), {
            'CHG-1': 12000000
        });
        assert.deepEqual(JSON.parse(JSON.stringify(sent.payload.items[0].expectedImeiPrices)), {
            'CHG-1': 12000000
        });
    } finally {
        dom.window.close();
    }
});

test('refresh renders only the current view; navigating to invoices renders fresh data', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            window.renderCalls = [];
            renderAppLogo = () => renderCalls.push('logo');
            renderPosScreen = () => renderCalls.push('pos');
            renderDashboard = () => renderCalls.push('dashboard');
            renderReports = () => renderCalls.push('reports');
            renderInvoices = () => renderCalls.push('invoices:' + KVStore.data.invoices.length);
            state.currentView = 'pos';
            refreshCurrentView();
        `);
        assert.deepEqual(Array.from(w.renderCalls), ['logo', 'pos']);
        w.eval("KVStore.data.invoices=[]; renderCalls.length=0; switchView('invoices')");
        assert.deepEqual(Array.from(w.renderCalls), ['invoices:0']);
        assert.equal(
            w.document.getElementById('view-invoices').classList.contains('hidden'),
            false
        );
        w.eval("renderCalls.length=0; switchView('reports')");
        assert.deepEqual(Array.from(w.renderCalls), ['reports']);
    } finally {
        w.close();
    }
});

test('management cards preserve sorting, selection, and expanded rows', () => {
    const dom = browser(),
        w = dom.window,
        doc = w.document;
    try {
        w.showLoginScreen(false);
        w.setupTableCheckboxes();
        w.switchView('products');
        const table = doc.querySelector('#products-tbody').closest('table');
        const sort = table.querySelector('.records-sort');
        assert.ok(sort);
        // jsdom does not apply the mobile media query. Exercise the visible control.
        sort.style.display = 'block';
        sort.focus();
        sort.value = '5:descending';
        sort.dispatchEvent(new w.Event('change'));
        assert.equal(
            table.querySelector('#btn-sort-prod-price').closest('th').getAttribute('aria-sort'),
            'descending'
        );
        assert.equal(doc.activeElement, sort);
        const row = table.querySelector('tbody > tr.record');
        assert.equal(row.cells[5].dataset.caption, 'Giá bán');
        assert.equal(row.cells[6].dataset.caption, 'Tồn kho');
        assert.ok(row.cells[2].classList.contains('record-title'));
        row.querySelector('.record-check').click();
        assert.ok(row.querySelector('input.kv-checkbox').checked);
        assert.equal(table.querySelector('.expand-detail-row'), null);
        table.querySelector('.records-select input').click();
        assert.equal(
            table.querySelectorAll('tbody input.kv-checkbox:checked').length,
            table.querySelectorAll('tbody > tr.record').length
        );
        w.toggleProductRowDetail(row.dataset.exportKey);
        assert.ok(table.querySelector('tbody > tr.expand-detail-row:not(.record)'));
        assert.equal(table.querySelectorAll('.records-sort').length, 1);
    } finally {
        w.close();
    }
});

test('empty purchase list distinguishes first use from filters and resets advanced criteria', () => {
    const dom = browser(),
        w = dom.window,
        doc = w.document;
    try {
        w.showLoginScreen(false);
        w.switchView('imports');
        w.setupAdvancedSearchInputs();
        w.setupSearchInputs();
        const input = doc.getElementById('import-search-input');
        const status = doc.getElementById('import-status-filter');
        const date = doc.getElementById('import-date-filter');
        w.applyAdvancedSearch('import-search-input', { product: 'NO-SUCH-PRODUCT' });
        input.value = 'missing';
        date.value = 'today';
        status.value = 'imported';
        w.renderImports();
        const reset = doc.querySelector('#import-tbody .list-message button');
        assert.equal(reset.textContent, 'Xóa bộ lọc');
        reset.click();
        assert.equal(input.value, '');
        assert.equal(status.value, 'all');
        assert.equal(date.value, 'all');
        assert.equal(w.advancedSearchCount(input.id), 0);
        assert.ok(doc.querySelector('#import-tbody .record'));
        assert.equal(doc.activeElement, input);
        w.eval('KVStore.data.imports = []');
        w.renderImports();
        assert.match(
            doc.querySelector('#import-tbody .list-message').textContent,
            /Chưa có phiếu nhập/
        );
        assert.match(
            doc.querySelector('#import-tbody .list-message button').textContent,
            /Nhập hàng/
        );
    } finally {
        w.close();
    }
});

test('invoice pages ignore out-of-order responses and show network errors without stale rows', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const pending = [];
        w.fetch = (url) => new Promise((resolve) => pending.push({ url, resolve }));
        const first = w.renderInvoices();
        const feedback = w.document.getElementById('invoice-feedback');
        assert.equal(feedback.dataset.state, 'loading');
        assert.ok(w.document.getElementById('invoice-export-btn').disabled);
        w.document.getElementById('invoice-search-input').value = 'new';
        const second = w.renderInvoices();
        const page = (code) => ({
            success: true,
            rows: [{ id: code, code, status: 'completed', total: 1, paid: 1 }],
            page: 1,
            pages: 2,
            total: 51,
            pageSize: 50,
            revision: 2
        });
        pending[1].resolve({ ok: true, json: async () => page('NEW') });
        await second;
        pending[0].resolve({ ok: true, json: async () => page('OLD') });
        await first;
        assert.ok(feedback.hidden);
        assert.equal(w.document.getElementById('invoice-export-btn').disabled, false);
        assert.ok(w.document.getElementById('invoice-tbody').textContent.includes('NEW'));
        assert.ok(!w.document.getElementById('invoice-tbody').textContent.includes('OLD'));
        assert.equal(w.document.getElementById('invoice-page-next').disabled, false);
        w.fetch = async () => {
            throw new Error('offline');
        };
        await w.changeInvoicePage(1);
        assert.equal(feedback.dataset.state, 'error');
        assert.equal(feedback.querySelector('button').hidden, false);
        assert.ok(w.document.getElementById('invoice-tbody').closest('table').hidden);
        assert.equal(w.document.getElementById('invoice-tbody').children.length, 0);
        assert.match(
            w.document.getElementById('invoices-total-count').textContent,
            /Không tải được/
        );
        assert.equal(w.document.getElementById('invoice-page-next').disabled, true);
    } finally {
        w.close();
    }
});
test('invoice page revision conflict resets to page one and filters reset pagination', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const urls = [];
        w.fetch = async (url) => {
            urls.push(url);
            const second = new URL(url, 'http://localhost').searchParams.get('page') === '2';
            return {
                ok: !second,
                status: second ? 409 : 200,
                json: async () =>
                    second
                        ? { error: 'changed' }
                        : {
                              success: true,
                              rows: [],
                              page: 1,
                              pages: 2,
                              total: 60,
                              pageSize: 50,
                              revision: 10
                          }
            };
        };
        await w.renderInvoices();
        await w.changeInvoicePage(1);
        assert.equal(urls.length, 3);
        assert.equal(new URL(urls[1], 'http://localhost').searchParams.get('revision'), '10');
        assert.equal(new URL(urls[2], 'http://localhost').searchParams.get('page'), '1');
        w.document.getElementById('invoice-search-input').value = 'other';
        await w.changeInvoicePage(1);
        assert.equal(new URL(urls.at(-1), 'http://localhost').searchParams.get('page'), '1');
        assert.equal(new URL(urls.at(-1), 'http://localhost').searchParams.has('revision'), false);
    } finally {
        w.close();
    }
});

test('Shared warehouse view renders, connects navigation, modals, and login screen hides management layout', () => {
    const dom = browser(),
        w = dom.window;
    try {
        // 1. Verify Kho Chung navigation and elements exist
        const navBtn = w.document.getElementById('nav-products');
        assert.ok(navBtn, 'nav-products button exists');
        const viewShared = w.document.getElementById('view-sharedWarehouse');
        assert.ok(viewShared, 'view-sharedWarehouse container exists');
        assert.ok(w.document.getElementById('share-product-modal'), 'share-product-modal exists');
        assert.ok(w.document.getElementById('partner-token-modal'), 'partner-token-modal exists');
        assert.ok(
            w.document.getElementById('edit-shared-product-modal'),
            'edit-shared-product-modal exists'
        );
        assert.ok(
            typeof w.openShareFromProductDetail === 'function',
            'openShareFromProductDetail helper exists for inline product detail'
        );

        // 2. Switch view to sharedWarehouse
        w.switchView('sharedWarehouse');
        assert.equal(
            viewShared.classList.contains('hidden'),
            false,
            'sharedWarehouse view is visible'
        );
        assert.equal(
            navBtn.classList.contains('nav-item-active'),
            true,
            'nav-products is active for sharedWarehouse'
        );

        // 3. Login screen guards management layout:
        // Calling showLoginScreen(true) must hide management-layout so login doesn't overlay admin
        const mgmt = w.document.getElementById('management-layout');
        const login = w.document.getElementById('login-screen');
        w.showLoginScreen(true);
        assert.equal(login.classList.contains('hidden'), false, 'login-screen is visible');
        assert.equal(
            mgmt.classList.contains('hidden'),
            true,
            'management-layout is hidden when login is active'
        );

        // showLoginScreen(false) restores management-layout
        w.showLoginScreen(false);
        assert.equal(login.classList.contains('hidden'), true, 'login-screen is hidden');
        assert.equal(mgmt.classList.contains('hidden'), false, 'management-layout is restored');
    } finally {
        w.close();
    }
});

test('manual tender survives quantity, price, discount and removal changes including explicit zero', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(
            'window.testProduct=KVStore.data.products.find(p=>p.stock>0);addPosCartItem(testProduct)'
        );
        const code = w.testProduct.code;
        w.handlePosTenderInput('30.000.000');
        w.changePosQty(code, 1);
        w.setPosQty(code, 1);
        w.setPosItemPrice(code, '200000');
        w.handlePosDiscountInput('10000');
        assert.equal(w.eval('state.posTabs[0].customerGiven'), 30000000);
        assert.equal(w.document.getElementById('pos-tender-input').value, '30.000.000');
        w.fillPosExactTender();
        assert.equal(w.eval('state.posTabs[0].customerGiven'), 190000);
        w.changePosQty(code, 1);
        assert.equal(w.eval('state.posTabs[0].customerGiven'), 190000);
        w.handlePosTenderInput('0');
        w.changePosQty(code, 1);
        assert.equal(w.eval('state.posTabs[0].customerGiven'), 0);
        w.setPosCustomerGiven(500000);
        w.removePosItem(code);
        assert.equal(w.eval('state.posTabs[0].customerGiven'), 500000);
        w.addPosNewTab();
        w.addPosCartItem(w.testProduct);
        assert.equal(w.eval('state.posTabs[1].customerGiven'), w.testProduct.price);
        w.changePosQty(code, 1);
        assert.equal(w.eval('state.posTabs[1].customerGiven'), 2 * w.testProduct.price);
    } finally {
        w.close();
    }
});
test('closing populated tabs asks first, pending tabs cannot close, and active tab identity stays stable', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        const dialog = doc.getElementById('action-dialog');
        const dialogOpen = () => !dialog.classList.contains('hidden');
        const cancelDialog = () => doc.getElementById('action-dialog-cancel').click();
        const confirmDialog = () =>
            doc.getElementById('action-dialog-form').dispatchEvent(new w.Event('submit'));

        w.addPosNewTab();
        w.eval('addPosCartItem(KVStore.data.products.find(p=>p.stock>0))');
        const event = { stopPropagation() {} };

        // Hủy ở hộp xác nhận: giữ nguyên tab
        const closing = w.closePosTab(event, 1);
        assert.ok(dialogOpen(), 'Giỏ có hàng phải mở hộp xác nhận trước khi đóng tab');
        cancelDialog();
        assert.equal(await closing, undefined);
        assert.equal(w.eval('state.posTabs.length'), 2);

        // Tab đang chờ xác nhận server: chặn đóng, không hỏi xác nhận
        w.eval("state.posTabs[1].pendingRequestId='waiting'");
        await w.closePosTab(event, 1);
        assert.ok(!dialogOpen());
        assert.equal(w.eval('state.posTabs.length'), 2);
        w.eval('delete state.posTabs[1].pendingRequestId');

        // Xác nhận đóng: tab bị xóa, tab đang chọn giữ nguyên danh tính
        w.addPosNewTab();
        const active = w.eval('state.posTabs[state.activePosTab].id');
        const closingConfirmed = w.closePosTab(event, 1);
        assert.ok(dialogOpen());
        confirmDialog();
        await closingConfirmed;
        assert.ok(!dialogOpen());
        assert.equal(w.eval('state.posTabs[state.activePosTab].id'), active);
        w.addPosNewTab();
        assert.equal(w.eval('new Set(state.posTabs.map(t=>t.id)).size'), 3);
    } finally {
        w.close();
    }
});
test('POS delete and close controls have visible content and checkout disables while disconnected', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval('addPosCartItem(KVStore.data.products.find(p=>p.stock>0))');
        assert.ok(w.document.querySelector('#pos-cart-list button[title="Xoá"] svg'));
        w.addPosNewTab();
        assert.equal(
            w.document.querySelector('#pos-tabs-wrapper button[aria-label^="Đóng"]').textContent,
            '×'
        );
        w.eval('KVStore.updateDbStatus()');
        assert.equal(w.document.getElementById('pos-checkout-btn').disabled, false);
        w.eval(
            "localStorage.setItem('minikiot.pending.test',JSON.stringify({userId:KVStore.user.id,requestId:'test'}));KVStore.updateDbStatus()"
        );
        assert.equal(w.document.getElementById('pos-checkout-btn').disabled, true);
        w.eval('KVStore._sending=true;KVStore.updateDbStatus()');
        assert.match(w.document.getElementById('pos-checkout-btn').textContent, /ĐANG LƯU/);
        assert.equal(w.document.getElementById('pos-checkout-btn').disabled, true);
        w.eval(
            "KVStore._sending=false;localStorage.removeItem('minikiot.pending.test');KVStore.isDbConnected=false;KVStore.updateDbStatus()"
        );
        assert.equal(w.document.getElementById('pos-checkout-btn').disabled, true);
    } finally {
        w.close();
    }
});
test('multi-payment allocations are not overwritten by basket edits or exact tender action', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(
            'window.testProduct=KVStore.data.products.find(p=>p.stock>0);addPosCartItem(testProduct)'
        );
        w.setPosPaymentMethod('multi');
        w.handleMultiPaymentInput('cash', '100000');
        w.handleMultiPaymentInput('transfer', '200000');
        w.changePosQty(w.testProduct.code, 1);
        w.fillPosExactTender();
        assert.equal(w.eval('state.posTabs[0].multiPayments.cash'), 100000);
        assert.equal(w.eval('state.posTabs[0].multiPayments.transfer'), 200000);
        assert.equal(w.eval('state.posTabs[0].customerGiven'), 300000);
    } finally {
        w.close();
    }
});

test('mobile order summary tracks quantity, discount and tab changes without submitting a sale', () => {
    const dom = browser(),
        w = dom.window;
    try {
        Object.defineProperty(w, 'innerWidth', { value: 390, writable: true });
        w.eval(
            "state.posTabs[0].cart=[{code:'M',name:'Mobile',qty:2,price:100000,stock:10}];state.posTabs[0].discount=10000;renderPosScreen();switchPosMobileView('catalog')"
        );
        const bar = w.document.getElementById('pos-mobile-summary');
        const action = w.document.getElementById('pos-mobile-summary-action');
        assert.equal(bar.parentElement.id, 'pos-layout');
        assert.equal(bar.classList.contains('hidden'), false);
        assert.equal(
            w.document.getElementById('pos-mobile-summary-total').textContent,
            '2 món · 190.000 đ'
        );
        let commands = 0;
        w.eval('window.submitted=0; KVStore.command=()=>{window.submitted++}');
        action.click();
        assert.equal(w.eval('posMobileView'), 'cart');
        assert.equal(action.textContent, 'Thanh toán');
        w.changePosQty('M', 1);
        assert.equal(
            w.document.getElementById('pos-mobile-summary-total').textContent,
            '3 món · 290.000 đ'
        );
        action.click();
        assert.equal(w.eval('posMobileView'), 'checkout');
        assert.equal(bar.classList.contains('hidden'), true);
        assert.equal(w.submitted, commands);
        w.addPosNewTab();
        w.switchPosMobileView('catalog');
        assert.equal(action.disabled, true);
        assert.equal(
            w.document.getElementById('pos-mobile-summary-total').textContent,
            '0 món · 0 đ'
        );
        w.switchPosTab(0);
        assert.equal(action.disabled, false);
        w.switchPosMobileView('invalid');
        assert.equal(w.eval('posMobileView'), 'catalog');
    } finally {
        w.close();
    }
});
test('tablet pairs cart and payment, phone isolates panels and desktop keeps catalog preference', () => {
    const dom = browser(),
        w = dom.window;
    try {
        Object.defineProperty(w, 'innerWidth', { value: 768, writable: true });
        const visible = (id) => !w.document.getElementById(id).classList.contains('hidden');
        w.switchPosMobileView('cart');
        assert.ok(visible('pos-cart-panel') && visible('pos-checkout-panel'));
        assert.equal(visible('pos-catalog-panel'), false);
        assert.equal(w.document.getElementById('pos-panels').dataset.tabletCheckout, 'true');
        assert.equal(visible('pos-mobile-summary'), false);
        w.switchPosMobileView('catalog');
        assert.ok(visible('pos-catalog-panel'));
        assert.equal(visible('pos-checkout-panel'), false);
        w.switchPosMobileView('checkout');
        w.innerWidth = 390;
        w.updatePosResponsivePanels();
        assert.equal(visible('pos-cart-panel'), false);
        assert.equal(visible('pos-checkout-panel'), true);
        assert.equal(
            w.document.getElementById('pos-tab-checkout').getAttribute('aria-pressed'),
            'true'
        );
        w.innerWidth = 1440;
        w.eval('state.posShowCatalog=false');
        w.updatePosResponsivePanels();
        assert.ok(visible('pos-cart-panel') && visible('pos-checkout-panel'));
        assert.equal(visible('pos-catalog-panel'), false);
        assert.equal(visible('pos-mobile-summary'), false);
        w.eval('state.posShowCatalog=true');
        w.updatePosResponsivePanels();
        assert.equal(visible('pos-catalog-panel'), true);
    } finally {
        w.close();
    }
});
test('POS keeps one labelled search control through panel changes and resize', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const input = w.document.getElementById('pos-search-input');
        input.value = 'UX-123';
        Object.defineProperty(w, 'innerWidth', { value: 390, writable: true });
        for (const width of [390, 768, 1024, 1440, 390]) {
            w.innerWidth = width;
            for (const view of ['catalog', 'cart', 'checkout']) w.switchPosMobileView(view);
            assert.equal(w.document.querySelectorAll('#pos-search-input').length, 1);
            assert.equal(w.document.getElementById('pos-search-input'), input);
            assert.equal(input.value, 'UX-123');
            assert.ok(input.getAttribute('aria-label'));
        }
    } finally {
        w.close();
    }
});

test('POS catalog exposes all matches through load more and resets on search and branch changes', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(
            `const template=KVStore.data.products[0]; KVStore.data.products=Array.from({length:125},(_,i)=>({...template,id:'PAGE'+i,code:'PAGE'+i,name:'Item '+i,stock:10,hasImei:false,imeis:[],branch:getCurrentBranch()}));renderPosCatalog();`
        );
        const grid = w.document.getElementById('pos-product-grid'),
            more = w.document.getElementById('pos-catalog-more'),
            count = w.document.getElementById('pos-catalog-count');
        assert.equal(grid.querySelectorAll('button[data-product-code]').length, 50);
        assert.equal(count.textContent, 'Hiển thị 50/125 sản phẩm');
        w.loadMorePosCatalog();
        assert.equal(grid.querySelectorAll('button[data-product-code]').length, 100);
        assert.equal(w.document.activeElement.dataset.productCode, 'PAGE50');
        w.loadMorePosCatalog();
        assert.equal(grid.querySelectorAll('button[data-product-code]').length, 125);
        assert.equal(more.hidden, true);
        w.filterPosCatalog('no match');
        assert.equal(count.textContent, 'Hiển thị 0/0 sản phẩm');
        assert.equal(more.hidden, true);
        w.filterPosCatalog('');
        assert.equal(grid.querySelectorAll('[data-product-code]').length, 50);
        w.loadMorePosCatalog();
        w.eval("KVStore.data.settings.branch='Other branch'; renderPosCatalog()");
        assert.equal(count.textContent, 'Hiển thị 0/0 sản phẩm');
    } finally {
        w.close();
    }
});
test('POS catalog buttons expose product names, keep focus and disable out-of-stock items', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(
            `const p=KVStore.data.products[0];KVStore.data.products=[{...p,id:'IN',code:'IN',stock:2,hasImei:false},{...p,id:'OUT',code:'OUT',stock:0,hasImei:false}];renderPosCatalog();`
        );
        let button = w.document.querySelector('[data-product-code="IN"]');
        assert.equal(button.tagName, 'BUTTON');
        assert.equal(button.type, 'button');
        assert.ok(button.getAttribute('aria-label'));
        button.focus();
        button.click();
        assert.equal(w.eval('state.posTabs[0].cart.length'), 1);
        assert.equal(w.document.activeElement.dataset.productCode, 'IN');
        const out = w.document.querySelector('[data-product-code="OUT"]');
        assert.equal(out.disabled, true);
        out.click();
        assert.equal(w.eval('state.posTabs[0].cart.length'), 1);
    } finally {
        w.close();
    }
});
test('POS identity uses text, updates branch, and keyboard shortcuts never submit payment', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(
            `KVStore.data.settings.storeName='<img src=x> Shop';state.currentView='pos';renderPosScreen();setupKeyboardShortcuts();setupKeyboardShortcuts();window.sent=0;KVStore.command=()=>{window.sent++};`
        );
        const key = (name, options = {}) =>
            w.dispatchEvent(
                new w.KeyboardEvent('keydown', {
                    key: name,
                    bubbles: true,
                    cancelable: true,
                    ...options
                })
            );
        key('F2');
        assert.equal(w.document.activeElement.id, 'pos-search-input');
        key('F4');
        assert.equal(w.eval('state.posTabs.length'), 2);
        key('F4', { repeat: true });
        key('F4', { ctrlKey: true });
        key('F4', { isComposing: true });
        assert.equal(w.eval('state.posTabs.length'), 2);
        Object.defineProperty(w, 'innerWidth', { value: 390, writable: true });
        key('F8');
        assert.equal(w.eval('posMobileView'), 'checkout');
        assert.equal(w.document.activeElement.id, 'pos-tender-input');
        assert.equal(w.sent, 0);
        w.document.getElementById('pos-imei-modal').classList.remove('hidden');
        key('F4');
        assert.equal(w.eval('state.posTabs.length'), 2);
        w.document.getElementById('pos-imei-modal').classList.add('hidden');
        w.eval(
            "localStorage.setItem('minikiot.pending.test',JSON.stringify({userId:KVStore.user.id,requestId:'test'}))"
        );
        key('F4');
        assert.equal(w.eval('state.posTabs.length'), 2);
        w.eval("localStorage.clear();state.currentView='dashboard'");
        key('F4');
        assert.equal(w.eval('state.posTabs.length'), 2);
    } finally {
        w.close();
    }
});

test('all-branch inventory sums each branch valuation instead of using first branch price', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            KVStore.data.products = [
                { code: 'P', name: 'P', branch: 'A', stock: 1, costPrice: 100, price: 200, status: 'active' },
                { code: 'P', name: 'P', branch: 'B', stock: 1, costPrice: 300, price: 400, status: 'active' }
            ];
            getCurrentBranch = () => ALL_BRANCHES;
            currentReportTab = 'inventory';
            globalThis.kpis = {};
            updateKpiCard = (index, icon, label, value) => { kpis[label] = value; };
            renderReports();
        `);
        assert.equal(w.kpis['Giá trị tồn theo vốn'], '400 đ');
        assert.equal(w.kpis['Giá trị tồn theo giá bán'], '600 đ');
        assert.match(w.document.getElementById('rep-table-tbody').textContent, /400/);
    } finally {
        w.close();
    }
});

test('import workspace preserves partial payment, derives serial quantity and confirms close', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.openCreateImportModal();
        w.selectImportProduct('SP001');
        assert.equal(w.eval('currentImportItems[0].qty'), 0);
        w.addImeisToItem('SP001', ['NEW-A', 'NEW-A', 'NEW-B']);
        assert.equal(w.eval('currentImportItems[0].qty'), 2);
        assert.match(
            w.document.getElementById('import-imei-feedback-SP001').textContent,
            /1 mã trùng/
        );
        assert.equal(w.document.querySelector('#import-items-container details').open, false);
        assert.equal(w.document.querySelector('#import-items-container select').value, '');
        const mode = w.document.getElementById('import-payment-state');
        mode.value = 'partial';
        w.updateImportPayment();
        w.document.getElementById('import-paid-input').value = '1234';
        w.updateImportItemPrice('SP001', 50000);
        w.selectImportProduct('SP002');
        assert.equal(w.document.getElementById('import-paid-input').value, '1234');
        w.removeInlineImei('SP001', 'NEW-A');
        w.removeInlineImei('SP001', 'NEW-B');
        assert.equal(w.eval('currentImportItems[0].qty'), 0);
        assert.equal(w.document.getElementById('import-paid-input').value, '1234');
        w.confirm = () => false;
        w.closeCreateImport();
        assert.equal(
            w.document.getElementById('create-import-modal').classList.contains('hidden'),
            false
        );
        w.confirm = () => true;
        w.closeCreateImport();
        w.openCreateImportModal();
        assert.equal(w.eval('currentImportItems.length'), 2);
        assert.equal(w.document.getElementById('import-paid-input').value, '1234');
    } finally {
        w.close();
    }
});

test('import branch is explicit and ambiguous search requires a deliberate selection', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval('KVStore.data.settings.branch = ALL_BRANCHES');
        w.openCreateImportModal();
        assert.equal(w.document.getElementById('import-branch').value, '');
        w.selectImportProduct('SP001');
        assert.equal(w.eval('currentImportItems.length'), 0);
        const branch = w.document.getElementById('import-branch');
        branch.selectedIndex = 1;
        w.changeImportBranch();
        w.document.getElementById('import-modal-search-input').value = 'SP';
        w.handleImportProductSearch('SP');
        w.handleImportSearchKeydown({ key: 'Enter', preventDefault() {} });
        assert.equal(w.eval('currentImportItems.length'), 0);
        w.handleImportSearchKeydown({ key: 'ArrowDown', preventDefault() {} });
        w.handleImportSearchKeydown({ key: 'Enter', preventDefault() {} });
        assert.equal(w.eval('currentImportItems.length'), 1);
        const oldBranch = branch.value;
        // Đổi kho khi đang có hàng: phải hỏi xác nhận qua hộp thoại trong app.
        branch.selectedIndex = 2;
        const switching = w.changeImportBranch();
        const dialog = w.document.getElementById('action-dialog');
        assert.ok(!dialog.classList.contains('hidden'), 'Phải hỏi xác nhận trước khi đổi kho');
        w.document.getElementById('action-dialog-cancel').click();
        await switching;
        assert.equal(branch.value, oldBranch);
    } finally {
        w.close();
    }
});

test('UX/UI audit fixes: viewport zoom compensation, brand-safe Title Case, modal focus, F9 safety and accessible icons', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        // 1. Desktop POS zoom compensation prevents 110% viewport clipping
        const styleContent = Array.from(w.document.querySelectorAll('style'))
            .map((s) => s.textContent)
            .join('\n');
        assert.ok(styleContent.includes('width: calc(100vw / 1.1)'));
        assert.ok(styleContent.includes('height: calc(100dvh / 1.1)'));

        // 2. Title Case preserves mixed-case brand words (iPhone, iPad, MacBook, eSIM)
        assert.equal(
            w.normalizeTitleCase('nguyễn văn an - iPhone 16 Pro Max / eSIM'),
            'Nguyễn Văn An - iPhone 16 Pro Max / eSIM'
        );

        // 3. F9 never auto-submits payment in POS
        w.eval(
            `state.currentView='pos';setupKeyboardShortcuts();window.checkoutCalled=0;checkoutPos=()=>{window.checkoutCalled++};`
        );
        w.dispatchEvent(
            new w.KeyboardEvent('keydown', { key: 'F9', bubbles: true, cancelable: true })
        );
        assert.equal(w.checkoutCalled, 0);

        // 4. Unified modal accessibility observer focuses first editable input directly (not close button)
        w.setupModalAccessibility();
        w.openAddCustomerModal();
        await new Promise((r) => w.setTimeout(r, 10));
        assert.equal(w.document.activeElement.id, 'cust-code');

        // 5. Product image preview delete button has visible symbol & aria-label
        const previewHost = w.document.getElementById('prod-images-preview');
        assert.ok(previewHost, 'form sản phẩm phải có khung xem trước ảnh');
        w.eval(`currentProductImages=['/uploads/sample.png'];renderProductImagePreviews();`);
        const delImgBtn = previewHost.querySelector('button');
        assert.ok(delImgBtn);
        assert.equal(delImgBtn.getAttribute('aria-label'), 'Xóa ảnh 1');
        assert.equal(delImgBtn.textContent.trim(), '×');
        previewHost.innerHTML = '';

        // 6. Receipt & payment modals and login fields have proper labels and SVG icons
        assert.ok(w.document.querySelector('#create-receipt-modal svg'));
        assert.ok(w.document.querySelector('#create-payment-modal svg'));
        assert.equal(
            w.document.querySelector('label[for="login-username"]') !== null &&
                w.document.querySelector('label[for="login-password"]') !== null,
            true
        );
    } finally {
        w.close();
    }
});

test('product form uploads images through the compressed media uploader', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        // Ảnh HEIC/HEIF bị từ chối rõ ràng thay vì im lặng gửi lên rồi server báo lỗi.
        await assert.rejects(
            () => w.prepareImageForUpload({ type: 'image/heic', name: 'a.heic' }),
            /HEIC|HEIF/
        );
        // Video giữ nguyên, không nén.
        const video = await w.prepareImageForUpload({ type: 'video/mp4', name: 'a.mp4' });
        assert.equal(video.type, 'video/mp4');

        // Đang tải ảnh thì chặn lưu hàng hóa (tránh lưu thiếu ảnh).
        w.eval('productUploads = 1;');
        const before = w.eval('KVStore.data.products.length');
        await w.saveProductFromModal({ preventDefault() {} });
        assert.equal(
            w.eval('KVStore.data.products.length'),
            before,
            'không được lưu hàng hóa khi ảnh chưa tải xong'
        );
        w.eval('productUploads = 0;');
    } finally {
        w.close();
    }
});

test('PNG with transparency is flattened onto white instead of black', () => {
    const dom = browser(),
        w = dom.window;
    try {
        // jsdom không có canvas/createImageBitmap: xác nhận hàm không ném và trả về object hợp lệ.
        // Kiểm tra logic tô nền trắng nằm trong nhánh xuất JPEG qua đọc source.
        const src = fs.readFileSync('app.js', 'utf8');
        assert.match(
            src,
            /fillStyle = '#ffffff'/,
            'phải tô nền trắng trước khi vẽ để ảnh trong suốt không bị đen'
        );
        assert.match(src, /fillRect\(0, 0, w, h\)/);
    } finally {
        w.close();
    }
});

test('POS settlement retires only the committed request and unlocks rejected drafts', () => {
    const w = browser().window;
    try {
        const userId = w.eval('KVStore.user.id');
        const branch = w.getCurrentBranch();
        const counter = w.getPosDraftStorageKey(branch, 'counter');
        const delivery = w.getPosDraftStorageKey(branch, 'delivery');
        const tabs = [
            {
                id: 1,
                cart: [{ code: 'SP001', qty: 1, price: 200, listPrice: 200 }],
                pendingRequestId: 'submitted'
            },
            { id: 2, cart: [{ code: 'SP002', qty: 1 }], note: 'giữ lại' }
        ];
        const raw = JSON.stringify({ branch, activePosTab: 1, posTabs: tabs });
        w.sessionStorage.setItem(counter, raw);
        w.sessionStorage.setItem(delivery, raw);
        const pending = {
            userId,
            requestId: 'submitted',
            envelope: { type: 'sale', payload: { branch } }
        };
        w.settlePosDraft({ ...pending, userId: 'someone-else' });
        assert.equal(w.sessionStorage.getItem(counter), raw);
        assert.equal(w.parseStoredPosDraft(branch, 'counter').tabs[0].cart[0].listPrice, 200);
        w.settlePosDraft(pending);
        const result = JSON.parse(w.sessionStorage.getItem(counter));
        assert.equal(result.posTabs[0].cart.length, 0);
        assert.deepEqual(result.posTabs[1], tabs[1]);
        assert.equal(w.sessionStorage.getItem(delivery), raw);
        pending.envelope.type = 'deliverySale';
        w.settlePosDraft(pending, false);
        const restored = JSON.parse(w.sessionStorage.getItem(delivery)).posTabs[0];
        assert.equal(restored.pendingRequestId, undefined);
        assert.equal(restored.cart.length, 1);
    } finally {
        w.close();
    }
});
test('receipt separates COD from debt and requests only the unpaid amount after a transfer', () => {
    const w = browser().window;
    try {
        w.eval("KVStore.data.customers=[{id:'D',name:'Khách',debt:90000}]");
        const inv = {
            code: 'TEST',
            customerId: 'D',
            customer: 'Khách',
            total: 100000,
            paid: 30000,
            items: [],
            payments: [{ method: 'transfer', amount: 30000 }]
        };
        const cfg = {
            showCustomer: true,
            showCustomerDebt: true,
            showQr: true,
            customBankAccount: '123'
        };
        const node = w.document.createElement('div');
        node.innerHTML = w.buildReceiptHTML(inv, cfg);
        assert.match(node.querySelector('#receipt-qr-img').src, /amount=70000&/);
        assert.equal(node.querySelector('#receipt-total-debt').textContent, '90.000 đ');
        assert.equal(node.querySelector('#receipt-cust-debt').textContent, '20.000 đ');
        node.innerHTML = w.buildReceiptHTML({ ...inv, cod: true }, cfg);
        assert.ok(node.querySelector('#receipt-row-debt').classList.contains('hidden'));
        assert.doesNotMatch(node.innerHTML, /api\.vietqr\.io/);
    } finally {
        w.close();
    }
});
test('Phase 2 UX/UI: Dashboard period selector, persistent starred records, POS draft cart recovery, and table Load More', () => {
    const dom = browser(),
        w = dom.window;
    try {
        // 1. Dashboard period selector updates period badges & chart bars dynamically
        const periodSel = w.document.getElementById('dash-period-select');
        assert.ok(periodSel);
        periodSel.value = '7days';
        w.renderDashboard();
        assert.equal(
            w.document.getElementById('dash-top-product-period-badge').textContent,
            '7 ngày qua'
        );
        assert.equal(w.document.querySelectorAll('#dashboard-bars-container > div').length, 7);

        // 2. Starred records persist across re-renders via localStorage
        w.eval(`
            KVStore.data.imports = [{ id: 'imp1', code: 'PN000999', branch: 'Kalo HCM', time: '20/10/2026 09:00', needPay: 100000, paid: 100000, items: [] }];
            renderImports();
        `);
        let starCell = w.document.querySelector('[data-star-key="imp:PN000999"]');
        assert.ok(starCell);
        assert.equal(starCell.classList.contains('text-yellow-400'), false);
        w.toggleStar(starCell, 'imp:PN000999');
        assert.equal(w.isRecordStarred('imp:PN000999'), true);
        w.renderImports();
        starCell = w.document.querySelector('[data-star-key="imp:PN000999"]');
        assert.equal(starCell.classList.contains('text-yellow-400'), true);

        // 3. POS draft cart saves to sessionStorage and restores with updated live stock
        const savedCode = w.eval(`
            const p = KVStore.data.products.find((x) => x.stock > 0);
            addPosCartItem(p);
            state.posTabs[0].note = 'Đơn giữ nháp';
            renderPosScreen();
            p.stock = 42;
            state.posTabs = [{ id: 1, name: 'Hóa đơn 1', cart: [], note: '' }];
            p.code;
        `);
        assert.equal(w.restorePosDraft(), true);
        assert.equal(w.eval('state.posTabs[0].cart.length'), 1);
        assert.equal(w.eval('state.posTabs[0].cart[0].code'), savedCode);
        assert.equal(w.eval('state.posTabs[0].cart[0].stock'), 42);
        assert.equal(w.eval('state.posTabs[0].note'), 'Đơn giữ nháp');

        // 4. Table batch rendering (Load More 50 rows) for Products and Customers
        w.eval(`
            KVStore.data.customers = Array.from({ length: 65 }, (_, i) => ({
                id: 'C' + i,
                code: 'KH' + String(i + 1).padStart(4, '0'),
                name: 'Khách ' + (i + 1),
                phone: '09000000' + String(i).padStart(2, '0'),
                address: 'HCM',
                totalSpent: 0,
                debt: 0
            }));
            renderCustomers();
        `);
        assert.equal(w.document.querySelectorAll('#customers-tbody tr').length, 50);
        assert.equal(
            w.document.getElementById('customers-total-count').textContent,
            'Hiển thị 50 / 65 khách hàng'
        );
        const moreCustBtn = w.document.getElementById('customers-load-more-btn');
        assert.equal(moreCustBtn.classList.contains('hidden'), false);
        w.loadMoreCustomers();
        assert.equal(w.document.querySelectorAll('#customers-tbody tr').length, 65);
        assert.equal(moreCustBtn.classList.contains('hidden'), true);
    } finally {
        w.close();
    }
});

test('Phase 3 UX/UI: Select All table checkboxes, selective CSV export, touch-friendly report chart tooltips, and mobile nav dropdown', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.setupTableCheckboxes();
        w.setupNavigation();

        // 1. Header checkbox toggles all visible row checkboxes & row highlight
        w.renderCustomers();
        const custTable = w.document.getElementById('customers-tbody').closest('table');
        const headerCb = custTable.querySelector('thead input.kv-checkbox');
        const rowCbs = [...custTable.querySelectorAll('tbody input.kv-checkbox')];
        assert.ok(headerCb && rowCbs.length >= 2);
        headerCb.checked = true;
        headerCb.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.equal(
            rowCbs.every((cb) => cb.checked),
            true
        );
        assert.equal(rowCbs[0].closest('tr').classList.contains('bg-[#FFF6EE]'), true);

        // Unchecking one row sets header checkbox to indeterminate
        rowCbs[0].checked = false;
        rowCbs[0].dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.equal(headerCb.checked, false);
        assert.equal(headerCb.indeterminate, true);

        // 2. Report bar charts render focusable bars with inline popover tooltips for touch/keyboard
        w.renderDualBarChart(
            'rep-main-chart-container',
            [{ label: '20/10', fullName: 'Ngày 20/10', val1: 500000, val2: 200000 }],
            'Doanh thu',
            'bg-[#FE9F43]',
            'Lợi nhuận',
            'bg-emerald-500'
        );
        const barCol = w.document.querySelector('#rep-main-chart-container [tabindex="0"]');
        assert.ok(barCol);
        assert.ok(barCol.textContent.includes('500.000 đ'));
        barCol.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        assert.equal(barCol.getAttribute('aria-pressed'), 'true');
        assert.match(
            w.document.getElementById('rep-main-chart-container-detail').textContent,
            /Ngày 20\/10.*500\.000 đ.*200\.000 đ/
        );

        // 3. Shared warehouse unshare uses custom askAction dialog instead of native confirm
        w.document.getElementById('edit-shared-id').value = 'SP_SHARED_1';
        const unsharePromise = w.confirmUnshareProduct();
        assert.equal(
            w.document.getElementById('action-dialog').classList.contains('hidden'),
            false
        );
        w.document.getElementById('action-dialog-cancel').click();
        await unsharePromise;

        // 4. Header notification popover opens via toggle and closes when switching view
        const notifBtn = w.document.getElementById('header-notification-btn');
        const notifMenu = w.document.getElementById('header-notification-menu');
        assert.ok(notifBtn && notifMenu);
        w.toggleHeaderNotifications();
        assert.equal(notifMenu.classList.contains('hidden'), false);
        assert.equal(notifBtn.getAttribute('aria-expanded'), 'true');
        w.switchView('reports');
        assert.equal(notifMenu.classList.contains('hidden'), true);
        assert.equal(notifBtn.getAttribute('aria-expanded'), 'false');
    } finally {
        w.close();
    }
});

test('Phase 4 UX/UI: Search clear buttons & Escape shortcut, starred document filters, and filter-aware CSV export', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.setupSearchInputs();

        // 1. Search inputs get an accessible clear button (×) and clear on Escape key
        const custSearch = w.document.getElementById('customer-search-input');
        const clearBtn = custSearch.parentElement.querySelector(
            '[data-clear-for="customer-search-input"]'
        );
        assert.ok(clearBtn);
        assert.equal(clearBtn.classList.contains('hidden'), true);

        custSearch.value = 'Nguyễn';
        custSearch.dispatchEvent(new w.Event('input', { bubbles: true }));
        assert.equal(clearBtn.classList.contains('hidden'), false);

        custSearch.dispatchEvent(
            new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
        assert.equal(custSearch.value, '');
        assert.equal(clearBtn.classList.contains('hidden'), true);

        // 2. Starred filter on Imports and Invoices shows only starred records
        w.eval(`
            KVStore.data.imports = [
                { id: 'i1', code: 'PN_STAR_1', branch: 'Kalo HCM', time: '20/10/2026 09:00', needPay: 50000, paid: 50000, items: [] },
                { id: 'i2', code: 'PN_NORM_2', branch: 'Kalo HCM', time: '20/10/2026 10:00', needPay: 80000, paid: 80000, items: [] }
            ];
            renderImports();
        `);
        const starTd = w.document.querySelector('[data-star-key="imp:PN_STAR_1"]');
        w.toggleStar(starTd, 'imp:PN_STAR_1');
        const impStatusSel = w.document.getElementById('import-status-filter');
        impStatusSel.value = 'starred';
        w.renderImports();
        const impRows = w.document.querySelectorAll('#import-tbody tr');
        assert.equal(impRows.length, 1);
        assert.ok(impRows[0].textContent.includes('PN_STAR_1'));

        // Starred filter on Invoices
        w.eval(`
            KVStore.data.invoices = [
                { id: 'inv_s1', code: 'HD_STAR_1', branch: 'Kalo HCM', time: '20/10/2026 11:00', customer: 'Khách A', total: 120000, paid: 120000, items: [] },
                { id: 'inv_s2', code: 'HD_NORM_2', branch: 'Kalo HCM', time: '20/10/2026 12:00', customer: 'Khách B', total: 150000, paid: 150000, items: [] }
            ];
        `);
        w.toggleStar(w.document.createElement('td'), 'inv:HD_STAR_1');
        await w.setInvoiceStatusFilter('starred');
        const invRows = w.document.querySelectorAll('#invoice-tbody tr');
        assert.equal(invRows.length, 1);
        assert.ok(invRows[0].textContent.includes('HD_STAR_1'));
        const invoiceFilters = w.document.getElementById('invoice-active-filters');
        assert.match(invoiceFilters.textContent, /Đã gắn sao/);
        assert.deepEqual(
            Array.from(w.getInvoiceExportRows(), (row) => row.code),
            ['HD_STAR_1']
        );
        w.setupTableCheckboxes();
        const invoiceCheckbox = invRows[0].querySelector('input.kv-checkbox');
        invoiceCheckbox.checked = true;
        invoiceCheckbox.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.equal(
            w.document.getElementById('invoice-export-btn').textContent,
            'Xuất 1 đơn đã chọn'
        );
        w.eval(
            'KVStore.request = async () => ({ page: 1, pages: 1, pageSize: 50, total: 0, rows: [], revision: 1 });'
        );
        await w.clearInvoiceFilters();
        assert.equal(invoiceFilters.classList.contains('hidden'), true);
        assert.equal(w.getInvoiceExportRows().length, 0);
    } finally {
        w.close();
    }
});

test('Phase 5 UX/UI: Column sorting on Suppliers/Imports/Cashbook, Bulk Selection badge & clear, and POS dropdown keyboard navigation', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.setupTableCheckboxes();

        // 1. Column sorting on Suppliers (by debt asc/desc)
        w.eval(`
            KVStore.data.suppliers = [
                { id: 's1', code: 'NCC01', name: 'Nhà cung cấp A', phone: '0901', debt: 500000, totalBought: 1000000 },
                { id: 's2', code: 'NCC02', name: 'Nhà cung cấp B', phone: '0902', debt: 100000, totalBought: 2000000 }
            ];
        `);
        w.sortSuppliersBy('debt');
        let supRows = w.document.querySelectorAll('#suppliers-tbody tr');
        assert.ok(supRows[0].textContent.includes('NCC02'));
        assert.equal(w.document.getElementById('sort-sup-debt').textContent, '↑');
        w.sortSuppliersBy('debt');
        supRows = w.document.querySelectorAll('#suppliers-tbody tr');
        assert.ok(supRows[0].textContent.includes('NCC01'));
        assert.equal(w.document.getElementById('sort-sup-debt').textContent, '↓');

        // 2. Bulk selection badge appears when rows are checked and clears on "Bỏ chọn"
        const supTable = w.document.getElementById('suppliers-tbody').closest('table');
        const headerCb = supTable.querySelector('thead input.kv-checkbox');
        headerCb.checked = true;
        headerCb.dispatchEvent(new w.Event('change', { bubbles: true }));
        const bulkBadge = supTable.closest('.glass-panel').querySelector('[data-bulk-badge]');
        assert.ok(bulkBadge && !bulkBadge.classList.contains('hidden'));
        assert.ok(bulkBadge.textContent.includes('Đã chọn 2 dòng'));
        bulkBadge.querySelector('[data-bulk-clear]').click();
        assert.equal(bulkBadge.classList.contains('hidden'), true);
        assert.equal(headerCb.checked, false);

        // 3. POS Customer Dropdown keyboard navigation (ArrowDown + Enter selects customer)
        w.searchPosCustomers('');
        w.handlePosCustomerKeydown({ key: 'ArrowDown', preventDefault() {} });
        const highlightedCust = w.document.querySelector(
            '#pos-customer-dropdown [data-pos-cust-item].bg-blue-50'
        );
        assert.ok(highlightedCust);
        w.handlePosCustomerKeydown({ key: 'Enter', preventDefault() {} });
        assert.ok(w.eval('state.posTabs[state.activePosTab].customer !== null'));
    } finally {
        w.close();
    }
});

test('Phase 6 UX/UI: Stocktake/Transfer column sorting, Import load more, and bulk selection reset on re-render', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.setupTableCheckboxes();

        // 1. Stocktake column sorting toggles direction and re-renders rows
        w.eval(`
            KVStore.data.stocktakes = [
                { id: 'st1', code: 'KK01', branch: 'Kalo HCM', time: '20/10/2026', cashier: 'A', totalActual: 100, totalVariance: 5, status: 'balanced' },
                { id: 'st2', code: 'KK02', branch: 'Kalo HCM', time: '21/10/2026', cashier: 'B', totalActual: 300, totalVariance: -2, status: 'draft' }
            ];
        `);
        w.sortStocktakesBy('totalActual');
        let rows = w.document.querySelectorAll('#stocktakes-tbody tr');
        assert.ok(rows[0].textContent.includes('KK01'));
        assert.equal(w.document.getElementById('sort-st-totalActual').textContent, '↑');
        w.sortStocktakesBy('totalActual');
        rows = w.document.querySelectorAll('#stocktakes-tbody tr');
        assert.ok(rows[0].textContent.includes('KK02'));
        assert.equal(w.document.getElementById('sort-st-totalActual').textContent, '↓');

        // 2. Transfer column sorting by totalValue
        w.eval(`
            KVStore.data.transfers = [
                { id: 'tf1', code: 'CH01', fromBranch: 'Kalo HCM', toBranch: 'Kalo Hà Nội', cashier: 'A', totalQty: 2, totalValue: 900000, status: 'shipping' },
                { id: 'tf2', code: 'CH02', fromBranch: 'Kalo HCM', toBranch: 'Kalo Hà Nội', cashier: 'B', totalQty: 5, totalValue: 100000, status: 'completed' }
            ];
        `);
        w.sortTransfersBy('totalValue');
        rows = w.document.querySelectorAll('#transfers-tbody tr');
        assert.ok(rows[0].textContent.includes('CH02'));
        assert.equal(w.document.getElementById('sort-tf-totalValue').textContent, '↑');

        // 3. Imports load-more paginates 60 records as 50 + 10
        w.eval(`
            KVStore.data.imports = Array.from({ length: 60 }, (_, i) => ({
                id: 'imp' + i,
                code: 'PN' + String(i + 1).padStart(4, '0'),
                branch: 'Kalo HCM',
                time: '20/10/2026 09:00',
                needPay: 100000,
                paid: 100000,
                items: []
            }));
            renderImports();
        `);
        assert.equal(w.document.querySelectorAll('#import-tbody tr').length, 50);
        assert.equal(
            w.document.getElementById('imports-total-count').textContent,
            'Hiển thị 50 / 60 phiếu nhập'
        );
        const moreImpBtn = w.document.getElementById('imports-load-more-btn');
        assert.equal(moreImpBtn.classList.contains('hidden'), false);
        w.loadMoreImports();
        assert.equal(w.document.querySelectorAll('#import-tbody tr').length, 60);
        assert.equal(moreImpBtn.classList.contains('hidden'), true);

        // 4. Bulk selection badge resets when the table is re-rendered by a new search
        const impTable = w.document.getElementById('import-tbody').closest('table');
        const headerCb = impTable.querySelector('thead input.kv-checkbox');
        headerCb.checked = true;
        headerCb.dispatchEvent(new w.Event('change', { bubbles: true }));
        const badge = impTable.closest('.glass-panel').querySelector('[data-bulk-badge]');
        assert.equal(badge.classList.contains('hidden'), false);
        w.document.getElementById('import-search-input').value = 'PN0001';
        w.renderImports();
        assert.equal(headerCb.checked, false);
        assert.equal(badge.classList.contains('hidden'), true);
    } finally {
        w.close();
    }
});

test('View transitions render before reveal, avoid display flips, restore scroll and honour reduced motion', () => {
    const dom = browser(),
        w = dom.window;
    try {
        // 1. Rendering happens while the target view is still hidden (no empty-frame flash)
        w.eval(`
            window.hiddenAtRender = null;
            renderReports = () => {
                window.hiddenAtRender = document
                    .getElementById('view-reports')
                    .classList.contains('hidden');
            };
            switchView('reports');
        `);
        assert.equal(w.hiddenAtRender, true, 'view must still be hidden while rendering');
        assert.equal(
            w.document.getElementById('view-reports').classList.contains('hidden'),
            false,
            'view is revealed after rendering'
        );

        // 2. No inline display overrides are written (class-based toggling only)
        assert.equal(w.document.getElementById('management-layout').style.display, '');
        assert.equal(w.document.getElementById('pos-layout').style.display, '');

        // 3. Reveal calls the enter-animation helper exactly once per switch
        w.eval(`
            window.enterCalls = [];
            window.realPlayViewEnter = playViewEnter;
            playViewEnter = (el, cls) => window.enterCalls.push((el && el.id) + '|' + cls);
            switchView('products');
        `);
        assert.deepEqual(Array.from(w.enterCalls), ['view-products|view-entering']);

        // 4. Scroll position of the previous view is remembered and restored
        w.eval(`
            const prev = document.getElementById('view-products');
            prev.scrollTop = 240;
            switchView('dashboard');
        `);
        // Vị trí được lưu cho chính view và mọi khung cuộn con (phần tử đầu là view).
        assert.equal(w.eval('viewScrollPositions.get("view-products")[0].top'), 240);
        w.eval(`
            const back = document.getElementById('view-products');
            back.scrollTop = 0;
            switchView('products');
        `);
        assert.equal(w.document.getElementById('view-products').scrollTop, 240);

        // 5. POS switch uses the layout fade helper and keeps class-based visibility
        w.eval(`
            window.enterCalls.length = 0;
            switchView('pos');
        `);
        assert.deepEqual(Array.from(w.enterCalls), ['pos-layout|layout-entering']);
        assert.equal(
            w.document.getElementById('management-layout').classList.contains('hidden'),
            true
        );
        assert.equal(w.document.getElementById('pos-layout').classList.contains('hidden'), false);

        // 6. Reduced-motion users get no animation class (use the original helper)
        const originalMatchMedia = w.matchMedia;
        w.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
        w.eval(`
            const el = document.getElementById('pos-layout');
            el.classList.add('layout-entering');
            window.realPlayViewEnter(el, 'layout-entering');
        `);
        assert.equal(
            w.document.getElementById('pos-layout').classList.contains('layout-entering'),
            false
        );
        w.matchMedia = originalMatchMedia;
    } finally {
        w.close();
    }
});

test('Import detail modal and import list display product image thumbnails and photo badges', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            KVStore.data.imports = [
                {
                    id: 'imp_photo_1',
                    code: 'PN_PHOTO_01',
                    branch: 'Kalo HCM',
                    time: '30/10/2026 10:00',
                    nccName: 'Synnex FPT',
                    needPay: 50000000,
                    paid: 50000000,
                    paymentMethod: 'transfer',
                    items: [
                        {
                            code: 'SP_IMG_01',
                            name: 'iPhone 15 Pro Max',
                            qty: 1,
                            price: 30000000,
                            images: ['/uploads/img_iphone15pm.jpg']
                        },
                        {
                            code: 'SP_IMG_02',
                            name: 'Củ sạc Anker GaN',
                            qty: 2,
                            price: 10000000,
                            images: ['/uploads/img_anker_charger.jpg']
                        }
                    ]
                }
            ];
            renderImports();
        `);

        // 1. Import list table displays the photo indicator badge
        const importRow = w.document.querySelector('#import-tbody tr');
        assert.ok(importRow);
        assert.ok(importRow.textContent.includes('Ảnh'));
        assert.ok(importRow.querySelector('span[title="Phiếu nhập có ảnh sản phẩm"]'));

        // 2. Inline import detail renders thumbnail images for items with photos
        w.toggleImportRowDetail('PN_PHOTO_01');
        const detailRow = w.document.querySelector(
            '#import-tbody tr.expand-detail-row[data-detail-key="PN_PHOTO_01"]'
        );
        assert.ok(detailRow);
        const thumbs = detailRow.querySelectorAll('img');
        assert.equal(thumbs.length, 2);
        assert.equal(thumbs[0].getAttribute('src'), '/uploads/img_iphone15pm.jpg');
        assert.equal(thumbs[1].getAttribute('src'), '/uploads/img_anker_charger.jpg');
    } finally {
        w.close();
    }
});

test('IMEI-level photos render in private warehouse lists and POS selector', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            KVStore.data.products = [
                {
                    id: 'P_USED',
                    code: 'P_USED',
                    name: 'iPhone 13 cũ',
                    branch: 'Kalo HCM',
                    status: 'active',
                    stock: 2,
                    hasImei: true,
                    imeis: ['IMEI-A', 'IMEI-B'],
                    images: ['/uploads/product.jpg'],
                    condition: 'like_new',
                    imeiDetails: {
                        'IMEI-A': {
                            images: ['/uploads/imei-a-1.jpg', '/uploads/imei-a-2.jpg'],
                            condition: 'like_new',
                            conditionDetail: 'Pin 99%, sạc 25 lần'
                        },
                        'IMEI-B': { images: [], condition: 'good', conditionDetail: 'Trầy nhẹ góc' }
                    }
                }
            ];
        `);

        // 1. Modal danh sách IMEI: mỗi máy có thumbnail + badge ảnh chung khi thiếu ảnh riêng.
        w.viewProductImeis('P_USED');
        const list = w.document.getElementById('prod-imeis-list');
        const cards = list.querySelectorAll('tbody tr');
        assert.equal(cards.length, 2);
        // Máy A dùng ảnh riêng.
        assert.equal(cards[0].querySelector('img').getAttribute('src'), '/uploads/imei-a-1.jpg');
        assert.ok(cards[0].textContent.includes('Pin 99%, sạc 25 lần'));
        // Máy B không có ảnh riêng → rơi về ảnh sản phẩm và có nhãn "Ảnh chung".
        assert.equal(cards[1].querySelector('img').getAttribute('src'), '/uploads/product.jpg');
        assert.ok(cards[1].textContent.includes('Ảnh chung'));
        assert.match(
            w.document.getElementById('prod-imeis-count-text').textContent,
            /1\/2 máy có ảnh riêng/
        );

        // 2. POS IMEI selector cũng hiển thị thumbnail theo từng máy.
        w.eval(`
            state.posTabs[0].cart = [{ code: 'P_USED', name: 'iPhone 13 cũ', price: 5000000, qty: 1, stock: 2 }];
            openPosImeiSelector('P_USED');
        `);
        const posRows = w.document.querySelectorAll('#pos-imei-list-container label');
        assert.equal(posRows.length, 2);
        assert.equal(posRows[0].querySelector('img').getAttribute('src'), '/uploads/imei-a-1.jpg');
        assert.ok(posRows[0].textContent.includes('Pin 99%, sạc 25 lần'));
    } finally {
        w.close();
    }
});

test('shared warehouse viewer shows per-IMEI photo sets for own and partner items', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            KVStore.data.shared_products = [
                {
                    id: 'SP_SHARED',
                    code: 'P_USED',
                    name: 'iPhone 13 cũ',
                    ownerName: 'Kalo Sport',
                    status: 'active',
                    imeis: ['IMEI-A', 'IMEI-B'],
                    images: ['/uploads/product.jpg'],
                    imeiDetails: {
                        'IMEI-A': { images: ['/uploads/imei-a-1.jpg'], condition: 'like_new', conditionDetail: 'Pin 99%' },
                        'IMEI-B': { images: [], condition: 'good' }
                    }
                }
            ];
            partnerCatalog.items = [
                {
                    id: 'PARTNER_ITEM',
                    code: 'P_PARTNER',
                    name: 'Máy đối tác',
                    partnerName: 'TechMotion',
                    status: 'active',
                    imeis: ['P-IMEI-1'],
                    images: [],
                    imeiDetails: {
                        // Ảnh đối tác đi qua proxy nội bộ.
                        'P-IMEI-1': { images: ['/hub-media/${'a'.repeat(32)}'], condition: 'fair', conditionDetail: 'Móp nhẹ' }
                    }
                }
            ];
        `);

        // 1. Hàng của tôi: mở modal xem máy, đổi IMEI thì đổi bộ ảnh.
        w.openSharedImeiViewer('SP_SHARED');
        const modal = w.document.getElementById('shared-imei-viewer-modal');
        assert.equal(modal.classList.contains('hidden'), false);
        assert.equal(
            w.document.getElementById('shared-imei-main-image').getAttribute('src'),
            '/uploads/imei-a-1.jpg'
        );
        const pills = w.document.querySelectorAll('#shared-imei-viewer-pills [data-shared-imei]');
        assert.equal(pills.length, 2);
        // Máy B chưa có ảnh riêng → fallback ảnh sản phẩm + cảnh báo.
        pills[1].click();
        assert.equal(
            w.document.getElementById('shared-imei-main-image').getAttribute('src'),
            '/uploads/product.jpg'
        );
        assert.equal(
            w.document.getElementById('shared-imei-fallback-note').classList.contains('hidden'),
            false
        );
        w.closeSharedImeiViewer();

        // 2. Hàng đối tác: ảnh proxy /hub-media/<id> phải được giữ lại (không bị lọc).
        w.openSharedImeiViewer('PARTNER_ITEM');
        const mainSrc = w.document.getElementById('shared-imei-main-image').getAttribute('src');
        assert.match(mainSrc, /^\/hub-media\/[a-f0-9]{32}$/);
        assert.equal(
            w.document.getElementById('shared-imei-condition-detail').textContent,
            'Móp nhẹ'
        );
    } finally {
        w.close();
    }
});
test('public catalog builder supports product/IMEI selection, inline error states, draft preview, and form reset', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        // 1. Mở modal khi đang ở chi nhánh hợp lệ
        w.eval('getCurrentBranch = () => "Chi nhánh trung tâm";');
        w.openPublicCatalogModal();
        assert.equal(
            doc.getElementById('public-catalog-modal').classList.contains('hidden'),
            false
        );
        assert.equal(doc.getElementById('catalog-contact-name').value, 'Trần Văn Nhất');

        // 2. Kiểm tra validation lỗi inline khi bấm tạo mà chưa nhập tiêu đề
        w.submitCreatePublicCatalog();
        const titleErr = doc.getElementById('catalog-title-error');
        assert.equal(titleErr.classList.contains('hidden'), false);
        assert.ok(titleErr.textContent.includes('tiêu đề'));

        // 3. Nhập tiêu đề -> lỗi inline tự biến mất
        doc.getElementById('catalog-title-input').value = 'Đồng hồ cao cấp';
        w.clearCatalogFormErrors();
        assert.equal(titleErr.classList.contains('hidden'), true);

        // 4. Bấm tạo khi chưa chọn sản phẩm -> lỗi inline danh sách sản phẩm xuất hiện
        w.submitCreatePublicCatalog();
        const itemsErr = doc.getElementById('catalog-items-error');
        assert.equal(itemsErr.classList.contains('hidden'), false);

        // 5. Chọn sản phẩm và xem bộ đếm /50
        const firstProd = w.eval('KVStore.data.products[0]');
        w.addProductOrImeisToCatalogSelection(firstProd);
        assert.ok(doc.getElementById('catalog-selected-count').textContent.includes('/50'));

        // 6. Mở xem trước (Draft Preview)
        w.openCatalogDraftPreview();
        const previewModal = doc.getElementById('catalog-draft-preview-modal');
        assert.equal(previewModal.classList.contains('hidden'), false);
        assert.ok(
            doc.getElementById('catalog-draft-preview-body').textContent.includes('Đồng hồ cao cấp')
        );
        w.closeCatalogDraftPreview();
        assert.equal(previewModal.classList.contains('hidden'), true);

        // 7. Reset form có xác nhận khi đang có bản nháp
        const resetPromise = w.resetCreateCatalogForm();
        const dialog = doc.getElementById('action-dialog');
        assert.equal(dialog.classList.contains('hidden'), false);
        doc.getElementById('action-dialog-form').dispatchEvent(new w.Event('submit'));
        const confirmedReset = await resetPromise;
        assert.ok(confirmedReset, 'xác nhận xóa bản nháp');
        assert.equal(doc.getElementById('catalog-title-input').value, '');
        assert.equal(doc.getElementById('catalog-selected-count').textContent, '0/50');
        assert.equal(doc.getElementById('catalog-items-error').classList.contains('hidden'), true);
    } finally {
        w.close();
    }
});

test('catalog selection keeps sale-edited price when adding remaining IMEIs', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            getCurrentBranch = () => 'Chi nhánh trung tâm';
            KVStore.data.products = [{
                id: 'P_PRICE', code: 'SP_PRICE', name: 'Sản phẩm giữ giá',
                price: 1000000, stock: 3, branch: 'Chi nhánh trung tâm', status: 'active',
                hasImei: 1, imeis: ['I1', 'I2', 'I3'],
                imeiDetails: {
                    I1: { images: [], conditionDetail: '' },
                    I2: { images: [], conditionDetail: '' },
                    I3: { images: [], conditionDetail: '' }
                }
            }];
            selectedCatalogItems.clear();
        `);
        w.openPublicCatalogModal();
        assert.equal(
            w.document.getElementById('catalog-draft-branch-label').textContent,
            'Chi nhánh: Chi nhánh trung tâm'
        );
        w.toggleCatalogImeiSelection('SP_PRICE', 'I1');
        w.updateSelectedCatalogItemPrice('SP_PRICE|I1', '900000');
        assert.equal(w.eval("selectedCatalogItems.get('SP_PRICE|I1').displayPrice"), 900000);

        // Chọn nốt các IMEI còn lại: giá đã chỉnh của I1 phải được giữ nguyên.
        w.toggleCatalogProductSelection('SP_PRICE');
        assert.equal(w.eval('selectedCatalogItems.size'), 3);
        assert.equal(w.eval("selectedCatalogItems.get('SP_PRICE|I1').displayPrice"), 900000);
        assert.equal(w.eval("selectedCatalogItems.get('SP_PRICE|I2').displayPrice"), 1000000);
    } finally {
        w.innerWidth = 1280;
        w.close();
    }
});

test('API key form keeps filtered selections and distinguishes fixed grants from all future branches', async () => {
    const dom = browser(),
        w = dom.window,
        doc = w.document;
    try {
        const byId = (id) => doc.getElementById(id);
        w.eval(`window.issued=[];
            KVStore.request=async (url, opts)=>{
                if(opts?.method==='POST'){
                    window.issued.push(JSON.parse(opts.body));
                    return {token:{token:'test-only'}};
                }
                return {tokens:[{id:'one',name:'Fixed',status:'active',branches:KVStore.data.branches},
                    {id:'two',name:'All',status:'active',allBranches:true}]};
            }`);
        w.openApiTokensModal();
        w.toggleCreateTokenForm();
        const boxes = [...doc.querySelectorAll('#key-branches input')];
        assert.equal(boxes.length, 2);
        byId('new-token-name').value = 'Fixed';
        byId('key-select-current').click();
        assert.equal(byId('key-all').checked, false);
        assert.ok(boxes.every((b) => b.checked));
        byId('key-clear').click();
        assert.ok(boxes.every((b) => !b.checked));
        boxes[0].click();
        byId('key-search').value = 'ha noi';
        byId('key-search').dispatchEvent(new w.Event('input'));
        assert.ok(boxes[0].parentElement.hidden);
        assert.equal(boxes[1].parentElement.hidden, false);
        boxes[1].click();
        assert.match(byId('key-count').textContent, /2\/2/);
        await w.submitCreateApiToken();
        assert.deepEqual(Array.from(w.issued[0].branchIds), ['CN01', 'CN02']);
        assert.equal(w.issued[0].allBranches, undefined);
        assert.match(byId('api-tokens-tbody').querySelector('summary').textContent, /2 chi nhánh/);
        assert.match(byId('api-tokens-tbody').textContent, /Tất cả chi nhánh/);
        w.toggleCreateTokenForm();
        assert.equal(doc.querySelectorAll('#key-branches input:checked').length, 0);
        byId('new-token-name').value = 'All';
        byId('key-select-current').click();
        byId('key-all').click();
        assert.ok(byId('key-picked').hidden);
        await w.submitCreateApiToken();
        assert.equal(w.issued[1].allBranches, true);
        assert.equal(w.issued[1].branchIds, undefined);
        w.toggleCreateTokenForm();
        assert.equal(byId('key-all').checked, false);
    } finally {
        w.close();
    }
});

test('API tokens management modal opens from settings, validates form, renders tokens list and clipboard actions', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            KVStore.request = async (url, opts) => {
                if (url === '/api/tokens' && opts?.method === 'POST') {
                    return {
                        success: true,
                        token: {
                            id: 'TOK-123',
                            name: 'CRM Chat Lead',
                            token: 'nk_live_testsecret1234567890',
                            maskedToken: 'nk_live_test...7890',
                            branch: 'ALL',
                            status: 'active',
                            expiresAt: null
                        }
                    };
                }
                if (url === '/api/tokens') {
                    return {
                        success: true,
                        tokens: [
                            {
                                id: 'TOK-123',
                                name: 'CRM Chat Lead',
                                maskedToken: 'nk_live_test...7890',
                                branch: 'ALL',
                                status: 'active',
                                expiresAt: null,
                                lastUsedAt: null,
                                createdByName: 'Admin'
                            }
                        ]
                    };
                }
                return { success: true };
            };
        `);

        // 1. Mở modal API Tokens
        w.openApiTokensModal();
        const modal = doc.getElementById('api-tokens-modal');
        assert.equal(modal.classList.contains('hidden'), false);

        // 2. Mở form tạo token mới
        w.toggleCreateTokenForm(true);
        assert.equal(
            doc.getElementById('create-token-form-card').classList.contains('hidden'),
            false
        );

        // 3. Validation khi bỏ trống tên token
        await w.submitCreateApiToken();

        // 4. Tạo token thành công
        doc.getElementById('new-token-name').value = 'CRM Chat Lead';
        await w.submitCreateApiToken();
        assert.match(doc.getElementById('new-token-error').textContent, /ít nhất một chi nhánh/);
        doc.querySelector('#key-branches input').click();
        await w.submitCreateApiToken();
        assert.equal(doc.getElementById('new-token-banner').classList.contains('hidden'), false);
        assert.equal(
            doc.getElementById('new-token-raw-value').value,
            'nk_live_testsecret1234567890'
        );

        // 5. Bảng danh sách token hiển thị đúng
        const tbody = doc.getElementById('api-tokens-tbody');
        assert.ok(tbody.textContent.includes('CRM Chat Lead'));
        assert.ok(tbody.textContent.includes('nk_live_test...7890'));

        // 6. Đóng modal
        w.closeApiTokensModal();
        assert.equal(modal.classList.contains('hidden'), true);
    } finally {
        w.close();
    }
});

test('webapp enables mouse text selection on body and content while keeping buttons unselectable', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const html = fs.readFileSync('index.html', 'utf8');
        // Ensure body does not disable user-select globally
        assert.doesNotMatch(
            html,
            /body\s*\{[^}]*user-select:\s*none/i,
            'body must not have user-select: none'
        );
        assert.match(
            html,
            /user-select:\s*text/i,
            'index.html should explicitly allow text selection'
        );
        assert.match(html, /::selection/i, 'index.html should have selection highlight styling');
    } finally {
        w.close();
    }
});

test('Deplao 1-way inbound API Key connection UI: removes outbound Deplao actions from NKiot and provides Base URL + API Key management', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        // 1. Outbound Deplao modal & actions must not exist in NKiot
        assert.equal(doc.getElementById('deplao-modal'), null);
        assert.equal(typeof w.openDeplao, 'undefined');

        w.eval(`
            KVStore.data.branches = [{ name: 'Chi nhánh A' }];
            KVStore.data.settings.branch = 'Chi nhánh A';
            KVStore.data.products = [{
                id: 'P1', code: 'DH1', name: 'Đồng hồ A', price: 1000000, stock: 2,
                branch: 'Chi nhánh A', status: 'active', hasImei: 1, imeis: ['SN1']
            }];
            renderProducts();
        `);
        assert.equal(
            doc.body.textContent.includes('Gửi ảnh Deplao'),
            false,
            'Product table must not render outbound Gửi ảnh Deplao button'
        );
        assert.equal(
            doc.querySelector('#view-products [onclick*="openApiTokensModal"]'),
            null,
            'Deplao API Key button must not appear in Products toolbar'
        );
        const settingsPage = doc.querySelector('#app-main-content > main#view-settings');
        assert.ok(
            settingsPage.querySelector('[onclick*="openApiTokensModal"]'),
            'Deplao API Key button must appear on the settings page'
        );
        assert.equal(
            settingsPage.querySelector('[onclick*="openPublicCatalogModal"]'),
            null,
            'Catalog builder button must not appear on the settings page'
        );

        // 2. Inbound API Key connection modal populates Base URL and branch options for Deplao
        w.eval(`
            KVStore.request = async (url) => {
                if (url === '/api/tokens') return { tokens: [] };
                return {};
            };
            openApiTokensModal();
        `);
        const modal = doc.getElementById('api-tokens-modal');
        assert.equal(modal.classList.contains('hidden'), false);
        const baseUrlInput = doc.getElementById('api-connection-base-url');
        assert.ok(baseUrlInput, 'api-connection-base-url input must exist');
        assert.equal(baseUrlInput.value, 'http://localhost');
        assert.match(modal.textContent, /Kết nối 1 chiều/i);
    } finally {
        w.close();
    }
});

test('UX/UI comprehensive fixes: DOM elements, tablet navigation, stocktake focus, return IMEI pills, and styling polish', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;

        // 1. Staff search input is parsed correctly and present in DOM
        const staffInput = doc.getElementById('staff-search-input');
        assert.ok(staffInput, 'staff-search-input must exist in DOM');
        assert.equal(staffInput.tagName, 'INPUT');
        assert.equal(staffInput.getAttribute('placeholder'), 'Tìm tên, tài khoản...');

        // 2. Notification badge is hidden by default (no false 1 badge)
        const notifBadge = doc.getElementById('header-notification-badge');
        assert.ok(notifBadge, 'header-notification-badge must exist');
        assert.ok(
            notifBadge.classList.contains('hidden'),
            'notification badge should be hidden by default'
        );

        // 3. Mobile/Tablet nav: single hamburger drawer replaces redundant "Khác" dropdown
        assert.equal(doc.getElementById('nav-more-dropdown-wrapper'), null);
        const mobileBtn = doc.getElementById('mobile-sidebar-btn');
        assert.ok(mobileBtn && mobileBtn.classList.contains('lg:hidden'));
        const sidebar = doc.getElementById('app-sidebar');
        assert.ok(sidebar.textContent.includes('Sổ quỹ'), 'sidebar must contain Sổ quỹ');
        assert.ok(sidebar.textContent.includes('Báo cáo'), 'sidebar must contain Báo cáo');

        // 4. Dashboard chart dynamic Y-axis elements
        const yMax = doc.getElementById('dashboard-chart-y-max');
        const yMid = doc.getElementById('dashboard-chart-y-mid');
        const yMin = doc.getElementById('dashboard-chart-y-min');
        assert.ok(yMax && yMid && yMin, 'Dashboard Y-axis labels must exist');

        // 5. Stocktake: in-place row update without re-rendering tbody and visible delete button
        w.eval(`
            activeStocktakeItems = [
                { code: 'SP01', name: 'Sản phẩm 1', unit: 'Chiếc', systemStock: 10, actualStock: 10, variance: 0, reason: '' }
            ];
            renderStocktakeRows();
        `);
        const tbody = doc.getElementById('stocktake-items-tbody');
        const trBefore = tbody.querySelector('tr[data-code="SP01"]');
        assert.ok(trBefore, 'Stocktake row must have data-code');
        const delBtn = trBefore.querySelector('button[title="Xóa hàng"]');
        assert.ok(
            delBtn && delBtn.textContent.trim() === '✕',
            'Delete button must have visible ✕ content'
        );

        // Trigger onStocktakeActualChange
        w.eval(`onStocktakeActualChange('SP01', 15)`);
        const trAfter = tbody.querySelector('tr[data-code="SP01"]');
        assert.strictEqual(
            trBefore,
            trAfter,
            'Row DOM element must be preserved in-place without table re-render'
        );
        assert.equal(doc.getElementById('stocktake-sum-variance').textContent, '+5');
        assert.equal(trAfter.querySelector('.stocktake-diff-cell').textContent, '+5');

        // 6. Return modal IMEI pills
        w.eval(`
            KVStore.data = KVStore.data || {};
            KVStore.data.invoices = [{
                id: 'INV-01',
                code: 'HD01',
                customer: 'Khách VIP',
                phone: '0901234567',
                time: '12:00',
                items: [{ code: 'P_IMEI', name: 'iPhone 15', qty: 2, price: 20000000, hasImei: true, imeis: ['IMEI_A', 'IMEI_B'] }]
            }];
            openReturnModal('HD01');
        `);
        const pillContainer = doc.getElementById('ret-imeis-pills-0');
        assert.ok(pillContainer, 'Return modal IMEI pill container must exist');
        const pills = pillContainer.querySelectorAll('button[data-serial]');
        assert.equal(pills.length, 2);
        assert.ok(pills[0].textContent.includes('IMEI_A'));
        assert.ok(pills[1].textContent.includes('IMEI_B'));

        // Click pill to toggle
        pills[0].click();
        const select = doc.getElementById('ret-imeis-0');
        assert.equal(select.selectedOptions.length, 1);
        assert.equal(select.selectedOptions[0].value, 'IMEI_B');

        // Missing amounts must not be interpreted as a zero-value sale.
        const refundBtn = doc.getElementById('ret-submit-btn');
        assert.ok(refundBtn.disabled);
        assert.match(doc.getElementById('ret-total-refund').textContent, /đối soát/);
        w.eval(`
            KVStore.data.invoices.push({...KVStore.data.invoices[0], id:'INV-02', code:'HD02', total:0, paid:0});
            openReturnModal('HD02');
        `);
        assert.equal(refundBtn.disabled, false);
        assert.match(doc.getElementById('ret-total-refund').textContent, /^0 đ hoàn tiền/);

        // 7. Login screen brand logo is dual-shape DreamsPOS SVG
        const loginScreen = doc.getElementById('login-screen');
        assert.ok(loginScreen.querySelector('svg circle[fill="#FE9F43"]'));
        assert.ok(loginScreen.querySelector('svg path[fill="#092C4C"]'));

        // 8. Public catalog pagination buttons have glass styling
        const catPrev = doc.getElementById('catalog-page-prev');
        const catNext = doc.getElementById('catalog-page-next');
        assert.ok(catPrev.classList.contains('glass-btn-secondary'));
        assert.ok(catNext.classList.contains('glass-btn-secondary'));
    } finally {
        w.close();
    }
});

test('Inline expandable rows (Accordion) for slips: Invoices, Imports, Stocktakes, and Transfers expand downward without popups', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;

        // 1. INVOICE ROW EXPANSION
        w.eval(`
            KVStore.data.invoices = [{
                id: 'INV_001',
                code: 'HD000100',
                customer: 'Nguyễn Văn Nam',
                phone: '0988776655',
                time: '09/11/2026 10:00',
                cashier: 'Nhất Trần',
                branch: 'Kalo HCM',
                total: 15000000,
                paid: 15000000,
                status: 'completed',
                items: [{ code: 'SP01', name: 'MacBook Air M2', qty: 1, price: 15000000, imeis: ['MBA123456'] }]
            }, {
                id: 'INV_002',
                code: 'HD000101',
                customer: 'Trần Thị Mai',
                phone: '0911223344',
                time: '09/11/2026 11:30',
                cashier: 'Nhất Trần',
                branch: 'Kalo HCM',
                total: 2000000,
                paid: 2000000,
                status: 'completed',
                items: [{ code: 'SP02', name: 'Tai nghe AirPods 3', qty: 1, price: 2000000 }]
            }];
            renderInvoiceRows(KVStore.data.invoices, 'Chi nhánh chính');
        `);

        const invTbody = doc.getElementById('invoice-tbody');
        assert.equal(invTbody.querySelectorAll('tr.expand-detail-row').length, 0);

        // Click row HD000100 -> expands inline
        const invRow1 = invTbody.querySelector('tr[data-export-key="HD000100"]');
        assert.ok(invRow1);
        invRow1.click();

        let detailRow = invTbody.querySelector('tr.expand-detail-row[data-detail-key="HD000100"]');
        assert.ok(detailRow, 'Invoice HD000100 should expand inline');
        assert.ok(detailRow.textContent.includes('MacBook Air M2'));
        assert.ok(detailRow.textContent.includes('MBA123456'));
        assert.ok(detailRow.textContent.includes('Nguyễn Văn Nam'));
        assert.ok(detailRow.querySelector('button[onclick*="collapseExpandedRow"]'));

        // Legacy popup modal removed
        assert.equal(doc.getElementById('invoice-detail-modal'), null);

        // Click row HD000101 -> collapses HD000100 and expands HD000101
        const invRow2 = invTbody.querySelector('tr[data-export-key="HD000101"]');
        invRow2.click();
        assert.equal(
            invTbody.querySelector('tr.expand-detail-row[data-detail-key="HD000100"]'),
            null
        );
        detailRow = invTbody.querySelector('tr.expand-detail-row[data-detail-key="HD000101"]');
        assert.ok(detailRow, 'Invoice HD000101 should expand inline');
        assert.ok(detailRow.textContent.includes('Tai nghe AirPods 3'));

        // Click row HD000101 again -> collapses
        invRow2.click();
        assert.equal(invTbody.querySelectorAll('tr.expand-detail-row').length, 0);

        // 2. IMPORT ROW EXPANSION
        w.eval(`
            KVStore.data.imports = [{
                id: 'IMP_001',
                code: 'PN000099',
                nccName: 'Apple VN',
                nccCode: 'NCC01',
                time: '09/11/2026 09:00',
                creator: 'Quản lý kho',
                branch: 'Kalo HCM',
                needPay: 50000000,
                paid: 30000000,
                status: 'completed',
                items: [{ code: 'SP01', name: 'MacBook Air M2', qty: 2, price: 25000000, imeis: ['MBA01', 'MBA02'] }]
            }];
            renderImports();
        `);
        const impTbody = doc.getElementById('import-tbody');
        const impRow = impTbody.querySelector('tr[data-export-key="PN000099"]');
        assert.ok(impRow);
        impRow.click();

        const impDetail = impTbody.querySelector(
            'tr.expand-detail-row[data-detail-key="PN000099"]'
        );
        assert.ok(impDetail, 'Import PN000099 should expand inline');
        assert.ok(impDetail.textContent.includes('Apple VN'));
        assert.ok(impDetail.textContent.includes('Còn nợ NCC:'));
        assert.ok(impDetail.textContent.includes('20.000.000 đ'));
        assert.equal(doc.getElementById('import-detail-modal'), null);

        // 3. STOCKTAKE ROW EXPANSION
        w.eval(`
            KVStore.data.stocktakes = [{
                id: 'ST_001',
                code: 'KK00001',
                time: '09/11/2026 08:30',
                branch: 'Kalo HCM',
                cashier: 'Admin',
                status: 'draft',
                totalActual: 10,
                totalVariance: -2,
                items: [{ code: 'SP01', name: 'MacBook Air M2', systemStock: 12, actualStock: 10, variance: -2, reason: 'Thất lạc' }]
            }];
            renderStocktakes();
        `);
        const stTbody = doc.getElementById('stocktakes-tbody');
        const stRow = stTbody.querySelector('tr[data-export-key="KK00001"]');
        assert.ok(stRow);
        stRow.click();

        const stDetail = stTbody.querySelector('tr.expand-detail-row[data-detail-key="ST_001"]');
        assert.ok(stDetail, 'Stocktake KK00001 should expand inline');
        assert.ok(stDetail.textContent.includes('Thất lạc'));
        assert.ok(stDetail.textContent.includes('Cân bằng kho'));
        assert.equal(doc.getElementById('stocktake-detail-modal'), null);

        // 4. TRANSFER ROW EXPANSION
        w.eval(`
            KVStore.data.transfers = [{
                id: 'TF_001',
                code: 'CK00001',
                time: '09/11/2026 08:00',
                fromBranch: 'Kalo HCM',
                toBranch: 'Chi nhánh 2',
                cashier: 'Admin',
                status: 'shipping',
                totalQty: 3,
                totalValue: 45000000,
                items: [{ code: 'SP01', name: 'MacBook Air M2', qty: 3, price: 15000000, total: 45000000 }]
            }];
            renderTransfers();
        `);
        const tfTbody = doc.getElementById('transfers-tbody');
        const tfRow = tfTbody.querySelector('tr[data-export-key="CK00001"]');
        assert.ok(tfRow);
        tfRow.click();

        const tfDetail = tfTbody.querySelector('tr.expand-detail-row[data-detail-key="TF_001"]');
        assert.ok(tfDetail, 'Transfer CK00001 should expand inline');
        assert.ok(tfDetail.textContent.includes('Đang vận chuyển'));
        assert.equal(doc.getElementById('transfer-detail-modal'), null);

        // 5. PRODUCT ROW EXPANSION (Accordions without popup)
        w.eval(`
            KVStore.data.products = [{
                id: 'PROD_ACC_01',
                code: 'SP_ACC_01',
                name: 'iPhone 15 Pro Max',
                category: 'Điện thoại',
                costPrice: 25000000,
                price: 30000000,
                stock: 5,
                branch: 'Kalo HCM',
                hasImei: true,
                imeis: ['IMEI_998811', 'IMEI_998822']
            }];
            renderProducts();
        `);
        const prodTbody = doc.getElementById('products-tbody');
        const prodRow = prodTbody.querySelector('tr[data-export-key="SP_ACC_01"]');
        assert.ok(prodRow, 'Product row must exist');
        prodRow.click();

        const prodDetail = prodTbody.querySelector(
            'tr.expand-detail-row[data-detail-key="SP_ACC_01"]'
        );
        assert.ok(prodDetail, 'Product SP_ACC_01 should expand inline');
        assert.ok(prodDetail.textContent.includes('iPhone 15 Pro Max'));
        assert.ok(prodDetail.textContent.includes('IMEI_998811'));
        assert.ok(prodDetail.textContent.includes('In mã'));
        assert.ok(prodDetail.textContent.includes('Chỉnh sửa'));
        assert.equal(doc.getElementById('product-detail-modal'), null);
    } finally {
        w.close();
    }
});

test('Phase 1 UX/UI: U1 POS viewport zoom, U2 Nav More on 320px & keyboard, U3 Form dirty protection', async () => {
    const dom = browser(),
        w = dom.window,
        doc = w.document;
    try {
        // U1: Verify mobile/tablet POS layout CSS rules in index.html
        const rawHtml = fs.readFileSync('index.html', 'utf8');
        assert.ok(rawHtml.includes('@media (max-width: 1023px)'));
        assert.ok(rawHtml.includes('zoom: 1 !important'));

        // U2: Verify mobile sidebar drawer & sidebar accordion keyboard interaction
        w.eval(`
            setupNavigation();
            setupKeyboardShortcuts();
            showLoginScreen(false);
            switchView('dashboard');
        `);
        assert.equal(doc.getElementById('nav-more'), null);
        const navProdBtn = doc.getElementById('nav-products');
        const navProdMenu = doc.getElementById('hanghoa-mega-menu');
        assert.ok(navProdBtn && navProdMenu);
        assert.ok(doc.querySelector('#muahang-mega-menu button[onclick*="imports"]'));
        assert.ok(doc.querySelector('#muahang-mega-menu button[onclick*="suppliers"]'));

        w.toggleMobileSidebar(true);
        assert.equal(doc.body.classList.contains('mobile-sidebar-open'), true);
        w.toggleMobileSidebar(false);
        assert.equal(doc.body.classList.contains('mobile-sidebar-open'), false);

        // Keyboard Escape on sidebar submenu collapses it cleanly
        navProdMenu.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(navProdBtn.getAttribute('aria-expanded'), 'false');
        assert.ok(navProdMenu.classList.contains('hidden'));
        // Keyboard ArrowDown re-opens submenu
        navProdBtn.dispatchEvent(
            new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })
        );
        assert.equal(navProdBtn.getAttribute('aria-expanded'), 'true');
        assert.ok(!navProdMenu.classList.contains('hidden'));

        // U3: Form dirty protection (hộp thoại xác nhận nội bộ, không dùng confirm())
        const actionDialog = doc.getElementById('action-dialog');
        const discardPromptOpen = () => !actionDialog.classList.contains('hidden');
        const cancelDiscard = () => doc.getElementById('action-dialog-cancel').click();
        const acceptDiscard = () =>
            doc.getElementById('action-dialog-form').dispatchEvent(new w.Event('submit'));

        // 1. Open customer modal and close immediately without editing -> No prompt
        w.openAddCustomerModal();
        const custModal = doc.getElementById('customer-modal');
        assert.ok(!custModal.classList.contains('hidden'));
        await w.closeModalWithCheck('customer-modal');
        assert.ok(!discardPromptOpen(), 'Clean modal should close without confirm prompt');
        assert.ok(custModal.classList.contains('hidden'));

        // 2. Open customer modal, edit a field, attempt to close -> Prompts confirm
        w.openAddCustomerModal();
        doc.getElementById('cust-name').value = 'Khách Hàng Mới Chưa Lưu';
        const closingDirty = w.closeModalWithCheck('customer-modal');
        assert.ok(discardPromptOpen(), 'Dirty modal must prompt confirm before discarding');
        cancelDiscard(); // User selects "Tiếp tục chỉnh sửa"
        assert.equal(await closingDirty, false);
        assert.ok(
            !custModal.classList.contains('hidden'),
            'Modal must stay open if user declines discard'
        );
        assert.equal(
            doc.getElementById('cust-name').value,
            'Khách Hàng Mới Chưa Lưu',
            'Form data must be preserved'
        );

        // 3. User hits Escape on dirty modal -> Also prompts confirm
        w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.ok(discardPromptOpen(), 'Escape key on dirty modal must prompt confirm');
        cancelDiscard();
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.ok(!custModal.classList.contains('hidden'));

        // 4. User accepts discard -> Modal closes
        const closingAccepted = w.closeModalWithCheck('customer-modal');
        assert.ok(discardPromptOpen());
        acceptDiscard();
        assert.equal(await closingAccepted, true);
        assert.ok(custModal.classList.contains('hidden'));

        // 5. While submitting, modal cannot be closed
        w.openAddCustomerModal();
        w.setModalSubmitting('customer-modal', true);
        const closed = await w.closeModalWithCheck('customer-modal');
        assert.equal(closed, false, 'Modal cannot be closed while save is in flight');
        assert.ok(!custModal.classList.contains('hidden'));
        w.setModalSubmitting('customer-modal', false);
        await w.closeModalWithCheck('customer-modal', true); // Force close
        assert.ok(custModal.classList.contains('hidden'));
    } finally {
        w.close();
    }
});
test('Phase 2 UX/UI: U4 Chart negative/zero representation and U5 payment classification', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const { document: doc } = w;

        // --- U5 normalizePaymentMethod unit tests ---
        assert.strictEqual(w.normalizePaymentMethod('cash'), 'cash');
        assert.strictEqual(w.normalizePaymentMethod('Tiền mặt'), 'cash');
        assert.strictEqual(w.normalizePaymentMethod('tien mat'), 'cash');
        assert.strictEqual(w.normalizePaymentMethod('transfer'), 'transfer');
        assert.strictEqual(w.normalizePaymentMethod('Chuyển khoản'), 'transfer');
        assert.strictEqual(w.normalizePaymentMethod('vietqr'), 'transfer');
        assert.strictEqual(w.normalizePaymentMethod('ngân hàng'), 'transfer');
        assert.strictEqual(w.normalizePaymentMethod('card'), 'card');
        assert.strictEqual(w.normalizePaymentMethod('Thẻ'), 'card');
        assert.strictEqual(w.normalizePaymentMethod('quẹt thẻ'), 'card');
        assert.strictEqual(w.normalizePaymentMethod('pos'), 'card');
        assert.strictEqual(w.normalizePaymentMethod('unknown_gateway'), 'unknown');
        assert.strictEqual(w.normalizePaymentMethod(''), 'unknown');
        assert.strictEqual(w.normalizePaymentMethod(null), 'unknown');

        // --- U4 Chart rendering: zero, negative, positive, missing cost ---
        const testContainer = doc.createElement('div');
        testContainer.id = 'test-chart-container';
        doc.body.appendChild(testContainer);

        // 1. Dual bar with positive, negative, zero and missing cost
        const testDualItems = [
            { label: 'D1', fullName: 'Day 1', val1: 10000000, val2: 2000000 },
            { label: 'D2', fullName: 'Day 2', val1: 5000000, val2: -1500000 },
            { label: 'D3', fullName: 'Day 3', val1: 0, val2: 0 },
            { label: 'D4', fullName: 'Day 4', val1: 8000000, val2: null }
        ];
        w.renderDualBarChart(
            'test-chart-container',
            testDualItems,
            'Doanh thu',
            'bg-[#FE9F43]',
            'Lợi nhuận',
            'bg-emerald-500'
        );

        const chartHtml = testContainer.innerHTML;
        assert.ok(
            chartHtml.includes('bg-rose-500'),
            'Negative values must render downward rose bar'
        );
        assert.ok(
            chartHtml.includes('(Lỗ)'),
            'Negative profit must display (Lỗ) text indicator, not just color'
        );
        assert.ok(chartHtml.includes('style="height: 0%;"'), 'Zero values must have 0% height');
        assert.ok(
            chartHtml.includes('Thiếu giá vốn lịch sử'),
            'Missing historic cost must show explicit note'
        );

        // 2. Single bar with zero value
        const testSingleItems = [
            { label: 'Cat A', value: 5000000 },
            { label: 'Cat B', value: 0 }
        ];
        w.renderSingleBarChart('test-chart-container', testSingleItems, 'bg-[#FE9F43]');
        const singleHtml = testContainer.innerHTML;
        assert.ok(
            singleHtml.includes('style="height: 0%;"'),
            'Single bar with value 0 must have 0% height'
        );

        // --- U5 Reports payment method classification ---
        w.eval(`
            KVStore.data = fixtureData;
            KVStore.user = { id: 'u1', username: 'admin', role: 'admin' };
            KVStore.data.cashbook = [
                {
                    code: 'PT01',
                    time: '09/11/2026 10:00',
                    type: 'thu',
                    amount: 1000000,
                    method: 'Tiền mặt',
                    category: 'Khác'
                },
                {
                    code: 'PT02',
                    time: '09/11/2026 10:10',
                    type: 'thu',
                    amount: 2000000,
                    method: 'Chuyển khoản',
                    category: 'Khác'
                },
                {
                    code: 'PT03',
                    time: '09/11/2026 10:20',
                    type: 'thu',
                    amount: 3000000,
                    method: 'Thẻ',
                    category: 'Khác'
                },
                {
                    code: 'PT04',
                    time: '09/11/2026 10:30',
                    type: 'thu',
                    amount: 500000,
                    method: 'ví_điện_tử_lạ',
                    category: 'Khác'
                }
            ];
            renderCashflowReportTab(KVStore.data, 'Kalo HCM', KVStore.data.products, 'all');
        `);

        const sideTitle = doc.getElementById('rep-side-chart-title')?.textContent;
        assert.ok(
            sideTitle && sideTitle.includes('Thu + Chi'),
            'Cashbook side chart title must clarify Thu + Chi gross volume'
        );

        const breakdownContainer = doc.getElementById('rep-breakdown-container');
        assert.ok(breakdownContainer, 'Breakdown container must exist');
        const breakdownText = breakdownContainer.textContent;

        assert.ok(
            breakdownText.includes('Thẻ / POS'),
            'Breakdown must include separate Thẻ / POS item'
        );
        assert.ok(breakdownText.includes('3.000.000 đ'), 'Thẻ / POS must have exactly 3,000,000 đ');
        assert.ok(
            breakdownText.includes('Tiền mặt tại quầy') && breakdownText.includes('1.000.000 đ'),
            'Tiền mặt must only have 1,000,000 đ'
        );
        assert.ok(
            breakdownText.includes('Chuyển khoản ngân hàng') &&
                breakdownText.includes('2.000.000 đ'),
            'Chuyển khoản must only have 2,000,000 đ'
        );
        assert.ok(
            breakdownText.includes('Phương thức khác / Chưa xác định') &&
                breakdownText.includes('500.000 đ'),
            'Unknown method must be listed under other/unknown'
        );

        const totalExpected = 1000000 + 2000000 + 3000000 + 500000;
        const totalActual = w.eval('KVStore.data.cashbook.reduce((s, c) => s + c.amount, 0)');
        assert.strictEqual(totalActual, totalExpected, 'Total of all inputs matches expected');
    } finally {
        w.close();
    }
});

test('Phase 3 UX/UI: U6 Keyboard accessible table & accordion, U7 labels & form validation, U10 admin dialog focus trap', async () => {
    const dom = browser();
    const w = dom.window;
    try {
        const doc = w.document;
        // 1. Sortable headers have <button type="button"> and update aria-sort
        const btnSortCode = doc.getElementById('btn-sort-prod-code');
        assert.ok(btnSortCode, 'Product code sort button must exist inside th');
        const thProdCode = btnSortCode.closest('th');
        assert.ok(thProdCode, 'Parent th must exist');
        assert.strictEqual(thProdCode.getAttribute('aria-sort'), 'none');

        // Click sort
        w.eval(`
            setupNavigation();
            showLoginScreen(false);
            switchView('products');
            sortProductsBy('code');
        `);
        assert.strictEqual(thProdCode.getAttribute('aria-sort'), 'ascending');
        w.eval(`sortProductsBy('code');`);
        assert.strictEqual(thProdCode.getAttribute('aria-sort'), 'descending');

        // 2. Table rows keyboard accordion & ARIA (U6)
        w.eval(`
            KVStore.data.stocktakes = [{ id: 'st1', code: 'PKK001', branch: 'Kalo HCM', cashier: 'Admin', totalActual: 5, totalVariance: 0, status: 'balanced', items: [] }];
            renderStocktakes();
        `);
        const stRow = doc.querySelector('#stocktakes-tbody tr[data-export-key="PKK001"]');
        assert.ok(stRow, 'Stocktake row must exist');
        assert.strictEqual(stRow.getAttribute('tabindex'), '0');
        assert.strictEqual(stRow.getAttribute('role'), 'row');
        assert.strictEqual(stRow.getAttribute('aria-expanded'), 'false');
        const stTrigger = doc.getElementById('st-trigger-st1');
        assert.ok(stTrigger, 'Stocktake trigger button must exist');
        assert.strictEqual(stTrigger.getAttribute('aria-controls'), 'st-detail-st1');

        // Keydown Enter expands detail
        w.eval(`toggleStocktakeRowDetail('st1')`);
        const expandedStRow = doc.querySelector('#stocktakes-tbody tr[data-export-key="PKK001"]');
        assert.ok(expandedStRow, 'Expanded stocktake row must exist');
        assert.strictEqual(expandedStRow.getAttribute('aria-expanded'), 'true');
        const stDetail = doc.getElementById('st-detail-st1');
        assert.ok(stDetail, 'Expanded stocktake detail row must have id st-detail-st1');
        assert.strictEqual(stDetail.getAttribute('aria-labelledby'), 'st-trigger-st1');

        // 3. Form input labels & search controls (U7)
        const prodSearch = doc.getElementById('product-search-input');
        assert.ok(
            prodSearch.getAttribute('aria-label'),
            'Product search input must have aria-label'
        );
        const posNote = doc.getElementById('pos-order-note');
        assert.ok(posNote.getAttribute('aria-label'), 'POS note input must have aria-label');

        // 4. Form validation errors (U7)
        const nameInput = doc.getElementById('prod-name');
        w.setFieldValidationError(nameInput, 'Vui lòng nhập tên hàng hóa');
        assert.strictEqual(nameInput.getAttribute('aria-invalid'), 'true');
        assert.strictEqual(nameInput.getAttribute('aria-describedby'), 'prod-name-error');
        const errEl = doc.getElementById('prod-name-error');
        assert.ok(
            errEl && errEl.textContent.includes('Vui lòng nhập tên'),
            'Visible error message element must exist'
        );

        // Clear error
        w.clearFieldValidationError(nameInput);
        assert.strictEqual(nameInput.hasAttribute('aria-invalid'), false);
        assert.strictEqual(doc.getElementById('prod-name-error'), null);

        // 5. Admin modal accessibility (U10)
        const adminHtml = fs.readFileSync('admin.html', 'utf8');
        assert.ok(
            adminHtml.includes('id="modal-reset-pwd"'),
            'Admin reset password modal must exist'
        );
        assert.ok(
            adminHtml.includes('role="dialog"'),
            'Admin reset password modal must have role="dialog"'
        );
        assert.ok(
            adminHtml.includes('aria-modal="true"'),
            'Admin reset password modal must have aria-modal="true"'
        );
    } finally {
        w.close();
    }
});

test('Phase 4 UX/UI: U8 permission-aware forms & status, U9 typography and touch targets', async () => {
    const dom = browser();
    const w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            setupNavigation();
            showLoginScreen(false);
        `);

        // 1. Non-admin customer debt locked with explanation (U8)
        w.eval(`
            KVStore.user = { id: 'u2', username: 'cashier1', role: 'cashier', permissions: { customers: true } };
            openAddCustomerModal();
        `);
        const custDebt = doc.getElementById('cust-debt');
        assert.strictEqual(custDebt.readOnly, true, 'Non-admin customer debt must be readonly');
        assert.ok(
            custDebt.classList.contains('cursor-not-allowed'),
            'Non-admin debt must have disabled style'
        );
        const custDebtNote = doc.getElementById('cust-debt-note');
        assert.ok(
            custDebtNote && custDebtNote.textContent.includes('Quản trị viên'),
            'Inline debt note must explain admin requirement'
        );

        // 2. Admin customer debt editable without note (U8)
        w.eval(`
            KVStore.user = { id: 'u1', username: 'admin', role: 'admin', permissions: {} };
            openAddCustomerModal();
        `);
        assert.strictEqual(custDebt.readOnly, false, 'Admin customer debt must be editable');
        assert.strictEqual(
            doc.getElementById('cust-debt-note'),
            null,
            'Admin should not see debt restriction note'
        );

        // 3. Product edit mode reflects state: "Tồn kho hiện tại", locked stock, cost note, IMEI lock (U8)
        w.eval(`
            KVStore.user = { id: 'u2', username: 'cashier1', role: 'cashier', permissions: { products: true, posPrice: false } };
            KVStore.data.products = [{ id: 'sp1', code: 'SP001', name: 'iPhone 15', branch: 'Kalo HCM', stock: 10, costPrice: 15000000, price: 20000000, hasImei: true, imeis: [] }];
            openAddProductModal('SP001');
        `);
        const stockLabel = doc.getElementById('prod-stock-label');
        assert.strictEqual(
            stockLabel.textContent,
            'Tồn kho hiện tại',
            'Edit product must display "Tồn kho hiện tại"'
        );
        const prodStock = doc.getElementById('prod-stock');
        assert.strictEqual(prodStock.readOnly, true, 'Existing product stock must be locked');
        assert.ok(
            doc.getElementById('prod-stock-note'),
            'Stock adjustment note must direct to import/stocktake'
        );
        assert.ok(
            doc.getElementById('prod-cost-note'),
            'Cost note must explain automatic weighted cost'
        );
        const imeiCheck = doc.getElementById('prod-has-imei');
        assert.strictEqual(
            imeiCheck.disabled,
            true,
            'IMEI mode checkbox must be locked for existing product'
        );
        assert.ok(doc.getElementById('prod-imei-note'), 'IMEI lock note must be displayed');
        const prodPrice = doc.getElementById('prod-price');
        assert.strictEqual(
            prodPrice.readOnly,
            true,
            'Price must be locked when user lacks posPrice permission'
        );
        assert.ok(
            doc.getElementById('prod-price-note'),
            'Price note must explain lack of posPrice permission'
        );

        // 4. Product add mode reflects clean initial state (U8)
        w.eval(`openAddProductModal();`);
        assert.strictEqual(
            stockLabel.textContent,
            'Tồn kho ban đầu',
            'Add product must display "Tồn kho ban đầu"'
        );
        assert.strictEqual(prodStock.readOnly, false, 'New product stock must be editable');
        assert.strictEqual(doc.getElementById('prod-stock-note'), null);
        assert.strictEqual(doc.getElementById('prod-cost-note'), null);
        assert.strictEqual(doc.getElementById('prod-price-note'), null);
        assert.strictEqual(doc.getElementById('prod-imei-note'), null);
        assert.strictEqual(imeiCheck.disabled, false, 'New product IMEI checkbox must be enabled');

        // 5. U9 Mobile Typography and responsive form layout
        const indexHtml = fs.readFileSync('index.html', 'utf8');
        assert.ok(
            indexHtml.includes('font-size: 16px !important;'),
            'CSS must enforce 16px input font size on mobile to prevent iOS auto-zoom'
        );
        assert.ok(
            indexHtml.includes('grid-cols-1 sm:grid-cols-2'),
            'Forms must use grid-cols-1 on mobile and sm:grid-cols-2 on tablet/desktop'
        );
    } finally {
        w.close();
    }
});

test('delivery POS derives payment type and exposes payer/weight/prepaid controls', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(
            'KVStore.data.products[0].hasImei=false;KVStore.data.products[0].imeis=[];KVStore.data.products[0].stock=5;'
        );
        w.openDeliveryPos();
        w.addPosCartItem(w.eval('KVStore.data.products[0]'));
        w.setPosDeliveryCarrierType('viettelpost');

        // Mặc định khách trả phí ship
        assert.equal(w.eval('state.posTabs[0].delivery.payer'), 'customer');

        // Nút chọn nhanh khối lượng
        w.setPosDeliveryWeight(500);
        assert.equal(w.eval('state.posTabs[0].delivery.weightGram'), 500);
        assert.equal(doc.getElementById('pos-dlv-weight').value, '500');

        // Khách trả ship + có phí => thu hộ hàng + cước (loại 2); VTP không cần ô cước trả hãng
        w.handlePosDeliveryMoneyInput('shippingFeeToCustomer', '25000');
        assert.equal(w.eval('state.posTabs[0].delivery.paymentType'), 2);
        assert.equal(
            doc.getElementById('pos-dlv-carrier-fee-wrap').classList.contains('hidden'),
            true
        );

        // Shop trả ship => phí 0 và thu hộ tiền hàng (loại 3)
        w.setPosDeliveryPayer('shop');
        assert.equal(w.eval('state.posTabs[0].delivery.shippingFeeToCustomer'), 0);
        assert.equal(w.eval('state.posTabs[0].delivery.paymentType'), 3);

        // Khách trả trước toàn bộ => không thu hộ (loại 1), hiện ô tiền trả trước
        w.setPosDeliveryPayer('customer');
        w.handlePosDeliveryMoneyInput('shippingFeeToCustomer', '0');
        w.setPosDeliveryQuickPrepaid('paid100');
        assert.equal(w.eval('state.posTabs[0].delivery.paymentType'), 1);
        assert.equal(
            doc.getElementById('pos-dlv-prepaid-detail').classList.contains('hidden'),
            false
        );

        // Tự giao: hiện ô cước trả hãng/ship
        w.setPosDeliveryCarrierType('self');
        assert.equal(
            doc.getElementById('pos-dlv-carrier-fee-wrap').classList.contains('hidden'),
            false
        );
    } finally {
        w.close();
    }
});

test('delivery POS renders Viettel Post services as selectable cards', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.openDeliveryPos();
        w.setPosDeliveryCarrierType('viettelpost');
        w.eval(
            "KVStore.data.settings.address='1 Lê Lợi, Q1, HCM';state.posTabs[0].delivery.receiverAddress='123 Lê Lợi, Q1, HCM';state.posTabs[0].delivery.weightGram=200;"
        );
        w.eval(`
            window.__vtpOriginalRequest = KVStore.request;
            KVStore.request = async () => ({
                success: true,
                services: [
                    { code: 'LCOD', name: 'Tiết kiệm', price: 34720, time: '72 giờ' },
                    { code: 'NCOD', name: 'Nhanh', price: 43120, time: '36 giờ' }
                ],
                quote: null
            });
        `);
        try {
            w.refreshPosVtpServices();
            await new Promise((resolve) => setTimeout(resolve, 30));
            const cards = doc.querySelectorAll('#pos-dlv-service-cards [data-service]');
            assert.equal(cards.length, 2, 'phải render 2 thẻ dịch vụ');
            assert.match(cards[0].textContent, /Tiết kiệm/);
            assert.match(cards[0].textContent, /34\.720|34720/);
            w.selectPosVtpService('NCOD');
            assert.equal(w.eval('state.posTabs[0].delivery.service'), 'NCOD');
            assert.equal(
                doc
                    .querySelector('#pos-dlv-service-cards [data-service="NCOD"]')
                    .getAttribute('aria-pressed'),
                'true'
            );
        } finally {
            w.eval('KVStore.request = window.__vtpOriginalRequest;');
        }
    } finally {
        w.close();
    }
});

test('delivery label size selector drives single and batch printing (A5/A6/A7)', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;

        // Mặc định A5
        assert.equal(w.getDeliveryLabelSize(), 'A5');

        // Đổi sang A7: lưu lại và cập nhật ô chọn
        w.setDeliveryLabelSize('A7');
        assert.equal(w.getDeliveryLabelSize(), 'A7');
        assert.equal(doc.getElementById('delivery-label-size').value, 'A7');

        w.eval(`
            KVStore.data.delivery_orders = [{
                id:'GH1', code:'GH1', invoiceCode:'HD1', branch:getCurrentBranch(),
                carrierType:'viettelpost', shipmentCode:'VP1', receiverName:'A',
                receiverPhone:'0901', receiverAddress:'HCM', productTotal:1000,
                prepaid:0, codRequested:1000, status:'submitted',
                createdAt:new Date().toISOString(), items:[]
            }];
            window.__origRequest = KVStore.request;
            window.__lastCall = null;
            KVStore.request = async (url, opts) => {
                window.__lastCall = { url, body: opts && opts.body ? JSON.parse(opts.body) : null };
                return { success: true, url: 'https://label.example/x', count: 1 };
            };
        `);
        // Tránh mở tab thật trong jsdom
        w.open = () => ({ location: { href: '' }, close() {} });
        try {
            await w.printDeliveryLabel('GH1');
            assert.equal(w.eval('window.__lastCall.url'), '/api/vtp/label');
            assert.equal(w.eval('window.__lastCall.body.size'), 'A7');

            await w.printDeliveryLabelsBatch();
            assert.equal(w.eval('window.__lastCall.url'), '/api/vtp/label-batch');
            assert.equal(w.eval('window.__lastCall.body.size'), 'A7');
        } finally {
            w.eval('KVStore.request = window.__origRequest;');
        }

        // Quay lại A6 vẫn nhớ đúng lựa chọn
        w.setDeliveryLabelSize('A6');
        assert.equal(w.getDeliveryLabelSize(), 'A6');
    } finally {
        w.close();
    }
});

test('delivery service hint escapes carrier-provided text', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.openDeliveryPos();
        w.setPosDeliveryCarrierType('viettelpost');
        w.eval(
            "KVStore.data.settings.address='1 Lê Lợi, Q1';state.posTabs[0].delivery.receiverAddress='2 Lê Lợi, Q1';state.posTabs[0].delivery.weightGram=200;"
        );
        w.eval(`
            window.__origRequest = KVStore.request;
            KVStore.request = async () => ({
                success: true,
                services: [{ code: 'X1', name: 'Dịch vụ X', price: 1000, time: '<img src=x onerror=alert(1)>' }],
                quote: null
            });
        `);
        try {
            w.refreshPosVtpServices();
            await new Promise((resolve) => setTimeout(resolve, 30));
            const hint = doc.getElementById('pos-dlv-service-hint');
            assert.equal(hint.querySelector('img'), null, 'không được chèn HTML từ dữ liệu hãng');
            assert.match(hint.textContent, /<img src=x/, 'phải hiển thị nguyên văn dưới dạng chữ');
        } finally {
            w.eval('KVStore.request = window.__origRequest;');
        }
    } finally {
        w.close();
    }
});

test('delivery and invoice detail show the Viettel Post carrier fee', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            KVStore.data.delivery_orders = [{
                id:'GHF', code:'GHF', invoiceId:'HD1', invoiceCode:'HD1', branch:getCurrentBranch(),
                carrierType:'viettelpost', carrierName:'Viettel Post', shipmentCode:'VPF',
                receiverName:'A', receiverPhone:'0901', receiverAddress:'HCM',
                productTotal:100000, prepaid:0, codRequested:130000, carrierFee:34720,
                shippingFeeToCustomer:30000, status:'submitted',
                createdAt:new Date().toISOString(), items:[]
            }];
            KVStore.data.invoices = [{
                id:'HD1', code:'HD1', branch:getCurrentBranch(), customer:'Khách', phone:'0901',
                cashier:'Admin', total:100000, paid:0, items:[], payments:[],
                time:new Date().toISOString(), status:'completed', channel:'delivery'
            }];
        `);
        const dlvHtml = String(
            w.renderDeliveryDetailHtml(w.eval('KVStore.data.delivery_orders[0]'))
        );
        assert.match(dlvHtml, /Cước trả hãng/);
        assert.match(dlvHtml, /34\.720|34720/);

        const invHtml = String(w.renderInvoiceDetailHtml(w.eval('KVStore.data.invoices[0]')));
        assert.match(invHtml, /Cước trả hãng/, 'chi tiết hóa đơn phải hiện cước trả hãng');
        assert.match(invHtml, /Vận đơn/, 'chi tiết hóa đơn phải hiện mã vận đơn');
        assert.match(invHtml, /VPF/);
        assert.match(invHtml, /34\.720|34720/);
    } finally {
        w.close();
    }
});

test('unverified manual Viettel Post order shows internal cancel button', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(`
            KVStore.data.delivery_orders = [{
                id:'GHM', code:'GHM', invoiceId:'HD2', invoiceCode:'HD2', branch:getCurrentBranch(),
                carrierType:'viettelpost', carrierName:'Viettel Post', shipmentCode:'VP-MANUAL',
                manualShipment:true, vtpVerified:false,
                receiverName:'A', receiverPhone:'0901', receiverAddress:'HCM',
                productTotal:100000, prepaid:0, codRequested:100000, carrierFee:0,
                status:'confirmed', createdAt:new Date().toISOString(), items:[]
            }];
        `);
        const html = String(w.renderDeliveryDetailHtml(w.eval('KVStore.data.delivery_orders[0]')));
        assert.match(
            html,
            /Chưa xác thực/,
            'đơn nhập tay chưa xác thực phải hiện nhãn chưa xác thực'
        );
        assert.match(
            html,
            /Hủy đơn &(?:amp;)? Hoàn kho/,
            'đơn nhập tay chưa xác thực phải có nút hủy nội bộ'
        );
    } finally {
        w.close();
    }
});

test('manual Viettel Post partner builds a synced delivery payload', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval(
            'KVStore.data.products[0].hasImei=false;KVStore.data.products[0].imeis=[];KVStore.data.products[0].stock=5;'
        );
        w.openDeliveryPos();
        w.addPosCartItem(w.eval('KVStore.data.products[0]'));
        w.setPosDeliveryCarrierType('self');
        w.eval(`
            state.posTabs[0].delivery.receiverName='Khách';
            state.posTabs[0].delivery.receiverPhone='0987654321';
            state.posTabs[0].delivery.receiverAddress='Q1, HCM';
            state.posTabs[0].delivery.carrierName='Viettel Post';
            state.posTabs[0].delivery.shipmentCode='157254127143';
        `);
        w.renderPosScreen();
        const payload = w.buildPosDeliverySalePayload(
            w.eval('state.posTabs[0]'),
            [{ code: 'SP', qty: 1 }],
            ''
        );
        assert.equal(payload.carrierType, 'viettelpost');
        assert.equal(payload.manualShipment, true);
        assert.equal(payload.shipmentCode, '157254127143');
        assert.equal(payload.carrierName, 'Viettel Post');

        // Thiếu mã vận đơn khi chọn Viettel Post -> chặn
        w.eval("state.posTabs[0].delivery.shipmentCode=''");
        w.renderPosScreen();
        assert.throws(
            () =>
                w.buildPosDeliverySalePayload(
                    w.eval('state.posTabs[0]'),
                    [{ code: 'SP', qty: 1 }],
                    ''
                ),
            /mã vận đơn/i
        );

        // Đối tác khác Viettel Post -> đơn tự giao, vẫn giữ mã đơn ngoài
        w.eval(`
            state.posTabs[0].delivery.carrierName='GHN';
            state.posTabs[0].delivery.shipmentCode='GH123';
            document.getElementById('pos-dlv-carrier-name').value='GHN';
            document.getElementById('pos-dlv-shipment-code').value='GH123';
        `);
        const self = w.buildPosDeliverySalePayload(
            w.eval('state.posTabs[0]'),
            [{ code: 'SP', qty: 1 }],
            ''
        );
        assert.equal(self.carrierType, 'self');
        assert.equal(self.carrierName, 'GHN');
        assert.equal(self.shipmentCode, 'GH123');
        assert.equal(self.manualShipment, undefined);

        // Danh sách đối tác có thể thêm mới và nhận diện Viettel Post
        assert.equal(w.isViettelPostPartner('VIETTEL POST'), true);
        assert.equal(w.isViettelPostPartner('GHN'), false);
        const before = w.getDeliveryPartners().length;
        w.saveDeliveryPartner('Đối tác thử nghiệm');
        assert.equal(w.getDeliveryPartners().length, before + 1);
    } finally {
        w.close();
    }
});
test('imports list shows a returned badge and the detail renders return history', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            KVStore.data.imports = [
                { id: 'PN1', code: 'PN1', time: '01/11/2026 10:00', nccCode: 'NCC1', nccName: 'NCC Một',
                  status: 'imported', needPay: 300000, paid: 300000, branch: 'Kalo HCM',
                  items: [{ code: 'SP1', name: 'Máy A', qty: 3, price: 100000, total: 300000 }] },
                { id: 'PN2', code: 'PN2', time: '02/11/2026 10:00', nccCode: 'NCC1', nccName: 'NCC Một',
                  status: 'imported', needPay: 100000, paid: 100000, branch: 'Kalo HCM',
                  items: [{ code: 'SP1', name: 'Máy A', qty: 1, price: 100000, total: 100000 }] }
            ];
            KVStore.data.import_returns = [
                { id: 'PTN1', code: 'PTN1', importCode: 'PN1', time: '03/11/2026 09:00',
                  nccCode: 'NCC1', nccName: 'NCC Một', branch: 'Kalo HCM', reason: 'Lỗi màn hình',
                  items: [{ code: 'SP1', name: 'Máy A', qty: 1, price: 100000 }], totalRefund: 100000 },
                { id: 'PTN2', code: 'PTN2', importCode: 'PN1', time: '04/11/2026 09:00',
                  nccCode: 'NCC1', nccName: 'NCC Một', branch: 'Kalo HCM', reason: '',
                  items: [{ code: 'SP1', name: 'Máy A', qty: 2, price: 100000 }], totalRefund: 200000 }
            ];
            renderImports();
        `);
        const rows = [...doc.querySelectorAll('#import-tbody tr')];
        const pn1 = rows.find((row) => row.textContent.includes('PN1'));
        const pn2 = rows.find((row) => row.textContent.includes('PN2'));
        // Phiếu đã trả 3 món hiện badge; phiếu chưa trả không có badge.
        assert.match(pn1.textContent, /Đã trả 3/);
        assert.ok(!/Đã trả/.test(pn2.textContent), 'phiếu chưa trả không được có badge');

        // Chi tiết phiếu hiển thị lịch sử từng chứng từ trả.
        const html = w.eval(
            "renderImportDetailHtml(KVStore.data.imports.find((i) => i.code === 'PN1'))"
        );
        assert.match(html, /Đã trả nhà cung cấp \(2 phiếu · 3 món\)/);
        assert.match(html, /PTN1/);
        assert.match(html, /PTN2/);
        assert.match(html, /Lỗi màn hình/);
        assert.match(html, /300\.000/);
        // Phiếu chưa trả hiển thị ghi chú trống.
        const html2 = w.eval(
            "renderImportDetailHtml(KVStore.data.imports.find((i) => i.code === 'PN2'))"
        );
        assert.match(html2, /Chưa trả hàng nhập lần nào/);
    } finally {
        w.close();
    }
});

test('import return modal renders remaining quantities, totals and submits validated items', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        // Phiếu nhập có 1 mặt hàng IMEI; đã trả 1 máy trước đó.
        w.eval(`
            KVStore.data.imports = [{
                id: 'PN1', code: 'PN1', time: '01/11/2026 10:00', nccCode: 'NCC1', nccName: 'NCC Một',
                status: 'imported', needPay: 300000, paid: 100000, branch: 'Kalo HCM',
                items: [{ code: 'SP1', name: 'Máy A', qty: 3, price: 100000, total: 300000,
                          hasImei: true, imeis: ['S1', 'S2', 'S3'] }]
            }];
            KVStore.data.import_returns = [{
                id: 'PTN1', code: 'PTN1', importCode: 'PN1', time: '02/11/2026 09:00',
                nccCode: 'NCC1', nccName: 'NCC Một', branch: 'Kalo HCM',
                items: [{ code: 'SP1', name: 'Máy A', qty: 1, price: 100000, imeis: ['S1'] }],
                totalRefund: 100000
            }];
            KVStore.data.suppliers = [{ id: 'NCC1', code: 'NCC1', name: 'NCC Một', phone: '0900000001', debt: 200000, totalBought: 300000 }];
            openImportReturnModal('PN1');
        `);
        const modal = doc.getElementById('import-return-modal');
        assert.equal(modal.classList.contains('hidden'), false, 'modal phải mở');
        assert.equal(doc.getElementById('imp-ret-code').textContent, 'PN1');
        assert.match(doc.getElementById('imp-ret-supplier').textContent, /NCC Một/);
        // Đã trả 1 nên còn 2.
        const rows = doc.querySelectorAll('#imp-ret-items-tbody tr');
        assert.equal(rows.length, 1);
        assert.match(rows[0].textContent, /Máy A/);
        assert.equal(
            doc.getElementById('imp-ret-qty-0').value,
            '2',
            'mặc định trả hết phần còn lại'
        );
        assert.equal(doc.getElementById('imp-ret-qty-0').max, '2');

        // Chưa tích chọn thì tổng bằng 0.
        assert.match(doc.getElementById('imp-ret-total').textContent, /^0/);
        doc.getElementById('imp-ret-chk-0').checked = true;
        w.recalculateImportReturn();
        assert.match(doc.getElementById('imp-ret-total').textContent, /200\.000/);
        // Còn nợ 200.000 nên cấn trừ hết, nhà cung cấp không hoàn tiền.
        assert.match(doc.getElementById('imp-ret-debt').textContent, /200\.000/);
        assert.match(doc.getElementById('imp-ret-cashback').textContent, /^0/);

        // Giảm số lượng xuống 1 thì tổng còn 100.000.
        doc.getElementById('imp-ret-qty-0').value = '1';
        w.recalculateImportReturn();
        assert.match(doc.getElementById('imp-ret-total').textContent, /100\.000/);
        assert.match(doc.getElementById('imp-ret-cashback').textContent, /^0/);

        // Gom dòng trả: chỉ chọn IMEI còn lại (S2), không lấy S1 đã trả.
        const collected = w.collectImportReturnItems();
        assert.equal(
            JSON.stringify(collected),
            JSON.stringify([{ code: 'SP1', qty: 1, imeis: ['S2'] }])
        );
    } finally {
        w.close();
    }
});

test('import return modal refuses cancelled imports and closed tickets with no remaining quantity', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        const toast = [];
        w.eval(`
            window.__toasts = [];
            showToast = (message, type) => window.__toasts.push({ message, type });
            KVStore.data.imports = [
                { id: 'PNC', code: 'PNC', status: 'cancelled', branch: 'Kalo HCM', needPay: 0, paid: 0,
                  items: [{ code: 'SP1', name: 'A', qty: 1, price: 1000 }] },
                { id: 'PND', code: 'PND', status: 'imported', branch: 'Kalo HCM', needPay: 1000, paid: 1000,
                  items: [{ code: 'SP1', name: 'A', qty: 1, price: 1000 }] }
            ];
            KVStore.data.import_returns = [
                { id: 'PTNX', code: 'PTNX', importCode: 'PND', time: 'x', items: [{ code: 'SP1', qty: 1, price: 1000 }], totalRefund: 1000 }
            ];
            openImportReturnModal('PNC');
        `);
        assert.equal(
            doc.getElementById('import-return-modal').classList.contains('hidden'),
            true,
            'phiếu đã hủy không được mở modal'
        );
        toast.push(...w.eval('window.__toasts'));
        assert.match(toast.at(-1).message, /đã hủy/);

        // Phiếu đã trả hết: ô chọn và ô số lượng bị khóa.
        w.eval("openImportReturnModal('PND')");
        assert.equal(doc.getElementById('import-return-modal').classList.contains('hidden'), false);
        assert.equal(doc.getElementById('imp-ret-chk-0').disabled, true);
        assert.equal(doc.getElementById('imp-ret-qty-0').disabled, true);
        assert.equal(w.collectImportReturnItems().length, 0);

        // Không chọn gì mà bấm xác nhận thì báo lỗi, không gửi lệnh.
        let commands = 0;
        w.eval('KVStore.command = async () => { window.__cmd = (window.__cmd || 0) + 1; };');
        w.eval('window.__toasts = []');
        return w.submitImportReturn().then(() => {
            commands = w.eval('window.__cmd || 0');
            assert.equal(commands, 0, 'không được gửi lệnh khi chưa chọn hàng');
        });
    } finally {
        w.close();
    }
});

test('advanced search panels filter invoices, imports and suppliers by multiple fields', () => {
    const dom = browser(),
        w = dom.window;
    try {
        // Panel chỉ được dựng một lần cho mỗi ô tìm kiếm.
        w.eval('setupAdvancedSearchInputs();setupAdvancedSearchInputs();setupSearchInputs();');
        const doc = w.document;
        for (const [inputId, expectedFields] of [
            ['invoice-search-input', 7],
            ['import-search-input', 6],
            ['supplier-search-input', 5]
        ]) {
            const toggle = doc.getElementById(`${inputId}-advanced-toggle`);
            const panel = doc.getElementById(`${inputId}-advanced-panel`);
            assert.ok(toggle, `${inputId} phải có nút bộ lọc`);
            assert.ok(panel, `${inputId} phải có panel nâng cao`);
            assert.equal(panel.classList.contains('hidden'), true, 'panel mặc định đóng');
            assert.equal(
                panel.querySelectorAll('input[data-advanced-key]').length,
                expectedFields,
                `${inputId} phải có ${expectedFields} ô điều kiện`
            );
            assert.ok(
                panel.querySelector('button[data-advanced-submit]'),
                'panel phải có nút Tìm kiếm'
            );
            assert.ok(
                panel.querySelector('button[data-advanced-collapse]'),
                'panel phải có nút Thu gọn'
            );
        }

        // Mở bằng nút bộ lọc, đóng bằng Escape.
        const invoiceToggle = doc.getElementById('invoice-search-input-advanced-toggle');
        const invoicePanel = doc.getElementById('invoice-search-input-advanced-panel');
        invoiceToggle.dispatchEvent(new w.Event('click', { bubbles: true }));
        assert.equal(invoicePanel.classList.contains('hidden'), false);
        assert.equal(invoiceToggle.getAttribute('aria-expanded'), 'true');
        invoicePanel.dispatchEvent(
            new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
        assert.equal(invoicePanel.classList.contains('hidden'), true);

        // Áp dụng nhiều điều kiện: badge hiện số điều kiện, nút xóa hiện ra.
        w.applyAdvancedSearch('supplier-search-input', {
            name: 'an tiến',
            address: 'võ văn tần'
        });
        const badge = doc.querySelector('#supplier-search-input-advanced-toggle span');
        assert.equal(badge.classList.contains('hidden'), false);
        assert.equal(badge.textContent, '2');
        const clearBtn = doc.querySelector('[data-clear-for="supplier-search-input"]');
        assert.equal(clearBtn.classList.contains('hidden'), false);
        assert.equal(clearBtn.classList.contains('right-9'), true, 'nút xóa phải né nút bộ lọc');

        // Lọc nhà cung cấp theo tên + địa chỉ (AND) và không phân biệt dấu.
        w.renderSuppliers();
        let rows = [...doc.querySelectorAll('#suppliers-tbody tr')];
        assert.ok(rows.length >= 1, 'phải còn nhà cung cấp khớp cả hai điều kiện');
        assert.ok(rows.every((row) => /An Tiến/i.test(row.textContent)));
        w.applyAdvancedSearch('supplier-search-input', {
            name: 'an tiến',
            address: 'hà nội'
        });
        rows = [...doc.querySelectorAll('#suppliers-tbody tr')];
        assert.equal(rows.length, 1, 'không khớp AND thì chỉ còn dòng trống');
        assert.match(rows[0].textContent, /Không tìm thấy/);

        // Nút xóa phải reset cả từ khóa nhanh và điều kiện nâng cao.
        w.applyAdvancedSearch('supplier-search-input', { name: 'an tiến' });
        clearBtn.dispatchEvent(new w.Event('click', { bubbles: true }));
        assert.equal(w.eval('advancedSearchCount("supplier-search-input")'), 0);
        assert.equal(badge.classList.contains('hidden'), true);
        assert.equal(clearBtn.classList.contains('hidden'), true);

        // Nhập hàng: lọc theo mã hàng hóa trong phiếu (trường "product").
        const importCode = w.eval('KVStore.data.imports[0].items[0].code');
        const expectedImports = w.eval(
            `KVStore.data.imports.filter((imp) => (imp.items || []).some((it) => it.code === ${JSON.stringify(importCode)})).length`
        );
        assert.ok(expectedImports > 1, 'dữ liệu mẫu phải có nhiều phiếu chứa cùng mặt hàng');
        w.applyAdvancedSearch('import-search-input', { product: importCode });
        w.renderImports();
        rows = [...doc.querySelectorAll('#import-tbody tr')];
        assert.equal(rows.length, expectedImports, 'chỉ hiện phiếu có chứa mã hàng');
        assert.ok(
            !rows.some((row) => /Không tìm thấy/.test(row.textContent)),
            'không được rơi vào trạng thái trống'
        );

        // Ô tìm kiếm nhanh vẫn chạy song song (AND) với điều kiện nâng cao.
        doc.getElementById('import-search-input').value = 'phieu khong ton tai';
        w.renderImports();
        assert.match(doc.querySelector('#import-tbody tr').textContent, /Không tìm thấy/);
        doc.getElementById('import-search-input').value = '';
        w.clearAdvancedSearch('import-search-input');
        w.renderImports();
        assert.ok(
            !/Không tìm thấy/.test(doc.querySelector('#import-tbody tr').textContent),
            'xóa điều kiện thì danh sách hiện lại'
        );
    } finally {
        w.close();
    }
});

test('advanced search panel stays in sync with the shared clear button and Escape', () => {
    const dom = browser(),
        w = dom.window;
    try {
        w.eval('setupAdvancedSearchInputs();setupSearchInputs();');
        const doc = w.document;
        const input = doc.getElementById('invoice-search-input');
        const clearBtn = doc.querySelector('[data-clear-for="invoice-search-input"]');

        // Chưa có gì để xóa thì nút xóa ẩn.
        assert.equal(clearBtn.classList.contains('hidden'), true);

        // Chỉ có điều kiện nâng cao (không có từ khóa nhanh) vẫn phải hiện nút xóa.
        w.applyAdvancedSearch('invoice-search-input', { code: 'HD001' });
        assert.equal(clearBtn.classList.contains('hidden'), false);
        assert.equal(w.eval('advancedSearchCount("invoice-search-input")'), 1);

        // Escape trong ô tìm kiếm xóa cả từ khóa nhanh và điều kiện nâng cao.
        input.value = 'abc';
        input.dispatchEvent(new w.Event('input', { bubbles: true }));
        input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(input.value, '');
        assert.equal(w.eval('advancedSearchCount("invoice-search-input")'), 0);
        assert.equal(clearBtn.classList.contains('hidden'), true);

        // Bấm ra ngoài đóng panel nhưng giữ điều kiện đã áp dụng.
        const toggle = doc.getElementById('invoice-search-input-advanced-toggle');
        w.applyAdvancedSearch('invoice-search-input', { product: 'tai nghe' });
        toggle.dispatchEvent(new w.Event('click', { bubbles: true }));
        const panel = doc.getElementById('invoice-search-input-advanced-panel');
        assert.equal(panel.classList.contains('hidden'), false);
        doc.body.dispatchEvent(new w.Event('mousedown', { bubbles: true }));
        assert.equal(panel.classList.contains('hidden'), true, 'bấm ngoài phải đóng panel');
        assert.equal(w.eval('advancedSearchCount("invoice-search-input")'), 1);
    } finally {
        w.close();
    }
});

test('UX/UI v1.20 regression: Exchange modals (E1–E8) and P&L report polish (P1)', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval('setupModalAccessibility();');

        // E1 + E3 + E4 + E6 + E8: multi-qty proportional return, search persistence, IMEI return pills, branch scoping
        w.eval(`
            KVStore.data.settings.branch = ALL_BRANCHES;
            KVStore.data.invoices = [{
                id: 'HD_EX1', code: 'HD_EX1', branch: 'Kalo HCM', status: 'completed',
                time: '26/11/2026 10:00', customer: 'Khách lẻ', phone: '', total: 200000, paid: 200000,
                items: [
                    { code: 'SP_A', name: 'Áo thun', qty: 2, price: 100000, netTotal: 200000, total: 200000 },
                    { code: 'SP_IMEI_OLD', name: 'Máy cũ', qty: 2, price: 500000, netTotal: 1000000, hasImei: true, imeis: ['OLD-1', 'OLD-2'] }
                ]
            }];
            KVStore.data.returns = [];
            KVStore.data.exchanges = [{
                id: 'DH000001', code: 'DH000001', type: 'sale', sourceCode: 'HD_EX1',
                returnCode: 'TH000001', exchangeCode: 'HD_NEW1', net: 50000, time: '26/11/2026 11:00', reason: 'Đổi size'
            }];
            KVStore.data.products = [
                { id: 'p1', code: 'SP_B', name: 'Quần dài', branch: 'Kalo HCM', status: 'active', price: 150000, costPrice: 80000, stock: 5, hasImei: false },
                { id: 'p1_hn', code: 'SP_B', name: 'Quần dài', branch: 'Kalo HN', status: 'active', price: 150000, costPrice: 80000, stock: 8, hasImei: false },
                { id: 'p2', code: 'SP_C', name: 'Giày chạy', branch: 'Kalo HCM', status: 'active', price: 300000, costPrice: 150000, stock: 3, hasImei: false },
                { id: 'p3', code: 'SP_OUT', name: 'Hết hàng', branch: 'Kalo HCM', status: 'active', price: 100000, costPrice: 50000, stock: 0, hasImei: false },
                { id: 'p4', code: 'SP_HN_ONLY', name: 'Chỉ ở HN', branch: 'Kalo HN', status: 'active', price: 100000, costPrice: 50000, stock: 4, hasImei: false }
            ];
            openExchangeModal('HD_EX1');
        `);

        // E6: No duplicate DOM IDs and no wrong-branch products even under ALL_BRANCHES
        assert.equal(doc.querySelectorAll('[id="ex-exch-qty-SP_B"]').length, 1);
        assert.equal(doc.getElementById('ex-exch-qty-SP_HN_ONLY'), null);
        // E8: Out-of-stock excluded & empty phone has no trailing "()"
        assert.equal(doc.getElementById('ex-exch-qty-SP_OUT'), null);
        assert.equal(doc.getElementById('ex-src-customer').textContent, 'Khách lẻ');

        // E1: qty=2 with netTotal=200000 must show 200.000 đ (not 400.000 đ)
        doc.getElementById('ex-ret-chk-0').checked = true;
        w.recalculateExchange();
        assert.match(doc.getElementById('ex-return-value').textContent, /^200\.000 đ$/);

        // E4: Return IMEI pills allow picking specific serial #2
        const retPills = doc.querySelectorAll('#ex-ret-imeis-wrap-1 button[data-ret-serial]');
        assert.equal(retPills.length, 2);
        retPills[0].click(); // deselect OLD-1, keeping only OLD-2
        const retItems = w.collectExchangeReturnItems();
        const imeiRet = retItems.find((r) => r.code === 'SP_IMEI_OLD');
        assert.deepEqual(JSON.parse(JSON.stringify(imeiRet.imeis)), ['OLD-2']);

        // E3: Selecting SP_B survives searching for SP_C
        doc.getElementById('ex-exch-qty-SP_B').value = '1';
        w.recalculateExchange();
        doc.getElementById('ex-product-search').value = 'Giày';
        w.filterExchangeProducts();
        doc.getElementById('ex-exch-qty-SP_C').value = '1';
        const picked = w.collectExchangeItems();
        assert.equal(picked.length, 2);
        assert.ok(picked.some((r) => r.code === 'SP_B' && r.qty === 1));
        assert.ok(picked.some((r) => r.code === 'SP_C' && r.qty === 1));

        // E5: submitExchange catches backend rejection cleanly without unhandled rejection
        w.eval("KVStore.command = async () => { throw new Error('Hết hàng trong kho'); };");
        await w.submitExchange();
        assert.equal(doc.getElementById('ex-submit-btn').disabled, false);

        // E2: Import exchange allows typing NEW supplier IMEI even when stock is 0
        w.eval(`
            KVStore.data.products.push({
                id: 'p_imei0', code: 'SP_IMEI_0', name: 'Đồng hồ GPS', branch: 'Kalo HCM',
                status: 'active', price: 5000000, costPrice: 4000000, stock: 0, hasImei: true, imeis: []
            });
            KVStore.data.imports = [{
                id: 'PN_EX1', code: 'PN_EX1', branch: 'Kalo HCM', status: 'completed', supplier: 'NCC A',
                needPay: 4000000, paid: 4000000,
                items: [{ code: 'SP_IMEI_0', name: 'Đồng hồ GPS', qty: 1, price: 4000000, hasImei: true, imeis: ['FAULTY-1'] }]
            }];
            KVStore.data.import_returns = [];
            openImportExchangeModal('PN_EX1');
        `);
        const newImeiInput = doc.getElementById('imex-exch-imei-input-SP_IMEI_0');
        assert.ok(newImeiInput, 'Import exchange must render textarea for new supplier IMEIs');
        newImeiInput.value = 'NEW-SUP-IMEI-01';
        newImeiInput.oninput();
        assert.equal(doc.getElementById('imex-exch-qty-SP_IMEI_0').value, '1');
        const imexPicked = w.collectImportExchangeItems();
        assert.equal(imexPicked.length, 1);
        assert.deepEqual(JSON.parse(JSON.stringify(imexPicked[0].imeis)), ['NEW-SUP-IMEI-01']);

        // E7: Exchange history renders in Invoice detail accordion
        const invHtml = w.renderInvoiceDetailHtml(w.eval('KVStore.data.invoices[0]'));
        assert.match(invHtml, /DH000001/);
        assert.match(invHtml, /HD_NEW1/);

        // P1: P&L loss row uses rose background (not green) and consistent chart legend
        w.eval(`
            const todayNow = new Date();
            const todayDMY = String(todayNow.getDate()).padStart(2, '0') + '/' + String(todayNow.getMonth() + 1).padStart(2, '0') + '/' + todayNow.getFullYear();
            KVStore.data.settings.branch = 'Kalo HCM';
            KVStore.data.invoices = [{
                id: 'HD_LOSS', code: 'HD_LOSS', branch: 'Kalo HCM', status: 'completed',
                time: todayDMY + ' 09:00', total: 100000, paid: 100000,
                items: [{ code: 'SP_B', name: 'Quần', qty: 1, price: 100000, costPrice: 80000, netTotal: 100000 }]
            }];
            KVStore.data.cashbook = [{
                id: 'PC1', code: 'PC1', type: 'chi', category: 'Chi phí mặt bằng',
                amount: 500000, branch: 'Kalo HCM', time: todayDMY + ' 09:30'
            }];
            switchReportTab('pnl');
        `);
        const totalRow = doc.querySelector('#rep-table-tbody tr:last-child');
        assert.match(totalRow.className, /bg-rose-50/);
        assert.doesNotMatch(totalRow.className, /bg-emerald-50/);
        assert.match(doc.getElementById('rep-main-chart-legend').textContent, /LN trước thuế/);
    } finally {
        w.close();
    }
});

test('UX/UI v1.20 regression: R1 action-dialog, R2 POS deposit, R3 import return, R4 RBAC menu, R5 dirty-check, R8/R9 a11y', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.fetch = async (url) => {
            if (String(url).includes('/api/vtp/config')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        config: {
                            configured: true,
                            baseUrl: 'https://partner.viettelpost.vn',
                            username: '0901234567'
                        }
                    })
                };
            }
            return { ok: true, status: 200, json: async () => ({}) };
        };
        w.eval('setupModalAccessibility(); setupKeyboardShortcuts(); setupAdvancedSearchInputs();');

        // R1: Clicking #action-dialog backdrop with edited input resolves null without recursive dirty dialog
        let dialogRes = 'pending';
        const p = w
            .askAction({
                title: 'Hủy HD001',
                message: 'Xác nhận',
                confirmText: 'Hủy',
                inputLabel: 'Lý do',
                value: 'Đổi ý'
            })
            .then((r) => {
                dialogRes = r;
            });
        doc.getElementById('action-dialog-input').value = 'Khách hủy gấp';
        doc.getElementById('action-dialog').dispatchEvent(
            new w.MouseEvent('click', { bubbles: true })
        );
        await p;
        assert.equal(dialogRes, null);
        assert.equal(doc.getElementById('action-dialog').classList.contains('hidden'), true);

        // R2: POS Delivery "Đặt cọc" keeps prepaid detail visible even when clearing input to empty string
        w.openDeliveryPos();
        w.eval(
            "state.posTabs[state.activePosTab].cart = [{ code: 'SP1', name: 'SP1', qty: 1, price: 1000000 }]; renderPosScreen();"
        );
        w.setPosDeliveryQuickPrepaid('partial');
        assert.equal(
            doc.getElementById('pos-dlv-prepaid-detail').classList.contains('hidden'),
            false
        );
        w.handlePosDeliveryMoneyInput('prepaid', '');
        assert.equal(
            doc.getElementById('pos-dlv-prepaid-detail').classList.contains('hidden'),
            false,
            'Prepaid input must remain visible while user clears/edits deposit amount'
        );

        // R3: Import return modal lets user pick specific IMEI pills & catches backend errors safely
        w.eval(`
            KVStore.data.imports = [{
                id: 'PN_R3', code: 'PN_R3', branch: 'Kalo HCM', status: 'imported',
                nccCode: 'NCC1', nccName: 'NCC R3', needPay: 200000, paid: 200000,
                items: [{ code: 'SP_R3', name: 'Tai nghe R3', qty: 2, price: 100000, hasImei: true, imeis: ['R3-A', 'R3-B'] }]
            }];
            KVStore.data.import_returns = [];
            openImportReturnModal('PN_R3');
        `);
        const impRetPills = doc.querySelectorAll(
            '#imp-ret-imeis-wrap-0 button[data-imp-ret-serial]'
        );
        assert.equal(impRetPills.length, 2);
        impRetPills[0].click(); // deselect R3-A -> keep only R3-B
        const impRetPicked = w.collectImportReturnItems();
        assert.deepEqual(JSON.parse(JSON.stringify(impRetPicked)), [
            { code: 'SP_R3', qty: 1, imeis: ['R3-B'] }
        ]);
        w.eval("KVStore.command = async () => { throw new Error('Lỗi NCC test'); };");
        await w.submitImportReturn();
        assert.equal(doc.getElementById('imp-ret-submit-btn').disabled, false);
        await w.closeModalWithCheck('import-return-modal', true);

        // R4: Limited staff user hides unauthorized items inside #quick-create-menu & sidebar submenus
        w.eval(
            "KVStore.user = { id: 'u_lim', name: 'Staff', role: 'custom', permissions: { pos: true, products: true } }; applyUserPermissionsToUI();"
        );
        const visiblePurchaseItems = Array.from(
            doc.querySelectorAll('#muahang-mega-menu button[data-perm]')
        ).filter((b) => b.style.display !== 'none');
        assert.equal(visiblePurchaseItems.length, 0);
        const visibleQcItems = Array.from(
            doc.querySelectorAll('#quick-create-menu button[data-perm]')
        ).filter((b) => b.style.display !== 'none');
        assert.equal(visibleQcItems.length, 1);
        assert.ok(visibleQcItems[0].textContent.includes('Hàng hóa'));

        // Restore admin user for remaining checks
        w.eval('KVStore.user = fixtureData.users[0]; applyUserPermissionsToUI();');

        // R5a: VTP config modal is NOT dirty right after async load
        await w.openVtpConfigModal();
        assert.equal(w.isModalDirty('vtp-config-modal'), false);
        await w.closeModalWithCheck('vtp-config-modal', true);

        // R5b: Product modal IS dirty after adding/removing product photo
        w.openAddProductModal(w.eval('KVStore.data.products[0].code'));
        assert.equal(w.isModalDirty('product-modal'), false);
        w.eval("currentProductImages.push('/uploads/test.jpg'); renderProductImagePreviews();");
        assert.equal(w.isModalDirty('product-modal'), true);
        await w.closeModalWithCheck('product-modal', true);

        // R8: Advanced search panel anchors left-0 and includes visible labels & clear button
        const advPanel = doc.getElementById('invoice-search-input-advanced-panel');
        assert.match(advPanel.className, /\bleft-0\b/);
        assert.ok(
            advPanel.querySelector('label'),
            'Advanced search fields must have visible labels'
        );
        assert.ok(
            advPanel.querySelector('[data-advanced-clear="invoice-search-input"]'),
            'Advanced search must include a clear-filter button'
        );

        // R9: #import-search-clear-btn keeps its real aria-label ("Xóa tìm kiếm"), NOT "Đóng"
        assert.equal(
            doc.getElementById('import-search-clear-btn').getAttribute('aria-label'),
            'Xóa tìm kiếm'
        );

        // R9: Delivery accordion restores keyboard focus after Enter toggle
        w.eval(`
            KVStore.data.delivery_orders = [{
                id: 'DLV_FOCUS', code: 'GH999', invoiceCode: 'HD999', branch: KVStore.data.settings.branch,
                carrierType: 'viettelpost', receiverName: 'Test', receiverPhone: '090', receiverAddress: 'HCM',
                productTotal: 100000, prepaid: 0, codRequested: 100000, status: 'handed_over', createdAt: new Date().toISOString()
            }];
            switchView('delivery');
        `);
        const dlvRow = doc.querySelector('#delivery-tbody tr[data-export-key="DLV_FOCUS"]');
        dlvRow.focus();
        dlvRow.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        assert.equal(doc.activeElement?.dataset?.exportKey, 'DLV_FOCUS');
    } finally {
        w.close();
    }
});

test('Exchange UX/UI overhaul: filters, distinct badges, history cards, 2-pane workbench, trays, quick filters and IMEI scanner', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        w.eval(`
            KVStore.data.settings.branch = 'Kalo HCM';
            KVStore.data.products = [
                { id: 'p1', code: 'SP1', name: 'Tai nghe Pro', branch: 'Kalo HCM', status: 'active', price: 500000, costPrice: 300000, stock: 5, hasImei: false },
                { id: 'p2', code: 'SP2', name: 'Sạc nhanh', branch: 'Kalo HCM', status: 'active', price: 200000, costPrice: 100000, stock: 10, hasImei: false },
                { id: 'p3', code: 'SP_IM', name: 'Đồng hồ GPS', branch: 'Kalo HCM', status: 'active', price: 3000000, costPrice: 2000000, stock: 1, hasImei: true, imeis: ['IN-STOCK-1'] }
            ];
            KVStore.data.invoices = [
                {
                    id: 'HD_SRC', code: 'HD_SRC', branch: 'Kalo HCM', status: 'completed',
                    time: '26/11/2026 09:00', customer: 'Anh Minh', phone: '0909000111', total: 500000, paid: 500000,
                    items: [{ code: 'SP1', name: 'Tai nghe Pro', qty: 2, price: 250000, netTotal: 500000 }]
                },
                {
                    id: 'HD_NEW', code: 'HD_NEW', branch: 'Kalo HCM', status: 'completed',
                    time: '26/11/2026 10:00', customer: 'Anh Minh', phone: '0909000111', total: 200000, paid: 200000,
                    items: [{ code: 'SP2', name: 'Sạc nhanh', qty: 1, price: 200000, netTotal: 200000 }]
                },
                {
                    id: 'HD_DONE', code: 'HD_DONE', branch: 'Kalo HCM', status: 'completed',
                    time: '26/11/2026 08:00', customer: 'Khách lẻ', phone: '', total: 200000, paid: 200000,
                    items: [{ code: 'SP2', name: 'Sạc nhanh', qty: 1, price: 200000, netTotal: 200000 }]
                }
            ];
            KVStore.data.returns = [
                { id: 'TH_DONE', code: 'TH_DONE', invoiceCode: 'HD_DONE', items: [{ code: 'SP2', qty: 1 }] }
            ];
            KVStore.data.exchanges = [
                {
                    id: 'DH000010', code: 'DH000010', type: 'sale', sourceCode: 'HD_SRC', exchangeCode: 'HD_NEW',
                    returnCode: 'TH000010', returnValue: 250000, exchangeValue: 200000, credit: 200000, net: -50000,
                    method: 'Tiền mặt', cashier: 'Admin', reason: 'Đổi mẫu', time: '26/11/2026 10:00',
                    items: [{ code: 'SP1', name: 'Tai nghe Pro', qty: 1 }],
                    exchangeItems: [{ code: 'SP2', name: 'Sạc nhanh', qty: 1 }]
                },
                {
                    id: 'DH000011', code: 'DH000011', type: 'import', sourceCode: 'PN_SRC', exchangeCode: 'PN_NEW',
                    returnCode: 'PTN00001', returnValue: 2000000, exchangeValue: 2000000, credit: 2000000, net: 0,
                    method: 'Chuyển khoản', cashier: 'Admin', reason: 'Máy lỗi NSX', time: '26/11/2026 11:00',
                    items: [{ code: 'SP_IM', name: 'Đồng hồ GPS', qty: 1, imeis: ['OLD-FAULTY'] }],
                    exchangeItems: [{ code: 'SP_IM', name: 'Đồng hồ GPS', qty: 1, imeis: ['NEW-OK'] }]
                }
            ];
            KVStore.data.imports = [
                {
                    id: 'PN_SRC', code: 'PN_SRC', branch: 'Kalo HCM', status: 'imported',
                    time: '26/11/2026 09:00', nccCode: 'NCC1', nccName: 'NCC A', needPay: 2000000, paid: 1500000,
                    items: [{ code: 'SP_IM', name: 'Đồng hồ GPS', qty: 1, price: 2000000, hasImei: true, imeis: ['IN-STOCK-1'] }]
                },
                {
                    id: 'PN_NEW', code: 'PN_NEW', branch: 'Kalo HCM', status: 'imported',
                    time: '26/11/2026 11:00', nccCode: 'NCC1', nccName: 'NCC A', needPay: 2000000, paid: 2000000,
                    items: [{ code: 'SP_IM', name: 'Đồng hồ GPS', qty: 1, price: 2000000, hasImei: true, imeis: ['NEW-OK'] }]
                }
            ];
            KVStore.data.import_returns = [];
        `);

        // 1. Distinct badges & "Đã đổi hàng" status filter on both Invoices and Imports
        await w.setInvoiceStatusFilter('exchanged');
        const invRows = Array.from(doc.querySelectorAll('#invoice-tbody tr[data-export-key]'));
        assert.equal(
            invRows.length,
            2,
            'Exchanged invoice filter must show source + replacement invoices'
        );
        assert.match(invRows[0].textContent, /Đã đổi → HD_NEW/);
        assert.match(invRows[1].textContent, /Đổi từ HD_SRC/);

        doc.getElementById('import-status-filter').value = 'exchanged';
        w.renderImports();
        const impRows = Array.from(doc.querySelectorAll('#import-tbody tr[data-export-key]'));
        assert.equal(
            impRows.length,
            2,
            'Exchanged import filter must show source + replacement imports'
        );
        assert.match(impRows[0].textContent, /Đã đổi → PN_NEW/);
        assert.match(impRows[1].textContent, /Đổi từ PN_SRC/);

        // 2. Invoice detail clearly distinguishes "Đổi hàng" vs "Trả hàng", disables when fully returned, and renders rich history card
        const srcHtml = w.renderInvoiceDetailHtml(w.eval('KVStore.data.invoices[0]'));
        assert.match(srcHtml, /Trả hàng/);
        assert.doesNotMatch(srcHtml, /Đổi trả hàng/);
        assert.match(srcHtml, /jumpToExchangeDocument\('sale', 'HD_NEW'\)/);
        assert.match(srcHtml, /Tai nghe Pro/);
        assert.match(srcHtml, /Sạc nhanh/);

        const doneHtml = w.renderInvoiceDetailHtml(w.eval('KVStore.data.invoices[2]'));
        assert.match(doneHtml, /Đã đổi\/trả hết/);
        w.openExchangeModal('HD_DONE');
        assert.equal(doc.getElementById('exchange-modal').classList.contains('hidden'), true);

        // 3. Customer Exchange 2-Pane Workbench: toggle all, selected tray, quick filter "same", segmented payment, quick reason, live steps
        w.openExchangeModal('HD_SRC');
        assert.equal(doc.getElementById('exchange-modal').classList.contains('hidden'), false);
        w.toggleAllExchangeReturnItems();
        assert.equal(doc.getElementById('ex-ret-chk-0').checked, true);
        assert.match(doc.getElementById('ex-ret-line-0').textContent, /500\.000 đ/);
        assert.match(doc.getElementById('ex-ret-toggle-all-btn').textContent, /Bỏ chọn tất cả/);

        w.setExchangeProductFilter('same');
        assert.ok(doc.getElementById('ex-exch-qty-SP1'));
        assert.equal(
            doc.getElementById('ex-exch-qty-SP2'),
            null,
            'Filter "same" must only show SP1'
        );

        w.setExchangeProductFilter('all');
        doc.getElementById('ex-exch-qty-SP2').value = '2';
        w.recalculateExchange();
        assert.equal(doc.getElementById('ex-selected-tray').classList.contains('hidden'), false);
        assert.match(doc.getElementById('ex-selected-tray').textContent, /Sạc nhanh/);
        assert.match(doc.getElementById('ex-footer-hint').textContent, /Trả 2 SP → Đổi 2 SP/);

        w.setExchangeMethod('sale', 'transfer');
        assert.equal(doc.getElementById('ex-method').value, 'transfer');
        w.pickExchangeReason('ex-reason', 'Đổi mẫu / màu');
        assert.equal(doc.getElementById('ex-reason').value, 'Đổi mẫu / màu');

        w.removeExchangeSelectedItem('SP2');
        assert.equal(doc.getElementById('ex-selected-tray').classList.contains('hidden'), true);
        assert.equal(w.collectExchangeItems().length, 0);

        // 4. Import Exchange 2-Pane Workbench: debt badge, quick IMEI scan + duplicate warning banner
        w.openImportExchangeModal('PN_SRC');
        assert.equal(
            doc.getElementById('import-exchange-modal').classList.contains('hidden'),
            false
        );
        assert.equal(doc.getElementById('imex-src-debt-badge').classList.contains('hidden'), false);
        assert.match(doc.getElementById('imex-src-debt-badge').textContent, /500\.000 đ/);

        const imeiTextarea = doc.getElementById('imex-exch-imei-input-SP_IM');
        imeiTextarea.value = 'IN-STOCK-1';
        imeiTextarea.oninput();
        assert.equal(doc.getElementById('imex-warning-box').classList.contains('hidden'), false);
        assert.match(doc.getElementById('imex-warning-box').textContent, /IN-STOCK-1/);

        imeiTextarea.value = 'BRAND-NEW-SERIAL-99';
        imeiTextarea.oninput();
        assert.equal(doc.getElementById('imex-warning-box').classList.contains('hidden'), true);
        assert.equal(doc.getElementById('imex-selected-tray').classList.contains('hidden'), false);
        assert.match(doc.getElementById('imex-selected-tray').textContent, /BRAND-NEW-SERIAL-99/);

        // 5. Checkbox CSS inside .kv-modal must NOT be overridden by :read-only, and clicking 1-IMEI pill checks row checkbox
        const styleText = Array.from(doc.querySelectorAll('style'))
            .map((s) => s.textContent)
            .join('\n');
        assert.doesNotMatch(
            styleText,
            /\.kv-modal\s+input:read-only\b/,
            '.kv-modal input:read-only would wipe out checked background of .kv-checkbox!'
        );
        const imexPill = doc.querySelector('#imex-ret-imeis-wrap-0 button[data-imex-ret-serial]');
        assert.equal(doc.getElementById('imex-ret-chk-0').checked, false);
        imexPill.click();
        assert.equal(
            doc.getElementById('imex-ret-chk-0').checked,
            true,
            'Clicking the single IMEI pill on an unchecked row must check the row checkbox'
        );
    } finally {
        w.close();
    }
});

test('Create transfer modal searches products by name at the sending branch and supports keyboard and click selection', () => {
    const w = browser().window;
    try {
        const doc = w.document;
        w.setupKeyboardShortcuts();
        w.eval(`
            KVStore.data.settings.branch = 'Kalo HCM';
            KVStore.data.branches = [
                { id: 'CN01', name: 'Kalo HCM', isDefault: true },
                { id: 'CN02', name: 'Chi nhánh Hà Nội' }
            ];
            KVStore.data.products = [
                { branch: 'Chi nhánh Hà Nội', code: 'HN1', name: 'Đồng hồ đỏ', stock: 5 },
                { branch: 'Kalo HCM', code: 'DH1', name: 'Đồng hồ xanh', stock: 0 },
                { branch: 'Kalo HCM', code: 'DH2', name: 'Đồng hồ đỏ', stock: 2, costPrice: 100 },
                { branch: 'Kalo HCM', code: 'SC1', name: 'Củ sạc nhanh', stock: 3, costPrice: 50 }
            ];
            openCreateTransferModal();
        `);
        const modal = doc.getElementById('create-transfer-modal');
        const input = doc.querySelector('#create-transfer-modal input[role="combobox"]');
        const list = doc.getElementById(input.getAttribute('aria-controls'));
        const search = (value) => {
            input.value = value;
            input.dispatchEvent(new w.Event('input', { bubbles: true }));
        };
        const press = (key) => {
            input.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true }));
        };

        // Typing without Vietnamese accents matches accented names of the sending branch.
        input.focus();
        search('dong ho do');
        assert.equal(input.getAttribute('aria-expanded'), 'true');
        assert.equal(list.querySelectorAll('[role="option"]').length, 1);
        assert.match(list.textContent, /DH2/);
        assert.match(list.textContent, /Tồn: 2/);
        search('HN1');
        assert.equal(list.querySelectorAll('[role="option"]').length, 0);
        assert.match(list.textContent, /Không tìm thấy hàng hóa phù hợp/);

        // Enter adds the highlighted option and clears the search box for the next product.
        search('dong ho do');
        press('Enter');
        assert.match(doc.getElementById('transfer-items-tbody').textContent, /DH2/);
        assert.equal(input.value, '');
        assert.equal(input.getAttribute('aria-expanded'), 'false');
        assert.equal(doc.activeElement, input);

        // Clicking an option adds it; choosing it again raises quantity within stock.
        search('cu sac');
        list.querySelector('[role="option"]').click();
        search('SC1');
        list.querySelector('[role="option"]').click();
        assert.equal(doc.getElementById('transfer-sum-count').textContent, '2');
        assert.equal(doc.getElementById('transfer-sum-qty').textContent, '3');
        assert.equal(doc.getElementById('transfer-sum-total').textContent, '200 đ');

        // Escape closes only the suggestion list, not the transfer modal.
        search('dong ho');
        press('Escape');
        assert.equal(input.getAttribute('aria-expanded'), 'false');
        assert.ok(list.classList.contains('hidden'));
        assert.equal(modal.classList.contains('hidden'), false);

        // Blurring the input also closes the list; focusing it again reopens it.
        doc.getElementById('transfer-note-input').focus();
        input.focus();
        assert.equal(input.getAttribute('aria-expanded'), 'true');
        doc.getElementById('transfer-note-input').focus();
        assert.equal(input.getAttribute('aria-expanded'), 'false');
        assert.ok(list.classList.contains('hidden'));
    } finally {
        w.close();
    }
});

test('UI consistency audit fixes: tokens, unified toolbars/tables, return modals, single collapse button, form close guards and admin SVGs', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        const nodePath = require('path');
        const htmlSrc = fs.readFileSync(nodePath.join(__dirname, '..', 'index.html'), 'utf8');
        const adminHtml = fs.readFileSync(nodePath.join(__dirname, '..', 'admin.html'), 'utf8');

        // 1. No legacy #c4242a red color and proper border-radius scale (.rounded-md = 6px)
        assert.doesNotMatch(htmlSrc, /#c4242a/i);
        assert.match(htmlSrc, /\.rounded-md\s*\{\s*border-radius:\s*6px\s*!important;/);

        // 2. Unified Delivery toolbar buttons & glass-panel table, clean Invoices sticky-th
        assert.ok(
            doc.getElementById('delivery-open-pos-btn').classList.contains('glass-btn-primary')
        );
        assert.ok(doc.getElementById('delivery-refresh').classList.contains('glass-btn-secondary'));
        assert.ok(
            doc.getElementById('delivery-batch-label-btn').classList.contains('glass-btn-secondary')
        );
        assert.ok(doc.querySelector('#view-delivery .glass-panel'));
        const invTheadTr = doc.querySelector('#view-invoices thead tr');
        assert.equal(invTheadTr.className.trim(), 'sticky-th');

        // 3. Return modals share toggle-all, quick reason chips, and closeModalWithCheck
        w.eval(`
            KVStore.data.invoices = [{
                id: 'I_RET', code: 'I_RET', branch: 'Kalo HCM', status: 'completed',
                time: '26/11/2026 10:00', customer: 'Khách A', phone: '090', total: 200000, paid: 200000,
                items: [{ code: 'SP1', name: 'SP 1', qty: 2, price: 100000, netTotal: 200000 }]
            }];
            KVStore.data.returns = [];
            openReturnModal('I_RET');
        `);
        assert.equal(doc.getElementById('ret-chk-0').checked, true);
        w.toggleAllReturnItems();
        assert.equal(doc.getElementById('ret-chk-0').checked, false);
        w.toggleAllReturnItems();
        assert.equal(doc.getElementById('ret-chk-0').checked, true);

        // 4. Product, Stocktake, Transfer detail accordions each have exactly 1 "Thu gọn" button
        const prodHtml = w.renderProductDetailHtml({
            id: 'p1',
            code: 'SP1',
            name: 'Tai nghe',
            category: 'Chung',
            unit: 'Chiếc',
            price: 100000,
            costPrice: 60000,
            stock: 5,
            branchStocks: []
        });
        assert.equal((prodHtml.match(/collapseExpandedRow/g) || []).length, 1);
        const stHtml = w.renderStocktakeDetailHtml({
            id: 'KK1',
            code: 'KK1',
            status: 'balanced',
            items: []
        });
        assert.equal((stHtml.match(/collapseExpandedRow/g) || []).length, 1);
        const tfHtml = w.renderTransferDetailHtml({
            id: 'CK1',
            code: 'CK1',
            status: 'completed',
            fromBranch: 'A',
            toBranch: 'B',
            items: []
        });
        assert.equal((tfHtml.match(/collapseExpandedRow/g) || []).length, 1);

        // 5. Form modals route close/cancel buttons via closeModalWithCheck
        for (const id of [
            'product-modal',
            'customer-modal',
            'supplier-modal',
            'return-modal',
            'import-return-modal',
            'vtp-config-modal'
        ]) {
            assert.match(htmlSrc, new RegExp(`closeModalWithCheck\\('${id}'\\)`));
        }

        // 6. Admin portal uses SVG icons instead of raw eye/clipboard emojis
        assert.doesNotMatch(adminHtml, /👁|📋/);
    } finally {
        w.close();
    }
});

test('DreamsPOS UI redesign: theme tokens, collapsible sidebar, quick-create RBAC, global Cmd+K search, 4-color KPI dashboard, and POS in-cart green cards', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        const nodePath = require('path');
        const htmlSrc = fs.readFileSync(nodePath.join(__dirname, '..', 'index.html'), 'utf8');
        const adminCss = fs.readFileSync(nodePath.join(__dirname, '..', 'admin.css'), 'utf8');

        // 1. Authentic DreamsPOS tokens in index.html & admin.css
        assert.match(htmlSrc, /--dp-primary:\s*#fe9f43/i);
        assert.match(htmlSrc, /--dp-navy:\s*#092c4c/i);
        assert.match(adminCss, /--brand-primary:\s*#fe9f43/i);

        // 2. Collapsible Left Sidebar & mobile drawer toggle
        assert.ok(doc.getElementById('app-sidebar'));
        assert.ok(doc.getElementById('sidebar-toggle-btn'));
        assert.equal(doc.body.classList.contains('mini-sidebar'), false);
        w.toggleSidebarCollapse();
        assert.equal(doc.body.classList.contains('mini-sidebar'), true);
        w.toggleSidebarCollapse(false);
        assert.equal(doc.body.classList.contains('mini-sidebar'), false);
        w.toggleMobileSidebar(true);
        assert.equal(doc.body.classList.contains('mobile-sidebar-open'), true);
        w.toggleMobileSidebar(false);
        assert.equal(doc.body.classList.contains('mobile-sidebar-open'), false);

        // 3. Quick-create popover & RBAC filtering
        const qcBtn = doc.getElementById('quick-create-btn');
        const qcMenu = doc.getElementById('quick-create-menu');
        assert.ok(qcBtn && qcMenu);
        assert.equal(qcMenu.classList.contains('hidden'), true);
        w.toggleQuickCreateMenu();
        assert.equal(qcMenu.classList.contains('hidden'), false);
        assert.equal(qcBtn.getAttribute('aria-expanded'), 'true');
        w.toggleQuickCreateMenu(false);
        assert.equal(qcMenu.classList.contains('hidden'), true);

        // 4. Global Cmd+K search finds views and switches cleanly
        w.handleGlobalCmdSearch('Báo cáo');
        const cmdDrop = doc.getElementById('global-cmd-dropdown');
        assert.equal(cmdDrop.classList.contains('hidden'), false);
        assert.ok(cmdDrop.textContent.includes('Báo cáo'));
        w.executeGlobalCmdItem(0);
        assert.equal(cmdDrop.classList.contains('hidden'), true);
        assert.equal(doc.getElementById('nav-reports').classList.contains('nav-item-active'), true);

        // 5. Dashboard 4-color KPI row, quick period pills, and DreamsPOS stacked Sales & Purchase chart
        w.switchView('dashboard');
        const todayNow = new Date();
        const dd = String(todayNow.getDate()).padStart(2, '0');
        const mm = String(todayNow.getMonth() + 1).padStart(2, '0');
        const yyyy = todayNow.getFullYear();
        w.eval(`
            KVStore.data.invoices = [{
                id: 'INV_CH1', code: 'HDCH1', branch: getCurrentBranch(), status: 'completed',
                time: '${dd}/${mm}/${yyyy} 10:15', customer: 'Khách A', total: 12000000, paid: 12000000, items: []
            }];
            KVStore.data.imports = [{
                id: 'IMP_CH1', code: 'PNCH1', branch: getCurrentBranch(), status: 'imported',
                time: '${dd}/${mm}/${yyyy} 11:20', supplier: 'NCC A', needPay: 8000000, paid: 8000000, items: []
            }];
            KVStore.data.returns = [];
        `);
        w.setDashboardPeriod('7days');
        assert.equal(doc.getElementById('dash-period-select').value, '7days');
        const activePill = doc.querySelector('#dash-period-pills [data-dash-period="7days"]');
        assert.ok(activePill.classList.contains('bg-[#FE9F43]'));
        assert.equal(doc.getElementById('dash-period-sales-total').textContent, '12.000.000 đ');
        assert.equal(doc.getElementById('dash-period-purchase-total').textContent, '8.000.000 đ');
        assert.ok(doc.getElementById('dashboard-chart-y-75'));
        assert.ok(doc.getElementById('dashboard-chart-y-25'));
        const barsHtml = doc.getElementById('dashboard-bars-container').innerHTML;
        assert.ok(
            barsHtml.includes('bg-[#FDE2C4]'),
            'Stacked bar renders DreamsPOS apricot purchase segment'
        );
        assert.ok(
            barsHtml.includes('bg-[#FE9F43]'),
            'Stacked bar renders DreamsPOS orange sales segment'
        );
        // 1D mode renders 12 two-hour slots matching DreamsPOS and active pill never mixes pale hover
        w.setDashboardPeriod('today');
        assert.equal(doc.querySelectorAll('#dashboard-bars-container > div').length, 12);
        const todayPill = doc.querySelector('#dash-period-pills [data-dash-period="today"]');
        assert.equal(todayPill.classList.contains('bg-[#FE9F43]'), true);
        assert.equal(todayPill.classList.contains('hover:bg-[#F9FAFB]'), false);

        // 6. POS live clock & green in-cart product card selection highlight
        w.eval(`
            KVStore.data.products = [{
                id: 'P_DP1', code: 'DP01', name: 'Tai nghe DreamsPOS', category: 'Phụ kiện',
                branch: getCurrentBranch(), price: 350000, costPrice: 200000, stock: 10, status: 'active'
            }];
            state.posShowCatalog = true;
            state.posTabs[0].cart = [];
            switchView('pos');
        `);
        const clockText = doc.getElementById('pos-live-clock-text')?.textContent || '';
        assert.match(clockText, /^\d{2}:\d{2}:\d{2}$/);
        let card = doc.querySelector('#pos-product-grid [data-product-code="DP01"]');
        assert.ok(card);
        assert.equal(card.dataset.inCart, 'false');

        w.handlePosCardClick('DP01');
        card = doc.querySelector('#pos-product-grid [data-product-code="DP01"]');
        assert.equal(card.dataset.inCart, 'true');
        assert.ok(card.className.includes('border-[#3EB780]'));
        assert.ok(card.textContent.includes('✓ 1'));
    } finally {
        w.close();
    }
});

test('Executive DreamsPOS Dashboard (Package 1): Tier-2 financial/debt KPIs, Overall Info + SVG Donut, Low Stock, Recent Sales, Smart Alert Banner, drill-down and RBAC', async () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;
        const todayNow = new Date();
        const dd = String(todayNow.getDate()).padStart(2, '0');
        const mm = String(todayNow.getMonth() + 1).padStart(2, '0');
        const yyyy = todayNow.getFullYear();

        w.eval(`
            const br = getCurrentBranch();
            KVStore.data.products = [
                { id: 'P1', code: 'SP-LOW', name: 'Pin dự phòng', branch: br, status: 'active', stock: 2, minStock: 5, price: 500000, costPrice: 300000 },
                { id: 'P2', code: 'SP-OUT', name: 'Dây đeo đồng hồ', branch: br, status: 'active', stock: 0, minStock: 3, price: 200000, costPrice: 100000 },
                { id: 'P3', code: 'SP-OK', name: 'Garmin Watch', branch: br, status: 'active', stock: 20, minStock: 2, price: 10000000, costPrice: 7000000 }
            ];
            KVStore.data.customers = [
                { id: 'C1', code: 'KH1', name: 'Anh Minh', phone: '0901111111', debt: 2500000 },
                { id: 'C2', code: 'KH2', name: 'Chị Lan', phone: '0902222222', debt: 0 }
            ];
            KVStore.data.suppliers = [
                { id: 'S1', code: 'NCC1', name: 'Garmin VN', debt: 15000000 }
            ];
            KVStore.data.cashbook = [
                { id: 'CB1', code: 'PT1', branch: br, type: 'thu', amount: 18000000, method: 'Tiền mặt', time: '${dd}/${mm}/${yyyy} 09:00' },
                { id: 'CB2', code: 'PC1', branch: br, type: 'chi', amount: 3000000, method: 'Chuyển khoản', time: '${dd}/${mm}/${yyyy} 09:30' }
            ];
            KVStore.data.invoices = [
                {
                    id: 'INV1', code: 'HD-EX1', branch: br, status: 'completed', channel: 'counter',
                    paymentMethod: 'transfer', time: '${dd}/${mm}/${yyyy} 10:00', customer: 'Anh Minh', phone: '0901111111',
                    total: 10000000, paid: 10000000,
                    items: [{ code: 'SP-OK', name: 'Garmin Watch', qty: 1, price: 10000000, costPrice: 7000000 }]
                },
                {
                    id: 'INV2', code: 'HD-EX2', branch: br, status: 'completed', channel: 'delivery',
                    paymentMethod: 'cash', time: '${dd}/${mm}/${yyyy} 11:00', customer: 'Chị Lan', phone: '0902222222',
                    total: 500000, paid: 500000,
                    items: [{ code: 'SP-LOW', name: 'Pin dự phòng', qty: 1, price: 500000, costPrice: 300000 }]
                }
            ];
            KVStore.data.returns = [];
            KVStore.data.imports = [];
            KVStore.data.delivery_orders = [
                { id: 'DO1', code: 'GH1', branch: br, status: 'handed_over', codRequested: 500000 }
            ];
            switchView('dashboard');
            setDashboardPeriod('this_month');
        `);

        // 1. Tier-2 Financial & Debt KPIs
        assert.equal(doc.getElementById('dash-fin-profit').textContent, '3.200.000 đ');
        assert.equal(doc.getElementById('dash-fin-cust-debt').textContent, '2.500.000 đ');
        assert.ok(doc.getElementById('dash-fin-cust-debtors').textContent.includes('1 khách'));
        assert.equal(doc.getElementById('dash-fin-sup-debt').textContent, '15.000.000 đ');
        assert.equal(doc.getElementById('dash-fin-cash-fund').textContent, '15.000.000 đ');

        // 2. Overall Info 3 tiles + SVG Donut mode switching
        assert.equal(doc.getElementById('dash-info-suppliers').textContent, '1');
        assert.equal(doc.getElementById('dash-info-customers').textContent, '2');
        assert.equal(doc.getElementById('dash-info-deliveries').textContent, '1');
        assert.ok(doc.querySelector('#dash-donut-svg svg circle'));
        assert.ok(doc.getElementById('dash-donut-legend').textContent.includes('Chuyển khoản'));
        w.setDashboardDonutMode('channel');
        assert.ok(doc.getElementById('dash-donut-legend').textContent.includes('Bán tại quầy'));
        assert.ok(doc.getElementById('dash-donut-legend').textContent.includes('Bán giao hàng'));

        // 3. Low Stock widget, Smart Alert Banner, and Recent Sales
        assert.equal(doc.getElementById('dash-alert-banner').classList.contains('hidden'), false);
        assert.ok(doc.getElementById('dash-alert-text').textContent.includes('1 SP hết hàng'));
        assert.ok(
            doc.getElementById('dash-alert-text').textContent.includes('1 vận đơn chờ đối soát COD')
        );
        assert.ok(
            doc.getElementById('dash-low-stock-list').textContent.includes('Dây đeo đồng hồ')
        );
        assert.ok(doc.getElementById('dash-low-stock-list').textContent.includes('Pin dự phòng'));
        assert.ok(doc.getElementById('dash-recent-sales-list').textContent.includes('HD-EX1'));
        assert.ok(doc.getElementById('dash-recent-sales-list').textContent.includes('HD-EX2'));

        // 4. Drill-down click navigates cleanly to invoices filtered by today & dashOpenInvoice opens specific invoice
        w.dashDrillTo('invoices_today');
        assert.equal(
            doc.getElementById('nav-invoices').classList.contains('nav-item-active'),
            true
        );
        assert.equal(doc.getElementById('invoice-date-filter').value, 'today');

        w.switchView('dashboard');
        await w.dashOpenInvoice('HD-EX1');
        assert.equal(
            doc.getElementById('nav-invoices').classList.contains('nav-item-active'),
            true
        );
        assert.equal(doc.getElementById('invoice-search-input').value, 'HD-EX1');
        assert.equal(doc.getElementById('invoice-date-filter').value, 'all');
        assert.equal(doc.getElementById('dash-donut-total-footer').textContent, '10.500.000 đ');

        // 5. RBAC hides restricted Tier-2 financial cards for limited staff
        w.eval(`
            KVStore.user = { id: 'u_lim', username: 'staff1', role: 'staff', permissions: { dashboard: true, invoices: true } };
            switchView('dashboard');
        `);
        assert.equal(doc.getElementById('dash-fin-card-profit').style.display, 'none');
        assert.equal(doc.getElementById('dash-fin-card-fund').style.display, 'none');
        assert.equal(doc.getElementById('dash-purchase-subcard').style.display, 'none');
    } finally {
        w.close();
    }
});

test('Deep cleanup regression: removed dead modals & nav-more, 3x3 quick-create, live alert bell, direct printMarkup slips, and zero #0066cc tokens', () => {
    const dom = browser(),
        w = dom.window;
    try {
        const doc = w.document;

        // 1. All 6 legacy dead modals and redundant #nav-more are removed from DOM
        for (const removedId of [
            'product-detail-modal',
            'invoice-detail-modal',
            'import-detail-modal',
            'import-item-imei-modal',
            'stocktake-detail-modal',
            'transfer-detail-modal',
            'nav-more-dropdown-wrapper'
        ]) {
            assert.equal(doc.getElementById(removedId), null, `#${removedId} should be removed`);
        }

        // 2. Quick-create popover contains exact 3x3 (9) pure creation items
        const qcButtons = doc.querySelectorAll('#quick-create-menu button[data-perm]');
        assert.equal(qcButtons.length, 9);
        assert.ok(!doc.getElementById('quick-create-menu').textContent.includes('Kho chung'));

        // 3. Live Header Alert Bell updates badge & popover from real low-stock & unsettled COD
        const br = w.eval('getCurrentBranch()');
        w.eval(`
            KVStore.data.products = [
                { id: 'P_BELL_1', code: 'SP-B1', name: 'Tai nghe', branch: '${br}', status: 'active', stock: 0, minStock: 3, price: 100000 }
            ];
            KVStore.data.delivery_orders = [
                { id: 'D_BELL_1', code: 'GH-B1', branch: '${br}', status: 'handed_over', codRequested: 350000 }
            ];
            renderHeaderNotifications();
        `);
        const bellBadge = doc.getElementById('header-notification-badge');
        assert.equal(bellBadge.classList.contains('hidden'), false);
        assert.equal(bellBadge.textContent, '2');
        w.toggleHeaderNotifications(true);
        const bellMenu = doc.getElementById('header-notification-menu');
        assert.equal(bellMenu.classList.contains('hidden'), false);
        assert.ok(bellMenu.textContent.includes('1 sản phẩm đã hết hàng'));
        assert.ok(bellMenu.textContent.includes('1 vận đơn chờ đối soát COD'));

        // 4. Direct printMarkup slip printers render #print-root cleanly without hidden modals
        w.eval(`
            KVStore.data.imports = [{
                id: 'IMP_PR1', code: 'PN-PRINT-1', branch: '${br}', nccName: 'Apple VN',
                time: '27/11/2026 09:00', needPay: 5000000, paid: 2000000, status: 'imported',
                items: [{ code: 'SP-B1', name: 'Tai nghe <script>x</script>', qty: 2, price: 2500000, total: 5000000 }]
            }];
            KVStore.data.stocktakes = [{
                id: 'ST_PR1', code: 'KK-PRINT-1', branch: '${br}', cashier: 'Admin', status: 'draft',
                items: [{ code: 'SP-B1', name: 'Tai nghe', systemStock: 5, actualStock: 4, variance: -1, reason: 'Thiếu' }]
            }];
            KVStore.data.transfers = [{
                id: 'TF_PR1', code: 'CK-PRINT-1', fromBranch: '${br}', toBranch: 'CN2', cashier: 'Admin', status: 'shipping',
                items: [{ code: 'SP-B1', name: 'Tai nghe', qty: 1, price: 100000, total: 100000 }]
            }];
        `);
        w.printImportReceipt('PN-PRINT-1');
        let printRoot = doc.getElementById('print-root');
        assert.ok(printRoot && printRoot.textContent.includes('PN-PRINT-1'));
        assert.equal(printRoot.querySelector('script'), null);

        w.printStocktakeReceipt('ST_PR1');
        printRoot = doc.getElementById('print-root');
        assert.ok(printRoot && printRoot.textContent.includes('KK-PRINT-1'));

        w.printTransferReceipt('TF_PR1');
        printRoot = doc.getElementById('print-root');
        assert.ok(printRoot && printRoot.textContent.includes('CK-PRINT-1'));

        // 5. Zero legacy #0066cc blue tokens remain in index.html, app.js, or app-reports.js
        for (const f of ['index.html', 'app.js', 'app-reports.js']) {
            const src = fs.readFileSync(f, 'utf8');
            assert.equal(/#0066cc/i.test(src), false, `${f} must not contain legacy #0066cc`);
            assert.equal(/bg-blue-50\/50/.test(src), false, `${f} must not contain bg-blue-50/50`);
        }

        // 6. index.html structural integrity: 0 duplicate IDs & balanced <div> tags
        const htmlSrc = fs.readFileSync('index.html', 'utf8');
        const idCounts = new Map();
        for (const m of htmlSrc.matchAll(/\bid="([^"]+)"/g)) {
            idCounts.set(m[1], (idCounts.get(m[1]) || 0) + 1);
        }
        const dupIds = [...idCounts.entries()].filter(([, c]) => c > 1);
        assert.deepEqual(dupIds, [], 'index.html must not contain duplicate IDs');
        const bodySlice = htmlSrc.slice(htmlSrc.indexOf('<body'));
        assert.equal(
            (bodySlice.match(/<div\b/g) || []).length,
            (bodySlice.match(/<\/div>/g) || []).length,
            'index.html body <div> tags must be strictly balanced'
        );
    } finally {
        w.close();
    }
});

test('App boot loader replaces login-screen flash on reload for authenticated and unauthenticated sessions', async () => {
    // 1. Authenticated reload: boot loader shows initially, login-screen stays hidden throughout
    const domAuthed = browser();
    try {
        const w = domAuthed.window;
        const doc = w.document;
        const loader = doc.getElementById('app-boot-loader');
        const login = doc.getElementById('login-screen');
        const mgmt = doc.getElementById('management-layout');
        const pos = doc.getElementById('pos-layout');

        assert.ok(loader, 'boot loader exists');
        assert.equal(loader.parentElement, doc.body, 'boot loader must be a direct child of body');
        assert.equal(loader.classList.contains('hidden'), false, 'boot loader is visible initially');
        assert.equal(loader.getAttribute('aria-busy'), 'true');
        assert.equal(login.classList.contains('hidden'), true, 'login screen starts hidden');
        assert.equal(mgmt.classList.contains('hidden'), true, 'management layout starts hidden');
        assert.equal(pos.classList.contains('hidden'), true, 'pos layout starts hidden');

        let loginFlashed = false;
        w.eval(`
            KVStore.init = async () => true;
        `);
        const origShow = w.showLoginScreen;
        w.showLoginScreen = (show) => {
            if (show) loginFlashed = true;
            return origShow(show);
        };
        await w.initApp();

        assert.equal(loginFlashed, false, 'login screen must never flash during authenticated reload');
        assert.equal(login.classList.contains('hidden'), true, 'login screen remains hidden');
        assert.equal(loader.classList.contains('hidden'), true, 'boot loader hides after init');
        assert.equal(loader.getAttribute('aria-busy'), 'false');
        assert.equal(mgmt.classList.contains('hidden'), false, 'management layout becomes visible');
    } finally {
        domAuthed.window.close();
    }

    // 2. Unauthenticated reload: boot loader hides and login screen appears without revealing app layout
    const domGuest = browser();
    try {
        const w = domGuest.window;
        const doc = w.document;
        const loader = doc.getElementById('app-boot-loader');
        const login = doc.getElementById('login-screen');
        const mgmt = doc.getElementById('management-layout');

        w.eval('KVStore.user = null; KVStore.init = async () => false;');
        await w.initApp();

        assert.equal(loader.classList.contains('hidden'), true, 'boot loader hides for guest');
        assert.equal(login.classList.contains('hidden'), false, 'login screen becomes visible');
        assert.equal(mgmt.classList.contains('hidden'), true, 'management layout remains hidden');
    } finally {
        domGuest.window.close();
    }

    // 3. Unexpected init failure: boot loader still dismisses via finally guard
    const domErr = browser();
    try {
        const w = domErr.window;
        const loader = w.document.getElementById('app-boot-loader');
        w.eval('KVStore.init = async () => { throw new Error("network"); };');
        await assert.rejects(() => w.initApp(), /network/);
        assert.equal(loader.classList.contains('hidden'), true, 'boot loader never gets stuck');
    } finally {
        domErr.window.close();
    }
});
