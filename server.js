const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const moduleDb = require('./database');

// Config loader - reads config.json first, then falls back to .env (then defaults).
// config.json is the preferred source for Discord credentials (client_id / client_secret / client_token).
const fs = require('fs');
const CONFIG_PATH = path.join(__dirname, 'config.json');

function loadConfig() {
    // Start with an empty config
    const cfg = {};

    // 1) Load config.json (preferred)
    if (fs.existsSync(CONFIG_PATH)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                for (const [k, v] of Object.entries(parsed)) {
                    if (typeof v === 'string') cfg[k] = v;
                }
            }
        } catch (e) {
            console.error('[config] Failed to parse config.json:', e.message);
        }
    }

    // 2) Load .env (only fills in keys we don't already have)
    const envPath = path.join(__dirname, '.env');
    if (fs.existsSync(envPath)) {
        const raw = fs.readFileSync(envPath, 'utf8');
        for (const line of raw.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const eq = trimmed.indexOf('=');
            if (eq === -1) continue;
            const key = trimmed.slice(0, eq).trim();
            let val = trimmed.slice(eq + 1).trim();
            if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                val = val.slice(1, -1);
            }
            if (!(key in process.env)) process.env[key] = val;
        }
    }

    // Map config.json fields + env vars into a single resolved config.
    // Discord credentials: config.json (client_*) takes precedence over env vars.
    const resolve = (...keys) => {
        for (const k of keys) {
            if (cfg[k] && !String(cfg[k]).startsWith('REPLACE_WITH')) return cfg[k];
            if (process.env[k] && !String(process.env[k]).startsWith('REPLACE_WITH')) return process.env[k];
        }
        return '';
    };

    cfg.resolved = {
        client_id: resolve('client_id', 'DISCORD_CLIENT_ID') || '1481512387419836416',
        client_secret: resolve('client_secret', 'DISCORD_CLIENT_SECRET'),
        client_token: resolve('client_token', 'DISCORD_BOT_TOKEN'),
        public_url: (process.env.PUBLIC_URL || 'https://any.xynith.xyz').replace(/\/$/, ''),
        redirect_uri: process.env.DISCORD_REDIRECT_URI || 'https://any.xynith.xyz/auth/discord/callback',
        scopes: (process.env.DISCORD_SCOPES || 'identify email guilds').split(/\s+/).filter(Boolean).join(' '),
        bot_invite: process.env.DISCORD_BOT_INVITE || '',
        session_secret: process.env.SESSION_SECRET || '',
        port: parseInt(process.env.PORT || '60000', 10),
        host: process.env.HOST || '127.0.0.1',
    };

    if (!cfg.resolved.bot_invite) {
        cfg.resolved.bot_invite = `https://discord.com/oauth2/authorize?client_id=${cfg.resolved.client_id}&scope=bot&permissions=1099511627775`;
    }

    return cfg;
}

const CONFIG = loadConfig();
const PORT = CONFIG.resolved.port;
const HOST = CONFIG.resolved.host;
const STATIC_DIR = __dirname;

const CLIENT_ID = CONFIG.resolved.client_id;
const CLIENT_SECRET = CONFIG.resolved.client_secret;
const CLIENT_TOKEN = CONFIG.resolved.client_token;
const REDIRECT_URI = CONFIG.resolved.redirect_uri;
const PUBLIC_URL = CONFIG.resolved.public_url;
const SCOPES = CONFIG.resolved.scopes;
const BOT_INVITE = CONFIG.resolved.bot_invite;

const DISCORD_API = 'https://discord.com/api';
const DISCORD_CDN = 'https://cdn.discordapp.com';

const app = express();

app.set('trust proxy', true);

app.use(express.json());

