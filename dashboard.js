const state = {
    user: null,
    bot: null,
    guilds: [],
    selectedGuild: null,
};

async function api(path) {
    const res = await fetch(path, { credentials: 'same-origin' });
    if (res.status === 401) {
        window.location.href = '/login?next=' + encodeURIComponent(location.pathname);
        return null;
    }
    if (!res.ok) {
        throw new Error('API ' + path + ' failed: ' + res.status);
    }
    return res.json();
}

function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

function renderUser(user) {
    if (!user) return;
    const img = document.getElementById('userAvatar');
    const name = document.getElementById('userName');
    const tag = document.getElementById('userTag');
    if (img && user.avatar_url) img.src = user.avatar_url;
    if (name) name.textContent = user.global_name || user.username;
    if (tag) tag.textContent = user.discriminator ? '#' + user.discriminator : '';
}

function renderServers(guilds) {
    const grid = document.getElementById('serverGrid');
    if (!grid) return;
    if (!guilds.length) {
        grid.innerHTML =
            '<div class="empty-state" style="grid-column: 1 / -1;">' +
            '<div class="empty-state-icon">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"/><rect x="2" y="14" width="20" height="8" rx="2" ry="2"/></svg>' +
            '</div>' +
            '<h3>No servers found</h3>' +
            '<p>You aren\'t in any Discord servers, or the <code>guilds</code> OAuth scope wasn\'t granted.</p>' +
            '</div>';
        return;
    }
    grid.innerHTML = guilds.map(g => {
        const initial = (g.name || '?').trim().charAt(0).toUpperCase();
        const icon = g.icon_url
            ? `<img src="${escapeHtml(g.icon_url)}" alt="" style="width:100%;height:100%;border-radius:10px;object-fit:cover;">`
            : escapeHtml(initial);
        const badge = g.bot_in_guild
            ? '<span class="server-badge active">Bot here</span>'
            : (g.manageable
                ? '<span class="server-badge paused">Can add bot</span>'
                : '<span class="server-badge paused">No access</span>');
        return `
                    <div class="server-card" onclick="selectGuildById('${escapeHtml(g.id)}')">
                        <div class="server-icon">${icon}</div>
                        <div class="server-info">
                            <div class="server-name">${escapeHtml(g.name)}</div>
                            <div class="server-members">${g.owner ? 'Owner' : (g.manageable ? 'Manageable' : 'Member')}</div>
                        </div>
                        ${badge}
                    </div>`;
    }).join('');
}

function renderGuildSelector(guilds) {
    const dropdown = document.getElementById('guildDropdown');
    if (!dropdown) return;
    if (!guilds.length) {
        dropdown.innerHTML = '<div class="guild-dropdown-item" style="color: var(--text-muted); cursor: default;">No servers</div>';
        return;
    }
    dropdown.innerHTML = guilds.map((g, i) => {
        const initial = (g.name || '?').trim().charAt(0).toUpperCase();
        const icon = g.icon_url
            ? `<img src="${escapeHtml(g.icon_url)}" alt="" style="width:100%;height:100%;border-radius:6px;object-fit:cover;">`
            : escapeHtml(initial);
        return `
                    <div class="guild-dropdown-item${i === 0 ? ' selected' : ''}" onclick="selectGuildById('${escapeHtml(g.id)}')">
                        <div class="guild-icon">${icon}</div>
                        <div class="guild-name">${escapeHtml(g.name)}</div>
                    </div>`;
    }).join('');
}

function selectGuildById(id) {
    const g = state.guilds.find(x => x.id === id);
    if (!g) return;
    state.selectedGuild = g;
    const initial = (g.name || '?').trim().charAt(0).toUpperCase();
    const iconEl = document.querySelector('.guild-btn .guild-icon');
    const nameEl = document.querySelector('.guild-btn .guild-name');
    if (iconEl) {
        iconEl.innerHTML = g.icon_url
            ? `<img src="${escapeHtml(g.icon_url)}" alt="" style="width:100%;height:100%;border-radius:6px;object-fit:cover;">`
            : escapeHtml(initial);
    }
    if (nameEl) nameEl.textContent = g.name;
    document.querySelectorAll('#guildDropdown .guild-dropdown-item').forEach(el => el.classList.remove('selected'));
    const items = document.querySelectorAll('#guildDropdown .guild-dropdown-item');
    items.forEach((el, idx) => {
        if (state.guilds[idx] && state.guilds[idx].id === id) el.classList.add('selected');
    });
    const btn = document.getElementById('guildBtn');
    const dd = document.getElementById('guildDropdown');
    if (btn) btn.classList.remove('open');
    if (dd) dd.classList.remove('show');
}

