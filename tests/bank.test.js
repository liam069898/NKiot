'use strict';
require('./test-env');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../db');
const service = require('../bank-service');

let admin;
before(() => {
    db.initDb();
});
beforeEach(() => {
    db.getDb()
        .exec(`DELETE FROM bank_reconciliation_history; DELETE FROM bank_transaction_allocations;
 DELETE FROM bank_transactions; DELETE FROM bank_sync_state; DELETE FROM bank_accounts;
 DELETE FROM app_meta WHERE key='bank_sepay_config'`);
    const data = structuredClone(require('../data').defaultData);
    data.branches = [
        { id: 'A', code: 'A', name: 'A' },
        { id: 'B', code: 'B', name: 'B' }
    ];
    data.users = [
        {
            ...data.users[0],
            id: 'ADMIN',
            username: 'admin',
            name: 'Admin',
            role: 'admin',
            status: 'active',
            branch: 'A',
            branches: ['A', 'B'],
            permissions: { settings: true, cashbook: true }
        }
    ];
    data.cashbook = [
        {
            id: 'PT1',
            code: 'PT0001',
            type: 'thu',
            amount: 500000,
            branch: 'A',
            category: 'Bán hàng',
            method: 'Chuyển khoản',
            person: 'Khách'
        }
    ];
    db.saveAllData(data);
    admin = data.users[0];
});
after(() => db.closeDb());

test('bank service accepts SePay webhook idempotently and aggregates dashboard', () => {
    service.saveConfig(admin, { apiToken: 'secret-token', webhookSecret: 'hook-secret' });
    const account = service.saveAccount(admin, {
        label: 'VCB bán hàng',
        accountNumber: '123',
        bankName: 'Vietcombank',
        providerAccountId: '19',
        branchIds: ['A', 'B']
    });
    const payload = {
        id: 92704,
        accountNumber: '123',
        transactionDate: '2024-07-02 11:08:33',
        transferType: 'in',
        transferAmount: 500000,
        accumulated: 1000000,
        content: 'Thanh toan PT0001',
        referenceCode: 'FT240123'
    };
    assert.deepEqual(service.handleWebhook(payload, 'Apikey hook-secret').duplicate, false);
    assert.equal(service.handleWebhook(payload, 'Apikey hook-secret').duplicate, true);
    const dashboard = service.dashboard(admin);
    assert.equal(dashboard.totals.incoming, 500000);
    assert.equal(dashboard.transactions.length, 1);
    assert.equal(account.branchIds.length, 2);
});

test('bank allocation validates direction, amount and marks matched only when fully allocated', () => {
    const account = service.saveAccount(admin, {
        label: 'VCB',
        accountNumber: '123',
        bankName: 'VCB',
        providerAccountId: '19',
        branchIds: ['A']
    });
    service.saveConfig(admin, { webhookSecret: 'hook' });
    const payload = {
        id: 1,
        accountNumber: '123',
        transactionDate: '2024-01-02 10:00:00',
        transferType: 'in',
        transferAmount: 500000,
        content: 'pt'
    };
    const tx = service.handleWebhook(payload, 'Apikey hook');
    const stored = db.getDb().prepare('SELECT id FROM bank_transactions').get();
    const before = db.getAllData().cashbook;
    const input = { transactionId: tx.id, cashbookId: 'PT1', amount: 300000, version: 0 };
    const part = service.allocate(admin, input);
    assert.equal(part.status, 'partial');
    assert.throws(() => service.allocate(admin, input), { status: 409 });
    input.version = part.version;
    assert.equal(service.reconciliation(admin, tx.id).options[0].availableAmount, 200000);
    assert.throws(() => service.allocate(admin, input), /không hợp lệ/);
    assert.equal(service.allocate(admin, { ...input, amount: 200000 }).status, 'matched');
    assert.equal(service.handleWebhook(payload, 'Apikey hook').duplicate, true);
    assert.equal(
        db.getDb().prepare('SELECT status FROM bank_transactions WHERE id=?').get(stored.id).status,
        'matched'
    );
    const { links, transaction } = service.reconciliation(admin, tx.id);
    assert.equal(links.length, 1);
    assert.equal(links[0].amount, 500000);
    const undone = service.review(admin, {
        transactionId: tx.id,
        version: transaction.version,
        action: 'unlink',
        linkId: links[0].id
    });
    assert.equal(undone.status, 'unmatched');
    assert.deepEqual(db.getAllData().cashbook, before);
});

