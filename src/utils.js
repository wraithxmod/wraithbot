const { EmbedBuilder, MessageFlags } = require('discord.js');
const { getSettings } = require('./db');

const DEFAULT_COLOR = '#7C3AED';
const RED = '#ED4245';

function embed(guildId) {
  return new EmbedBuilder().setColor(guildId ? getSettings(guildId).color : DEFAULT_COLOR);
}

async function respond(i, payload) {
  if (i.deferred || i.replied) {
    const { flags, ...rest } = payload;
    return i.editReply(rest);
  }
  return i.reply(payload);
}

function ok(i, text, ephemeral = false) {
  const e = embed(i.guildId).setDescription(`✅ ${text}`);
  return respond(i, { embeds: [e], ...(ephemeral ? { flags: MessageFlags.Ephemeral } : {}) });
}

function fail(i, text) {
  const e = new EmbedBuilder().setColor(RED).setDescription(`❌ ${text}`);
  return respond(i, { embeds: [e], flags: MessageFlags.Ephemeral });
}

// "1h30m", "7d", "45s", "2w" -> milisegundos
function parseDuration(str) {
  if (!str) return null;
  const units = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 };
  let total = 0;
  const re = /(\d+)\s*(s|m|h|d|w)/gi;
  let m;
  while ((m = re.exec(str))) total += Number(m[1]) * units[m[2].toLowerCase()];
  return total > 0 ? total : null;
}

function formatDuration(ms) {
  const parts = [];
  const d = Math.floor(ms / 864e5); if (d) parts.push(`${d} d`);
  const h = Math.floor((ms % 864e5) / 36e5); if (h) parts.push(`${h} h`);
  const m = Math.floor((ms % 36e5) / 6e4); if (m) parts.push(`${m} min`);
  const s = Math.floor((ms % 6e4) / 1e3); if (s && !d) parts.push(`${s} s`);
  return parts.join(' ') || '0 s';
}

function fill(template, vars) {
  return String(template).replace(/\{([\w.]+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

function memberVars(member) {
  const u = member.user;
  return {
    user: `<@${u.id}>`,
    mention: `<@${u.id}>`,
    username: u.username,
    'user.name': u.globalName || u.username,
    'user.id': u.id,
    server: member.guild.name,
    membercount: member.guild.memberCount,
  };
}

// Fórmula de niveles (la misma curva que usan los bots tipo MEE6)
const xpToNext = (l) => 5 * l * l + 50 * l + 100;
function levelInfo(total) {
  let level = 0;
  let rem = total;
  while (rem >= xpToNext(level)) { rem -= xpToNext(level); level++; }
  return { level, current: rem, needed: xpToNext(level) };
}

function checkTarget(i, member, perm) {
  if (!member) return null;
  if (member.id === i.user.id) return 'No puedes usar esto contigo mismo.';
  if (member.id === i.client.user.id) return 'No puedo hacerme eso a mí mismo.';
  if (member.id === i.guild.ownerId) return 'No puedes sancionar al propietario del servidor.';
  if (i.user.id !== i.guild.ownerId && member.roles.highest.position >= i.member.roles.highest.position)
    return 'Ese usuario tiene un rol igual o superior al tuyo.';
  if (perm && !member[perm]) return 'No tengo permisos suficientes: mi rol debe estar por encima del suyo.';
  return null;
}

async function sendLog(guild, e) {
  const { modlog } = getSettings(guild.id);
  if (!modlog) return;
  const ch = guild.channels.cache.get(modlog);
  if (ch) await ch.send({ embeds: [e.setTimestamp()] }).catch(() => {});
}

function parseEmoji(input) {
  const m = input.trim().match(/<a?:\w+:(\d+)>/);
  if (m) return { key: m[1], react: input.trim() };
  return { key: input.trim(), react: input.trim() };
}

const compact = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));
const unix = (ms) => Math.floor(ms / 1000);

module.exports = {
  DEFAULT_COLOR, RED, embed, respond, ok, fail, parseDuration, formatDuration, fill, memberVars,
  xpToNext, levelInfo, checkTarget, sendLog, parseEmoji, compact, unix,
};
