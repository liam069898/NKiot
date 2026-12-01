// Dynamic Reverse Proxy for Multi-tenant NKiot
const http = require('node:http');
const path = require('node:path');
const fs = require('fs');

const TENANTS_DIR = path.join(__dirname, 'data/local-admin/tenants');
const GATEWAY_PORT = Number(process.env.NKIOT_GATEWAY_PORT || 8080);
const ADMIN_PORT = 4100;

function getTenantPort(subdomain) {
    try {
        const file = path.join(TENANTS_DIR, subdomain, 'tenant.json');
        if (fs.existsSync(file)) {
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            return data.port;
        }
    } catch (e) {}
    return null;
}

const server = http.createServer((req, res) => {
    const host = (req.headers.host || '').split(':')[0].toLowerCase();
    
    // admin.nkiot.site or portal root
    if (host === 'admin.nkiot.site' || host === 'admin.nkiot.site' || host === 'nkiot.site') {
        return proxyRequest(req, res, ADMIN_PORT);
    }
    
    // Extract subdomain: e.g. techmotion.nkiot.site -> techmotion
    const parts = host.split('.');
    if (parts.length >= 3) {
        const subdomain = parts[0];
        const port = getTenantPort(subdomain);
        if (port) {
            return proxyRequest(req, res, port);
        }
    }
    
    // Fallback: not found
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<h1>404 Not Found</h1><p>Nhà bán hàng <b>${host}</b> chưa được tạo hoặc chưa khởi chạy.</p>`);
});

// Handle WebSocket / Upgrade
server.on('upgrade', (req, socket, head) => {
    const host = (req.headers.host || '').split(':')[0].toLowerCase();
    let targetPort = ADMIN_PORT;
    const parts = host.split('.');
    if (parts.length >= 3 && parts[0] !== 'admin') {
        const port = getTenantPort(parts[0]);
        if (port) targetPort = port;
    }

    const net = require('node:net');
    const proxySocket = net.connect(targetPort, '127.0.0.1', () => {
        proxySocket.write(
            `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n` +
            Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n') +
            '\r\n\r\n'
        );
        proxySocket.pipe(socket);
        socket.pipe(proxySocket);
    });
    proxySocket.on('error', () => socket.destroy());
});

function proxyRequest(req, res, targetPort) {
    const options = {
        hostname: '127.0.0.1',
        port: targetPort,
        path: req.url,
        method: req.method,
        headers: {
            ...req.headers,
            'x-forwarded-host': req.headers.host,
            'x-forwarded-proto': 'https'
        }
    };

    const proxyReq = http.request(options, (proxyRes) => {
        res.writeHead(proxyRes.statusCode, proxyRes.headers);
        proxyRes.pipe(res, { end: true });
    });

    proxyReq.on('error', (err) => {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`502 Bad Gateway: Không thể kết nối tới máy chủ shop (Port ${targetPort}). Chi tiết: ${err.message}`);
    });

    req.pipe(proxyReq, { end: true });
}

server.listen(GATEWAY_PORT, '127.0.0.1', () => {
    console.log(`NKiot Dynamic Gateway running at 127.0.0.1:${GATEWAY_PORT}`);
});
