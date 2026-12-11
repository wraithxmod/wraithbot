// Tareas periódicas: alertas, mensajes temporizados, sorteos, bans temporales y cumpleaños.
const { db, getSettings } = require('../db');
const { fill, memberVars } = require('../utils');
const alerts = require('./alerts');
const giveaways = require('./giveaways');

const TZ = process.env.TZ || 'Europe/Madrid';

async function timers(client) {
  const now = Date.now();
  for (const t of db.prepare('SELECT * FROM timers').all()) {
    if (now - t.last_sent < t.interval_min * 60000) continue;
    db.prepare('UPDATE timers SET last_sent = ? WHERE id = ?').run(now, t.id);
    const ch = client.channels.cache.get(t.channel_id);
    await ch?.send({ content: t.message, allowedMentions: { parse: ['roles', 'everyone'] } }).catch(() => {});
  }
}

async function tempbans(client) {
  for (const b of db.prepare('SELECT * FROM tempbans WHERE unban_at <= ?').all(Date.now())) {
    const guild = client.guilds.cache.get(b.guild_id);
    await guild?.members.unban(b.user_id, 'Fin del ban temporal').catch(() => {});
    db.prepare('DELETE FROM tempbans WHERE guild_id = ? AND user_id = ?').run(b.guild_id, b.user_id);
  }
}

function today() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'numeric', year: 'numeric' })
      .formatToParts(new Date()).map((p) => [p.type, Number(p.value)])
  );
  return { day: parts.day, month: parts.month, year: parts.year };
}

async function birthdays(client) {
  const { day, month, year } = today();
  for (const guild of client.guilds.cache.values()) {
    const cfg = getSettings(guild.id).birthdays;
    if (!cfg.channel) continue;
    const rows = db.prepare('SELECT user_id FROM birthdays WHERE guild_id = ? AND day = ? AND month = ?').all(guild.id, day, month);
    const todayIds = new Set(rows.map((r) => r.user_id));

    // Quitar el rol de cumpleaños a quien ya no cumple hoy
    if (cfg.role) {
      const role = guild.roles.cache.get(cfg.role);
      for (const m of role?.members.values() || []) if (!todayIds.has(m.id)) await m.roles.remove(role).catch(() => {});
    }

    for (const { user_id } of rows) {
      const done = db.prepare('SELECT 1 FROM birthday_log WHERE guild_id = ? AND user_id = ? AND year = ?').get(guild.id, user_id, year);
      if (done) continue;
      const member = await guild.members.fetch(user_id).catch(() => null);
      db.prepare('INSERT OR IGNORE INTO birthday_log VALUES (?, ?, ?)').run(guild.id, user_id, year);
      if (!member) continue;
      if (cfg.role) await member.roles.add(cfg.role).catch(() => {});
      const ch = guild.channels.cache.get(cfg.channel);
      await ch?.send({ content: fill(cfg.message, memberVars(member)), allowedMentions: { users: [user_id] } }).catch(() => {});
    }
  }
}

function every(ms, fn, client) {
  const run = () => fn(client).catch((e) => console.error('[Scheduler]', e.message));
  run();
  setInterval(run, ms);
}

function start(client) {
  every(3 * 60_000, alerts.check, client);
  every(60_000, timers, client);
  every(10_000, giveaways.check, client);
  every(30_000, tempbans, client);
  every(10 * 60_000, birthdays, client);
}

module.exports = { start };
