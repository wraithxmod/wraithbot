const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags, EmbedBuilder } = require('discord.js');
const { db, getSettings } = require('../db');
const { embed, ok, fail, parseDuration, formatDuration, checkTarget, sendLog, unix } = require('../utils');

const P = PermissionFlagsBits;

const STYLES = {
  ban: { title: '🔨 ¡Miembro baneado!', text: (u, m) => `${u} ha sido baneado por ${m}`, color: '#ED4245' },
  unban: { title: '♻️ ¡Ban retirado!', text: (u, m) => `${u} ha sido desbaneado por ${m}`, color: '#3BA55D' },
  kick: { title: '👢 ¡Miembro expulsado!', text: (u, m) => `${u} ha sido expulsado por ${m}`, color: '#F0883E' },
  mute: { title: '🔇 ¡Miembro silenciado!', text: (u, m) => `${u} ha sido silenciado por ${m}`, color: '#FAA61A' },
  unmute: { title: '🔊 ¡Silencio retirado!', text: (u, m) => `${u} ya puede hablar de nuevo · lo ha quitado ${m}`, color: '#3BA55D' },
  warn: { title: '⚠️ ¡Miembro advertido!', text: (u, m) => `${u} ha sido advertido por ${m}`, color: '#FEE75C' },
};

// Publica el aviso de la sanción en el canal (estilo tarjeta) y lo copia al canal de registros.
async function modAction(i, kind, target, reason, extra = {}) {
  const st = STYLES[kind];
  const e = new EmbedBuilder().setColor(st.color).setTitle(st.title)
    .setDescription(st.text(`\`${target.username}\``, `${i.user}`))
    .setThumbnail(target.displayAvatarURL?.() || null)
    .setTimestamp();
  if (reason !== null) e.addFields({ name: 'Razón', value: reason || 'Sin razón' });
  if (extra.duration) e.addFields({ name: 'Duración', value: extra.duration, inline: true });
  if (extra.count) e.addFields({ name: 'Advertencias totales', value: String(extra.count), inline: true });

  const { modlog } = getSettings(i.guild.id);
  if (modlog && modlog !== i.channelId) {
    await sendLog(i.guild, EmbedBuilder.from(e).setFooter({ text: `ID del usuario: ${target.id}` }));
  }
  return i.reply({ embeds: [e], allowedMentions: { parse: [] } });
}

const dm = (user, text) => user.send(text).catch(() => {});
const userOpt = (o) => o.setName('usuario').setDescription('Usuario').setRequired(true);
const reasonOpt = (o) => o.setName('razon').setDescription('Motivo');