test('bank account scope and webhook update balance without duplicate rows', () => {
    service.saveConfig(admin, { webhookSecret: 'hook' });
    const account = service.saveAccount(admin, {
        label: 'Shared',
        accountNumber: '456',
        bankName: 'VCB',
        providerAccountId: '20',
        branchIds: ['A', 'B']
    });
    const payload = {
        id: 99,
        accountNumber: '456',
        transferType: 'out',
        transferAmount: 120000,
        accumulated: 880000,
        transactionDate: '2024-01-02 10:00:00',
        content: 'Phi dich vu'
    };
    service.handleWebhook(payload, 'Apikey hook');
    service.handleWebhook(payload, 'Apikey hook');
    const stored = db.getDb().prepare('SELECT count(*) n FROM bank_transactions').get();
    assert.equal(stored.n, 1);
    const current = service.accounts(admin).find((row) => row.id === account.id);
    assert.equal(current.balance, 880000);
    assert.equal(current.branchIds.length, 2);
});

function prepareStatement() {
    const data = db.getAllData();
    data.branches[0].name = 'Cửa hàng A';
    const receipt = { ...data.cashbook[0], branch: 'Cửa hàng A' };
    data.cashbook = [
        receipt,
        { ...receipt, id: 'PT2', code: 'PT0002', amount: 100000 },
        { ...receipt, id: 'PC3', code: 'PC0003', type: 'chi' },
        { ...receipt, id: 'PT4', code: 'PT0004', method: 'Tiền mặt' },
        { ...receipt, id: 'PT5', code: 'PT0005', branch: 'B' }
    ];
    db.saveAllData(data);
    const account = service.saveAccount(admin, {
        bankName: 'VCB',
        accountNumber: '00123',
        branchIds: ['A']
    });
    service.saveConfig(admin, { webhookSecret: 'test-hook', apiToken: 'test-api' });
    return account;
}
function receive(id, transferAmount, transferType = 'in') {
    return service.handleWebhook(
        {
            id,
            transferAmount,
            transferType,
            accountNumber: '00123',
            transactionDate: '2026-01-02 09:00:00'
        },
        'Apikey test-hook'
    ).id;
}

test('bank splits both sides without exceeding the voucher or posting again to cashbook', () => {
    prepareStatement();
    const before = db.getAllData().cashbook;
    const transactionId = receive(1, 350000);
    const input = { transactionId, cashbookId: 'PT1', version: 0, amount: 250000 };
    const part = service.allocate(admin, input);
    assert.equal(part.remaining, 100000);
    assert.equal(service.dashboard(admin).totals.unmatched, 1);
    assert.equal(
        service.allocate(admin, {
            transactionId,
            version: part.version,
            cashbookId: 'PT2',
            amount: 100000
        }).status,
        'matched'
    );
    const second = { ...input, transactionId: receive(2, 300000) };
    assert.throws(() => service.allocate(admin, { ...second, amount: 250001 }), /vượt/);
    assert.equal(service.allocate(admin, second).remaining, 50000);
    assert.equal(
        service.dashboard(admin, new URLSearchParams({ cashbookId: 'PT1' })).totals.count,
        2
    );
    assert.equal(service.reconciliation(admin, transactionId).links.length, 2);
    assert.deepEqual(db.getAllData().cashbook, before);
});

test('bank validates account scope, branch names, voucher direction and method on write', () => {
    prepareStatement();
    const staff = {
        role: 'custom',
        status: 'active',
        branch: 'Cửa hàng A',
        permissions: { cashbook: true }
    };
    const tx = receive(1, 50000, 'out');
    assert.deepEqual(
        service.reconciliation(staff, tx).options.map((v) => v.id),
        ['PC3']
    );
    assert.throws(() => service.reconciliation({ ...staff, branch: 'B' }, tx), { status: 403 });
    assert.throws(() => service.dashboard({ ...staff, permissions: {} }), { status: 403 });
    const input = { transactionId: receive(2, 100000), version: 0, amount: 100000 };
    for (const cashbookId of ['PC3', 'PT4', 'PT5']) {
        assert.throws(() => service.allocate(admin, { ...input, cashbookId }), { status: 403 });
    }
    assert.equal(
        service.allocate(admin, { transactionId: tx, version: 0, cashbookId: 'PC3', amount: 50000 })
            .status,
        'matched'
    );
    const ignored = service.review(admin, { ...input, action: 'ignore', reason: 'Chuyển nội bộ' });
    assert.equal(ignored.status, 'ignored');
    assert.equal(service.dashboard(admin).totals.net, 50000);
    assert.equal(service.dashboard(admin).totals.unmatched, 0);
    assert.throws(
        () => service.allocate(admin, { ...input, cashbookId: 'PT1', version: ignored.version }),
        { status: 409 }
    );
    assert.equal(
        service.review(admin, { ...input, action: 'restore', version: ignored.version }).status,
        'unmatched'
    );
});

