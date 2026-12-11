const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const { db } = require('../db');
const { embed, ok, fail, parseDuration, formatDuration, checkTarget, sendLog, unix } = require('../utils');

const P = PermissionFlagsBits;

async function logAction(guild, action, target, mod, reason, duration) {
  const e = embed(guild.id).setTitle(action).addFields(
    { name: 'Usuario', value: `${target} (\`${target.id}\`)`, inline: true },
    { name: 'Moderador', value: `${mod}`, inline: true },
    { name: 'Razón', value: reason || 'Sin razón' }
  );
  if (duration) e.addFields({ name: 'Duración', value: duration, inline: true });
  await sendLog(guild, e);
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
      await logAction(i.guild, '🔨 Ban', user, i.user, reason, dur);
      return ok(i, `**${user.tag}** ha sido baneado${dur ? ` durante **${dur}**` : ''}. Razón: ${reason}`);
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
      await logAction(i.guild, '♻️ Unban', user, i.user, reason);
      return ok(i, `**${user.tag}** ya no está baneado.`);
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
      await logAction(i.guild, '👢 Expulsión', member.user, i.user, reason);
      return ok(i, `**${member.user.tag}** ha sido expulsado. Razón: ${reason}`);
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
      await logAction(i.guild, '🔇 Silencio', member.user, i.user, reason, formatDuration(ms));
      return ok(i, `**${member.user.tag}** silenciado durante **${formatDuration(ms)}**. Razón: ${reason}`);
    },
  },
  {
    data: new SlashCommandBuilder().setName('unmute').setDescription('Quita el silencio a un usuario')
      .addUserOption(userOpt).setDefaultMemberPermissions(P.ModerateMembers),
    async execute(i) {
      const member = i.options.getMember('usuario');
      if (!member) return fail(i, 'Ese usuario no está en el servidor.');
      await member.timeout(null).catch(() => {});
      await logAction(i.guild, '🔊 Fin del silencio', member.user, i.user, '—');
      return ok(i, `**${member.user.tag}** ya puede hablar.`);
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
      await logAction(i.guild, '⚠️ Advertencia', user, i.user, reason);
      return ok(i, `**${user.tag}** ha sido advertido (${count} en total). Razón: ${reason}`);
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
