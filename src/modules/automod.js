const { PermissionFlagsBits } = require('discord.js');
const { db } = require('../db');
const { embed, sendLog } = require('../utils');

const spamTracker = new Map(); // `${guild}-${user}` -> [timestamps]

const INVITE_RE = /(discord\.gg|discord(?:app)?\.com\/invite)\/[\w-]+/i;
const LINK_RE = /https?:\/\/\S+/i;

function detect(message, cfg) {
  const content = message.content || '';
  const lower = content.toLowerCase();
  const f = cfg.filters;

  if (f.badwords && cfg.badwords.length) {
    const hit = cfg.badwords.find((w) => new RegExp(`(^|\\W)${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|\\W)`, 'i').test(lower));
    if (hit) return 'Palabra prohibida';
  }
  if (f.invites && INVITE_RE.test(content)) return 'Invitación de Discord';
  if (f.links && LINK_RE.test(content)) return 'Enlace no permitido';
  if (f.caps) {
    const letters = content.replace(/[^a-zA-ZÀ-ÿ]/g, '');
    if (letters.length >= 10 && letters.replace(/[^A-ZÀ-Þ]/g, '').length / letters.length > 0.7) return 'Exceso de mayúsculas';
  }
  if (f.mentions && message.mentions.users.size + message.mentions.roles.size >= cfg.maxMentions) return 'Menciones masivas';
  if (f.spam) {
    const key = `${message.guild.id}-${message.author.id}`;
    const now = Date.now();
    const list = (spamTracker.get(key) || []).filter((t) => now - t < 5000);
    list.push(now);
    spamTracker.set(key, list);
    if (list.length > 5) return 'Spam';
  }
  return null;
}

// Devuelve true si el mensaje ha sido sancionado (para no darle XP, etc.)
async function handle(message, settings) {
  const cfg = settings.automod;
  if (!cfg.enabled || !message.member) return false;
  if (message.member.permissions.has(PermissionFlagsBits.ManageMessages)) return false;
  if (cfg.ignoredChannels.includes(message.channel.id)) return false;
  if (cfg.ignoredRoles.some((r) => message.member.roles.cache.has(r))) return false;

  const reason = detect(message, cfg);
  if (!reason) return false;

  await message.delete().catch(() => {});
  let extra = '';
  if (cfg.action === 'warn') {
    db.prepare('INSERT INTO warnings (guild_id, user_id, mod_id, reason, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(message.guild.id, message.author.id, message.client.user.id, `[AutoMod] ${reason}`, Date.now());
    extra = ' y has recibido una advertencia';
  } else if (cfg.action === 'mute') {
    await message.member.timeout(5 * 60 * 1000, `[AutoMod] ${reason}`).catch(() => {});
    extra = ' y has sido silenciado 5 minutos';
  }

  const notice = await message.channel
    .send({ content: `⚠️ ${message.author}, tu mensaje se ha eliminado (**${reason}**)${extra}.`, allowedMentions: { users: [message.author.id] } })
    .catch(() => null);
  if (notice) setTimeout(() => notice.delete().catch(() => {}), 6000);

  await sendLog(
    message.guild,
    embed(message.guild.id)
      .setTitle('🛡️ AutoMod')
      .addFields(
        { name: 'Usuario', value: `${message.author} (\`${message.author.id}\`)`, inline: true },
        { name: 'Canal', value: `${message.channel}`, inline: true },
        { name: 'Motivo', value: reason, inline: true },
        { name: 'Mensaje', value: (message.content || '*(vacío)*').slice(0, 1000) }
      )
  );
  return true;
}

module.exports = { handle };
