// Made by zombie.clanx on Discord
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const PORT = 60000;
const HOST = '127.0.0.1'; // Only bind to localhost for nginx proxy
const STATIC_DIR = __dirname;

const MIME_TYPES = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'application/javascript',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.webp': 'image/webp'
};

function getClientIP(req) {
    return req.headers['x-forwarded-for']?.split(',')[0].trim() ||
           req.headers['x-real-ip'] ||
           req.socket.remoteAddress;
}

function logRequest(req, statusCode, filePath) {
    const ip = getClientIP(req);
    const method = req.method;
    const requestUrl = req.url;
    const timestamp = new Date().toISOString();
    console.log(`[${timestamp}] ${ip} ${method} ${requestUrl} ${statusCode} ${filePath || '-'}`);
}

const server = http.createServer((req, res) => {
    const parsedUrl = url.parse(req.url, true);
    let requestPath = parsedUrl.pathname;
    let filePath;

    // Root path - serve index.html
    if (requestPath === '/') {
        filePath = path.join(STATIC_DIR, 'index.html');
    }
    // Remove trailing slash for consistency
    else if (requestPath.endsWith('/')) {
        requestPath = requestPath.slice(0, -1);
        filePath = path.join(STATIC_DIR, requestPath + '.html');
    }
    // If no extension, try .html first
    else if (!path.extname(requestPath)) {
        filePath = path.join(STATIC_DIR, requestPath + '.html');
    }
    // Otherwise use the direct path
    else {
        filePath = path.join(STATIC_DIR, requestPath);
    }

    // Security: prevent directory traversal
    if (!filePath.startsWith(STATIC_DIR)) {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end('<h1>403 Forbidden</h1>');
        logRequest(req, 403, 'FORBIDDEN');
        return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, content) => {
        if (err) {
            if (err.code === 'ENOENT') {
                // Try 404.html if file not found
                fs.readFile(path.join(STATIC_DIR, '404.html'), (err404, content404) => {
                    if (err404) {
                        res.writeHead(404, { 'Content-Type': 'text/html' });
                        res.end('<h1>404 - Page Not Found</h1>');
                        logRequest(req, 404, null);
                    } else {
                        res.writeHead(404, { 'Content-Type': 'text/html' });
                        res.end(content404);
                        logRequest(req, 404, '404.html');
                    }
                });
            } else {
                res.writeHead(500, { 'Content-Type': 'text/html' });
                res.end('<h1>500 - Server Error</h1>');
                logRequest(req, 500, null);
            }
        } else {
            res.writeHead(200, {
                'Content-Type': contentType,
                'X-Content-Type-Options': 'nosniff',
                'X-Frame-Options': 'SAMEORIGIN'
            });
            res.end(content);
            logRequest(req, 200, path.relative(STATIC_DIR, filePath));
        }
    });
});

// Graceful shutdown
function shutdown() {
    console.log('\nShutting down gracefully...');
    server.close(() => {
        console.log('Server closed.');
        process.exit(0);
    });
    // Force close after 10 seconds
    setTimeout(() => {
        console.error('Forced shutdown after timeout.');
        process.exit(1);
    }, 10000);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, HOST, () => {
    console.log(`Autonomy Dashboard running at http://${HOST}:${PORT}`);
    console.log(`Proxy with nginx to access externally`);
    console.log(`Press Ctrl+C to stop`);
});
