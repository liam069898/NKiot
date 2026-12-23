'use strict';

const { hashPassword } = require('./security');
const { FALLBACK_BRANCH } = require('./constants');

function hasColumn(db, table, column) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
        return true;
    return db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .some((item) => item.name === column);
}

function addColumn(db, table, definition) {
    const column = definition.split(/\s+/, 1)[0];
    if (!hasColumn(db, table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
}

// Append-only. Every step must be idempotent: legacy databases predating schema_migrations
// run the whole list once and may already contain part of each change.
const MIGRATIONS = [
    {
        version: 1,
        name: 'legacy_columns',
        up(db, { entityTables }) {
            addColumn(db, 'imports', 'paymentMethod TEXT DEFAULT "bank"');
            addColumn(db, 'products', 'hasImei INTEGER DEFAULT 0');
            addColumn(db, 'products', 'imeis TEXT DEFAULT "[]"');
            addColumn(db, 'users', 'branches TEXT DEFAULT "[]"');
            addColumn(db, 'shared_products', 'ownerName TEXT DEFAULT ""');
            addColumn(db, 'shared_products', 'ownerPhone TEXT DEFAULT ""');
            for (const table of entityTables)
                addColumn(db, table, "extra TEXT NOT NULL DEFAULT '{}'");
        }
    },
    {
        version: 2,
        name: 'meta_audit_idempotency',
        up(db) {
            db.exec(`
                CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY, requestId TEXT UNIQUE, userId TEXT NOT NULL, action TEXT NOT NULL, time TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS processed_requests (id TEXT PRIMARY KEY, userId TEXT NOT NULL, digest TEXT NOT NULL, result TEXT NOT NULL, createdAt TEXT NOT NULL DEFAULT '');
                INSERT OR IGNORE INTO app_meta VALUES ('revision', '0');
            `);
            addColumn(db, 'processed_requests', "createdAt TEXT NOT NULL DEFAULT ''");
            // Legacy rows have no timestamp; retention starts counting from this upgrade.
            db.prepare("UPDATE processed_requests SET createdAt=? WHERE createdAt=''").run(
                new Date().toISOString()
            );
            db.exec(
                'CREATE INDEX IF NOT EXISTS processed_requests_createdAt ON processed_requests(createdAt)'
            );
        }
    },
    {
        version: 3,
        name: 'hub_outbox_sequence',
        up(db) {
            db.exec(
                'CREATE TABLE IF NOT EXISTS hub_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, sequence INTEGER, digest TEXT NOT NULL, payload TEXT NOT NULL, createdAt TEXT NOT NULL)'
            );
            // Hub sequence is a durable counter, independent of outbox row ids, so it survives
            // outbox deletion and can be advanced when the hub reports a newer sequence.
            addColumn(db, 'hub_outbox', 'sequence INTEGER');
            db.exec('UPDATE hub_outbox SET sequence=id WHERE sequence IS NULL');
            db.exec(
                'CREATE UNIQUE INDEX IF NOT EXISTS hub_outbox_sequence ON hub_outbox(sequence)'
            );
            const lastRowId =
                db.prepare("SELECT seq FROM sqlite_sequence WHERE name='hub_outbox'").get()?.seq ||
                0;
            const lastQueued = db.prepare('SELECT MAX(sequence) AS s FROM hub_outbox').get().s || 0;
            db.prepare("INSERT OR IGNORE INTO app_meta VALUES ('hub_sequence', ?)").run(
                String(Math.max(Number(lastRowId), Number(lastQueued)))
            );
        }
    },
    {
        version: 4,
        name: 'product_media_and_condition',
        up(db) {
            addColumn(db, 'products', "images TEXT DEFAULT '[]'");
            addColumn(db, 'products', "videoUrl TEXT DEFAULT ''");
            addColumn(db, 'products', "condition TEXT DEFAULT 'new'");
            addColumn(db, 'products', "conditionDetail TEXT DEFAULT ''");
            addColumn(db, 'products', "description TEXT DEFAULT ''");
            addColumn(db, 'shared_products', "images TEXT DEFAULT '[]'");
            addColumn(db, 'shared_products', "videoUrl TEXT DEFAULT ''");
            addColumn(db, 'shared_products', "condition TEXT DEFAULT 'new'");
            addColumn(db, 'shared_products', "conditionDetail TEXT DEFAULT ''");
            addColumn(db, 'shared_products', "description TEXT DEFAULT ''");
        }
    },
    {
        version: 5,
        name: 'imei_media_and_details',
        up(db) {
            addColumn(db, 'products', "imeiDetails TEXT DEFAULT '{}'");
            addColumn(db, 'shared_products', "imeiDetails TEXT DEFAULT '{}'");
        }
    },
    {
        version: 6,
        name: 'invoice_list_indexes',
        up(db) {
            db.exec(
                `CREATE INDEX IF NOT EXISTS invoices_branch_list ON invoices(COALESCE(NULLIF(branch,''), '${FALLBACK_BRANCH.replace(/'/g, "''")}'))`
            );
            db.exec('CREATE INDEX IF NOT EXISTS returns_invoice_code ON returns(invoiceCode)');
        }
    },
    {
        version: 7,
        name: 'public_catalogs',
        up(db) {
            db.exec(`
                CREATE TABLE IF NOT EXISTS public_catalogs (
                    id TEXT PRIMARY KEY,
                    token TEXT NOT NULL UNIQUE,
                    branch TEXT NOT NULL DEFAULT '',
                    createdBy TEXT NOT NULL,
                    createdByName TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL,
                    message TEXT NOT NULL DEFAULT '',
                    contactName TEXT NOT NULL DEFAULT '',
                    contactPhone TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'active',
                    expiresAt TEXT,
                    createdAt TEXT NOT NULL,
                    updatedAt TEXT NOT NULL,
                    revokedAt TEXT
                );
                CREATE TABLE IF NOT EXISTS public_catalog_items (
                    id TEXT PRIMARY KEY,
                    catalogId TEXT NOT NULL,
                    sourceType TEXT NOT NULL DEFAULT 'local',
                    sourceProductId TEXT NOT NULL DEFAULT '',
                    productCode TEXT NOT NULL DEFAULT '',
                    imei TEXT NOT NULL DEFAULT '',
                    sortOrder INTEGER NOT NULL DEFAULT 0,
                    name TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT '',
                    displayPrice REAL NOT NULL DEFAULT 0,
                    description TEXT NOT NULL DEFAULT '',
                    condition TEXT NOT NULL DEFAULT 'new',
                    conditionDetail TEXT NOT NULL DEFAULT '',
                    images TEXT NOT NULL DEFAULT '[]',
                    availabilitySnapshot TEXT NOT NULL DEFAULT 'in_stock',
                    createdAt TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS public_catalogs_token_active ON public_catalogs(token, status, expiresAt);
                CREATE INDEX IF NOT EXISTS public_catalog_items_catalog_order ON public_catalog_items(catalogId, sortOrder);
            `);
        }
    },
    {
        version: 8,
        name: 'public_catalog_item_imei',
        up(db) {
            addColumn(db, 'public_catalog_items', "imei TEXT NOT NULL DEFAULT ''");
        }
    },
    {
        version: 9,
        name: 'api_tokens',
        up(db) {
            db.exec(`
                CREATE TABLE IF NOT EXISTS api_tokens (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    tokenHash TEXT NOT NULL UNIQUE,
                    maskedToken TEXT NOT NULL,
                    branch TEXT NOT NULL DEFAULT '',
                    createdBy TEXT NOT NULL,
                    createdByName TEXT NOT NULL DEFAULT '',
                    scopes TEXT NOT NULL DEFAULT '["products:read"]',
                    status TEXT NOT NULL DEFAULT 'active',
                    expiresAt TEXT,
                    lastUsedAt TEXT,
                    createdAt TEXT NOT NULL,
                    updatedAt TEXT NOT NULL,
                    revokedAt TEXT
                );
                CREATE INDEX IF NOT EXISTS api_tokens_hash_status ON api_tokens(tokenHash, status, expiresAt);
            `);
        }
    },
    {
        version: 10,
        name: 'deplao_send_jobs',
        up(db) {
            db.exec(`
                CREATE TABLE IF NOT EXISTS deplao_send_jobs (
                    id TEXT PRIMARY KEY,
                    userId TEXT NOT NULL,
                    branch TEXT NOT NULL,
                    digest TEXT NOT NULL,
                    status TEXT NOT NULL,
                    uploaded INTEGER NOT NULL DEFAULT 0,
                    total INTEGER NOT NULL,
                    result TEXT NOT NULL DEFAULT '{}',
                    createdAt TEXT NOT NULL,
                    updatedAt TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS deplao_send_jobs_user ON deplao_send_jobs(userId, createdAt);
            `);
        }
    },
    {
        version: 11,
        name: 'delivery_orders',
        up(db) {
            db.exec(`
                CREATE TABLE IF NOT EXISTS delivery_orders (
                    id TEXT PRIMARY KEY,
                    invoiceId TEXT NOT NULL,
                    branch TEXT NOT NULL,
                    code TEXT NOT NULL DEFAULT '',
                    orderNumber TEXT NOT NULL DEFAULT '',
                    senderName TEXT NOT NULL DEFAULT '',
                    senderPhone TEXT NOT NULL DEFAULT '',
                    senderAddress TEXT NOT NULL DEFAULT '',
                    senderProvinceId TEXT NOT NULL DEFAULT '',
                    senderDistrictId TEXT NOT NULL DEFAULT '',
                    senderWardId TEXT NOT NULL DEFAULT '',
                    receiverName TEXT NOT NULL DEFAULT '',
                    receiverPhone TEXT NOT NULL DEFAULT '',
                    receiverAddress TEXT NOT NULL DEFAULT '',
                    receiverProvinceId TEXT NOT NULL DEFAULT '',
                    receiverDistrictId TEXT NOT NULL DEFAULT '',
                    receiverWardId TEXT NOT NULL DEFAULT '',
                    service TEXT NOT NULL DEFAULT '',
                    serviceAdd TEXT NOT NULL DEFAULT '',
                    paymentType INTEGER NOT NULL DEFAULT 1,
                    weightGram INTEGER NOT NULL DEFAULT 0,
                    productType TEXT NOT NULL DEFAULT 'HH',
                    note TEXT NOT NULL DEFAULT '',
                    productTotal INTEGER NOT NULL DEFAULT 0,
                    prepaid INTEGER NOT NULL DEFAULT 0,
                    codRequested INTEGER NOT NULL DEFAULT 0,
                    carrierFee INTEGER NOT NULL DEFAULT 0,
                    shippingFeeToCustomer INTEGER NOT NULL DEFAULT 0,
                    shipmentReference TEXT NOT NULL DEFAULT '',
                    shipmentCode TEXT NOT NULL DEFAULT '',
                    printCode TEXT NOT NULL DEFAULT '',
                    printExpiresAt INTEGER,
                    status TEXT NOT NULL DEFAULT 'draft',
                    createdAt TEXT NOT NULL,
                    updatedAt TEXT NOT NULL,
                    cancelledAt TEXT,
                    extra TEXT NOT NULL DEFAULT '{}'
                );
                CREATE INDEX IF NOT EXISTS delivery_orders_invoice ON delivery_orders(invoiceId);
                CREATE INDEX IF NOT EXISTS delivery_orders_shipment ON delivery_orders(shipmentCode);
            `);
            db.exec(`
                CREATE TABLE IF NOT EXISTS delivery_status_history (
                    id TEXT PRIMARY KEY,
                    deliveryId TEXT NOT NULL,
                    orderNumber TEXT NOT NULL,
                    statusCode INTEGER NOT NULL,
                    statusName TEXT NOT NULL DEFAULT '',
                    statusDate TEXT NOT NULL,
                    reasonCode TEXT,
                    note TEXT NOT NULL DEFAULT '',
                    receivedAt TEXT NOT NULL,
                    processedAt TEXT
                );
                CREATE UNIQUE INDEX IF NOT EXISTS delivery_history_dedup
                    ON delivery_status_history(deliveryId, statusCode, statusDate);
            `);
            db.exec(`
                CREATE TABLE IF NOT EXISTS delivery_tasks (
                    id TEXT PRIMARY KEY,
                    deliveryId TEXT NOT NULL,
                    action TEXT NOT NULL,
                    payload TEXT NOT NULL DEFAULT '{}',
                    attempt INTEGER NOT NULL DEFAULT 0,
                    nextAttemptAt INTEGER,
                    status TEXT NOT NULL DEFAULT 'pending',
                    lastError TEXT NOT NULL DEFAULT '',
                    createdAt TEXT NOT NULL,
                    updatedAt TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS delivery_tasks_due ON delivery_tasks(status, nextAttemptAt);
            `);
            db.exec(`
                CREATE TABLE IF NOT EXISTS delivery_cod_records (
                    id TEXT PRIMARY KEY,
                    deliveryId TEXT NOT NULL,
                    codRequested INTEGER NOT NULL DEFAULT 0,
                    codCollected INTEGER NOT NULL DEFAULT 0,
                    carrierFee INTEGER NOT NULL DEFAULT 0,
                    settlementAmount INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'unpaid',
                    settledAt TEXT,
                    note TEXT NOT NULL DEFAULT '',
                    createdAt TEXT NOT NULL,
                    updatedAt TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS delivery_cod_delivery ON delivery_cod_records(deliveryId);
            `);
        }
    },
    {
        version: 12,
        name: 'persistent_sessions',
        up(db) {
            db.exec(`
                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    userId TEXT NOT NULL,
                    password TEXT NOT NULL,
                    csrfToken TEXT NOT NULL,
                    expires INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS sessions_user ON sessions(userId);
                CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
            `);
        }
    },
    {
        version: 13,
        name: 'delivery_history_details',
        up(db) {
            // Lưu thêm chi tiết hành trình từ webhook Viettel Post: vị trí, bưu tá,
            // thời gian dự kiến, mã lý do phát thất bại và ảnh giao hàng (POD).
            for (const column of [
                'location TEXT',
                'employeeName TEXT',
                'employeePhone TEXT',
                'expectedDelivery TEXT',
                'podImages TEXT'
            ]) {
                try {
                    db.exec(`ALTER TABLE delivery_status_history ADD COLUMN ${column}`);
                } catch {}
            }
        }
    },
    {
        version: 14,
        name: 'import_returns',
        up(db) {
            // Trả hàng nhập là chứng từ riêng, không sửa phiếu nhập gốc (giữ nguyên lịch sử).
            db.exec(`
                CREATE TABLE IF NOT EXISTS import_returns (
                    id TEXT PRIMARY KEY,
                    code TEXT,
                    importCode TEXT,
                    time TEXT,
                    nccCode TEXT,
                    nccName TEXT,
                    items TEXT,
                    totalRefund REAL DEFAULT 0,
                    refundMethod TEXT,
                    reason TEXT,
                    cashier TEXT,
                    branch TEXT
                );
                CREATE INDEX IF NOT EXISTS import_returns_import_code ON import_returns(importCode);
            `);
            // Mọi bảng entity phải có cột `extra` (xem assertReadableRecords trong db.js).
            addColumn(db, 'import_returns', "extra TEXT NOT NULL DEFAULT '{}'");
        }
    },
    {
        version: 15,
        name: 'import_returns_extra_column',
        up(db) {
            // Bản 14 đầu tiên tạo bảng thiếu `extra`; bổ sung cho DB đã chạy migration đó.
            addColumn(db, 'import_returns', "extra TEXT NOT NULL DEFAULT '{}'");
        }
    },
    {
        version: 16,
        name: 'exchanges',
        up(db) {
            // Đổi hàng: một chứng từ liên kết bộ ba (chứng từ gốc, phiếu trả, chứng từ thay thế).
            // `items` là hàng trả, `exchangeItems` là hàng nhận thay thế.
            db.exec(`
                CREATE TABLE IF NOT EXISTS exchanges (
                    id TEXT PRIMARY KEY,
                    code TEXT,
                    type TEXT,
                    sourceCode TEXT,
                    returnCode TEXT,
                    exchangeCode TEXT,
                    items TEXT,
                    exchangeItems TEXT,
                    returnValue REAL DEFAULT 0,
                    exchangeValue REAL DEFAULT 0,
                    debtReduction REAL DEFAULT 0,
                    credit REAL DEFAULT 0,
                    net REAL DEFAULT 0,
                    method TEXT,
                    reason TEXT,
                    cashier TEXT,
                    branch TEXT
                );
                CREATE INDEX IF NOT EXISTS exchanges_source ON exchanges(sourceCode);
            `);
            // Mọi bảng entity phải có cột `extra` (xem assertReadableRecords trong db.js).
            addColumn(db, 'exchanges', "extra TEXT NOT NULL DEFAULT '{}'");
        }
    },
    {
        version: 17,
        name: 'exchange_partner_links',
        up(db) {
            // Đổi hàng phải truy được khách/NCC để lên báo cáo công nợ khi không có chứng từ đối ứng.
            addColumn(db, 'exchanges', 'customerId TEXT');
            addColumn(db, 'exchanges', "customer TEXT DEFAULT ''");
            addColumn(db, 'exchanges', 'supplierId TEXT');
            addColumn(db, 'exchanges', "nccCode TEXT DEFAULT ''");
            addColumn(db, 'exchanges', "supplierName TEXT DEFAULT ''");
        }
    },
    {
        // Tính năng thu máy cũ (trade-in) đã được gỡ bỏ. Giữ slot version 18 để các database
        // từng chạy bản thử nghiệm không bị lệch/đè số hiệu migration kế tiếp.
        // Không tạo bảng và không xoá dữ liệu lịch sử (nếu có) trong database cũ.
        version: 18,
        name: 'trade_ins_removed',
        up() {}
    },
    {
        version: 19,
        name: 'imei_price_history',
        up(db) {
            db.exec(`
                CREATE TABLE IF NOT EXISTS imei_price_history (
                    id INTEGER PRIMARY KEY, productId TEXT NOT NULL, branch TEXT NOT NULL,
                    serial TEXT NOT NULL, oldPrice INTEGER NOT NULL, newPrice INTEGER NOT NULL,
                    oldPrivate INTEGER NOT NULL, newPrivate INTEGER NOT NULL,
                    changedBy TEXT NOT NULL, changedAt TEXT NOT NULL, requestId TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS imei_price_lookup
                    ON imei_price_history(productId, branch, serial, id DESC);
            `);
        }
    },
    {
        version: 20,
        name: 'api_token_branch_scope',
        up(db) {
            addColumn(db, 'api_tokens', 'branchIds TEXT');
            addColumn(db, 'api_tokens', 'allBranches INTEGER NOT NULL DEFAULT 0');
            // Only a unique legacy name can become a fixed grant. Never promote
            // old blank/ALL records to a dynamic grant, even on a later rename.
            if (
                db
                    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='branches'")
                    .get()
            ) {
                db.exec(`UPDATE api_tokens SET branchIds = (
                    SELECT json_array(min(b.id)) FROM branches b
                    WHERE b.name = api_tokens.branch HAVING count(*) = 1
                ) WHERE branchIds IS NULL AND allBranches = 0
                    AND branch NOT IN ('', 'ALL', 'Toàn bộ chi nhánh')`);
            }
        }
    },
    {
        version: 21,
        name: 'bank_cashflow_sepay',
        up(db) {
            db.exec(`
                CREATE TABLE IF NOT EXISTS bank_connections (
                    id TEXT PRIMARY KEY, label TEXT NOT NULL, provider TEXT NOT NULL DEFAULT 'sepay',
                    api_base_url TEXT NOT NULL DEFAULT 'https://my.sepay.vn/userapi',
                    api_token_enc TEXT NOT NULL DEFAULT '', webhook_secret_enc TEXT NOT NULL DEFAULT '',
                    webhook_auth TEXT NOT NULL DEFAULT 'api_key', status TEXT NOT NULL DEFAULT 'disconnected',
                    last_sync_at TEXT, last_error TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS bank_accounts (
                    id TEXT PRIMARY KEY, connectionId TEXT NOT NULL, providerAccountId TEXT NOT NULL,
                    accountNumber TEXT NOT NULL, bankCode TEXT NOT NULL DEFAULT '', bankName TEXT NOT NULL DEFAULT '',
                    accountHolder TEXT NOT NULL DEFAULT '', label TEXT NOT NULL DEFAULT '', balance REAL,
                    balanceAt TEXT, lastTransactionAt TEXT, active INTEGER NOT NULL DEFAULT 1,
                    branchIds TEXT NOT NULL DEFAULT '[]', createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
                    UNIQUE(connectionId, providerAccountId)
                );
                CREATE TABLE IF NOT EXISTS bank_transactions (
                    id TEXT PRIMARY KEY, accountId TEXT NOT NULL, providerId TEXT NOT NULL,
                    transactionDate TEXT NOT NULL, transferType TEXT NOT NULL, amount REAL NOT NULL,
                    accumulated REAL, content TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
                    referenceCode TEXT NOT NULL DEFAULT '', providerCode TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'unmatched', ignoredReason TEXT NOT NULL DEFAULT '',
                    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
                    UNIQUE(accountId, providerId)
                );
                CREATE TABLE IF NOT EXISTS bank_transaction_allocations (
                    id TEXT PRIMARY KEY, transactionId TEXT NOT NULL, cashbookId TEXT,
                    amount REAL NOT NULL, note TEXT NOT NULL DEFAULT '', createdBy TEXT NOT NULL DEFAULT '',
                    createdAt TEXT NOT NULL, UNIQUE(transactionId, cashbookId)
                );
                CREATE TABLE IF NOT EXISTS bank_sync_state (
                    accountId TEXT PRIMARY KEY, lastProviderId TEXT, lastSyncAt TEXT,
                    lastError TEXT NOT NULL DEFAULT '', updatedAt TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS bank_tx_date ON bank_transactions(transactionDate DESC);
                CREATE INDEX IF NOT EXISTS bank_tx_status ON bank_transactions(status, transactionDate DESC);
                CREATE INDEX IF NOT EXISTS bank_alloc_tx ON bank_transaction_allocations(transactionId);
            `);
        }
    },
    {
        version: 22,
        name: 'bank_reconciliation_history',
        up(db) {
            db.exec(`
                CREATE INDEX IF NOT EXISTS bank_alloc_voucher ON bank_transaction_allocations(cashbookId);
                CREATE INDEX IF NOT EXISTS bank_account_date ON bank_transactions(accountId,transactionDate DESC);
                CREATE TABLE IF NOT EXISTS bank_reconciliation_history (
                    id INTEGER PRIMARY KEY, transactionId TEXT NOT NULL, action TEXT NOT NULL,
                    cashbookId TEXT, amount INTEGER NOT NULL, reason TEXT NOT NULL,
                    userId TEXT NOT NULL, createdAt TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS bank_review_tx ON bank_reconciliation_history(transactionId,id DESC);
            `);
        }
    },
    {
        version: 23,
        name: 'bank_opening_balances',
        up(db) {
            // The most recent entry is effective; a null pair restores the provider balance.
            db.exec(`
                CREATE TABLE IF NOT EXISTS bank_opening_balances (
                    id INTEGER PRIMARY KEY, accountId TEXT NOT NULL,
                    openingDate TEXT, amount INTEGER,
                    changedBy TEXT NOT NULL, changedAt TEXT NOT NULL,
                    CHECK ((openingDate IS NULL) = (amount IS NULL))
                );
                CREATE INDEX IF NOT EXISTS bank_opening_account
                    ON bank_opening_balances(accountId, id DESC);
            `);
        }
    },
    {
        version: 24,
        name: 'bank_current_balance_cutoff',
        up(db) {
            // NULL keeps existing start-of-day entries inclusive at midnight.
            addColumn(db, 'bank_opening_balances', 'currentAt TEXT');
        }
    },
    {
        version: 25,
        name: 'telegram_ai_assistant',
        up(db) {
            db.exec(`
                CREATE TABLE IF NOT EXISTS telegram_links (
                    telegramUserId TEXT PRIMARY KEY,
                    chatId TEXT NOT NULL,
                    telegramUsername TEXT NOT NULL DEFAULT '',
                    userId TEXT NOT NULL,
                    alertsEnabled INTEGER NOT NULL DEFAULT 1,
                    linkedAt TEXT NOT NULL,
                    lastActiveAt TEXT
                );
                CREATE INDEX IF NOT EXISTS tg_links_user ON telegram_links(userId);
                CREATE TABLE IF NOT EXISTS telegram_pair_codes (
                    code TEXT PRIMARY KEY,
                    userId TEXT NOT NULL,
                    createdBy TEXT NOT NULL,
                    expiresAt TEXT NOT NULL,
                    consumedAt TEXT
                );
                CREATE TABLE IF NOT EXISTS telegram_pending_actions (
                    id TEXT PRIMARY KEY,
                    telegramUserId TEXT NOT NULL,
                    chatId TEXT NOT NULL,
                    userId TEXT NOT NULL,
                    actionType TEXT NOT NULL,
                    summary TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',
                    requestId TEXT NOT NULL,
                    expiresAt TEXT NOT NULL,
                    createdAt TEXT NOT NULL,
                    resolvedAt TEXT
                );
                CREATE INDEX IF NOT EXISTS tg_pending_user ON telegram_pending_actions(telegramUserId, status);
                CREATE TABLE IF NOT EXISTS telegram_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    chatId TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    createdAt TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS tg_messages_chat ON telegram_messages(chatId, id DESC);
            `);
        }
    }
];

const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

// Caller owns the transaction so schema changes commit or roll back with seeding.
function applyMigrations(db, context) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, appliedAt TEXT NOT NULL);
    `);
    const applied = new Set(
        db
            .prepare('SELECT version FROM schema_migrations')
            .all()
            .map((row) => row.version)
    );
    const record = db.prepare('INSERT INTO schema_migrations VALUES (?, ?, ?)');
    for (const migration of MIGRATIONS) {
        if (applied.has(migration.version)) continue;
        migration.up(db, context);
        record.run(migration.version, migration.name, new Date().toISOString());
    }
    db.prepare("INSERT OR REPLACE INTO app_meta VALUES ('schema_version', ?)").run(
        String(LATEST_SCHEMA_VERSION)
    );
}

// Data invariants checked on every start, independent of schema version.
function repairData(db) {
    db.prepare("UPDATE products SET status='archived' WHERE status='inactive'").run();
    // Migrate existing credentials without changing the user's password or business data.
    for (const user of db.prepare('SELECT id, password FROM users').all()) {
        if (!user.password?.startsWith('scrypt$'))
            db.prepare('UPDATE users SET password=? WHERE id=?').run(
                hashPassword(user.password || ''),
                user.id
            );
    }
}

module.exports = { applyMigrations, repairData, LATEST_SCHEMA_VERSION, MIGRATIONS };
