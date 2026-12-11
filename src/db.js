const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const DEFAULTS = require('./defaults');

const file = process.env.DATABASE_PATH || path.join(__dirname, '..', 'data', 'bot.db');
fs.mkdirSync(path.dirname(file), { recursive: true });

const db = new Database(file);
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS guild_settings (guild_id TEXT PRIMARY KEY, data TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS levels (
  guild_id TEXT, user_id TEXT, xp INTEGER DEFAULT 0, level INTEGER DEFAULT 0,
  messages INTEGER DEFAULT 0, last_xp_at INTEGER DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS level_rewards (guild_id TEXT, level INTEGER, role_id TEXT, PRIMARY KEY (guild_id, level));

CREATE TABLE IF NOT EXISTS warnings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, user_id TEXT, mod_id TEXT,
  reason TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS tempbans (guild_id TEXT, user_id TEXT, unban_at INTEGER, PRIMARY KEY (guild_id, user_id));

CREATE TABLE IF NOT EXISTS reaction_roles (
  guild_id TEXT, channel_id TEXT, message_id TEXT, emoji TEXT, role_id TEXT,
  PRIMARY KEY (message_id, emoji)
);

CREATE TABLE IF NOT EXISTS custom_commands (guild_id TEXT, name TEXT, response TEXT, PRIMARY KEY (guild_id, name));

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, platform TEXT, account TEXT,
  account_name TEXT, channel_id TEXT, message TEXT, last_id TEXT
);

CREATE TABLE IF NOT EXISTS timers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, channel_id TEXT,
  interval_min INTEGER, message TEXT, last_sent INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS giveaways (
  message_id TEXT PRIMARY KEY, guild_id TEXT, channel_id TEXT, prize TEXT, winners INTEGER,
  ends_at INTEGER, host_id TEXT, ended INTEGER DEFAULT 0, entrants TEXT DEFAULT '[]', winner_ids TEXT DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS ticket_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, name TEXT, emoji TEXT, description TEXT,
  category_id TEXT, support_roles TEXT DEFAULT '[]', message TEXT, questions TEXT
);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, channel_id TEXT, user_id TEXT, type_id INTEGER, number INTEGER,
  status TEXT, claimed_by TEXT, closed_by TEXT, created_at INTEGER, closed_at INTEGER
);

CREATE TABLE IF NOT EXISTS birthdays (guild_id TEXT, user_id TEXT, day INTEGER, month INTEGER, PRIMARY KEY (guild_id, user_id));
CREATE TABLE IF NOT EXISTS birthday_log (guild_id TEXT, user_id TEXT, year INTEGER, PRIMARY KEY (guild_id, user_id, year));
`);

const clone = (o) => JSON.parse(JSON.stringify(o));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function merge(base, over) {
  for (const k of Object.keys(over || {})) {
    if (isObj(over[k]) && isObj(base[k])) merge(base[k], over[k]);
    else base[k] = over[k];
  }
  return base;
}

const cache = new Map();

function getSettings(guildId) {
  if (cache.has(guildId)) return clone(cache.get(guildId));
  const row = db.prepare('SELECT data FROM guild_settings WHERE guild_id = ?').get(guildId);
  const s = merge(clone(DEFAULTS), row ? JSON.parse(row.data) : {});
  cache.set(guildId, s);
  return clone(s);
}

function updateSettings(guildId, fn) {
  const s = getSettings(guildId);
  fn(s);
  db.prepare(
    'INSERT INTO guild_settings (guild_id, data) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET data = excluded.data'
  ).run(guildId, JSON.stringify(s));
  cache.set(guildId, s);
  return clone(s);
}

module.exports = { db, getSettings, updateSettings };
