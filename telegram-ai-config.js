'use strict';
// Lưu cấu hình Trợ lý AI & Telegram phía server (mã hóa AES-256-GCM trong app_meta).
// Không bao giờ trả botToken, llmApiKey hoặc webhookSecret về trình duyệt.

const crypto = require('node:crypto');
const db = require('./db');

const KEY_META = 'tg_ai_enc_key';
const CFG_META = 'tg_ai_config';
const ANALYSIS_SCOPES = ['sales', 'staff', 'customers', 'cash', 'inventory', 'imei'];
const DEFAULT_LLM_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_LLM_MODEL = 'gpt-4o-mini';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function fail(message, status = 400) {
    throw Object.assign(new Error(message), { status });
}

function encKey() {
    if (process.env.NKIOT_TG_ENC_KEY) return process.env.NKIOT_TG_ENC_KEY;
    const d = db.getDb();
    let key = d.prepare('SELECT value FROM app_meta WHERE key=?').get(KEY_META)?.value;
    if (!key) {
        key = crypto.randomBytes(32).toString('hex');
        d.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run(KEY_META, key);
    }
    return key;
}

function encrypt(plain) {
    if (!plain) return '';
    const key = crypto.createHash('sha256').update(encKey()).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
    return `enc:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${enc.toString('hex')}`;
}

function decrypt(value) {
    if (!value || typeof value !== 'string' || !value.startsWith('enc:')) return '';
    const [, ivHex, tagHex, dataHex] = value.split(':');
    try {
        const key = crypto.createHash('sha256').update(encKey()).digest();
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
        decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
        return Buffer.concat([
            decipher.update(Buffer.from(dataHex, 'hex')),
            decipher.final()
        ]).toString('utf8');
    } catch {
        return '';
    }
}

function assertValidUrl(raw, label = 'URL') {
    const clean = String(raw ?? '')
        .trim()
        .slice(0, 500);
    if (!clean) return '';
    let parsed;
    try {
        parsed = new URL(clean);
    } catch {
        fail(`${label} không đúng định dạng URL.`);
    }
    if (parsed.username || parsed.password) {
        fail(`${label} không được chứa thông tin đăng nhập.`);
    }
    const isHttps = parsed.protocol === 'https:';
    const isLoopbackHttp =
        parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
    if (!isHttps && !isLoopbackHttp) {
        fail(`${label} phải dùng giao thức https:// (trừ localhost/127.0.0.1 khi chạy nội bộ).`);
    }
    return clean.replace(/\/+$/, '');
}

