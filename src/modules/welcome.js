const { AttachmentBuilder } = require('discord.js');
const { getSettings } = require('../db');
const { fill, memberVars, embed, sendLog, unix } = require('../utils');
const { welcomeCard } = require('../cards');

async function sendWelcome(member, channelOverride) {
  const s = getSettings(member.guild.id);
  const w = s.welcome;
  const ch = channelOverride || member.guild.channels.cache.get(w.channel);
  if (!ch) return false;
  const payload = { content: fill(w.message, memberVars(member)), allowedMentions: { users: [member.id] } };
  if (w.card) {
    const buf = await welcomeCard({
      avatar: member.user.displayAvatarURL({ extension: 'png', size: 256 }),
      username: member.user.globalName || member.user.username,
      serverName: member.guild.name,
      memberCount: member.guild.memberCount,
      color: s.color,
    });
    payload.files = [new AttachmentBuilder(buf, { name: 'bienvenida.png' })];
  }
  await ch.send(payload);
  return true;
}

async function onJoin(member) {
  const s = getSettings(member.guild.id);
  for (const roleId of s.welcome.autoroles) await member.roles.add(roleId, 'Autorol').catch(() => {});
  if (s.welcome.enabled) await sendWelcome(member).catch(() => {});
  if (s.welcome.dm) await member.send(fill(s.welcome.dm, memberVars(member))).catch(() => {});
  await sendLog(member.guild, embed(member.guild.id).setTitle('📥 Nuevo miembro')
    .setDescription(`${member} (\`${member.id}\`)\nCuenta creada <t:${unix(member.user.createdTimestamp)}:R>`)
    .setThumbnail(member.user.displayAvatarURL()));
}

async function onLeave(member) {
  const s = getSettings(member.guild.id);
  const g = s.goodbye;
  if (g.enabled && g.channel) {
    const ch = member.guild.channels.cache.get(g.channel);
    await ch?.send({ content: fill(g.message, memberVars(member)), allowedMentions: { parse: [] } }).catch(() => {});
  }
  await sendLog(member.guild, embed(member.guild.id).setTitle('📤 Miembro ha salido')
    .setDescription(`${member.user.tag} (\`${member.id}\`)`));
}

module.exports = { onJoin, onLeave, sendWelcome };