module.exports = [
  {
    data: new SlashCommandBuilder().setName('ban').setDescription('Banea a un usuario (permanente o temporal)')
      .addUserOption(userOpt).addStringOption(reasonOpt)
      .addStringOption((o) => o.setName('duracion').setDescription('Ban temporal: 30m, 12h, 7d… (vacío = permanente)'))
      .addIntegerOption((o) => o.setName('borrar_mensajes').setDescription('Días de mensajes a borrar (0-7)').setMinValue(0).setMaxValue(7))
      .setDefaultMemberPermissions(P.BanMembers),
    async execute(i) {
      const user = i.options.getUser('usuario');
      const reason = i.options.getString('razon') || 'Sin razón';
      const member = await i.guild.members.fetch(user.id).catch(() => null);
      const err = checkTarget(i, member, 'bannable'); if (err) return fail(i, err);
      const durStr = i.options.getString('duracion');
      const ms = durStr ? parseDuration(durStr) : null;
      if (durStr && !ms) return fail(i, 'Duración no válida. Usa por ejemplo `30m`, `12h` o `7d`.');
      const dur = ms ? formatDuration(ms) : null;
      await dm(user, `🔨 Has sido baneado de **${i.guild.name}**${dur ? ` durante ${dur}` : ''}. Razón: ${reason}`);
      await i.guild.members.ban(user.id, { reason: `${i.user.tag}: ${reason}`, deleteMessageSeconds: (i.options.getInteger('borrar_mensajes') || 0) * 86400 });
      if (ms) db.prepare('INSERT OR REPLACE INTO tempbans VALUES (?, ?, ?)').run(i.guild.id, user.id, Date.now() + ms);
      return modAction(i, 'ban', user, reason, { duration: dur });
    },
  },
  {
    data: new SlashCommandBuilder().setName('unban').setDescription('Quita el ban a un usuario')
      .addStringOption((o) => o.setName('id').setDescription('ID del usuario').setRequired(true)).addStringOption(reasonOpt)
      .setDefaultMemberPermissions(P.BanMembers),
    async execute(i) {
      const id = i.options.getString('id').replace(/\D/g, '');
      const reason = i.options.getString('razon') || 'Sin razón';
      const user = await i.guild.members.unban(id, reason).catch(() => null);
      if (!user) return fail(i, 'Ese usuario no está baneado o la ID no es válida.');
      db.prepare('DELETE FROM tempbans WHERE guild_id = ? AND user_id = ?').run(i.guild.id, id);
      return modAction(i, 'unban', user, reason);
    },
  },
  {
    data: new SlashCommandBuilder().setName('kick').setDescription('Expulsa a un usuario')
      .addUserOption(userOpt).addStringOption(reasonOpt).setDefaultMemberPermissions(P.KickMembers),
    async execute(i) {
      const member = i.options.getMember('usuario');
      if (!member) return fail(i, 'Ese usuario no está en el servidor.');
      const err = checkTarget(i, member, 'kickable'); if (err) return fail(i, err);
      const reason = i.options.getString('razon') || 'Sin razón';
      await dm(member.user, `👢 Has sido expulsado de **${i.guild.name}**. Razón: ${reason}`);
      await member.kick(`${i.user.tag}: ${reason}`);
      return modAction(i, 'kick', member.user, reason);
    },
  },
  {
    data: new SlashCommandBuilder().setName('mute').setDescription('Silencia (timeout) a un usuario')
      .addUserOption(userOpt)
      .addStringOption((o) => o.setName('duracion').setDescription('10m, 1h, 1d… (máx. 28d). Por defecto 10m'))
      .addStringOption(reasonOpt).setDefaultMemberPermissions(P.ModerateMembers),
    async execute(i) {
      const member = i.options.getMember('usuario');
      if (!member) return fail(i, 'Ese usuario no está en el servidor.');
      const err = checkTarget(i, member, 'moderatable'); if (err) return fail(i, err);
      const ms = parseDuration(i.options.getString('duracion') || '10m');
      if (!ms || ms > 28 * 864e5) return fail(i, 'Duración no válida (entre 1 s y 28 d).');
      const reason = i.options.getString('razon') || 'Sin razón';
      await member.timeout(ms, `${i.user.tag}: ${reason}`);
      await dm(member.user, `🔇 Has sido silenciado en **${i.guild.name}** durante ${formatDuration(ms)}. Razón: ${reason}`);
      return modAction(i, 'mute', member.user, reason, { duration: formatDuration(ms) });
    },
  },
  {
    data: new SlashCommandBuilder().setName('unmute').setDescription('Quita el silencio a un usuario')
      .addUserOption(userOpt).setDefaultMemberPermissions(P.ModerateMembers),
    async execute(i) {
      const member = i.options.getMember('usuario');
      if (!member) return fail(i, 'Ese usuario no está en el servidor.');
      await member.timeout(null).catch(() => {});
      return modAction(i, 'unmute', member.user, null);
    },
  },
  {
    data: new SlashCommandBuilder().setName('warn').setDescription('Da una advertencia a un usuario')
      .addUserOption(userOpt).addStringOption((o) => o.setName('razon').setDescription('Motivo').setRequired(true))
      .setDefaultMemberPermissions(P.ModerateMembers),
    async execute(i) {
      const user = i.options.getUser('usuario');
      const member = i.options.getMember('usuario');
      const err = checkTarget(i, member); if (err) return fail(i, err);
      const reason = i.options.getString('razon');
      db.prepare('INSERT INTO warnings (guild_id, user_id, mod_id, reason, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(i.guild.id, user.id, i.user.id, reason, Date.now());
      const count = db.prepare('SELECT COUNT(*) c FROM warnings WHERE guild_id = ? AND user_id = ?').get(i.guild.id, user.id).c;
      await dm(user, `⚠️ Has recibido una advertencia en **${i.guild.name}**: ${reason} (llevas ${count})`);
      return modAction(i, 'warn', user, reason, { count });
    },
  },
  {
    data: new SlashCommandBuilder().setName('infractions').setDescription('Muestra las advertencias de un usuario')
      .addUserOption(userOpt).setDefaultMemberPermissions(P.ModerateMembers),
    async execute(i) {
      const user = i.options.getUser('usuario');
      const rows = db.prepare('SELECT * FROM warnings WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 15').all(i.guild.id, user.id);
      const total = db.prepare('SELECT COUNT(*) c FROM warnings WHERE guild_id = ? AND user_id = ?').get(i.guild.id, user.id).c;
      const e = embed(i.guildId).setAuthor({ name: `Infracciones de ${user.tag}`, iconURL: user.displayAvatarURL() })
        .setDescription(rows.length ? rows.map((r) => `**#${r.id}** · <t:${unix(r.created_at)}:d> · <@${r.mod_id}>\n${r.reason}`).join('\n\n') : 'Sin infracciones. 😇')
        .setFooter({ text: `Total: ${total}` });
      return i.reply({ embeds: [e] });
    },
  },
  {
    data: new SlashCommandBuilder().setName('clearwarns').setDescription('Borra advertencias de un usuario')
      .addUserOption(userOpt).addIntegerOption((o) => o.setName('id').setDescription('ID de una advertencia concreta (vacío = todas)'))
      .setDefaultMemberPermissions(P.ModerateMembers),
    async execute(i) {
      const user = i.options.getUser('usuario');
      const id = i.options.getInteger('id');
      const r = id
        ? db.prepare('DELETE FROM warnings WHERE guild_id = ? AND user_id = ? AND id = ?').run(i.guild.id, user.id, id)
        : db.prepare('DELETE FROM warnings WHERE guild_id = ? AND user_id = ?').run(i.guild.id, user.id);
      return ok(i, `Se han borrado **${r.changes}** advertencia(s) de **${user.tag}**.`);
    },
  },
  {
    data: new SlashCommandBuilder().setName('clear').setDescription('Borra mensajes del canal')
      .addIntegerOption((o) => o.setName('cantidad').setDescription('Número de mensajes (1-100)').setRequired(true).setMinValue(1).setMaxValue(100))
      .addUserOption((o) => o.setName('usuario').setDescription('Solo mensajes de este usuario'))
      .setDefaultMemberPermissions(P.ManageMessages),
    async execute(i) {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const amount = i.options.getInteger('cantidad');
      const user = i.options.getUser('usuario');
      let msgs = await i.channel.messages.fetch({ limit: 100 });
      if (user) msgs = msgs.filter((m) => m.author.id === user.id);
      const deleted = await i.channel.bulkDelete(msgs.first(amount), true);
      await sendLog(i.guild, embed(i.guildId).setTitle('🧹 Mensajes borrados').setDescription(`${deleted.size} mensajes en ${i.channel} por ${i.user}`));
      return ok(i, `Se han borrado **${deleted.size}** mensajes. (Discord no deja borrar en bloque mensajes de más de 14 días.)`);
    },
  },
  {
    data: new SlashCommandBuilder().setName('slowmode').setDescription('Pone modo lento en el canal')
      .addIntegerOption((o) => o.setName('segundos').setDescription('0 para quitarlo (máx. 21600)').setRequired(true).setMinValue(0).setMaxValue(21600))
      .setDefaultMemberPermissions(P.ManageChannels),
    async execute(i) {
      const s = i.options.getInteger('segundos');
      await i.channel.setRateLimitPerUser(s);
      return ok(i, s ? `Modo lento: **${s} s** entre mensajes.` : 'Modo lento desactivado.');
    },
  },
  {
    data: new SlashCommandBuilder().setName('lock').setDescription('Bloquea un canal para @everyone')
      .addChannelOption((o) => o.setName('canal').setDescription('Canal (por defecto este)').addChannelTypes(ChannelType.GuildText))
      .setDefaultMemberPermissions(P.ManageChannels),
    async execute(i) {
      const ch = i.options.getChannel('canal') || i.channel;
      await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: false });
      return ok(i, `🔒 ${ch} bloqueado.`);
    },
  },
  {
    data: new SlashCommandBuilder().setName('unlock').setDescription('Desbloquea un canal')
      .addChannelOption((o) => o.setName('canal').setDescription('Canal (por defecto este)').addChannelTypes(ChannelType.GuildText))
      .setDefaultMemberPermissions(P.ManageChannels),
    async execute(i) {
      const ch = i.options.getChannel('canal') || i.channel;
      await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: null });
      return ok(i, `🔓 ${ch} desbloqueado.`);
    },
  },
].map((c) => ({ category: '🛡️ Moderación', ...c }));
