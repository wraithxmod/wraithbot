// API interna del bot. La usa el proyecto de la página web (wraithbot-web).
// Todas las peticiones necesitan la cabecera X-Api-Key; las de un servidor, además X-User-Id.
const express = require('express');
const crypto = require('crypto');
const { PermissionFlagsBits, ChannelType } = require('discord.js');
const { db, getSettings, updateSettings } = require('./db');
const DEFAULTS = require('./defaults');
const { levelInfo, parseEmoji } = require('./utils');
const alerts = require('./modules/alerts');
const { sendWelcome } = require('./modules/welcome');
const { welcomeCard } = require('./cards');

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const SNOWFLAKE = /^\d{17,20}$/;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// Solo deja pasar claves que existen en defaults.js y con el tipo correcto.
function sanitize(input, schema) {
  const out = {};
  for (const k of Object.keys(input || {})) {
    if (!(k in schema)) continue;
    const def = schema[k];
    const v = input[k];
    if (isObj(def)) { if (isObj(v)) out[k] = sanitize(v, def); }
    else if (Array.isArray(def)) { if (Array.isArray(v)) out[k] = v.filter((x) => typeof x === 'string').map((x) => x.slice(0, 100)).slice(0, 200); }
    else if (typeof def === 'boolean') { if (typeof v === 'boolean') out[k] = v; }
    else if (typeof def === 'number') { if (Number.isFinite(v)) out[k] = Math.round(v); }
    else if (v === null || typeof v === 'string') out[k] = v === null || v === '' ? null : v.slice(0, 2000);
  }
  return out;
}

function deepAssign(target, src) {
  for (const k of Object.keys(src)) {
    if (isObj(src[k]) && isObj(target[k])) deepAssign(target[k], src[k]);
    else target[k] = src[k];
  }
}

