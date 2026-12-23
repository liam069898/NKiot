'use strict';
// Local super-admin portal: provisions seller POS databases/config. Bound to loopback only.
// Giờ sao lưu tự động và POS con (thừa hưởng env) mặc định theo giờ Việt Nam; TZ có sẵn được giữ.
if (require.main === module) process.env.TZ ??= 'Asia/Ho_Chi_Minh';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { hashPassword, verifyPassword } = require('./security');
const { createProvisioner } = require('./admin-provision');
const { securityHeaders } = require('./security-headers');
const backup = require('./backup');

// Hostnames the Cloudflare tunnel forwards to this portal. Loopback stays allowed for
// local/SSH-tunnel access; anything else is rejected as before.
const ADMIN_HOSTS = String(process.env.NKIOT_ADMIN_HOSTS || 'admin.nkiot.site,admin.nshop.site')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

const ASSETS = {
    '/': ['admin.html', 'text/html; charset=utf-8'],
    '/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
    '/admin.css': ['admin.css', 'text/css; charset=utf-8'],
    '/assets/inter.css': ['public/inter.css', 'text/css; charset=utf-8'],
    '/assets/inter-vietnamese-wght-normal.woff2': [
        'public/inter-vietnamese-wght-normal.woff2',
        'font/woff2'
    ],
    '/assets/inter-latin-ext-wght-normal.woff2': [
        'public/inter-latin-ext-wght-normal.woff2',
        'font/woff2'
    ],
    '/assets/inter-latin-wght-normal.woff2': ['public/inter-latin-wght-normal.woff2', 'font/woff2']
};
const fail = (message, status = 400) => {
    throw Object.assign(new Error(message), { status });
};
function send(res, status, body) {
    res.writeHead(status, {
        ...securityHeaders({ enforceCsp: true }),
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify(body));
}
async function readBody(req) {
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))
        fail('Yêu cầu JSON.', 415);
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
        size += chunk.length;
        if (size > 16384) fail('Dữ liệu quá lớn.', 413);
        chunks.push(chunk);
    }
    try {
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('object');
        return data;
    } catch {
        fail('JSON không hợp lệ.');
    }
}
function sessionToken(req) {
    return (req.headers.cookie || '')
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('nkiot_admin_session='))
        ?.slice('nkiot_admin_session='.length);
}
function createAdminServer({ dataDir, password, hubUrl, scheduleHour } = {}) {
    if (typeof password !== 'string' || password.length < 8 || password.length > 1024)
        throw new Error('NKIOT_SUPER_ADMIN_PASSWORD phải từ 8 đến 1024 ký tự.');
    const provisioner = createProvisioner({ dataDir, hubUrl });
    const passwordHash = hashPassword(password);
    const sessions = new Map();
    const attempts = new Map();
    // Lịch sao lưu: một lần mỗi ngày (giờ địa phương), chạy bù nếu portal khởi động sau giờ hẹn.
    const backupState = {
        hour: Number.isInteger(scheduleHour) ? scheduleHour : 2,
        timer: null,
        lastRunAt: null,
        lastError: null,
        nextRunAt: null
    };
    const scheduleInfo = () => ({
        hour: backupState.hour,
        lastRunAt: backupState.lastRunAt,
        lastError: backupState.lastError,
        nextRunAt: backupState.nextRunAt
    });
    function nextRun(hour, from = new Date()) {
        const next = new Date(from);
        next.setHours(hour, 0, 0, 0);
        if (next <= from) next.setDate(next.getDate() + 1);
        return next;
    }
    function armSchedule() {
        if (backupState.timer) clearTimeout(backupState.timer);
        const target = nextRun(backupState.hour);
        backupState.nextRunAt = target.toISOString();
        backupState.timer = setTimeout(
            async () => {
                try {
                    const results = await provisioner.backupAll();
                    backupState.lastRunAt = new Date().toISOString();
                    const failed = (results || []).filter((item) => !item.success);
                    backupState.lastError = failed.length
                        ? failed.map((item) => `${item.id}: ${item.error}`).join('; ')
                        : null;
                    console.log(
                        `Sao lưu tự động xong: ${results.filter((i) => i.success).length}/${results.length} thành công (${backupState.lastRunAt})`
                    );
                    if (backupState.lastError)
                        console.error('Sao lưu tự động có lỗi:', backupState.lastError);
                } catch (error) {
                    backupState.lastError = error.message;
                    console.error('Sao lưu tự động thất bại:', error.message);
                }
                armSchedule();
            },
            Math.min(target - Date.now(), 2147483647)
        );
        // Không giữ process sống chỉ vì lịch sao lưu.
        backupState.timer.unref?.();
    }
    const handler = async (req, res) => {
        try {
            const host = String(req.headers.host || '').toLowerCase();
            const loopback = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
            if (!loopback && !ADMIN_HOSTS.includes(host.split(':')[0]))
                fail('Host không hợp lệ.', 403);
            // The tunnel terminates TLS and forwards the original scheme.
            const proto =
                String(req.headers['x-forwarded-proto'] || '')
                    .split(',')[0]
                    .trim()
                    .toLowerCase() || (loopback ? 'http' : 'https');
            const url = new URL(req.url, `${proto}://${host}`);
            if (!url.pathname.startsWith('/api/')) return staticAsset(req, res, url);
            if (req.headers.origin && req.headers.origin !== `${proto}://${host}`)
                fail('Origin không hợp lệ.', 403);
            const now = Date.now();
            if (url.pathname === '/api/login' && req.method === 'POST') {
                // Behind the tunnel every request arrives from 127.0.0.1, so the login
                // throttle must key on the forwarded client address instead.
                const ip =
                    String(req.headers['cf-connecting-ip'] || '').trim() ||
                    String(req.headers['x-forwarded-for'] || '')
                        .split(',')[0]
                        .trim() ||
                    req.socket.remoteAddress;
                const prior = attempts.get(ip);
                const attempt =
                    prior && prior.until > now ? prior : { count: 0, until: now + 15 * 60000 };
                if (attempt.count >= 10)
                    fail('Đăng nhập sai nhiều lần. Vui lòng thử lại sau.', 429);
                const data = await readBody(req);
                if (!verifyPassword(data.password, passwordHash)) {
                    attempt.count++;
                    attempts.set(ip, attempt);
                    fail('Mật khẩu không đúng.', 401);
                }
                attempts.delete(ip);
                for (const [key, session] of sessions)
                    if (session.expires <= now) sessions.delete(key);
                const id = crypto.randomBytes(32).toString('hex');
                const csrf = crypto.randomBytes(32).toString('base64url');
                sessions.set(id, { csrf, expires: now + 12 * 3600000 });
                res.setHeader(
                    'Set-Cookie',
                    `nkiot_admin_session=${id}; HttpOnly; SameSite=Strict; Path=/${proto === 'https' ? '; Secure' : ''}`
                );
                return send(res, 200, { success: true, csrf });
            }
            const token = sessionToken(req);
            const session = sessions.get(token);
            if (!session || session.expires <= now) {
                sessions.delete(token);
                fail('Vui lòng đăng nhập.', 401);
            }
            if (!['GET', 'HEAD'].includes(req.method)) {
                const sent = Buffer.from(String(req.headers['x-nkiot-admin-csrf'] || ''));
                const expected = Buffer.from(session.csrf);
                if (sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected))
                    fail('Mã bảo vệ phiên không hợp lệ.', 403);
            }
            if (url.pathname === '/api/session' && req.method === 'GET')
                return send(res, 200, { success: true, csrf: session.csrf });
            if (url.pathname === '/api/tenants' && req.method === 'GET')
                return send(res, 200, {
                    success: true,
                    tenants: provisioner.list().map((tenant) => ({
                        ...tenant,
                        running: provisioner.isRunning(tenant.id)
                    })),
                    partners: provisioner.partners()
                });
            if (url.pathname === '/api/tenants' && req.method === 'POST')
                return send(res, 201, {
                    success: true,
                    tenant: await provisioner.create(await readBody(req))
                });
            if (url.pathname === '/api/tenants/start' && req.method === 'POST') {
                const { id } = await readBody(req);
                await provisioner.start(id);
                return send(res, 200, { success: true });
            }
            if (url.pathname === '/api/tenants/stop' && req.method === 'POST') {
                const { id } = await readBody(req);
                await provisioner.stop(id);
                return send(res, 200, { success: true });
            }
            if (url.pathname === '/api/tenants/status' && req.method === 'POST') {
                const { id, status } = await readBody(req);
                const result = await provisioner.setStatus(id, status);
                return send(res, 200, result);
            }
            if (url.pathname === '/api/tenants/reset-password' && req.method === 'POST') {
                const { id, password } = await readBody(req);
                const result = provisioner.resetPassword(id, password);
                return send(res, 200, result);
            }
            if (url.pathname === '/api/tenants/update' && req.method === 'POST') {
                const data = await readBody(req);
                const result = provisioner.update(data.id, data);
                return send(res, 200, { success: true, tenant: result });
            }
            if (url.pathname === '/api/tenants/backup' && req.method === 'GET') {
                const id = url.searchParams.get('id');
                if (!id) fail('Thiếu mã tenant.', 400);
                const backupPath = provisioner.backupDb(id);
                const filename = path.basename(backupPath);
                const stream = fs.createReadStream(backupPath);
                res.writeHead(200, {
                    ...securityHeaders(),
                    'Content-Type': 'application/x-sqlite3',
                    'Content-Disposition': `attachment; filename="${filename}"`
                });
                let cleaned = false;
                const cleanup = () => {
                    if (cleaned) return;
                    cleaned = true;
                    try {
                        if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
                    } catch {}
                };
                stream.on('error', () => {
                    cleanup();
                    if (!res.writableEnded) res.destroy();
                });
                res.on('finish', cleanup);
                res.on('close', cleanup);
                stream.pipe(res);
                return;
            }
            if (url.pathname === '/api/backups' && req.method === 'GET')
                return send(res, 200, {
                    success: true,
                    targets: provisioner.backupStatusAll(),
                    schedule: scheduleInfo()
                });
            if (url.pathname === '/api/backups/run' && req.method === 'POST') {
                const data = await readBody(req);
                const id = typeof data.id === 'string' ? data.id.trim() : '';
                if (!id || id === 'all') {
                    const results = await provisioner.backupAll({ forceWeekly: true });
                    return send(res, 200, { success: true, results });
                }
                return send(res, 200, {
                    success: true,
                    results: [
                        { success: true, ...provisioner.backupTarget(id, { forceWeekly: true }) }
                    ]
                });
            }
            if (url.pathname === '/api/partners' && req.method === 'POST') {
                const data = await readBody(req);
                if (typeof data.active !== 'boolean') fail('Trạng thái liên kết không hợp lệ.');
                provisioner.setPartners(data.a, data.b, data.active);
                return send(res, 200, { success: true });
            }
            if (url.pathname === '/api/logout' && req.method === 'POST') {
                await readBody(req);
                sessions.delete(token);
                res.setHeader(
                    'Set-Cookie',
                    `nkiot_admin_session=; HttpOnly; SameSite=Strict; Path=/${proto === 'https' ? '; Secure' : ''}; Max-Age=0`
                );
                return send(res, 200, { success: true });
            }
            fail('API không tồn tại.', 404);
        } catch (error) {
            if (!error.status) console.error(error);
            if (!res.headersSent)
                send(res, error.status || 500, {
                    success: false,
                    error: error.status ? error.message : 'Lỗi portal local. Kiểm tra terminal.'
                });
            else res.end();
        }
    };
    // Nếu portal khởi động sau giờ hẹn mà hôm nay chưa có bản sao, chạy bù ngay.
    async function catchUpBackups() {
        const now = new Date();
        if (now.getHours() < backupState.hour) return;
        const today = backup.scheduledFilename('daily', now, { local: true }).name;
        const missing = provisioner
            .backupStatusAll()
            .filter((target) => !target.files.some((file) => file.name === today));
        if (!missing.length) return;
        const results = await provisioner.backupAll();
        backupState.lastRunAt = new Date().toISOString();
        const failed = results.filter((item) => !item.success);
        backupState.lastError = failed.length
            ? failed.map((item) => `${item.id}: ${item.error}`).join('; ')
            : null;
        console.log(
            `Sao lưu bù khi khởi động: ${results.filter((i) => i.success).length}/${results.length} thành công.`
        );
        if (backupState.lastError) console.error('Sao lưu bù lỗi:', backupState.lastError);
    }
    const server = http.createServer(handler);
    server.on('listening', () => {
        armSchedule();
        catchUpBackups().catch((error) => {
            backupState.lastError = error.message;
            console.error('Sao lưu bù thất bại:', error.message);
        });
    });
    server.on('close', () => {
        if (backupState.timer) clearTimeout(backupState.timer);
        provisioner.stopAll();
    });
    return { server, provisioner, backupState, scheduleInfo };
}
function staticAsset(req, res, url) {
    if (!['GET', 'HEAD'].includes(req.method) || !Object.hasOwn(ASSETS, url.pathname))
        fail('Không tìm thấy tài nguyên.', 404);
    const [file, type] = ASSETS[url.pathname];
    const content = fs.readFileSync(path.join(__dirname, file));
    res.writeHead(200, {
        ...securityHeaders({ enforceCsp: true }),
        'Content-Type': type,
        'Cache-Control': 'no-store'
    });
    res.end(req.method === 'HEAD' ? undefined : content);
}
if (require.main === module) {
    const password =
        process.env.NKIOT_SUPER_ADMIN_PASSWORD || crypto.randomBytes(16).toString('base64url');
    const dataDir = path.resolve(
        process.env.NKIOT_LOCAL_DATA_DIR || path.join(__dirname, 'data/local-admin')
    );
    const port = Number(process.env.NKIOT_ADMIN_PORT || 4100);
    const hubUrl = process.env.NKIOT_LOCAL_HUB_URL || 'http://127.0.0.1:4000';
    const rawHour = process.env.NKIOT_BACKUP_HOUR;
    const scheduleHour = rawHour === undefined ? 2 : Number(rawHour);
    if (!Number.isInteger(scheduleHour) || scheduleHour < 0 || scheduleHour > 23) {
        console.error('NKIOT_BACKUP_HOUR phải là số nguyên 0–23; dùng mặc định 2 giờ.');
    }
    const { server, provisioner } = createAdminServer({
        dataDir,
        password,
        hubUrl,
        scheduleHour:
            Number.isInteger(scheduleHour) && scheduleHour >= 0 && scheduleHour <= 23
                ? scheduleHour
                : 2
    });
    server.listen(port, '127.0.0.1', async () => {
        console.log(`Quản trị local: http://localhost:${port}`);
        console.log(`Hub DB: ${provisioner.hubPath}`);
        console.log(
            `Sao lưu tự động: mỗi ngày lúc ${scheduleHour >= 0 && scheduleHour <= 23 ? scheduleHour : 2}:00 → ${path.join(dataDir, 'backups')}`
        );
        if (!process.env.NKIOT_SUPER_ADMIN_PASSWORD) {
            console.log(`Mật khẩu quản trị local: ${password}`);
            console.log('Lưu ý: Mật khẩu quản trị ngẫu nhiên đã được tạo cho phiên này.');
        }
        const errors = await provisioner.startAll();
        for (const [id, error] of Object.entries(errors))
            console.error(`Không chạy được POS ${id}: ${error}`);
    });
    for (const signal of ['SIGINT', 'SIGTERM'])
        process.once(signal, async () => {
            await provisioner.stopAll();
            process.exit(0);
        });
}
module.exports = { createAdminServer };
