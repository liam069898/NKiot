'use strict';
// Lưu cấu hình Viettel Post phía server. Mật khẩu/token được mã hóa; không bao giờ
// gửi về trình duyệt. Cấu hình lưu trong app_meta (không nằm trong snapshot gửi client).

const crypto = require('node:crypto');
const db = require('./db');

const KEY_META = 'vtp_enc_key';
const CFG_META = 'vtp_config';

function encKey() {
    if (process.env.NKIOT_VTP_ENC_KEY) return process.env.NKIOT_VTP_ENC_KEY;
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
    if (!value || !value.startsWith('enc:')) return '';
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

// Giá trị thật dùng khi gọi API (password/token/webhookSecret đã giải mã).
function getResolvedConfig() {
    const stored = getConfig();
    const webhookSecret = stored.webhookSecret
        ? stored.webhookSecret.startsWith('enc:')
            ? decrypt(stored.webhookSecret)
            : stored.webhookSecret
        : process.env.NKIOT_VTP_WEBHOOK_SECRET || '';
    return {
        baseUrl: stored.baseUrl || process.env.NKIOT_VTP_BASE_URL || '',
        username: stored.username || process.env.NKIOT_VTP_USERNAME || '',
        password: stored.password ? decrypt(stored.password) : process.env.NKIOT_VTP_PASSWORD || '',
        token: stored.token ? decrypt(stored.token) : process.env.NKIOT_VTP_TOKEN || '',
        webhookSecret
    };
}

// Lưu token đã lấy từ Login/ownerconnect để tái sử dụng; token trong cấu hình đã mã hóa.
// Chỉ gọi từ backend, không bao giờ gửi token về trình duyệt.
function saveToken(token) {
    if (typeof token !== 'string' || !token) return;
    const next = { ...getConfig() };
    next.token = encrypt(token.trim());
    const d = db.getDb();
    d.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run(
        CFG_META,
        JSON.stringify(next)
    );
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

// Không trả password/token về client; chỉ trả trạng thái đã cấu hình hay chưa.
function publicStatus() {
    const r = getResolvedConfig();
    return {
        configured: Boolean(r.baseUrl && (r.token || (r.username && r.password))),
        baseUrl: r.baseUrl,
        username: r.username
    };
}

function saveConfig(input) {
    const prev = getConfig();
    const next = { ...prev };
    let credsChanged = false;
    if (typeof input.baseUrl === 'string') {
        const cleanUrl = input.baseUrl.trim().slice(0, 500);
        if (cleanUrl !== (prev.baseUrl || '')) credsChanged = true;
        next.baseUrl = cleanUrl;
    }
    if (typeof input.username === 'string') {
        const cleanUser = input.username.trim().slice(0, 200);
        if (cleanUser !== (prev.username || '')) credsChanged = true;
        next.username = cleanUser;
    }
    if (typeof input.password === 'string' && input.password) {
        credsChanged = true;
        next.password = encrypt(input.password);
    }
    if (typeof input.token === 'string' && input.token) {
        next.token = encrypt(input.token);
    } else if (credsChanged) {
        delete next.token;
    }
    if (typeof input.webhookSecret === 'string' && input.webhookSecret.trim())
        next.webhookSecret = encrypt(input.webhookSecret.trim().slice(0, 500));
    const d = db.getDb();
    d.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run(
        CFG_META,
        JSON.stringify(next)
    );
    return publicStatus();
}

module.exports = { getConfig, getResolvedConfig, saveConfig, saveToken, publicStatus };