function fixSettings(s) {
  s.levels.xpMin = clamp(s.levels.xpMin, 1, 500);
  s.levels.xpMax = clamp(Math.max(s.levels.xpMax, s.levels.xpMin), 1, 500);
  s.levels.cooldown = clamp(s.levels.cooldown, 0, 3600);
  s.automod.maxMentions = clamp(s.automod.maxMentions, 2, 50);
  if (!['delete', 'warn', 'mute'].includes(s.automod.action)) s.automod.action = 'delete';
  if (!/^#[0-9a-f]{6}$/i.test(s.color || '')) s.color = DEFAULTS.color;
  if (!s.prefix || s.prefix.length > 5) s.prefix = DEFAULTS.prefix;
  s.automod.badwords = [...new Set(s.automod.badwords.map((w) => w.trim().toLowerCase()).filter(Boolean))];
  for (const [obj, key] of [[s, 'modlog'], [s.levels, 'channel'], [s.welcome, 'channel'], [s.goodbye, 'channel'], [s.birthdays, 'channel'], [s.birthdays, 'role']]) {
    if (obj[key] && !SNOWFLAKE.test(obj[key])) obj[key] = null;
  }
  if (!s.levels.message) s.levels.message = DEFAULTS.levels.message;
  if (!s.welcome.message) s.welcome.message = DEFAULTS.welcome.message;
  if (!s.goodbye.message) s.goodbye.message = DEFAULTS.goodbye.message;
  if (!s.birthdays.message) s.birthdays.message = DEFAULTS.birthdays.message;
}

module.exports = function startApi(client) {
  const app = express();
  const PORT = Number(process.env.PORT) || 3001;
  const clientId = () => process.env.CLIENT_ID || client.user?.id;
  const invite = (guildId) =>
    `https://discord.com/oauth2/authorize?client_id=${clientId()}&scope=bot+applications.commands&permissions=8${guildId ? `&guild_id=${guildId}&disable_guild_select=true` : ''}`;

  const API_KEY = process.env.API_KEY;
  if (!API_KEY) { console.warn('[API] Falta API_KEY: la API para la página web está desactivada.'); return; }
  const keyBuf = Buffer.from(API_KEY);

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '100kb' }));
  app.get('/health', (req, res) => res.json({ ok: Boolean(client.user) }));
  app.use((req, res, next) => {
    const got = Buffer.from(req.get('x-api-key') || '');
    if (got.length !== keyBuf.length || !crypto.timingSafeEqual(got, keyBuf)) return res.status(401).json({ error: 'API_KEY incorrecta' });
    req.userId = SNOWFLAKE.test(req.get('x-user-id') || '') ? req.get('x-user-id') : null;
    next();
  });

  const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => {
    console.error('[API]', e);
    res.status(e.status || 500).json({ error: e.publicMessage || 'Error interno' });
  });
  const bad = (msg, status = 400) => Object.assign(new Error(msg), { publicMessage: msg, status });

  const guildAccess = h(async (req, res, next) => {
    if (!req.userId) throw bad('Falta el usuario', 403);
    const g = client.guilds.cache.get(req.params.id);
    if (!g) throw bad('El bot no está en ese servidor', 404);
    const m = await g.members.fetch(req.userId).catch(() => null);
    if (!m || !m.permissions.has(PermissionFlagsBits.ManageGuild)) throw bad('No tienes permiso para gestionar este servidor', 403);
    req.guild = g;
    req.member = m;
    next();
  });

  // Información del bot y servidores donde está
  app.get('/api/bot', (req, res) => {
    if (!client.user) return res.status(503).json({ error: 'El bot todavía está arrancando' });
    res.json({
      id: client.user.id, name: client.user.username, avatar: client.user.displayAvatarURL({ size: 256 }),
      guilds: client.guilds.cache.size, guildIds: [...client.guilds.cache.keys()], invite: invite(),
    });
  });

  function snapshot(g) {
    const me = g.members.me;
    return {
      guild: { id: g.id, name: g.name, icon: g.iconURL({ size: 128 }), memberCount: g.memberCount },
      settings: getSettings(g.id),
      channels: [...g.channels.cache.filter((c) => [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type)).values()]
        .sort((a, b) => a.rawPosition - b.rawPosition).map((c) => ({ id: c.id, name: c.name })),
      roles: [...g.roles.cache.filter((r) => r.id !== g.id && !r.managed).values()]
        .sort((a, b) => b.position - a.position)
        .map((r) => ({ id: r.id, name: r.name, color: r.hexColor === '#000000' ? null : r.hexColor, manageable: me ? r.position < me.roles.highest.position : false })),
      rewards: db.prepare('SELECT level, role_id FROM level_rewards WHERE guild_id = ? ORDER BY level').all(g.id),
      alerts: db.prepare('SELECT id, platform, account, account_name, channel_id, message FROM alerts WHERE guild_id = ? ORDER BY id').all(g.id),
      commands: db.prepare('SELECT name, response FROM custom_commands WHERE guild_id = ? ORDER BY name').all(g.id),
      timers: db.prepare('SELECT id, channel_id, interval_min, message FROM timers WHERE guild_id = ? ORDER BY id').all(g.id),
      reactionRoles: db.prepare('SELECT channel_id, message_id, emoji, role_id FROM reaction_roles WHERE guild_id = ?').all(g.id),
      stats: {
        ranked: db.prepare('SELECT COUNT(*) c FROM levels WHERE guild_id = ?').get(g.id).c,
        messages: db.prepare('SELECT COALESCE(SUM(messages), 0) c FROM levels WHERE guild_id = ?').get(g.id).c,
        warnings: db.prepare('SELECT COUNT(*) c FROM warnings WHERE guild_id = ?').get(g.id).c,
        birthdays: db.prepare('SELECT COUNT(*) c FROM birthdays WHERE guild_id = ?').get(g.id).c,
      },
      twitchReady: Boolean(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET),
    };
  }

  const G = '/api/guilds/:id';
  app.get(G, guildAccess, (req, res) => res.json(snapshot(req.guild)));

  app.patch(`${G}/settings`, guildAccess, (req, res) => {
    const clean = sanitize(req.body, DEFAULTS);
    const s = updateSettings(req.guild.id, (cur) => { deepAssign(cur, clean); fixSettings(cur); });
    res.json(s);
  });

  const roleOk = (g, id) => {
    const r = g.roles.cache.get(id);
    if (!r) throw bad('Rol no encontrado');
    if (r.position >= g.members.me.roles.highest.position) throw bad('Ese rol está por encima del rol del bot');
    return r;
  };
  const channelOk = (g, id) => {
    const c = g.channels.cache.get(id);
    if (!c || !c.isTextBased()) throw bad('Canal no válido');
    return c;
  };

  // Recompensas de nivel
  app.post(`${G}/rewards`, guildAccess, h(async (req, res) => {
    const level = Number(req.body.level);
    if (!Number.isInteger(level) || level < 1 || level > 1000) throw bad('Nivel no válido');
    roleOk(req.guild, req.body.roleId);
    db.prepare('INSERT OR REPLACE INTO level_rewards VALUES (?, ?, ?)').run(req.guild.id, level, req.body.roleId);
    res.json(snapshot(req.guild));
  }));
  app.delete(`${G}/rewards/:level`, guildAccess, (req, res) => {
    db.prepare('DELETE FROM level_rewards WHERE guild_id = ? AND level = ?').run(req.guild.id, Number(req.params.level));
    res.json(snapshot(req.guild));
  });

  // Comandos personalizados
  app.post(`${G}/commands`, guildAccess, h(async (req, res) => {
    const name = String(req.body.name || '').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 32);
    const response = String(req.body.response || '').slice(0, 2000);
    if (!name || !response) throw bad('Pon un nombre y una respuesta');
    db.prepare('INSERT OR REPLACE INTO custom_commands VALUES (?, ?, ?)').run(req.guild.id, name, response);
    res.json(snapshot(req.guild));
  }));
  app.delete(`${G}/commands/:name`, guildAccess, (req, res) => {
    db.prepare('DELETE FROM custom_commands WHERE guild_id = ? AND name = ?').run(req.guild.id, req.params.name);
    res.json(snapshot(req.guild));
  });

  // Mensajes temporizados
  app.post(`${G}/timers`, guildAccess, h(async (req, res) => {
    channelOk(req.guild, req.body.channelId);
    const min = Number(req.body.minutes);
    const msg = String(req.body.message || '').slice(0, 2000);
    if (!Number.isInteger(min) || min < 5 || min > 10080) throw bad('El intervalo debe estar entre 5 y 10080 minutos');
    if (!msg) throw bad('Escribe un mensaje');
    db.prepare('INSERT INTO timers (guild_id, channel_id, interval_min, message, last_sent) VALUES (?, ?, ?, ?, ?)').run(req.guild.id, req.body.channelId, min, msg, Date.now());
    res.json(snapshot(req.guild));
  }));
  app.delete(`${G}/timers/:tid`, guildAccess, (req, res) => {
    db.prepare('DELETE FROM timers WHERE guild_id = ? AND id = ?').run(req.guild.id, Number(req.params.tid));
    res.json(snapshot(req.guild));
  });

  // Alertas de Twitch / YouTube
  app.post(`${G}/alerts`, guildAccess, h(async (req, res) => {
    const { platform, account, channelId } = req.body;
    const message = req.body.message ? String(req.body.message).slice(0, 1000) : null;
    channelOk(req.guild, channelId);
    if (!account) throw bad('Indica el canal');
    if (platform === 'twitch') {
      let u;
      try { u = await alerts.twitchUser(String(account).trim().replace(/^.*twitch\.tv\//, '')); } catch (e) { throw bad(e.message); }
      if (!u) throw bad('No existe ese canal de Twitch');
      db.prepare("INSERT INTO alerts (guild_id, platform, account, account_name, channel_id, message) VALUES (?, 'twitch', ?, ?, ?, ?)")
        .run(req.guild.id, u.login, u.display_name, channelId, message);
    } else if (platform === 'youtube') {
      const yt = await alerts.resolveYouTube(String(account)).catch(() => null);
      if (!yt) throw bad('No encuentro ese canal de YouTube');
      const latest = await alerts.latestVideo(yt.id).catch(() => null);
      db.prepare("INSERT INTO alerts (guild_id, platform, account, account_name, channel_id, message, last_id) VALUES (?, 'youtube', ?, ?, ?, ?, ?)")
        .run(req.guild.id, yt.id, yt.name, channelId, message, latest?.id || null);
    } else throw bad('Plataforma no válida');
    res.json(snapshot(req.guild));
  }));
  app.delete(`${G}/alerts/:aid`, guildAccess, (req, res) => {
    db.prepare('DELETE FROM alerts WHERE guild_id = ? AND id = ?').run(req.guild.id, Number(req.params.aid));
    res.json(snapshot(req.guild));
  });

  // Roles por reacción
  app.post(`${G}/reactionroles`, guildAccess, h(async (req, res) => {
    const ch = channelOk(req.guild, req.body.channelId);
    roleOk(req.guild, req.body.roleId);
    const msg = await ch.messages.fetch(String(req.body.messageId || '').trim()).catch(() => null);
    if (!msg) throw bad('No encuentro ese mensaje en ese canal');
    const emoji = parseEmoji(String(req.body.emoji || ''));
    if (!emoji.key) throw bad('Pon un emoji');
    try { await msg.react(emoji.react); } catch { throw bad('No puedo usar ese emoji'); }
    db.prepare('INSERT OR REPLACE INTO reaction_roles VALUES (?, ?, ?, ?, ?)').run(req.guild.id, ch.id, msg.id, emoji.key, req.body.roleId);
    res.json(snapshot(req.guild));
  }));
  app.delete(`${G}/reactionroles/:mid/:emoji`, guildAccess, (req, res) => {
    db.prepare('DELETE FROM reaction_roles WHERE guild_id = ? AND message_id = ? AND emoji = ?').run(req.guild.id, req.params.mid, req.params.emoji);
    res.json(snapshot(req.guild));
  });

  app.post(`${G}/welcome/test`, guildAccess, h(async (req, res) => {
    const ok = await sendWelcome(req.member).catch(() => false);
    if (!ok) throw bad('Elige primero un canal de bienvenida y guarda los cambios');
    res.json({ ok: true });
  }));

  app.get(`${G}/welcome/preview.png`, guildAccess, h(async (req, res) => {
    const c = /^#[0-9a-f]{6}$/i.test(req.query.c || '') ? req.query.c : getSettings(req.guild.id).color;
    const buf = await welcomeCard({
      avatar: req.member.user.displayAvatarURL({ extension: 'png', size: 256 }),
      username: req.member.user.globalName || req.member.user.username,
      serverName: req.guild.name, memberCount: req.guild.memberCount, color: c,
    });
    res.type('png').set('Cache-Control', 'private, max-age=300').send(buf);
  }));

  // Clasificación pública
  app.get('/api/leaderboard/:id', h(async (req, res) => {
    const g = client.guilds.cache.get(req.params.id);
    if (!g) throw bad('Servidor no encontrado', 404);
    const rows = db.prepare('SELECT user_id, xp, messages FROM levels WHERE guild_id = ? ORDER BY xp DESC LIMIT 100').all(g.id);
    res.json({
      guild: { name: g.name, icon: g.iconURL({ size: 128 }), memberCount: g.memberCount },
      color: getSettings(g.id).color,
      players: rows.map((r) => {
        const m = g.members.cache.get(r.user_id);
        return {
          name: m?.displayName || 'Usuario', avatar: m?.displayAvatarURL({ size: 64, extension: 'png' }) || null,
          xp: r.xp, messages: r.messages, ...levelInfo(r.xp),
        };
      }),
      rewards: db.prepare('SELECT level, role_id FROM level_rewards WHERE guild_id = ? ORDER BY level').all(g.id)
        .map((r) => ({ level: r.level, name: g.roles.cache.get(r.role_id)?.name || 'Rol', color: g.roles.cache.get(r.role_id)?.hexColor })),
    });
  }));

  app.listen(PORT, () => console.log(`🔌 API para la web escuchando en el puerto ${PORT}`));
};