app.use(session({
    name: 'autonomy.sid',
    secret: CONFIG.resolved.session_secret || crypto.randomBytes(48).toString('hex'),
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: 'auto',// PUBLIC_URL.startsWith('https://'),
        maxAge: 1000 * 60 * 60 * 24 * 7, // 7 days
    },
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

function getClientIP(req) {
    return (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
        || req.headers['x-real-ip']
        || req.socket.remoteAddress;
}
function logRequest(req, statusCode, extra) {
    const ip = getClientIP(req);
    const ts = new Date().toISOString();
    console.log(`[${ts}] ${ip} ${req.method} ${req.originalUrl} ${statusCode}${extra ? ' ' + extra : ''}`);
}

function requireAuth(req, res, next) {
    if (req.session && req.session.user) return next();
    // For API calls, return JSON. For page loads, redirect to /login.
    if (req.path.startsWith('/api/')) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    const next_ = encodeURIComponent(req.originalUrl);
    return res.redirect(`/login?next=${next_}`);
}

function avatarUrl(user, size) {
    if (!user) return '';
    const s = size || 128;
    if (user.avatar) {
        const ext = user.avatar.startsWith('a_') ? 'gif' : 'png';
        return `${DISCORD_CDN}/avatars/${user.id}/${user.avatar}.${ext}?size=${s}`;
    }
    const idx = (() => {
        let n = 0;
        const id = String(user.id || '0');
        for (let i = 0; i < id.length; i++) n = (n + id.charCodeAt(i)) % 6;
        return n;
    })();
    return `${DISCORD_CDN}/embed/avatars/${idx}.png?size=${s}`;
}

function guildIconUrl(guild, size) {
    if (!guild) return '';
    const s = size || 128;
    if (guild.icon) {
        const ext = guild.icon.startsWith('a_') ? 'gif' : 'png';
        return `${DISCORD_CDN}/icons/${guild.id}/${guild.icon}.${ext}?size=${s}`;
    }
    return '';
}

async function fetchDiscord(pathname, accessToken) {
    const res = await fetch(`${DISCORD_API}${pathname}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(`Discord API ${pathname} failed: ${res.status} ${text}`);
        err.status = res.status;
        throw err;
    }
    return res.json();
}

app.get(['/login', '/auth/discord', '/auth/login'], (req, res) => {
    if (!CLIENT_SECRET) {
        return res.status(500).send(
            '<h1>Server not configured</h1>' +
            '<p>Set <code>DISCORD_CLIENT_SECRET</code> in your <code>.env</code> file. ' +
            'See <code>.env.example</code> for the full list of required variables.</p>'
        );
    }
    const state = crypto.randomBytes(16).toString('hex');
    req.session.oauthState = state;
    const next = typeof req.query.next === 'string' ? req.query.next : '/dashboard';

    // Only allow same-origin next paths
    if (!next.startsWith('/') || next.startsWith('//')) {
        req.session.afterLogin = '/dashboard';
    } else {
        req.session.afterLogin = next;
    }

    const url = new URL(`${DISCORD_API}/oauth2/authorize`);
    url.searchParams.set('client_id', CLIENT_ID);
    url.searchParams.set('redirect_uri', REDIRECT_URI);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', SCOPES);
    url.searchParams.set('state', state);
    url.searchParams.set('prompt', 'none');

    logRequest(req, 302, 'oauth-start');
    res.redirect(url.toString());
});

// OAuth2 callback - exchanges code for token, fetches user, redirects to dashboard
app.get('/auth/discord/callback', async (req, res) => {
    try {
        const { code, state, error } = req.query;

        if (error) {
            logRequest(req, 400, `oauth-error:${error}`);
            return res.redirect('/login?error=' + encodeURIComponent(String(error)));
        }

        if (!code || !state) {
            logRequest(req, 400, 'oauth-missing-params');
            return res.redirect('/login?error=missing_params');
        }

        if (!req.session.oauthState || req.session.oauthState !== state) {
            logRequest(req, 400, 'oauth-state-mismatch');
            return res.redirect('/login?error=state_mismatch');
        }
        req.session.oauthState = null;

        // Exchange code for access token
        const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: CLIENT_ID,
                client_secret: CLIENT_SECRET,
                grant_type: 'authorization_code',
                code: String(code),
                redirect_uri: REDIRECT_URI,
            }),
        });

        if (!tokenRes.ok) {
            const text = await tokenRes.text().catch(() => '');
            console.error('Token exchange failed:', tokenRes.status, text);
            logRequest(req, 500, 'oauth-token-exchange-failed');
            return res.redirect('/login?error=token_exchange_failed');
        }

        const token = await tokenRes.json();

        // Fetch user info
        const me = await fetchDiscord('/users/@me', token.access_token);

        // Fetch guilds (only if the scope was granted)
        let guilds = [];
        try {
            guilds = await fetchDiscord('/users/@me/guilds', token.access_token);
        } catch (e) {
            console.warn('Could not fetch guilds (scope missing?):', e.message);
        }

        req.session.user = {
            id: me.id,
            username: me.username,
            global_name: me.global_name || me.username,
            discriminator: me.discriminator && me.discriminator !== '0' ? me.discriminator : null,
            avatar: me.avatar,
            email: me.email || null,
            verified: !!me.verified,
            mfa_enabled: !!me.mfa_enabled,
        };
        req.session.guilds = Array.isArray(guilds) ? guilds.map(g => ({
            id: g.id,
            name: g.name,
            icon: g.icon,
            owner: !!g.owner,
            permissions: String(g.permissions_new || g.permissions || '0'),
            approximate_member_count: g.approximate_member_count || null,
        })) : [];

        // Store limited token info - we don't need to keep the access token long-term
        req.session.token = {
            access_token: token.access_token,
            token_type: token.token_type,
            expires_in: token.expires_in,
            scope: token.scope,
            obtained_at: Date.now(),
        };

        const dest = req.session.afterLogin || '/dashboard';
        req.session.afterLogin = null;
        logRequest(req, 302, `oauth-success user=${me.id}`);
        res.redirect(dest);
    } catch (err) {
        console.error('OAuth callback error:', err);
        logRequest(req, 500, 'oauth-callback-exception');
        res.redirect('/login?error=server_error');
    }
});

// Logout
app.get('/auth/logout', (req, res) => {
    const userId = req.session && req.session.user ? req.session.user.id : null;
    req.session.destroy(() => {
        res.clearCookie('autonomy.sid');
        logRequest(req, 302, `logout user=${userId || '-'}`);
        res.redirect('/');
    });
});

// API endpoints (auth required)

// GET route: /api/config?guild_id=123&module=moderation
app.get('/api/config', requireAuth, (req, res) => {
    const { guild_id, module: moduleName } = req.query;

    if (!guild_id || !moduleName) {
        return res.status(400).json({ error: 'Missing guild_id or module parameter' });
    }

    try {
        const isEnabled = moduleDb.getModuleStatus(guild_id, moduleName);
        return res.json({ guild_id, module: moduleName, is_enabled: isEnabled });
    } catch (error) {
        console.error('Express Read Error:', error);
        return res.status(500).json({ error: 'Database read error' });
    }
});

// POST route: /api/config
app.post('/api/config', requireAuth, (req, res) => {
    const { guild_id, module: moduleName, is_enabled } = req.body;

    if (!guild_id || !moduleName || is_enabled === undefined) {
        return res.status(400).json({ error: 'Missing guild_id, module, or is_enabled status' });
    }

    try {
        moduleDb.updateModuleStatus(guild_id, moduleName, Boolean(is_enabled));
        return res.json({ success: true, message: `Module ${moduleName} updated.` });
    } catch (error) {
        console.error('Express Write Error:', error);
        return res.status(500).json({ error: 'Database write error' });
    }
});

app.get('/api/me', requireAuth, (req, res) => {
    const u = req.session.user;
    res.json({
        id: u.id,
        username: u.username,
        global_name: u.global_name,
        discriminator: u.discriminator,
        avatar: u.avatar,
        avatar_url: avatarUrl(u, 256),
        email: u.email,
        verified: u.verified,
        mfa_enabled: u.mfa_enabled,
        scopes: (req.session.token && req.session.token.scope) || '',
        bot_invite: BOT_INVITE,
    });
});

// Bot info endpoint - uses the bot token (client_token) from config.json
// Returns the bot's Discord profile so the dashboard can show "X is in Y servers".
let botInfoCache = null;
let botInfoCacheAt = 0;
const BOT_CACHE_MS = 60 * 1000;

async function fetchBotInfo() {
    if (!CLIENT_TOKEN || CLIENT_TOKEN.startsWith('REPLACE_WITH')) {
        return null; // bot token not configured
    }
    const now = Date.now();
    if (botInfoCache && (now - botInfoCacheAt) < BOT_CACHE_MS) {
        return botInfoCache;
    }
    try {
        const res = await fetch(`${DISCORD_API}/users/@me`, {
            headers: { Authorization: `Bot ${CLIENT_TOKEN}` },
        });
        if (!res.ok) {
            console.warn('Bot token fetch failed:', res.status);
            return null;
        }
        const me = await res.json();
        botInfoCache = {
            id: me.id,
            username: me.username,
            global_name: me.global_name || me.username,
            discriminator: me.discriminator && me.discriminator !== '0' ? me.discriminator : null,
            avatar: me.avatar,
            avatar_url: avatarUrl(me, 256),
            public_flags: me.public_flags || 0,
        };
        botInfoCacheAt = now;
        return botInfoCache;
    } catch (e) {
        console.warn('Bot info fetch error:', e.message);
        return null;
    }
}

// Combined endpoint: user's guilds + which ones the bot is in (and which the user can manage)
// Cheaper for the dashboard to call than 2 separate requests.
app.get('/api/dashboard', requireAuth, async (req, res) => {
    const MANAGE_GUILD = 1n << 5n;
    const userGuilds = (req.session.guilds || []).map(g => {
        let perms = 0n;
        try { perms = BigInt(g.permissions || '0'); } catch (_) { perms = 0n; }
        return {
            id: g.id,
            name: g.name,
            icon: g.icon,
            icon_url: g.icon ? guildIconUrl(g, 128) : '',
            owner: g.owner,
            permissions: g.permissions,
            manageable: (perms & MANAGE_GUILD) !== 0n,
        };
    });

    const bot = await fetchBotInfo();

    // Try to fetch the bot's guilds so we can show "bot installed" vs "not installed"
    let botGuildIds = new Set();
    if (CLIENT_TOKEN && !CLIENT_TOKEN.startsWith('REPLACE_WITH')) {
        try {
            const res = await fetch(`${DISCORD_API}/users/@me/guilds?limit=200`, {
                headers: { Authorization: `Bot ${CLIENT_TOKEN}` },
            });
            if (res.ok) {
                const list = await res.json();
                for (const g of list) botGuildIds.add(g.id);
            }
        } catch (e) {
            console.warn('Bot guild list fetch failed:', e.message);
        }
    }

    const decorated = userGuilds.map(g => ({
        ...g,
        bot_in_guild: botGuildIds.has(g.id),
    }));

    res.json({
        user: {
            id: req.session.user.id,
            username: req.session.user.username,
            global_name: req.session.user.global_name,
            avatar_url: avatarUrl(req.session.user, 256),
        },
        bot,
        guilds: decorated,
        total_guilds: decorated.length,
        manageable_guilds: decorated.filter(g => g.manageable).length,
        bot_guilds: decorated.filter(g => g.bot_in_guild).length,
        bot_invite: BOT_INVITE,
    });
});

// Public config endpoint (no auth)
app.get('/api/config', (req, res) => {
    res.json({
        public_url: PUBLIC_URL,
        bot_invite: BOT_INVITE,
        client_id: CLIENT_ID,
    });
});

// Make the user/session info available to every page via res.locals (mostly for EJS - here we don't use EJS)
app.use((req, res, next) => {
    res.locals.user = (req.session && req.session.user) || null;
    next();
});

// index.html (no auth)
app.get('/', (_req, res) => res.sendFile(path.join(STATIC_DIR, 'index.html')));

// /dashboard requires auth - if not logged in, redirect to /login
app.get('/dashboard', requireAuth, (_req, res) => {
    res.sendFile(path.join(STATIC_DIR, 'dashboard.html'));
});

// /dashboard/* -> also serve dashboard (so deep links like /dashboard/servers still work after auth)
app.get(/^\/dashboard(\/.*)?$/, requireAuth, (_req, res) => {
    res.sendFile(path.join(STATIC_DIR, 'dashboard.html'));
});

// ---- Static files (everything else) ----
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
    '.webp': 'image/webp',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
};

function sendStatic(req, res, filePath) {
    if (!filePath.startsWith(STATIC_DIR)) {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        return res.end('<h1>403 Forbidden</h1>');
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.sendFile(filePath, {
        headers: {
            'Content-Type': contentType,
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'SAMEORIGIN',
        },
    }, (err) => {
        if (err && !res.headersSent) {
            res.status(404).sendFile(path.join(STATIC_DIR, '404.html'), (e404) => {
                if (e404) res.status(404).end('<h1>404 - Page Not Found</h1>');
            });
        }
    });
}

// Custom static handling so we can pretty-route .html
app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    if (req.path.startsWith('/api/')) return next();
    if (req.path === '/') return next();

    let requestPath = req.path;
    let filePath;
    if (requestPath.endsWith('/')) {
        requestPath = requestPath.slice(0, -1);
        filePath = path.join(STATIC_DIR, requestPath + '.html');
    } else if (!path.extname(requestPath)) {
        filePath = path.join(STATIC_DIR, requestPath + '.html');
    } else {
        filePath = path.join(STATIC_DIR, requestPath);
    }

    sendStatic(req, res, filePath);
});

// Error handling
app.use((err, req, res, _next) => {
    console.error('Unhandled error:', err);
    res.status(500).send('<h1>500 - Server Error</h1>');
});

// Boot
function shutdown() {
    console.log('\nShutting down gracefully...');
    server.close(() => {
        console.log('Server closed.');
        process.exit(0);
    });
    setTimeout(() => {
        console.error('Forced shutdown after timeout.');
        process.exit(1);
    }, 10000);
}

const server = app.listen(PORT, HOST, () => {
    console.log(`Autonomy Dashboard running at http://${HOST}:${PORT}`);
    console.log(`Public URL: ${PUBLIC_URL}`);
    console.log(`OAuth redirect URI: ${REDIRECT_URI}`);
    console.log(`Using config.json: ${fs.existsSync(CONFIG_PATH) ? 'yes' : 'no'}`);
    console.log(`  client_id:     ${CLIENT_ID ? CLIENT_ID : '(missing)'}`);
    console.log(`  client_secret: ${CLIENT_SECRET ? '***' + CLIENT_SECRET.slice(-4) : '(missing)'}`);
    console.log(`  client_token:  ${CLIENT_TOKEN ? '***' + CLIENT_TOKEN.slice(-4) : '(missing)'}`);
    if (!CLIENT_SECRET) {
        console.warn('\n[!] client_secret is not set.');
        console.warn('    Edit config.json (or copy config.example.json) and fill in your Discord OAuth credentials.\n');
    }
    if (!CLIENT_TOKEN) {
        console.warn('[!] client_token (bot token) is not set. /api/bot will return 503 until configured.\n');
    }
    console.log('Press Ctrl+C to stop');
});

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);