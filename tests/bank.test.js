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
        .exec(`DELETE FROM bank_opening_balances; DELETE FROM bank_reconciliation_history; DELETE FROM bank_transaction_allocations;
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

test('bank opening balance includes midnight and late transactions once, independent of filters or reconciliation', async (t) => {
    const accountId = prepareStatement().id;
    const other = service.saveAccount(admin, {
        accountNumber: '00234',
        bankName: 'MB',
        branchIds: ['A']
    });
    const before = db.getAllData().cashbook;
    const get = () => service.accounts(admin).find((a) => a.id === accountId);
    const openingDate = '2026-01-02';
    const webhook = {
        id: 41,
        accountNumber: '00123',
        transferType: 'in',
        transferAmount: 80000,
        transactionDate: '2026-01-02 00:00:00'
    };
    service.handleWebhook(
        { ...webhook, id: 40, transactionDate: '2026-01-01 23:59:59' },
        'Apikey test-hook'
    );
    service.handleWebhook(webhook, 'Apikey test-hook');
    service.handleWebhook(
        { ...webhook, id: 44, accountNumber: '00234', accumulated: 32000 },
        'Apikey test-hook'
    );
    const tx = receive(43, 30000, 'out');
    service.review(admin, {
        transactionId: tx,
        version: 0,
        action: 'ignore',
        reason: 'Chuyển nội bộ'
    });
    const preview = service.previewOpeningBalance(admin, accountId, openingDate);
    assert.equal(preview.count, 2);
    assert.equal(preview.incoming, 80000);
    assert.equal(preview.outgoing, 30000);
    assert.equal(get().balance, null);
    const first = service.setOpeningBalance(admin, {
        accountId,
        openingDate,
        amount: 0,
        version: 0,
        expectedBalance: 50000
    });
    assert.equal(get().balance, 50000);
    service.handleWebhook(webhook, 'Apikey test-hook');
    assert.equal(get().balance, 50000);
    const rows = [
        {
            id: '42',
            account_number: '00123',
            transaction_date: '2026-01-02 08:00:00',
            amount_in: '10000.00',
            amount_out: '0.00',
            accumulated: '0.00'
        }
    ];
    t.mock.method(globalThis, 'fetch', async () => ({
        ok: true,
        json: async () => ({ status: 200, transactions: rows })
    }));
    assert.equal((await service.sync(admin, accountId)).added, 1);
    assert.equal((await service.sync(admin, accountId)).added, 0);
    assert.equal(get().openingBalance, 0);
    assert.equal(get().balance, 60000);
    const filtered = service.dashboard(
        admin,
        new URLSearchParams({ direction: 'out', status: 'unmatched', from: '2026-01-03' })
    );
    assert.equal(filtered.totals.count, 0);
    assert.equal(filtered.accounts.find((a) => a.id === accountId).balance, 60000);
    assert.equal(filtered.accounts.find((a) => a.id === other.id).balance, 32000);
    service.handleWebhook(
        {
            ...webhook,
            id: 45,
            transferAmount: 5000,
            transactionDate: '2026-01-03 10:00:00',
            accumulated: 0
        },
        'Apikey test-hook'
    );
    assert.equal(get().balance, 65000);
    const edited = service.setOpeningBalance(admin, {
        accountId,
        openingDate: '2026-01-03',
        version: first.version,
        amount: 100000,
        expectedBalance: 105000
    });
    assert.equal(get().balance, 105000);
    const cleared = service.setOpeningBalance(admin, {
        accountId,
        version: edited.version,
        clear: true
    });
    assert.equal(cleared.balance, 0);
    assert.equal(get().balance, 0);
    assert.equal(get().openingBalance, null);
    assert.deepEqual(db.getAllData().cashbook, before);
    assert.deepEqual(
        db
            .getDb()
            .prepare(
                'SELECT amount,changedBy FROM bank_opening_balances WHERE accountId=? ORDER BY id'
            )
            .all(accountId)
            .map((r) => [r.amount, r.changedBy]),
        [
            [0, admin.id],
            [100000, admin.id],
            [null, admin.id]
        ]
    );
});

test('bank statement search folds Vietnamese accents on both sides', () => {
    prepareStatement();
    service.handleWebhook(
        {
            id: 76,
            transferAmount: 1000,
            transferType: 'in',
            accountNumber: '00123',
            transactionDate: '2026-01-02 09:00:00',
            content: 'ĐẶNG chuyển khoản'
        },
        'Apikey test-hook'
    );
    for (const q of ['dang chuyen khoan', 'Đặng Chuyển', 'khong khop']) {
        assert.equal(
            service.dashboard(admin, new URLSearchParams({ q })).totals.count,
            q === 'khong khop' ? 0 : 1
        );
    }
});
test('bank current balance excludes prior and late activity, counts later transfers once and supports rebasing', (t) => {
    const accountId = prepareStatement().id;
    const get = () => service.accounts(admin).find((row) => row.id === accountId);
    const before = db.getAllData().cashbook;
    const transfer = (id, transactionDate, transferAmount, transferType = 'in') =>
        service.handleWebhook(
            {
                id,
                accountNumber: '00123',
                transactionDate,
                transferType,
                transferAmount,
                accumulated: 0
            },
            'Apikey test-hook'
        );
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-02-01T18:15:12.600Z') });
    transfer(101, '2026-02-02 01:10:00', 100000);
    const input = {
        accountId,
        version: 0,
        mode: 'current',
        amount: 3000000,
        expectedBalance: 3000000,
        statementCount: 1
    };
    const preview = service.previewOpeningBalance(admin, accountId, null, 'current');
    assert.deepEqual(preview, { version: 0, count: 1, balance: get().balance });
    assert.throws(() => service.setOpeningBalance(admin, { ...input, statementCount: 0 }), {
        status: 409
    });
    assert.throws(() => service.setOpeningBalance(admin, { ...input, expectedBalance: 3100000 }), {
        status: 409
    });
    const first = service.setOpeningBalance(admin, input);
    assert.equal(first.currentAt, '2026-02-02 01:15:12');
    assert.equal(get().balance, 3000000);
    transfer(102, '2026-02-02 01:15:12', 200000);
    transfer(100, '2026-02-01 11:15:12', 120000, 'out');
    assert.equal(get().balance, 3000000);
    t.mock.timers.tick(10000);
    transfer(103, '2026-02-02 01:15:13', 80000);
    transfer(103, '2026-02-02 01:15:13', 80000);
    transfer(104, '2026-02-02 01:15:14', 20000, 'out');
    assert.equal(get().balance, 3060000);
    assert.deepEqual(service.previewOpeningBalance(admin, accountId, null, 'current'), {
        version: first.version,
        count: 5,
        balance: 3060000
    });
    assert.throws(
        () =>
            service.setOpeningBalance(admin, {
                ...input,
                version: first.version,
                statementCount: 5,
                amount: 3060000,
                expectedBalance: 3060000
            }),
        /không thay đổi/
    );
    assert.equal(get().currentAt, first.currentAt);
    assert.throws(() => service.setOpeningBalance(admin, input), { status: 409 });
    const second = service.setOpeningBalance(admin, {
        ...input,
        version: first.version,
        amount: 0,
        expectedBalance: 0,
        statementCount: 5
    });
    assert.equal(get().balance, 0);
    transfer(105, '2026-02-02 01:15:23', 15000, 'out');
    assert.equal(get().balance, -15000);
    service.setOpeningBalance(admin, { accountId, version: second.version, clear: true });
    assert.equal(get().currentAt, null);
    assert.equal(get().balance, 0);
    assert.deepEqual(db.getAllData().cashbook, before);
});

test('bank opening rejects wrong role, stale previews, bad dates and non-integer VND', () => {
    const accountId = prepareStatement().id;
    const input = {
        accountId,
        openingDate: '2026-01-01',
        amount: 100,
        version: 0,
        expectedBalance: 100
    };
    const staff = { ...admin, role: 'custom', permissions: { cashbook: true, settings: true } };
    assert.throws(() => service.previewOpeningBalance(staff, accountId, input.openingDate), {
        status: 403
    });
    assert.throws(() => service.setOpeningBalance(staff, input), { status: 403 });
    assert.throws(() => service.setOpeningBalance(admin, { ...input, accountId: 'absent' }), {
        status: 404
    });
    for (const openingDate of ['2026-02-29', '2026-13-01', '2999-01-01', ''])
        assert.throws(() => service.setOpeningBalance(admin, { ...input, openingDate }), {
            status: 422
        });
    for (const amount of ['0', null, 1.2, Number.MAX_SAFE_INTEGER + 1])
        assert.throws(() => service.setOpeningBalance(admin, { ...input, amount }), {
            status: 422
        });
    receive(1, 1000);
    assert.throws(() => service.setOpeningBalance(admin, input), { status: 409 });
    const updated = service.setOpeningBalance(admin, { ...input, expectedBalance: 1100 });
    assert.throws(() => service.setOpeningBalance(admin, { ...input, clear: true }), {
        status: 409
    });
    assert.equal(service.accounts(admin)[0].openingVersion, updated.version);
    assert.equal(service.accounts(admin)[0].balance, 1100);
});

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

function mockSePayList(t, rows) {
    return t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, 'https://my.sepay.vn/userapi/bankaccounts/list?limit=100');
        assert.equal(options.redirect, 'error');
        if (options.headers.Authorization !== 'Bearer test-api') return { ok: false, status: 401 };
        return { ok: true, status: 200, json: async () => ({ status: 200, bankaccounts: rows }) };
    });
}
const sampleAccount = {
    id: '19',
    bank_short_name: 'Vietcombank',
    bank_code: 'VCB',
    account_number: '00123',
    active: '1',
    label: 'Bán hàng',
    accumulated: '123.00',
    account_holder_name: 'Private'
};

test('webhook checks the linked bank and provider account before recording transfers', async (t) => {
    mockSePayList(t, [{ ...sampleAccount, bank_short_name: 'MB Bank', bank_code: 'MB' }]);
    const { choices } = await service.discoverAccounts(admin, {
        apiToken: 'test-api',
        webhookSecret: 'test-hook'
    });
    await service.linkAccounts(admin, { selected: choices, branchIds: ['A'] });
    const send = (extra) =>
        service.handleWebhook(
            {
                id: 10,
                accountNumber: '00123',
                transferAmount: 100,
                transferType: 'in',
                transactionDate: '2026-01-02 09:00:00',
                ...extra
            },
            'Apikey test-hook'
        );
    assert.equal(service.accounts(admin)[0].bankCode, 'MB');
    assert.throws(() => send({ gateway: 'ACB' }), { status: 409 });
    assert.throws(() => send({ gateway: 'MB', bank_account_id: 20 }), { status: 409 });
    assert.equal(service.dashboard(admin).totals.count, 0);
    assert.equal(send({ gateway: 'MBBank', bankAccountId: 19 }).duplicate, false);
    assert.equal(send({ gateway: 'mb' }).duplicate, true);
});
test('bank rejects impossible calendar dates and midnight rollovers but accepts leap day', () => {
    prepareStatement();
    const send = (transactionDate) =>
        service.handleWebhook(
            {
                id: 11,
                accountNumber: '00123',
                transferAmount: 100,
                transferType: 'in',
                transactionDate
            },
            'Apikey test-hook'
        );
    for (const date of [
        '2026-02-30 01:01:01',
        '2025-02-29 00:00:00',
        '2024-04-31 01:00:00',
        '2024-02-28 24:00:00'
    ])
        assert.throws(() => send(date), /Ngày giao dịch/);
    assert.equal(send('2024-02-29 00:00:00').duplicate, false);
});

test('bank discovery keeps the previous credentials when SePay rejects a new token', async (t) => {
    const fetchMock = mockSePayList(t, [sampleAccount]);
    const result = await service.discoverAccounts(admin, {
        apiToken: 'test-api',
        webhookSecret: 'test-hook'
    });
    assert.deepEqual(result.choices, [
        {
            providerAccountId: '19',
            bankName: 'Vietcombank',
            accountNumber: '00123',
            label: 'Bán hàng',
            action: 'add'
        }
    ]);
    assert.doesNotMatch(JSON.stringify(result), /test-api|test-hook|Private|accumulated/);
    assert.equal(service.accounts(admin).length, 0);
    await assert.rejects(
        service.discoverAccounts(admin, { apiToken: 'invalid', webhookSecret: 'wrong' }),
        { status: 422 }
    );
    assert.deepEqual((await service.discoverAccounts(admin)).choices, result.choices);
    assert.throws(
        () => service.handleWebhook({ accountNumber: 'not-registered' }, 'Apikey test-hook'),
        { status: 404 }
    );
    await assert.rejects(service.discoverAccounts({ ...admin, role: 'custom' }), { status: 403 });
    assert.equal(fetchMock.mock.callCount(), 3);
});

test('bank SePay linking validates the entire selection, preserves leading zeros and prevents duplicates', async (t) => {
    const rows = [
        sampleAccount,
        { ...sampleAccount, id: 20, account_number: '00092', active: 1 },
        { ...sampleAccount, id: '21', account_number: '00093', active: '0' }
    ];
    mockSePayList(t, rows);
    const { choices } = await service.discoverAccounts(admin, { apiToken: 'test-api' });
    const link = (selected, branchIds = ['A', 'B']) =>
        service.linkAccounts(admin, { selected, branchIds });
    assert.equal(choices[2].action, 'inactive');
    await assert.rejects(link([choices[0], choices[2]]), { status: 409 });
    await assert.rejects(link([choices[0], { ...choices[1], accountNumber: '999' }]), {
        status: 409
    });
    await assert.rejects(link([choices[0]], ['unknown']), /chi nhánh/);
    await assert.rejects(link([choices[0], choices[0]]), /khác nhau/);
    assert.equal(service.accounts(admin).length, 0);
    assert.deepEqual(await link(choices.slice(0, 2)), { added: 2, repaired: 0 });
    const saved = service.accounts(admin);
    assert.deepEqual(saved.map((a) => a.accountNumber).sort(), ['00092', '00123']);
    assert.ok(
        saved.every((a) => a.branchIds.length === 2 && !Object.hasOwn(a, 'providerAccountId'))
    );
    assert.equal((await service.discoverAccounts(admin)).choices[0].action, 'linked');
    await assert.rejects(link([choices[0]]), { status: 409 });
});

test('bank repair replaces only the incorrect ID after a bank and number match', async (t) => {
    const original = prepareStatement();
    const d = db.getDb();
    d.prepare('UPDATE bank_accounts SET providerAccountId=? WHERE id=?').run(
        'x'.repeat(64),
        original.id
    );
    const tx = receive(4, 120000);
    service.allocate(admin, { transactionId: tx, cashbookId: 'PT1', version: 0, amount: 120000 });
    const before = service.reconciliation(admin, tx);
    const rows = [sampleAccount];
    mockSePayList(t, rows);
    const { choices } = await service.discoverAccounts(admin);
    assert.equal(choices[0].action, 'repair');
    assert.doesNotMatch(JSON.stringify(service.dashboard(admin)), /x{64}/);
    rows.push({ ...sampleAccount, id: '20', bank_short_name: 'Other', bank_code: 'Other' });
    await assert.rejects(service.linkAccounts(admin, { selected: choices }), { status: 409 });
    rows.pop();
    assert.deepEqual(await service.linkAccounts(admin, { selected: choices, branchIds: ['B'] }), {
        added: 0,
        repaired: 1
    });
    assert.equal(
        d.prepare('SELECT providerAccountId FROM bank_accounts WHERE id=?').get(original.id)
            .providerAccountId,
        '19'
    );
    assert.deepEqual(service.accounts(admin)[0].branchIds, ['A']);
    assert.deepEqual(service.reconciliation(admin, tx), before);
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
    const manual = await post(
        'bank/accounts',
        {
            accountNumber: '00987',
            bankName: 'VCB',
            branchIds: ['A'],
            providerAccountId: '123'
        },
        headers
    );
    assert.equal(manual.status, 400);
    assert.equal(service.accounts(admin).length, 1);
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
