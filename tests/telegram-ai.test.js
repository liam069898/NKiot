'use strict';
require('./test-env');
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Readable } = require('node:stream');
const { JSDOM } = require('jsdom');

const db = require('../db');
const app = require('../application');
const server = require('../server');
const delivery = require('../delivery-service');
const bank = require('../bank-service');
const tgConfig = require('../telegram-ai-config');
const tgService = require('../telegram-ai-service');
const { hashPassword } = require('../security');
const { RETAIL_CUSTOMER_CODE } = require('../constants');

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

const origFetch = globalThis.fetch;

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

async function loginAs(username, password) {
    const res = await reqRes('POST', '/api/login', { username, password });
    assert.equal(res.status, 200);
    const cookie = String(res.headers['set-cookie'] || '').split(';')[0];
    return { cookie, csrf: res.json.csrfToken, user: res.json.user };
}

function seedFixture() {
    db.initDb();
    server.__resetSessionCacheForTest();
    tgService.resetRateLimits();
    const d = db.getDb();
    d.exec(`
        DELETE FROM telegram_links;
        DELETE FROM telegram_pair_codes;
        DELETE FROM telegram_pending_actions;
        DELETE FROM telegram_messages;
        DELETE FROM app_meta WHERE key='tg_analysis_audit';
        DELETE FROM app_meta WHERE key IN ('tg_ai_config', 'tg_ai_enc_key', 'tenant_status', 'bank_sepay_config');
        DELETE FROM bank_transaction_allocations;
        DELETE FROM bank_reconciliation_history;
        DELETE FROM bank_transactions;
        DELETE FROM bank_opening_balances;
        DELETE FROM bank_sync_state;
        DELETE FROM bank_accounts;
        DELETE FROM public_catalog_items;
        DELETE FROM public_catalogs;
    `);
    const data = db.getAllData();
    const todayStr = (() => {
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} 09:30`;
    })();
    data.branches = [
        {
            id: 'BR-A',
            code: 'CN01',
            name: 'Chi nhánh A',
            address: '1 Lê Lợi',
            phone: '0901',
            isDefault: true
        },
        {
            id: 'BR-B',
            code: 'CN02',
            name: 'Chi nhánh B',
            address: '2 Lê Lợi',
            phone: '0902',
            isDefault: false
        }
    ];
    data.users = [
        {
            id: 'U-ADMIN',
            code: 'NV01',
            name: 'Chủ Shop',
            username: 'admin',
            password: hashPassword('AdminPass123!'),
            phone: '0900000001',
            role: 'admin',
            roleName: 'Quản trị viên',
            status: 'active',
            permissions: {},
            branch: 'Chi nhánh A',
            branches: ['Chi nhánh A', 'Chi nhánh B']
        },
        {
            id: 'U-STAFF-A',
            code: 'NV02',
            name: 'Nhân viên A',
            username: 'staffa',
            password: hashPassword('StaffPass123!'),
            phone: '0900000002',
            role: 'staff',
            roleName: 'Thu ngân',
            status: 'active',
            permissions: { pos: true, products: true, customers: true, invoices: true },
            branch: 'Chi nhánh A',
            branches: ['Chi nhánh A']
        }
    ];
    data.products = [
        {
            id: 'P-1',
            code: 'IP15PM',
            name: 'iPhone 15 Pro Max 256GB',
            category: 'Điện thoại',
            costPrice: 25000000,
            price: 30000000,
            stock: 2,
            minStock: 1,
            unit: 'Cái',
            status: 'active',
            branch: 'Chi nhánh A',
            hasImei: true,
            imeis: ['350001111111111', '350002222222222'],
            imeiDetails: {
                350001111111111: { salePrice: 30500000, condition: 'new' },
                350002222222222: {
                    salePrice: 29500000,
                    condition: 'used',
                    conditionDetail: 'Pin 96%'
                }
            }
        },
        {
            id: 'P-2',
            code: 'CASE01',
            name: 'Ốp lưng MagSafe',
            category: 'Phụ kiện',
            costPrice: 100000,
            price: 250000,
            stock: 10,
            minStock: 2,
            unit: 'Cái',
            status: 'active',
            branch: 'Chi nhánh A',
            hasImei: false,
            imeis: []
        },
        {
            id: 'P-3',
            code: 'SECRET-B',
            name: 'MacBook Pro M4 Kho B',
            category: 'Laptop',
            costPrice: 40000000,
            price: 48000000,
            stock: 3,
            minStock: 1,
            unit: 'Cái',
            status: 'active',
            branch: 'Chi nhánh B',
            hasImei: false,
            imeis: []
        }
    ];
    data.customers = [
        {
            id: 'C-RETAIL',
            code: RETAIL_CUSTOMER_CODE,
            name: 'Khách lẻ',
            phone: '',
            debt: 0,
            totalSpent: 0,
            points: 0
        },
        {
            id: 'C-1',
            code: 'KH001',
            name: 'Nguyễn Văn Hùng',
            phone: '0912345678',
            debt: 2000000,
            totalSpent: 5000000,
            points: 50
        }
    ];
    data.suppliers = [
        {
            id: 'S-1',
            code: 'NCC01',
            name: 'Nhà phân phối Apple VN',
            phone: '0988777666',
            debt: 15000000,
            totalBought: 50000000
        }
    ];
    data.invoices = [
        {
            id: 'HD0001',
            code: 'HD0001',
            time: todayStr,
            createdAt: new Date().toISOString(),
            bookingVersion: 2,
            customerId: 'C-1',
            customer: 'Nguyễn Văn Hùng',
            phone: '0912345678',
            items: [
                {
                    code: 'CASE01',
                    name: 'Ốp lưng MagSafe',
                    qty: 4,
                    price: 250000,
                    costPrice: 100000,
                    total: 1000000,
                    netTotal: 1000000
                }
            ],
            total: 1000000,
            discount: 0,
            paid: 1000000,
            returnedTotal: 0,
            status: 'completed',
            cashier: 'Nhân viên A',
            branch: 'Chi nhánh A',
            paymentMethod: 'cash'
        },
        {
            id: 'HD0002',
            code: 'HD0002',
            time: todayStr,
            createdAt: new Date().toISOString(),
            bookingVersion: 2,
            customerId: null,
            customer: 'Khách lẻ',
            phone: 'Tại quầy',
            items: [
                {
                    code: 'SECRET-B',
                    name: 'MacBook Pro M4 Kho B',
                    qty: 1,
                    price: 48000000,
                    costPrice: 40000000,
                    total: 48000000,
                    netTotal: 48000000
                }
            ],
            total: 48000000,
            discount: 0,
            paid: 48000000,
            returnedTotal: 0,
            status: 'completed',
            cashier: 'Chủ Shop',
            branch: 'Chi nhánh B',
            paymentMethod: 'transfer'
        }
    ];
    data.cashbook = [
        {
            id: 'PC0001',
            code: 'PC0001',
            time: todayStr,
            createdAt: new Date().toISOString(),
            type: 'chi',
            category: 'Chi phí điện nước & mạng',
            amount: 200000,
            person: 'EVN',
            method: 'Chuyển khoản',
            branch: 'Chi nhánh A',
            note: 'Tiền điện'
        },
        {
            id: 'PC0002',
            code: 'PC0002',
            time: todayStr,
            createdAt: new Date().toISOString(),
            type: 'chi',
            category: 'Nhập hàng',
            amount: 5000000,
            person: 'NCC01',
            method: 'Chuyển khoản',
            branch: 'Chi nhánh A',
            note: 'Không tính vào chi phí hoạt động'
        }
    ];
    data.returns = [];
    data.imports = [];
    data.delivery_orders = [];
    data.delivery_status_history = [];
    data.delivery_tasks = [];
    data.delivery_cod_records = [];
    db.saveAllData(data);
    return data;
}

function mockFetchRecorder(handler) {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
        const body = init.body ? JSON.parse(init.body) : null;
        calls.push({
            url: String(url),
            method: init.method || 'GET',
            headers: init.headers || {},
            body
        });
        const reply = await handler(String(url), body, init);
        const status = reply.status ?? 200;
        const json = reply.json ?? { ok: true, result: {} };
        return {
            ok: status >= 200 && status < 300,
            status,
            async json() {
                return json;
            }
        };
    };
    return calls;
}

beforeEach(() => {
    globalThis.fetch = origFetch;
    seedFixture();
});

after(() => {
    globalThis.fetch = origFetch;
});

test('telegram-ai-config encrypts secrets, redacts publicStatus, preserves blank secrets, and validates URLs', () => {
    const status = tgConfig.saveConfig({
        enabled: true,
        publicBaseUrl: 'https://pos.cuahang.vn/',
        botToken: '123456:ABC-SECRET-TOKEN',
        llmBaseUrl: 'https://api.deepseek.com/v1/',
        llmModel: 'deepseek-chat',
        llmApiKey: 'sk-super-secret-key',
        allowWriteActions: true,
        alertsEnabled: true,
        alertChatId: '-100123456'
    });

    assert.equal(status.enabled, true);
    assert.equal(status.configured, true);
    assert.equal(status.publicBaseUrl, 'https://pos.cuahang.vn');
    assert.equal(status.webhookUrl, 'https://pos.cuahang.vn/api/telegram/webhook');
    assert.equal(status.llmBaseUrl, 'https://api.deepseek.com/v1');
    assert.equal(status.hasBotToken, true);
    assert.equal(status.hasLlmApiKey, true);
    assert.equal(status.hasWebhookSecret, true);
    assert.equal('botToken' in status, false);
    assert.equal('llmApiKey' in status, false);
    assert.equal('webhookSecret' in status, false);

    // Raw stored values are AES-256-GCM encrypted
    const raw = tgConfig.getConfig();
    assert.match(raw.botToken, /^enc:/);
    assert.match(raw.llmApiKey, /^enc:/);
    assert.match(raw.webhookSecret, /^enc:/);

    // Updating with blank secrets keeps previous values intact
    tgConfig.saveConfig({
        botToken: '',
        llmApiKey: '',
        webhookSecret: '',
        llmModel: 'deepseek-reasoner'
    });
    const resolved = tgConfig.getResolvedConfig();
    assert.equal(resolved.botToken, '123456:ABC-SECRET-TOKEN');
    assert.equal(resolved.llmApiKey, 'sk-super-secret-key');
    assert.equal(resolved.llmModel, 'deepseek-reasoner');
    assert.ok(resolved.webhookSecret.length >= 16);

    // Loopback HTTP allowed (Ollama), remote HTTP & embedded credentials rejected
    tgConfig.saveConfig({ llmBaseUrl: 'http://127.0.0.1:11434/v1' });
    assert.equal(tgConfig.getResolvedConfig().llmBaseUrl, 'http://127.0.0.1:11434/v1');
    assert.throws(() => tgConfig.saveConfig({ llmBaseUrl: 'http://example.com/v1' }));
    assert.throws(() => tgConfig.saveConfig({ publicBaseUrl: 'https://user:pass@example.com' }));
});

test('admin-only routes enforce RBAC, register webhook, test LLM, and generate pair codes', async () => {
    const staff = await loginAs('staffa', 'StaffPass123!');
    const staffRes = await reqRes('GET', '/api/telegram/config', undefined, staff.cookie);
    assert.equal(staffRes.status, 403);

    const admin = await loginAs('admin', 'AdminPass123!');
    const saveRes = await reqRes(
        'POST',
        '/api/telegram/config',
        {
            enabled: true,
            publicBaseUrl: 'https://shop.nkiot.vn',
            botToken: '999:BOT_TOKEN',
            webhookSecret: 'my_webhook_secret_12345',
            llmBaseUrl: 'https://api.openai.com/v1',
            llmModel: 'gpt-4o-mini',
            llmApiKey: 'sk-test-123'
        },
        admin.cookie,
        { 'x-nkiot-csrf': admin.csrf }
    );
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.json.config.configured, true);

    const calls = mockFetchRecorder((url) => {
        if (url.endsWith('/getMe')) {
            return {
                json: { ok: true, result: { username: 'nkiot_ai_bot', first_name: 'NKiot AI' } }
            };
        }
        if (url.endsWith('/setWebhook')) {
            return { json: { ok: true, result: true } };
        }
        if (url.endsWith('/chat/completions')) {
            return { json: { choices: [{ message: { role: 'assistant', content: 'OK' } }] } };
        }
        return { json: { ok: true, result: {} } };
    });

    const regRes = await reqRes('POST', '/api/telegram/webhook-register', {}, admin.cookie, {
        'x-nkiot-csrf': admin.csrf
    });
    assert.equal(regRes.status, 200);
    assert.equal(regRes.json.result.botUsername, 'nkiot_ai_bot');
    const setWebhookCall = calls.find((c) => c.url.endsWith('/setWebhook'));
    assert.equal(setWebhookCall.body.url, 'https://shop.nkiot.vn/api/telegram/webhook');
    assert.equal(setWebhookCall.body.secret_token, 'my_webhook_secret_12345');

    const llmRes = await reqRes('POST', '/api/telegram/test-llm', {}, admin.cookie, {
        'x-nkiot-csrf': admin.csrf
    });
    assert.equal(llmRes.status, 200);
    assert.equal(llmRes.json.result.reply, 'OK');

    const pairRes = await reqRes(
        'POST',
        '/api/telegram/pair-code',
        { userId: 'U-STAFF-A' },
        admin.cookie,
        { 'x-nkiot-csrf': admin.csrf }
    );
    assert.equal(pairRes.status, 201);
    assert.match(pairRes.json.pair.code, /^[A-Z0-9]{8}$/);
});

test('webhook secret verification, /link pairing, expiry, and suspended/locked enforcement', async () => {
    tgConfig.saveConfig({
        enabled: true,
        publicBaseUrl: 'https://shop.nkiot.vn',
        botToken: '111:TOKEN',
        webhookSecret: 'secret_token_987654'
    });
    const sent = [];
    mockFetchRecorder((url, body) => {
        if (url.endsWith('/sendMessage')) sent.push(body);
        return { json: { ok: true, result: { message_id: 1 } } };
    });

    // Wrong secret returns HTTP 200 with invalid_secret and sends no Telegram replies
    const badSecret = await reqRes(
        'POST',
        '/api/telegram/webhook',
        { message: { chat: { id: 100 }, from: { id: 100 }, text: '/today' } },
        '',
        { 'x-telegram-bot-api-secret-token': 'wrong_secret' }
    );
    assert.equal(badSecret.status, 200);
    assert.equal(badSecret.json.reason, 'invalid_secret');
    assert.equal(sent.length, 0);

    // Unlinked user gets prompt to link
    const unlinked = await reqRes(
        'POST',
        '/api/telegram/webhook',
        {
            message: {
                chat: { id: 200 },
                from: { id: 200, username: 'nv_a' },
                text: 'Doanh thu hôm nay?'
            }
        },
        '',
        { 'x-telegram-bot-api-secret-token': 'secret_token_987654' }
    );
    assert.equal(unlinked.status, 200);
    assert.equal(unlinked.json.reason, 'unlinked');
    assert.match(sent.at(-1).text, /chưa được liên kết/i);

    // Pair Staff A with valid one-time code
    const adminUser = db.readSnapshot().users.find((u) => u.id === 'U-ADMIN');
    const pair = tgService.createPairCode(adminUser, 'U-STAFF-A');
    const linkRes = await reqRes(
        'POST',
        '/api/telegram/webhook',
        {
            message: {
                chat: { id: 200 },
                from: { id: 200, username: 'nv_a' },
                text: `/link ${pair.code}`
            }
        },
        '',
        { 'x-telegram-bot-api-secret-token': 'secret_token_987654' }
    );
    assert.equal(linkRes.json.command, 'link');
    assert.equal(linkRes.json.linkedUserId, 'U-STAFF-A');

    // Reusing the same code fails
    const reuseRes = await reqRes(
        'POST',
        '/api/telegram/webhook',
        { message: { chat: { id: 201 }, from: { id: 201 }, text: `/link ${pair.code}` } },
        '',
        { 'x-telegram-bot-api-secret-token': 'secret_token_987654' }
    );
    assert.match(reuseRes.json.error, /đã được sử dụng/i);

    // Tenant suspension immediately blocks linked user
    db.getDb()
        .prepare(
            "INSERT OR REPLACE INTO app_meta (key, value) VALUES ('tenant_status', 'suspended')"
        )
        .run();
    const suspendedRes = await reqRes(
        'POST',
        '/api/telegram/webhook',
        { message: { chat: { id: 200 }, from: { id: 200 }, text: '/today' } },
        '',
        { 'x-telegram-bot-api-secret-token': 'secret_token_987654' }
    );
    assert.equal(suspendedRes.json.reason, 'suspended');
    db.getDb().prepare("DELETE FROM app_meta WHERE key='tenant_status'").run();
});

test('Level 1 read tools enforce RBAC, branch isolation, and costPrice/profit redaction', () => {
    const users = db.readSnapshot().users;
    const admin = users.find((u) => u.id === 'U-ADMIN');
    const staffA = users.find((u) => u.id === 'U-STAFF-A');

    // Staff A only sees Branch A products, never Branch B, and never costPrice
    const staffInv = tgService.toolSearchInventory(staffA, {});
    assert.equal(
        staffInv.items.some((p) => p.code === 'SECRET-B'),
        false
    );
    assert.equal(
        staffInv.items.some((p) => p.code === 'IP15PM'),
        true
    );
    assert.equal('costPrice' in staffInv.items[0], false);

    // Staff A requesting Branch B is denied
    const deniedBranch = tgService.toolSearchInventory(staffA, { branch: 'Chi nhánh B' });
    assert.ok(deniedBranch.error);

    // Staff A has invoices permission (no reports/dashboard): sees Branch A revenue only, NO grossProfit
    const staffSales = tgService.toolSalesAndPnlSummary(staffA, { dateFilter: 'today' });
    assert.equal(staffSales.netRevenue, 1000000);
    assert.equal(staffSales.grossProfit, undefined);

    // Admin sees both branches, grossProfit, operatingExpenses (200k electricity, NOT 5M import), and preTaxProfit
    const adminSales = tgService.toolSalesAndPnlSummary(admin, { dateFilter: 'today' });
    assert.equal(adminSales.netRevenue, 49000000);
    assert.equal(adminSales.grossProfit, 8600000); // (1M - 400k) + (48M - 40M)
    assert.equal(adminSales.operatingExpenses, 200000);
    assert.equal(adminSales.preTaxProfit, 8400000);
});

test('Level 2 AI tool calling stages write actions and only commits after owner confirms Inline Keyboard', async () => {
    tgConfig.saveConfig({
        enabled: true,
        publicBaseUrl: 'https://shop.nkiot.vn',
        botToken: '111:TOKEN',
        webhookSecret: 'sec_level2_test_1234',
        llmBaseUrl: 'https://api.openai.com/v1',
        llmModel: 'gpt-4o-mini',
        llmApiKey: 'sk-123',
        allowWriteActions: true
    });
    const admin = db.readSnapshot().users.find((u) => u.id === 'U-ADMIN');
    const pair = tgService.createPairCode(admin, 'U-ADMIN');
    tgService.redeemPairCode({
        code: pair.code,
        telegramUserId: '500',
        chatId: '500',
        telegramUsername: 'boss'
    });

    const tgMessages = [];
    let llmRound = 0;
    mockFetchRecorder((url, body) => {
        if (url.endsWith('/chat/completions')) {
            llmRound++;
            if (llmRound === 1) {
                return {
                    json: {
                        choices: [
                            {
                                message: {
                                    role: 'assistant',
                                    content: '',
                                    tool_calls: [
                                        {
                                            id: 'call_cash_1',
                                            type: 'function',
                                            function: {
                                                name: 'propose_cashbook_voucher',
                                                arguments: JSON.stringify({
                                                    type: 'chi',
                                                    category: 'Chi phí vận chuyển',
                                                    amount: 150000,
                                                    method: 'cash',
                                                    person: 'Shipper Grab',
                                                    branch: 'Chi nhánh A',
                                                    note: 'Giao hỏa tốc'
                                                })
                                            }
                                        }
                                    ]
                                }
                            }
                        ]
                    }
                };
            }
            return {
                json: {
                    choices: [
                        {
                            message: {
                                role: 'assistant',
                                content:
                                    'Tôi đã lập bản nháp phiếu chi 150.000đ. Vui lòng bấm Xác nhận bên dưới.'
                            }
                        }
                    ]
                }
            };
        }
        if (url.endsWith('/sendMessage')) tgMessages.push(body);
        return { json: { ok: true, result: { message_id: 77 } } };
    });

    const cashCountBefore = db.readSnapshot().cashbook.length;
    const msgRes = await reqRes(
        'POST',
        '/api/telegram/webhook',
        { message: { chat: { id: 500 }, from: { id: 500 }, text: 'Chi 150k tiền Grab giao hàng' } },
        '',
        { 'x-telegram-bot-api-secret-token': 'sec_level2_test_1234' }
    );
    assert.equal(msgRes.status, 200);
    assert.equal(msgRes.json.stagedActionIds.length, 1);
    const actionId = msgRes.json.stagedActionIds[0];

    // DB MUST NOT be mutated before confirmation!
    assert.equal(db.readSnapshot().cashbook.length, cashCountBefore);
    const kbMsg = tgMessages.find((m) => m.reply_markup?.inline_keyboard);
    assert.ok(kbMsg);
    assert.equal(
        kbMsg.reply_markup.inline_keyboard[0][0].callback_data,
        `tgact:confirm:${actionId}`
    );

    // Wrong user cannot confirm
    const wrongUserRes = await reqRes(
        'POST',
        '/api/telegram/webhook',
        {
            callback_query: {
                id: 'cbq_wrong',
                from: { id: 999 },
                message: { chat: { id: 500 }, message_id: 77 },
                data: `tgact:confirm:${actionId}`
            }
        },
        '',
        { 'x-telegram-bot-api-secret-token': 'sec_level2_test_1234' }
    );
    assert.equal(wrongUserRes.json.reason, 'wrong_user');
    assert.equal(db.readSnapshot().cashbook.length, cashCountBefore);

    // Owner confirms → transaction commits once
    const confirmRes = await reqRes(
        'POST',
        '/api/telegram/webhook',
        {
            callback_query: {
                id: 'cbq_ok',
                from: { id: 500 },
                message: { chat: { id: 500 }, message_id: 77 },
                data: `tgact:confirm:${actionId}`
            }
        },
        '',
        { 'x-telegram-bot-api-secret-token': 'sec_level2_test_1234' }
    );
    assert.equal(confirmRes.json.status, 'confirmed');
    const afterConfirm = db.readSnapshot().cashbook;
    assert.equal(afterConfirm.length, cashCountBefore + 1);
    assert.equal(afterConfirm[0].amount, 150000);
    assert.equal(afterConfirm[0].person, 'Shipper Grab');

    // Second click on same button is blocked (idempotent / no double-execution)
    const doubleClickRes = await reqRes(
        'POST',
        '/api/telegram/webhook',
        {
            callback_query: {
                id: 'cbq_dup',
                from: { id: 500 },
                message: { chat: { id: 500 }, message_id: 77 },
                data: `tgact:confirm:${actionId}`
            }
        },
        '',
        { 'x-telegram-bot-api-secret-token': 'sec_level2_test_1234' }
    );
    assert.equal(doubleClickRes.json.reason, 'already_claimed');
    assert.equal(db.readSnapshot().cashbook.length, cashCountBefore + 1);
});

test('Level 2 cancel, debt payment, catalog creation, and expired action checks', async () => {
    tgConfig.saveConfig({
        enabled: true,
        publicBaseUrl: 'https://shop.nkiot.vn',
        botToken: '111:TOKEN',
        webhookSecret: 'sec_level2_more_1234',
        llmBaseUrl: 'https://api.openai.com/v1',
        llmModel: 'gpt-4o-mini',
        llmApiKey: 'sk-123',
        allowWriteActions: true
    });
    const admin = db.readSnapshot().users.find((u) => u.id === 'U-ADMIN');
    const pair = tgService.createPairCode(admin, 'U-ADMIN');
    tgService.redeemPairCode({ code: pair.code, telegramUserId: '600', chatId: '600' });

    const sent = [];
    let toolToInvoke = null;
    let callIdx = 0;
    mockFetchRecorder((url, body) => {
        if (url.endsWith('/chat/completions')) {
            callIdx++;
            if (callIdx % 2 === 1) {
                return {
                    json: {
                        choices: [
                            {
                                message: {
                                    role: 'assistant',
                                    content: '',
                                    tool_calls: [
                                        {
                                            id: `c_${callIdx}`,
                                            type: 'function',
                                            function: {
                                                name: toolToInvoke.name,
                                                arguments: JSON.stringify(toolToInvoke.args)
                                            }
                                        }
                                    ]
                                }
                            }
                        ]
                    }
                };
            }
            return {
                json: { choices: [{ message: { role: 'assistant', content: 'Đã tạo bản nháp.' } }] }
            };
        }
        if (url.endsWith('/sendMessage')) sent.push(body);
        return { json: { ok: true, result: { message_id: 88 } } };
    });

    // 1. Propose sale order -> Cancel leaves stock unchanged
    toolToInvoke = {
        name: 'propose_sale_order',
        args: { branch: 'Chi nhánh A', items: [{ code: 'CASE01', qty: 2 }], paymentMethod: 'cash' }
    };
    const saleStage = await tgService.handleWebhook(
        { message: { chat: { id: 600 }, from: { id: 600 }, text: 'Bán 2 ốp lưng' } },
        'sec_level2_more_1234'
    );
    const saleActionId = saleStage.stagedActionIds[0];
    const cancelRes = await tgService.handleWebhook(
        {
            callback_query: {
                id: 'cbq_cancel',
                from: { id: 600 },
                message: { chat: { id: 600 }, message_id: 88 },
                data: `tgact:cancel:${saleActionId}`
            }
        },
        'sec_level2_more_1234'
    );
    assert.equal(cancelRes.status, 'cancelled');
    assert.equal(db.readSnapshot().products.find((p) => p.code === 'CASE01').stock, 10);

    // 2. Propose customer debt payment -> Confirm reduces debt from 2M to 1.5M
    toolToInvoke = {
        name: 'propose_customer_debt_payment',
        args: { customerQuery: 'Hùng', amount: 500000, method: 'transfer', branch: 'Chi nhánh A' }
    };
    const debtStage = await tgService.handleWebhook(
        { message: { chat: { id: 600 }, from: { id: 600 }, text: 'Anh Hùng trả nợ 500k' } },
        'sec_level2_more_1234'
    );
    const debtConfirm = await tgService.handleWebhook(
        {
            callback_query: {
                id: 'cbq_debt',
                from: { id: 600 },
                message: { chat: { id: 600 }, message_id: 88 },
                data: `tgact:confirm:${debtStage.stagedActionIds[0]}`
            }
        },
        'sec_level2_more_1234'
    );
    assert.equal(debtConfirm.status, 'confirmed');
    assert.equal(db.readSnapshot().customers.find((c) => c.id === 'C-1').debt, 1500000);

    // 3. Propose public catalog -> Confirm creates catalog and replies with full HTTPS URL
    toolToInvoke = {
        name: 'propose_public_catalog',
        args: {
            branch: 'Chi nhánh A',
            title: 'Báo giá iPhone 15',
            items: [{ code: 'IP15PM', imeis: ['350001111111111'] }],
            expiresInHours: 48
        }
    };
    const catStage = await tgService.handleWebhook(
        { message: { chat: { id: 600 }, from: { id: 600 }, text: 'Tạo catalog iPhone 15' } },
        'sec_level2_more_1234'
    );
    const catConfirm = await tgService.handleWebhook(
        {
            callback_query: {
                id: 'cbq_cat',
                from: { id: 600 },
                message: { chat: { id: 600 }, message_id: 88 },
                data: `tgact:confirm:${catStage.stagedActionIds[0]}`
            }
        },
        'sec_level2_more_1234'
    );
    assert.equal(catConfirm.status, 'confirmed');
    assert.match(sent.at(-1).text, /https:\/\/shop\.nkiot\.vn\/catalog\//);

    // 4. Expired pending action cannot be confirmed
    toolToInvoke = {
        name: 'propose_cashbook_voucher',
        args: { type: 'thu', amount: 100000, person: 'Test', branch: 'Chi nhánh A' }
    };
    const expStage = await tgService.handleWebhook(
        { message: { chat: { id: 600 }, from: { id: 600 }, text: 'Thu 100k' } },
        'sec_level2_more_1234'
    );
    const expId = expStage.stagedActionIds[0];
    db.getDb()
        .prepare('UPDATE telegram_pending_actions SET expiresAt=? WHERE id=?')
        .run(new Date(Date.now() - 60000).toISOString(), expId);
    const expRes = await tgService.handleWebhook(
        {
            callback_query: {
                id: 'cbq_exp',
                from: { id: 600 },
                message: { chat: { id: 600 }, message_id: 88 },
                data: `tgact:confirm:${expId}`
            }
        },
        'sec_level2_more_1234'
    );
    assert.equal(expRes.status, 'expired');
});

test('proactive alerts fire on VTP 505, COD dispute, and new SePay webhook transaction', async () => {
    tgConfig.saveConfig({
        enabled: true,
        botToken: '111:TOKEN',
        alertsEnabled: true,
        alertChatId: '-100999'
    });
    const alerts = [];
    mockFetchRecorder((url, body) => {
        if (url.endsWith('/sendMessage')) alerts.push(body);
        return { json: { ok: true, result: { message_id: 1 } } };
    });

    // Insert a Viettel Post delivery order + COD record
    const d = db.getDb();
    const now = new Date().toISOString();
    d.prepare(
        `INSERT INTO delivery_orders
         (id, code, invoiceId, orderNumber, shipmentCode, status, branch, receiverName, receiverPhone, codRequested, extra, createdAt, updatedAt)
         VALUES ('DEL-1', 'GH0001', 'HD0001', 'HD0001', 'VTP123456', 'handed_over', 'Chi nhánh A', 'Anh Nam', '0909111222', 1000000, '{}', ?, ?)`
    ).run(now, now);
    d.prepare(
        `INSERT INTO delivery_cod_records (id, deliveryId, codRequested, codCollected, status, note, createdAt, updatedAt)
         VALUES ('COD-1', 'DEL-1', 1000000, 0, 'unpaid', '', ?, ?)`
    ).run(now, now);

    // 1. VTP 505 triggers pending return alert
    delivery.handleWebhook({
        ORDER_NUMBER: 'VTP123456',
        ORDER_STATUS: 505,
        ORDER_STATUSDATE: '22/12/2026 10:00:00',
        STATUS_NAME: 'Chờ duyệt hoàn'
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(alerts.some((a) => a.chat_id === '-100999' && a.text.includes('505')));

    // 2. VTP 501 with COD mismatch triggers disputed alert
    delivery.handleWebhook({
        ORDER_NUMBER: 'VTP123456',
        ORDER_STATUS: 501,
        ORDER_STATUSDATE: '22/12/2026 11:00:00',
        STATUS_NAME: 'Giao thành công',
        MONEY_COLLECTION: 900000
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(alerts.some((a) => a.text.includes('lệch tiền COD')));

    // 3. SePay webhook new bank transaction triggers bank alert (duplicate does not)
    const admin = db.readSnapshot().users.find((u) => u.id === 'U-ADMIN');
    bank.saveConfig(admin, { webhookSecret: 'sepay_sec_123' });
    bank.saveAccount(admin, {
        bankName: 'MBBank',
        bankCode: 'MB',
        accountNumber: '0987654321',
        branchIds: ['BR-A']
    });
    const beforeBankAlerts = alerts.length;
    bank.handleWebhook(
        {
            id: 777001,
            gateway: 'MBBank',
            accountNumber: '0987654321',
            transferType: 'in',
            transferAmount: 2500000,
            transactionDate: '2026-12-22 12:00:00',
            content: 'KH001 chuyen khoan'
        },
        'Apikey sepay_sec_123'
    );
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(alerts.length, beforeBankAlerts + 1);
    assert.match(alerts.at(-1).text, /2\.500\.000đ/);

    // Duplicate SePay event does not send a second alert
    bank.handleWebhook(
        {
            id: 777001,
            gateway: 'MBBank',
            accountNumber: '0987654321',
            transferType: 'in',
            transferAmount: 2500000,
            transactionDate: '2026-12-22 12:00:00',
            content: 'KH001 chuyen khoan'
        },
        'Apikey sepay_sec_123'
    );
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(alerts.length, beforeBankAlerts + 1);
});

test('Level 3 traces supplier receipts to sold serials and separates SKU candidates', () => {
    const analysis = require('../telegram-analysis');
    const data = db.getAllData();
    const branch = 'Chi nhánh A';
    const config = { analysisEnabled: true, analysisScopes: ['sales'] };
    const ctx = {
        config,
        chatId: 705,
        telegramUserId: 705,
        user: data.users.find((u) => u.role === 'admin')
    };
    const trace = (args = {}) =>
        analysis.execute('supplier_sales', { supplier: 'abc', ...args }, ctx, () => ({
            branches: [branch]
        }));
    const phone = (serial) => ({ code: 'IP15PM', qty: 1, imeis: [serial] });
    const accessory = { code: 'CASE01', qty: 1 };
    const receipt = (code, time, supplierId, items) => ({
        id: code,
        code,
        time,
        branch,
        supplierId,
        items,
        status: 'imported'
    });
    data.suppliers.push({ id: 'S-2', code: 'NCC02', name: 'Công ty ABC', phone: '0909999999' });
    data.imports = [
        receipt('PN1', '31/01/2026 09:00', 'S-2', [phone('A1'), phone('A2'), accessory]),
        receipt('PN2', '01/02/2026 08:30', 'S-1', [phone('B1'), phone('A2'), accessory]),
        { ...receipt('PN3', '01/02/2026 08:40', 'S-2', [phone('B1')]), status: 'cancelled' },
        { ...receipt('PN4', '01/02/2026 08:50', 'S-2', [phone('B1')]), branch: 'Chi nhánh B' }
    ];
    const sale = (code, items) => ({
        ...data.invoices[0],
        id: code,
        code,
        branch,
        time: '01/02/2026 09:00',
        items
    });
    data.invoices = [
        sale('HD1', [{ code: 'IP15PM', qty: 2, imeis: ['a1', 'B1'] }, accessory]),
        sale('HD2', [accessory]),
        sale('HD3', [phone('B1')]),
        sale('HD4', [phone('A2')]),
        { ...sale('HD5', [phone('A1')]), status: 'cancelled' },
        { ...sale('HD6', [accessory]), time: '31/01/2026 08:59' }
    ];
    db.saveAllData(data);
    const result = trace({ from: '2026-02-01', to: '2026-02-01' });
    assert.equal(result.totalRows, 2);
    assert.equal(result.confirmedInvoices, 1);
    assert.equal(result.possibleOnlyInvoices, 1);
    const exact = result.rows.find((r) => r.invoice === 'HD1');
    assert.equal(exact.items[0].matchedUnits, 1);
    assert.deepEqual(exact.items[0].receipts, ['PN1']);
    assert.equal(exact.items[1].multipleSuppliers, true);
    assert.equal(exact.items[1].match, 'sku_only');
    assert.doesNotMatch(JSON.stringify(result), /0909999999|0912345678|PN4|Hùng/);
    assert.equal(trace({ supplier: 'NCC02', product: 'IP15PM' }).totalRows, 1);
    assert.equal(trace({ limit: 1 }).totalRows, 2);
    assert.equal(trace({ limit: 1 }).rows.length, 1);
    assert.equal(trace({ supplier: 'NCC-khong-co' }).totalRows, 0);
    assert.ok(trace({ from: '2026-01-01' }).error);
    assert.ok(trace({ supplier: ' ' }).error);
    const advertised = () =>
        analysis
            .definitions(ctx.user, config)
            .some((t) => t.function.name === 'analyze_supplier_sales');
    assert.ok(advertised());
    ctx.user = {
        ...ctx.user,
        role: 'staff',
        permissions: { reports: true, invoices: true, imports: true }
    };
    assert.ok(!advertised());
    assert.ok(trace().error);
    ctx.user.permissions.suppliers = true;
    assert.ok(advertised());
    config.analysisScopes = ['inventory'];
    assert.ok(!advertised());
    assert.ok(trace().error);
});

test('Level 3 is opt-in, restricted to private chats and independent from write access', async () => {
    const secret = 'analysis_test_secret';
    const initial = tgConfig.saveConfig({
        enabled: true,
        botToken: '111:TOKEN',
        webhookSecret: secret,
        allowWriteActions: false
    });
    assert.equal(initial.analysisEnabled, false);
    assert.throws(() => tgConfig.saveConfig({ analysisEnabled: true, analysisScopes: [] }));
    assert.throws(() => tgConfig.saveConfig({ analysisScopes: ['sql'] }));
    const admin = db.readSnapshot().users.find((u) => u.role === 'admin');
    for (const [id, userId] of [
        ['703', admin.id],
        ['704', 'U-STAFF-A']
    ]) {
        const pair = tgService.createPairCode(admin, userId);
        tgService.redeemPairCode({ code: pair.code, telegramUserId: id, chatId: id });
    }
    const day = db.readSnapshot().invoices[0].time.split(' ')[0].split('/').reverse().join('-');
    let name = 'analyze_sales';
    let args = { from: day, to: day, branch: 'Chi nhánh A', groupBy: 'product' };
    let names, result;
    mockFetchRecorder((url, body) => {
        if (!url.endsWith('/chat/completions')) return {};
        names = body.tools.map((t) => t.function.name);
        const last = body.messages.at(-1);
        if (last.role === 'tool') {
            result = JSON.parse(last.content);
            return { json: { choices: [{ message: { role: 'assistant', content: 'OK' } }] } };
        }
        const call = {
            type: 'function',
            id: 'a1',
            function: { name, arguments: JSON.stringify(args) }
        };
        return { json: { choices: [{ message: { role: 'assistant', tool_calls: [call] } }] } };
    });
    const ask = async (user = 703, chat = user) => {
        result = undefined;
        const reply = await tgService.handleWebhook(
            { message: { from: { id: user }, chat: { id: chat }, text: 'Phân tích' } },
            secret
        );
        assert.equal(reply.reply, 'OK', reply.error);
        assert.deepEqual(reply.stagedActionIds, []);
        return result;
    };
    assert.ok((await ask()).error);
    assert.ok(!names.includes(name));
    tgConfig.saveConfig({ analysisEnabled: true, analysisScopes: ['sales'] });
    assert.ok((await ask(704)).error);
    assert.ok(!names.includes(name));
    assert.ok((await ask(703, -10)).error);
    assert.ok(!names.includes(name));
    const sale = await ask();
    assert.ok(names.includes(name));
    assert.ok(!names.some((s) => s.startsWith('propose_')));
    assert.equal(sale.totals.netRevenue, 1000000);
    assert.equal(sale.totals.grossProfit, 600000);
    assert.equal(sale.rows[0].group, 'CASE01');
    assert.doesNotMatch(JSON.stringify(sale), /SECRET-B|0912345678/);
    const data = db.getAllData();
    data.users.find((u) => u.id === 'U-STAFF-A').permissions.reports = true;
    db.saveAllData(data);
    args = { from: day, to: day, branch: 'Chi nhánh B' };
    assert.ok((await ask(704)).error);
    args = { from: day, to: day };
    assert.equal((await ask(704)).totals.netRevenue, 1000000);
    args = { from: '2026-02-31', to: day };
    assert.ok((await ask()).error);
    args = { from: day, to: day, branch: 'Chi nhánh A' };
    name = 'analyze_cash';
    assert.ok((await ask()).error);
    tgConfig.saveConfig({ analysisScopes: ['cash', 'staff', 'customers', 'imei', 'inventory'] });
    assert.equal((await ask()).expense, 5200000);
    name = 'analyze_staff';
    assert.equal((await ask()).rows[0].group, 'Nhân viên A');
    name = 'analyze_customers';
    const customers = await ask();
    assert.equal(customers.rows[0].group, 'KH001');
    assert.doesNotMatch(JSON.stringify(customers), /Hùng|0912345678/);
    name = 'analyze_inventory';
    args = { branch: 'Chi nhánh A', limit: 1 };
    const stock = await ask();
    assert.equal(stock.totalRows, 2);
    assert.equal(stock.totalCost, 51000000);
    assert.equal(stock.rows.length, 1);
    name = 'analyze_imei';
    args = { serial: '350001111111111' };
    assert.equal((await ask()).stock[0].code, 'IP15PM');
    const audit = db
        .getDb()
        .prepare("SELECT value FROM app_meta WHERE key='tg_analysis_audit'")
        .get();
    assert.equal(JSON.parse(audit.value)[0].scope, 'imei');
    assert.ok(!audit.value.includes(args.serial));
});

test('Daily reports require preview, respect branch permissions and never include groups', async () => {
    tgConfig.saveConfig({
        enabled: true,
        botToken: '111:TOKEN',
        alertsEnabled: true,
        alertChatId: '-900'
    });
    const data = db.getAllData();
    const admin = data.users.find((u) => u.id === 'U-ADMIN');
    const staff = data.users.find((u) => u.id === 'U-STAFF-A');
    staff.permissions.shipping = true;
    db.saveAllData(data);
    for (const [id, target] of [
        ['801', admin],
        ['802', staff]
    ]) {
        const pair = tgService.createPairCode(admin, target.id);
        tgService.redeemPairCode({ code: pair.code, telegramUserId: id, chatId: id });
    }
    const calls = mockFetchRecorder(() => ({ json: { ok: true, result: { message_id: 123 } } }));
    const before = tgService.previewDailySummary(admin);
    assert.deepEqual(
        before.map((r) => r.chatId),
        ['801']
    );
    await assert.rejects(tgService.sendDailySummary(admin, {}), /xác nhận/);
    staff.permissions.reports = true;
    db.saveAllData(data);
    await assert.rejects(tgService.sendDailySummary(admin, { confirmed: before }), /xác nhận/);
    assert.equal(calls.length, 0);
    const confirmed = tgService.previewDailySummary(admin);
    assert.equal(confirmed.length, 2);
    const outcome = await tgService.sendDailySummary(admin, { confirmed });
    assert.equal(outcome.sent, 2);
    const employeeText = calls.find((c) => String(c.body.chat_id) === '802').body.text;
    assert.match(employeeText, /Chi nhánh A/);
    assert.doesNotMatch(employeeText, /Chi nhánh B/);
    assert.ok(!calls.some((c) => String(c.body.chat_id) === '-900'));
    const branch = 'Chi nhánh B';
    const onlyB = tgService.previewDailySummary(admin, { branch });
    assert.deepEqual(
        onlyB.map((r) => r.chatId),
        ['801']
    );
    await tgService.sendDailySummary(admin, { branch, confirmed: onlyB });
    assert.doesNotMatch(calls.at(-1).body.text, /Chi nhánh A/);
});

test('New pair code supersedes old one and only a private chat can redeem it', () => {
    const admin = db.readSnapshot().users.find((u) => u.role === 'admin');
    const first = tgService.createPairCode(admin, 'U-STAFF-A');
    const second = tgService.createPairCode(admin, 'U-STAFF-A');
    assert.equal(tgService.pairStatus(admin, first).state, 'expired');
    assert.throws(
        () => tgService.redeemPairCode({ code: second.code, chatId: '-1', telegramUserId: '4' }),
        /chat riêng/
    );
    assert.equal(tgService.pairStatus(admin, second).state, 'pending');
    tgService.redeemPairCode({ code: second.code, chatId: '4', telegramUserId: '4' });
    assert.equal(tgService.pairStatus(admin, second).state, 'used');
});

test('Read-only admin preview has no Telegram delivery or write dispatcher and logs only metadata', async () => {
    tgConfig.saveConfig({
        analysisEnabled: true,
        analysisScopes: ['sales'],
        allowWriteActions: true,
        allowSupplierSales: false
    });
    const admin = db.readSnapshot().users.find((u) => u.role === 'admin');
    const staff = db.readSnapshot().users.find((u) => u.role === 'staff');
    await assert.rejects(tgService.previewQuestion(staff, 'Bán gì?'));
    const login = await loginAs('staffa', 'StaffPass123!');
    assert.equal(
        (await reqRes('GET', '/api/telegram/analysis-log', undefined, login.cookie)).status,
        403
    );
    let name = 'analyze_sales';
    const calls = mockFetchRecorder((url, body) => {
        const message =
            body.messages.at(-1).role === 'tool'
                ? { role: 'assistant', content: 'Đã đối chiếu.' }
                : {
                      role: 'assistant',
                      tool_calls: [
                          {
                              type: 'function',
                              id: '1',
                              function: {
                                  name,
                                  arguments: JSON.stringify({
                                      from: '2026-01-01',
                                      to: '2026-01-31'
                                  })
                              }
                          }
                      ]
                  };
        return { json: { choices: [{ message }] } };
    });
    const result = await tgService.previewQuestion(admin, 'Câu hỏi riêng tư');
    assert.deepEqual(result.used, ['sales']);
    assert.equal(result.reply, 'Đã đối chiếu.');
    assert.deepEqual(
        calls[0].body.tools.map((t) => t.function.name),
        ['analyze_sales']
    );
    assert.equal(tgService.analysisLog(admin)[0].scope, 'sales');
    assert.doesNotMatch(JSON.stringify(tgService.analysisLog(admin)), /riêng tư/);
    name = 'propose_cashbook_voucher';
    await assert.rejects(tgService.previewQuestion(admin, 'Chi tiền'), /chỉ cho phép/);
    assert.ok(calls.every((c) => c.url.endsWith('/chat/completions')));
    assert.equal(
        db.getDb().prepare('SELECT COUNT(*) AS n FROM telegram_pending_actions').get().n,
        0
    );
});

test('UI modal openTelegramAiModal, presets, save, and pair code rendering work in JSDOM', async () => {
    const dom = new JSDOM(html, { url: 'https://shop.nkiot.vn/', runScripts: 'outside-only' });
    const w = dom.window;
    const vmCtx = dom.getInternalVMContext();
    w.eval = (code) => vm.runInContext(code, vmCtx);
    w.confirm = () => true;
    w.alert = () => {};
    w.navigator.clipboard = { writeText: async () => {} };
    try {
        for (const s of scripts) w.eval(s);

        const requests = [];
        const kvStore = w.eval('KVStore');
        kvStore.request = async (url, opts = {}) => {
            requests.push({
                url,
                method: opts.method || 'GET',
                body: opts.body ? JSON.parse(opts.body) : null
            });
            if (url === '/api/telegram/config' && !opts.method) {
                return {
                    success: true,
                    config: {
                        enabled: false,
                        publicBaseUrl: 'https://shop.nkiot.vn',
                        llmBaseUrl: 'https://api.openai.com/v1',
                        llmModel: 'gpt-4o-mini',
                        allowWriteActions: true,
                        alertsEnabled: true,
                        hasBotToken: false,
                        hasLlmApiKey: false,
                        hasWebhookSecret: false
                    },
                    users: [
                        {
                            id: 'U-ADMIN',
                            name: 'Chủ Shop',
                            username: 'admin',
                            roleName: 'Quản trị viên'
                        }
                    ],
                    links: []
                };
            }
            if (url === '/api/telegram/config' && opts.method === 'POST') {
                return {
                    success: true,
                    config: {
                        enabled: true,
                        hasBotToken: true,
                        hasLlmApiKey: true,
                        hasWebhookSecret: true
                    }
                };
            }
            if (url === '/api/telegram/pair-code') {
                return {
                    success: true,
                    pair: { code: 'ABCD1234', userName: 'Chủ Shop', botUsername: 'nkiot_bot' }
                };
            }
            return { success: true };
        };
        w.getCurrentUser = () => ({
            id: 'U-ADMIN',
            role: 'admin',
            permissions: { settings: true }
        });

        await w.openTelegramAiModal();
        assert.equal(
            w.document.getElementById('tg-ai-tab-btn-overview').getAttribute('aria-selected'),
            'true'
        );
        assert.equal(w.document.querySelectorAll('#telegram-ai-modal [role="tab"]').length, 5);
        assert.equal(w.document.getElementById('tg-ai-pair-user').value, '');
        assert.equal(w.document.getElementById('tg-ai-pair-btn').disabled, true);
        w.document.getElementById('tg-ai-question').value = 'Thử truy vấn';
        assert.equal(w.isModalDirty('telegram-ai-modal'), false);
        assert.equal(
            w.document.getElementById('telegram-ai-modal').classList.contains('hidden'),
            false
        );
        assert.equal(
            w.document.getElementById('tg-ai-webhook-url').value,
            'https://shop.nkiot.vn/api/telegram/webhook'
        );

        w.applyTelegramAiPreset('deepseek');
        assert.equal(
            w.document.getElementById('tg-ai-llm-base-url').value,
            'https://api.deepseek.com/v1'
        );
        assert.equal(w.document.getElementById('tg-ai-llm-model').value, 'deepseek-chat');

        w.document.getElementById('tg-ai-enabled').checked = true;
        w.switchTelegramAiTab('analysis');
        const fields = w.document.getElementById('tg-ai-analysis-fields');
        assert.equal(fields.disabled, true);
        w.document.getElementById('tg-ai-analysis-enabled').checked = true;
        w.updateTelegramAnalysisFields();
        assert.equal(fields.disabled, false);
        fields.querySelector('[value="sales"]').checked = true;
        await w.saveTelegramAiConfig({ preventDefault() {} });
        const postCall = requests.find(
            (r) => r.url === '/api/telegram/config' && r.method === 'POST'
        );
        assert.equal(postCall.body.enabled, true);
        assert.equal(postCall.body.analysisEnabled, true);
        assert.deepEqual(postCall.body.analysisScopes, ['sales']);
        assert.equal(postCall.body.llmModel, 'deepseek-chat');

        w.switchTelegramAiTab('links');
        w.document.getElementById('tg-ai-pair-user').value = 'U-ADMIN';
        w.telegramPairChanged();
        assert.equal(w.isModalDirty('telegram-ai-modal'), false);
        await w.generateTelegramPairCode();
        const pairText = w.document.getElementById('tg-ai-pair-result').textContent;
        assert.match(pairText, /\/link ABCD1234/);
        assert.equal(
            w.document.querySelector('#tg-ai-pair-result a').href,
            'https://t.me/nkiot_bot'
        );
        w.document.getElementById('tg-ai-pair-user').value = '';
        w.telegramPairChanged();
        assert.equal(w.document.getElementById('tg-ai-pair-result').textContent, '');
    } finally {
        dom.window.close();
    }
});

test('Unified Settings Center tabs, VTP webhook presets, Telegram AI tabs, and RBAC work cleanly', async () => {
    const dom = new JSDOM(html, { url: 'https://shop.nkiot.vn/', runScripts: 'outside-only' });
    const w = dom.window;
    const vmCtx = dom.getInternalVMContext();
    w.eval = (code) => vm.runInContext(code, vmCtx);
    w.confirm = () => true;
    w.alert = () => {};
    w.navigator.clipboard = { writeText: async () => {} };
    try {
        for (const s of scripts) w.eval(s);

        const kvStore = w.eval('KVStore');
        kvStore.data.settings = {
            storeName: 'NKiot Flagship',
            branch: 'Chi nhánh A',
            bankCode: 'VCB',
            bankAccount: '123456789'
        };
        kvStore.request = async (url) => {
            if (url === '/api/vtp/config')
                return {
                    success: true,
                    config: {
                        configured: true,
                        baseUrl: 'https://partner.viettelpost.vn',
                        username: '0901'
                    }
                };
            if (url === '/api/telegram/config')
                return {
                    success: true,
                    config: { enabled: true, hasBotToken: true, botUsername: 'nkiot_bot' },
                    users: [],
                    links: [{ telegramUserId: '10', userName: 'Admin', role: 'admin', branch: 'A' }]
                };
            if (url === '/api/bank/config') return { success: true, config: { configured: true } };
            return { success: true };
        };
        w.getCurrentUser = () => ({
            id: 'U-ADMIN',
            role: 'admin',
            permissions: { settings: true, users: true }
        });

        // 1. Open Settings directly on 'payment' tab and verify VietQR badge
        w.openSettingsPage('payment');
        assert.equal(w.eval('state.currentView'), 'settings');
        assert.ok(w.document.getElementById('nav-settings').classList.contains('nav-item-active'));
        assert.equal(
            w.document.querySelector('#settings-modal, #view-settings[role="dialog"]'),
            null
        );
        assert.equal(
            w.document.getElementById('view-settings').classList.contains('hidden'),
            false
        );
        assert.equal(
            w.document.getElementById('settings-tab-panel-payment').classList.contains('hidden'),
            false
        );
        assert.equal(
            w.document.getElementById('settings-tab-panel-general').classList.contains('hidden'),
            true
        );
        assert.equal(
            w.document.getElementById('set-badge-vietqr').textContent.trim(),
            'Đã cấu hình'
        );

        // 2. Switch to integrations tab and wait for async status badges
        w.switchSettingsTab('integrations');
        assert.equal(
            w.document
                .getElementById('settings-tab-panel-integrations')
                .classList.contains('hidden'),
            false
        );
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(w.document.getElementById('set-badge-vtp').textContent.trim(), 'Đã kết nối');
        assert.equal(w.document.getElementById('set-badge-tg').textContent.trim(), '@nkiot_bot');

        // 3. VTP modal webhook URL & environment preset
        await w.openVtpConfigModal();
        assert.equal(
            w.document.getElementById('vtp-webhook-url').value,
            'https://shop.nkiot.vn/api/vtp/webhook'
        );
        assert.equal(
            w.document.getElementById('vtp-config-badge').textContent.trim(),
            'Đã kết nối'
        );
        w.applyVtpEnvPreset('dev');
        assert.equal(
            w.document.getElementById('vtp-base-url').value,
            'https://partnerdev.viettelpost.vn'
        );

        // 4. Telegram AI 2-tab switching & linked count badge
        await w.openTelegramAiModal('links');
        assert.equal(
            w.document.getElementById('tg-ai-tab-panel-links').classList.contains('hidden'),
            false
        );
        assert.equal(
            w.document.getElementById('tg-ai-tab-panel-config').classList.contains('hidden'),
            true
        );
        assert.equal(w.document.getElementById('tg-ai-links-count').textContent.trim(), '1');
        assert.equal(
            w.document.getElementById('tg-ai-status-badge').textContent.trim(),
            '@nkiot_bot'
        );

        // 5. RBAC hides Settings & Staff sidebar/menu entries for non-permitted staff
        w.getCurrentUser = () => ({ id: 'U-STAFF', role: 'staff', permissions: { pos: true } });
        w.applyUserPermissionsToUI();
        assert.equal(w.document.getElementById('btn-header-settings'), null);
        assert.equal(w.document.getElementById('btn-menu-settings'), null);
        assert.equal(w.document.getElementById('nav-settings').style.display, 'none');
        assert.equal(w.document.getElementById('nav-staff'), null);
        assert.equal(w.document.getElementById('settings-staff').hidden, true);
    } finally {
        dom.window.close();
    }
});
