const path = require('path');
const Database = require('better-sqlite3');

const dbPath = path.resolve(__dirname, '/home/user/botdata/prod/database/bot.db');
const sqlDb = new Database(dbPath);

// Sync connection settings to match Python precisely
sqlDb.pragma('journal_mode = WAL');
sqlDb.pragma('busy_timeout = 10000'); // Wait up to 10s if Python is writing

// Dynamic escaping tool: Wraps structural values in secure double quotes
function escapeId(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

const moduleDb = {
  getModuleStatus: (guildId, moduleName) => {
    const safeTable = escapeId("modules_is_enabled");
    const safeColumn = escapeId("is_enabled");
    const safeGuildKey = escapeId("guild_id");
    const safeModuleKey = escapeId("module");

    const row = sqlDb.prepare(`
      SELECT ${safeColumn} FROM ${safeTable} 
      WHERE ${safeGuildKey} = ? AND ${safeModuleKey} = ?
    `).get(String(guildId), moduleName);

    if (!row) return false;
    return row.is_enabled === 1;
  },

  updateModuleStatus: (guildId, moduleName, isEnabled) => {
    const safeTable = escapeId("modules_is_enabled");
    const safeGuildKey = escapeId("guild_id");
    const safeModuleKey = escapeId("module");
    const safeColumn = escapeId("is_enabled");

    const numericBool = isEnabled ? 1 : 0;
    
    sqlDb.prepare(`
      INSERT INTO ${safeTable} (${safeGuildKey}, ${safeModuleKey}, ${safeColumn}) 
      VALUES (?, ?, ?) 
      ON CONFLICT(${safeGuildKey}, ${safeModuleKey}) DO UPDATE SET ${safeColumn} = excluded.${safeColumn}
    `).run(String(guildId), moduleName, numericBool);
    return true;
  }
};

module.exports = moduleDb;
