const express = require('express');
const session = require('express-session');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = 60000;
const STATIC_DIR = __dirname;

// Trust Cloudflare reverse proxy headers
app.set('trust proxy', 1);

app.use(session({
    secret: 'abcdefghijklmnop',
    resave: false,
    saveUninitialized: false,
    cookie: {
        secure: true,
        httpOnly: true,
        maxAge: 24 * 60 * 60 * 1000 // 24 hours
    }
}));

app.use((req, res, next) => {
    const rawIp = req.headers['x-forwarded-for'];
    const ip = rawIp ? rawIp.split(',')[0].trim() : (req.headers['x-real-ip'] || req.socket.remoteAddress);
    const timestamp = new Date().toISOString();
    res.on('finish', () => {
        console.log(`[${timestamp}] ${ip} ${req.method} ${req.url} ${res.statusCode}`);
    });
    next();
});

app.get('/login', (req, res) => {
    const clientId = process.env.DISCORD_CLIENT_ID;
    const redirectUri = encodeURIComponent(process.env.DISCORD_REDIRECT_URI);

    const discordUrl = `https://discord.com/oauth2/authorize?client_id=${clientId}&response_type=code&redirect_uri=${redirectUri}&scope=guilds+email`
    console.log("CRITICAL DEBUG - GENERATED DISCORD LINK IS:", discordUrl);
    
    res.redirect(discordUrl);
});

app.get('/auth/discord/callback', async (req, res) => {
    const code = req.query.code;
    if (!code) return res.status(400).send('No authorization code provided.');

    try {
        const tokenResponse = await fetch('https://discord.com', {
            method: 'POST',
            body: new URLSearchParams({
                client_id: process.env.DISCORD_CLIENT_ID,
                client_secret: process.env.DISCORD_CLIENT_SECRET,
                grant_type: 'authorization_code',
                code: code,
                redirect_uri: process.env.DISCORD_REDIRECT_URI,
            }),
            headers: { 
                'Content-Type': 'application/x-www-form-urlencoded',

                'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            },
        });

        const rawTokenText = await tokenResponse.text();
        let tokenData;
        try {
            tokenData = JSON.parse(rawTokenText);
        } catch (e) {
            console.error("CRITICAL ERROR - Raw response was still HTML:", rawTokenText);
            throw new Error("Discord API still returned an HTML page instead of JSON.");
        }

        if (tokenData.error) throw new Error(tokenData.error_description || tokenData.error);
        
        // Fetch user profile
        const userResponse = await fetch('https://discord.com', {
            headers: { 
                Authorization: `Bearer ${tokenData.access_token}`,
                'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            },
        });

        const userData = await userResponse.json();
        if (userData.message) throw new Error(userData.message);

        req.session.user = {
            id: userData.id,
            username: userData.username,
            avatar: userData.avatar
        };

        console.log(`User logged in successfully: ${userData.username}`);
        res.redirect('/dashboard');

    } catch (error) {
        console.error('OAuth2 Core Error:', error.message || error);
        res.status(500).send('Authentication failed.');
    }
});


app.get('/dashboard', (req, res) => {
    if (!req.session.user) {
        return res.redirect('/login');
    }

    res.sendFile(path.join(STATIC_DIR, 'dashboard.html'), (err) => {
        if (err) {
            res.status(200).send(`Welcome to your Autonomy Dashboard, ${req.session.user.username}! (But dashboard.html was not found)`);
        }
    });
});

// Error pages/fall back pages

app.use(express.static(STATIC_DIR, { extensions: ['html'] }));

app.use((req, res) => {
    const path404 = path.join(STATIC_DIR, '404.html');
    if (fs.existsSync(path404)) {
        res.status(404).sendFile(path404);
    } else {
        res.status(404).send('<h1>404 - Page Not Found</h1>');
    }
});

// Boot server up
app.listen(PORT, '127.0.0.1', () => {
    console.log(`Autonomy Dashboard running at http://127.0.0.1:${PORT}`);
});