function getConfig() {
    const d = db.getDb();
    const row = d.prepare('SELECT value FROM app_meta WHERE key=?').get(CFG_META);
    if (!row) return {};
    try {
        const parsed = JSON.parse(row.value);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function getResolvedConfig() {
    const stored = getConfig();
    const botToken = stored.botToken
        ? decrypt(stored.botToken)
        : process.env.NKIOT_TELEGRAM_BOT_TOKEN || '';
    const webhookSecret = stored.webhookSecret
        ? decrypt(stored.webhookSecret)
        : process.env.NKIOT_TELEGRAM_WEBHOOK_SECRET || '';
    const llmApiKey = stored.llmApiKey
        ? decrypt(stored.llmApiKey)
        : process.env.NKIOT_AI_API_KEY || '';
    const publicBaseUrl = stored.publicBaseUrl || process.env.NKIOT_PUBLIC_BASE_URL || '';
    const llmBaseUrl = stored.llmBaseUrl || process.env.NKIOT_AI_BASE_URL || DEFAULT_LLM_BASE_URL;
    const llmModel = stored.llmModel || process.env.NKIOT_AI_MODEL || DEFAULT_LLM_MODEL;
    return {
        enabled: stored.enabled === true,
        botToken,
        webhookSecret,
        publicBaseUrl,
        llmBaseUrl,
        llmModel,
        llmApiKey,
        allowWriteActions: stored.allowWriteActions !== false,
        allowReadTools: stored.allowReadTools !== false,
        allowSupplierSales: stored.allowSupplierSales !== false,
        analysisEnabled: stored.analysisEnabled === true,
        analysisScopes: ANALYSIS_SCOPES.filter(
            (s) => Array.isArray(stored.analysisScopes) && stored.analysisScopes.includes(s)
        ),
        alertsEnabled: stored.alertsEnabled !== false,
        alertChatId: stored.alertChatId || '',
        botUsername: stored.botUsername || ''
    };
}

function publicStatus() {
    const r = getResolvedConfig();
    return {
        enabled: r.enabled,
        configured: Boolean(r.enabled && r.botToken && r.llmBaseUrl && r.llmModel),
        hasBotToken: Boolean(r.botToken),
        hasWebhookSecret: Boolean(r.webhookSecret),
        hasLlmApiKey: Boolean(r.llmApiKey),
        publicBaseUrl: r.publicBaseUrl,
        webhookUrl: r.publicBaseUrl ? `${r.publicBaseUrl}/api/telegram/webhook` : '',
        llmBaseUrl: r.llmBaseUrl,
        llmModel: r.llmModel,
        allowWriteActions: r.allowWriteActions,
        allowReadTools: r.allowReadTools,
        allowSupplierSales: r.allowSupplierSales,
        analysisEnabled: r.analysisEnabled,
        analysisScopes: r.analysisScopes,
        alertsEnabled: r.alertsEnabled,
        alertChatId: r.alertChatId,
        botUsername: r.botUsername
    };
}

function saveConfig(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        fail('Dữ liệu cấu hình không hợp lệ.');
    }
    const prev = getConfig();
    const next = { ...prev };

    if (typeof input.enabled === 'boolean') next.enabled = input.enabled;
    for (const key of ['allowReadTools', 'allowSupplierSales']) {
        if (typeof input[key] === 'boolean') next[key] = input[key];
    }
    if (input.analysisScopes !== undefined) {
        if (
            !Array.isArray(input.analysisScopes) ||
            input.analysisScopes.some((s) => !ANALYSIS_SCOPES.includes(s))
        ) {
            fail('Nhóm dữ liệu Cấp 3 không hợp lệ.');
        }
        next.analysisScopes = [...new Set(input.analysisScopes)];
    }
    if (input.analysisEnabled !== undefined) {
        if (typeof input.analysisEnabled !== 'boolean') fail('Trạng thái Cấp 3 không hợp lệ.');
        next.analysisEnabled = input.analysisEnabled;
    }
    if (next.analysisEnabled && !next.analysisScopes?.length) {
        fail('Hãy chọn ít nhất một nhóm dữ liệu cho Cấp 3.');
    }
    if (typeof input.allowWriteActions === 'boolean')
        next.allowWriteActions = input.allowWriteActions;
    if (typeof input.alertsEnabled === 'boolean') next.alertsEnabled = input.alertsEnabled;

    if (typeof input.publicBaseUrl === 'string') {
        next.publicBaseUrl = assertValidUrl(input.publicBaseUrl, 'Domain công khai (HTTPS)');
    }
    if (typeof input.llmBaseUrl === 'string') {
        const clean = assertValidUrl(input.llmBaseUrl, 'AI Base URL');
        next.llmBaseUrl = clean || DEFAULT_LLM_BASE_URL;
    } else if (!next.llmBaseUrl) {
        next.llmBaseUrl = DEFAULT_LLM_BASE_URL;
    }
    if (typeof input.llmModel === 'string') {
        const model = input.llmModel.trim().slice(0, 160);
        if (!model) fail('Vui lòng nhập tên model AI.');
        next.llmModel = model;
    } else if (!next.llmModel) {
        next.llmModel = DEFAULT_LLM_MODEL;
    }
    if (typeof input.alertChatId === 'string') {
        const chatId = input.alertChatId.trim();
        if (chatId && !/^-?\d{1,32}$/.test(chatId)) {
            fail('Chat ID nhận cảnh báo không hợp lệ (chỉ gồm số, có thể có dấu - với nhóm).');
        }
        next.alertChatId = chatId;
    }
    if (typeof input.botToken === 'string' && input.botToken.trim()) {
        next.botToken = encrypt(input.botToken.trim().slice(0, 300));
        delete next.botUsername;
    } else if (input.clearBotToken === true) {
        delete next.botToken;
        delete next.botUsername;
    }
    if (typeof input.llmApiKey === 'string' && input.llmApiKey.trim()) {
        next.llmApiKey = encrypt(input.llmApiKey.trim().slice(0, 500));
    } else if (input.clearLlmApiKey === true) {
        delete next.llmApiKey;
    }
    if (typeof input.webhookSecret === 'string' && input.webhookSecret.trim()) {
        const cleanSecret = input.webhookSecret.trim().slice(0, 256);
        if (!/^[A-Za-z0-9_-]{8,256}$/.test(cleanSecret)) {
            fail('Webhook Secret chỉ gồm chữ, số, dấu _ hoặc - (8–256 ký tự).');
        }
        next.webhookSecret = encrypt(cleanSecret);
    } else if (input.rotateWebhookSecret === true || !next.webhookSecret) {
        next.webhookSecret = encrypt(crypto.randomBytes(24).toString('base64url'));
    }

    const d = db.getDb();
    d.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run(
        CFG_META,
        JSON.stringify(next)
    );
    return publicStatus();
}

function saveBotUsername(username) {
    const clean = String(username || '')
        .trim()
        .replace(/^@/, '')
        .slice(0, 120);
    if (!clean) return;
    const next = { ...getConfig(), botUsername: clean };
    db.getDb()
        .prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)')
        .run(CFG_META, JSON.stringify(next));
}

module.exports = {
    DEFAULT_LLM_BASE_URL,
    DEFAULT_LLM_MODEL,
    assertValidUrl,
    getConfig,
    getResolvedConfig,
    publicStatus,
    saveConfig,
    saveBotUsername
};