test('bank backfill deduplicates webhook, preserves zero balance and rolls back wrong account', async (t) => {
    assert.throws(() => service.handleWebhook({}), { status: 401 });
    const account = prepareStatement();
    assert.throws(() => service.handleWebhook({}, 'Apikey wrong'), { status: 401 });
    receive(9, 100000, 'out');
    const latest = {
        id: '9',
        account_number: '00123',
        transaction_date: '2026-01-02 09:00:00',
        amount_in: '0.00',
        amount_out: '100000.00',
        accumulated: '0.00'
    };
    const earlier = {
        ...latest,
        id: '8',
        transaction_date: '2026-01-01 09:00:00',
        amount_in: '100000.00',
        amount_out: '0.00',
        accumulated: '100000.00'
    };
    const rows = [latest, earlier];
    t.mock.method(globalThis, 'fetch', async () => ({
        ok: true,
        json: async () => ({ status: 200, transactions: rows })
    }));
    assert.equal((await service.sync(admin, account.id)).added, 1);
    assert.equal((await service.sync(admin, account.id)).added, 0);
    assert.equal(service.accounts(admin)[0].balance, 0);
    rows.push({ ...earlier, id: '7' }, { ...earlier, id: '6', account_number: '999' });
    await assert.rejects(service.sync(admin, account.id), { status: 409 });
    assert.equal(service.dashboard(admin).totals.count, 2);
});

test('bank HTTP webhook, allocation, voucher lookup and unlink leave the cashbook unchanged', async (t) => {
    const { createServer } = require('node:http');
    const { once } = require('node:events');
    const { handler } = require('../server');
    const { hashPassword } = require('../security');
    const account = prepareStatement();
    const data = db.getAllData();
    const password = 'Test-bank-password-123';
    data.users[0].password = hashPassword(password);
    db.saveAllData(data);
    const before = db.getAllData().cashbook;
    const server = createServer(handler);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}/api/`;
    const post = (path, body, headers = {}) =>
        fetch(base + path, {
            method: 'POST',
            body: JSON.stringify(body),
            headers: { 'content-type': 'application/json', ...headers }
        });
    const payload = {
        id: 713,
        accountNumber: account.accountNumber,
        transactionDate: '2026-01-02 09:00:00',
        transferType: 'in',
        transferAmount: 500000,
        content: 'PT0001'
    };
    for (const duplicate of [false, true]) {
        const event = await post('sepay/webhook', payload, { authorization: 'Apikey test-hook' });
        assert.equal(event.status, 200);
        assert.deepEqual(await event.json(), { success: true, duplicate });
    }
    const login = await post('login', { username: 'admin', password });
    assert.equal(login.status, 200);
    const headers = {
        cookie: login.headers.get('set-cookie').split(';')[0],
        'x-nkiot-csrf': (await login.json()).csrfToken
    };
    async function read(path) {
        const response = await fetch(base + 'bank/' + path, { headers });
        assert.equal(response.status, 200);
        return response.json();
    }
    const pending = await read('dashboard?branch=A&status=pending');
    assert.equal(pending.totals.count, 1);
    const transactionId = pending.transactions[0].id;
    const lookup = 'reconcile-options?' + new URLSearchParams({ transactionId });
    const { transaction, options } = await read(lookup);
    assert.equal(options[0].id, 'PT1');
    const match = await post(
        'bank/allocate',
        {
            transactionId,
            version: transaction.version,
            cashbookId: options[0].id,
            amount: 500000
        },
        headers
    );
    assert.equal(match.status, 200);
    assert.equal((await match.json()).result.status, 'matched');
    const linked = await read('dashboard?cashbookId=PT1');
    assert.equal(linked.transactions[0].remainingAmount, 0);
    const detail = await read(lookup);
    const undo = await post(
        'bank/review',
        {
            transactionId,
            version: detail.transaction.version,
            action: 'unlink',
            linkId: detail.links[0].id
        },
        headers
    );
    assert.equal(undo.status, 200);
    assert.equal((await undo.json()).result.status, 'unmatched');
    assert.equal((await read('dashboard?cashbookId=PT1')).totals.count, 0);
    assert.deepEqual(db.getAllData().cashbook, before);
});