// Also update the dashboard stats with the user's real guild count
function renderStats(d) {
    const members = document.querySelectorAll('.stat-value');
    if (!members.length) return;
    // 1st stat: total guilds
    if (members[0]) members[0].textContent = d.total_guilds ?? members[0].textContent;
    // 2nd stat: guilds you can manage
    if (members[1]) members[1].textContent = d.manageable_guilds ?? members[1].textContent;
    // 3rd stat: guilds the bot is in (labeled "Scams Blocked" in the mock -> repurpose)
    if (members[2]) members[2].textContent = d.bot_guilds ?? members[2].textContent;
}

async function loadDashboard() {
    try {
        const d = await api('/api/dashboard');
        if (!d) return;
        state.user = d.user;
        state.bot = d.bot;
        state.guilds = d.guilds || [];
        if (state.guilds.length) state.selectedGuild = state.guilds[0];

        renderUser(d.user);
        renderServers(state.guilds);
        renderGuildSelector(state.guilds);
        renderStats(d);

        if (state.selectedGuild) selectGuildById(state.selectedGuild.id);

        const inviteBtn = document.getElementById('inviteBtn');
        if (inviteBtn && d.bot_invite) inviteBtn.href = d.bot_invite;
    } catch (e) {
        console.error('Dashboard load failed:', e);
        // If anything goes wrong, send the user back through login
        window.location.href = '/login';
    }
}

// Existing UI logic
const navItems = document.querySelectorAll('.nav-item[data-page]');
const pages = document.querySelectorAll('.page');

navItems.forEach(item => {
    item.addEventListener('click', (e) => {
        e.preventDefault();
        const pageId = item.dataset.page;

        navItems.forEach(nav => nav.classList.remove('active'));
        item.classList.add('active');

        pages.forEach(page => {
            page.classList.remove('active');
            if (page.id === 'page-' + pageId) {
                page.classList.add('active');
            }
        });
    });
});

const guildBtn = document.getElementById('guildBtn');
const guildDropdown = document.getElementById('guildDropdown');

function toggleGuildDropdown() {
    guildBtn.classList.toggle('open');
    guildDropdown.classList.toggle('show');
}

document.addEventListener('click', (e) => {
    if (!e.target.closest('.guild-selector')) {
        guildBtn.classList.remove('open');
        guildDropdown.classList.remove('show');
    }
});

function selectGuild(name, icon) {
    const guildItems = document.querySelectorAll('.guild-dropdown-item');
    guildItems.forEach(item => item.classList.remove('selected'));
    const target = (typeof event !== 'undefined' && event && event.currentTarget) ? event.currentTarget : null;
    if (target) target.classList.add('selected');

    const btnIcon = document.querySelector('.guild-btn .guild-icon');
    const btnName = document.querySelector('.guild-btn .guild-name');
    if (btnIcon) btnIcon.textContent = icon;
    if (btnName) btnName.textContent = name;

    guildBtn.classList.remove('open');
    guildDropdown.classList.remove('show');
}

function selectGuildAndNavigate(name, icon) {
    selectGuild(name, icon);
    document.querySelector('[data-page="dashboard"]').click();
}

function navigateTo(page) {
    document.querySelector(`[data-page="${page}"]`).click();
}

const userCard = document.getElementById('userCard');
const userPanel = document.getElementById('userPanel');

function toggleUserPanel() {
    userPanel.classList.toggle('show');
}

const notifBtn = document.getElementById('notifBtn');
const notifPanel = document.getElementById('notifPanel');

function toggleNotifications() {
    notifPanel.classList.toggle('show');
}

document.addEventListener('click', (e) => {
    if (!e.target.closest('#userCard') && !e.target.closest('#userPanel')) {
        userPanel.classList.remove('show');
    }
    if (!e.target.closest('.notifications-wrapper') && !e.target.closest('#notifPanel')) {
        notifPanel.classList.remove('show');
    }
});

// Kick off the dashboard load
loadDashboard();