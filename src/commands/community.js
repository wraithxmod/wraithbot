// Alertas de Twitch/YouTube, comandos personalizados y mensajes temporizados.
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const { db, getSettings } = require('../db');
const { embed, ok, fail } = require('../utils');
const alerts = require('../modules/alerts');

const P = PermissionFlagsBits;
const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

function listAlerts(i, platform, title) {
  const rows = db.prepare('SELECT * FROM alerts WHERE guild_id = ? AND platform = ?').all(i.guild.id, platform);
  return i.reply({ embeds: [embed(i.guildId).setTitle(title)
    .setDescription(rows.map((r) => `**${r.account_name}** → <#${r.channel_id}>`).join('\n') || 'Ninguna alerta configurada.')] });
}

const twitch = {
  category: '📣 Alertas',
  data: new SlashCommandBuilder().setName('twitch').setDescription('Avisos cuando un canal de Twitch empieza directo')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('add').setDescription('Añade un streamer')
      .addStringOption((o) => o.setName('usuario').setDescription('Nombre en Twitch (ej. wraithxwf)').setRequired(true))
      .addChannelOption((o) => o.setName('canal').setDescription('Canal de Discord').setRequired(true).addChannelTypes(...TEXT))
      .addStringOption((o) => o.setName('mensaje').setDescription(`Variables: {streamer} {title} {game} {link}. Puedes poner @everyone`)))
    .addSubcommand((s) => s.setName('remove').setDescription('Quita un streamer')
      .addStringOption((o) => o.setName('usuario').setDescription('Nombre en Twitch').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Streamers configurados')),
  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'list') return listAlerts(i, 'twitch', '🟣 Alertas de Twitch');
    const login = i.options.getString('usuario').trim().toLowerCase().replace(/^.*twitch\.tv\//, '');
    if (sub === 'remove') {
      const r = db.prepare("DELETE FROM alerts WHERE guild_id = ? AND platform = 'twitch' AND account = ?").run(i.guild.id, login);
      return r.changes ? ok(i, `Alerta de **${login}** eliminada.`) : fail(i, 'No había alerta para ese usuario.');
    }
    await i.deferReply();
    let user;
    try { user = await alerts.twitchUser(login); } catch (e) { return fail(i, e.message); }
    if (!user) return fail(i, `No existe el canal de Twitch **${login}**.`);
    const ch = i.options.getChannel('canal');
    db.prepare("INSERT INTO alerts (guild_id, platform, account, account_name, channel_id, message) VALUES (?, 'twitch', ?, ?, ?, ?)")
      .run(i.guild.id, user.login, user.display_name, ch.id, i.options.getString('mensaje'));
    return ok(i, `Avisaré en ${ch} cuando **${user.display_name}** empiece directo.`);
  },
};

const youtube = {
  category: '📣 Alertas',
  data: new SlashCommandBuilder().setName('youtube').setDescription('Avisos cuando un canal de YouTube sube vídeo')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('add').setDescription('Añade un canal de YouTube')
      .addStringOption((o) => o.setName('canal_youtube').setDescription('@usuario, enlace o ID del canal').setRequired(true))
      .addChannelOption((o) => o.setName('canal').setDescription('Canal de Discord').setRequired(true).addChannelTypes(...TEXT))
      .addStringOption((o) => o.setName('mensaje').setDescription('Variables: {author} {title} {link}. Puedes poner @everyone')))
    .addSubcommand((s) => s.setName('remove').setDescription('Quita un canal de YouTube')
      .addStringOption((o) => o.setName('canal_youtube').setDescription('Nombre o ID').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Canales configurados')),
  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'list') return listAlerts(i, 'youtube', '🔴 Alertas de YouTube');
    const input = i.options.getString('canal_youtube').trim();
    if (sub === 'remove') {
      const r = db.prepare("DELETE FROM alerts WHERE guild_id = ? AND platform = 'youtube' AND (account = ? OR lower(account_name) = lower(?) OR lower(account_name) = lower(?))")
        .run(i.guild.id, input, input, input.replace(/^@/, ''));
      return r.changes ? ok(i, 'Alerta eliminada.') : fail(i, 'No encuentro esa alerta. Mira `/youtube list`.');
    }
    await i.deferReply();
    const yt = await alerts.resolveYouTube(input).catch(() => null);
    if (!yt) return fail(i, 'No encuentro ese canal. Prueba con el enlace completo o la ID que empieza por `UC`.');
    const latest = await alerts.latestVideo(yt.id).catch(() => null);
    const ch = i.options.getChannel('canal');
    db.prepare("INSERT INTO alerts (guild_id, platform, account, account_name, channel_id, message, last_id) VALUES (?, 'youtube', ?, ?, ?, ?, ?)")
      .run(i.guild.id, yt.id, yt.name, ch.id, i.options.getString('mensaje'), latest?.id || null);
    return ok(i, `Avisaré en ${ch} cuando **${yt.name}** suba un vídeo nuevo.`);
  },
};

const customcommand = {
  category: '✨ Comandos personalizados',
  data: new SlashCommandBuilder().setName('customcommand').setDescription('Crea comandos con prefijo (ej. !redes)')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('add').setDescription('Crea o edita un comando')
      .addStringOption((o) => o.setName('nombre').setDescription('Sin prefijo, ej. redes').setRequired(true).setMaxLength(32))
      .addStringOption((o) => o.setName('respuesta').setDescription('Variables: {user} {username} {server} {channel} {args}').setRequired(true)))
    .addSubcommand((s) => s.setName('remove').setDescription('Borra un comando')
      .addStringOption((o) => o.setName('nombre').setDescription('Nombre').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Lista de comandos')),
  async execute(i) {
    const sub = i.options.getSubcommand();
    const prefix = getSettings(i.guild.id).prefix;
    if (sub === 'list') {
      const rows = db.prepare('SELECT name FROM custom_commands WHERE guild_id = ? ORDER BY name').all(i.guild.id);
      return i.reply({ embeds: [embed(i.guildId).setTitle('✨ Comandos personalizados').setDescription(rows.map((r) => `\`${prefix}${r.name}\``).join(' ') || 'Ninguno.')] });
    }
    const name = i.options.getString('nombre').toLowerCase().replace(/\s+/g, '-').replace(new RegExp(`^\\${prefix}`), '');
    if (sub === 'remove') {
      const r = db.prepare('DELETE FROM custom_commands WHERE guild_id = ? AND name = ?').run(i.guild.id, name);
      return r.changes ? ok(i, `Comando \`${prefix}${name}\` borrado.`) : fail(i, 'Ese comando no existe.');
    }
    db.prepare('INSERT OR REPLACE INTO custom_commands VALUES (?, ?, ?)').run(i.guild.id, name, i.options.getString('respuesta').replace(/\\n/g, '\n'));
    return ok(i, `Comando \`${prefix}${name}\` guardado.`);
  },
};

const timer = {
  category: '⏰ Mensajes temporizados',
  data: new SlashCommandBuilder().setName('timer').setDescription('Mensajes que se repiten cada X minutos')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('add').setDescription('Crea un mensaje temporizado')
      .addChannelOption((o) => o.setName('canal').setDescription('Canal').setRequired(true).addChannelTypes(...TEXT))
      .addIntegerOption((o) => o.setName('minutos').setDescription('Cada cuántos minutos (mín. 5)').setRequired(true).setMinValue(5).setMaxValue(10080))
      .addStringOption((o) => o.setName('mensaje').setDescription('Texto (usa \\n para saltos de línea)').setRequired(true)))
    .addSubcommand((s) => s.setName('remove').setDescription('Borra un mensaje temporizado')
      .addIntegerOption((o) => o.setName('id').setDescription('ID (mira /timer list)').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Lista de mensajes temporizados')),
  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'list') {
      const rows = db.prepare('SELECT * FROM timers WHERE guild_id = ?').all(i.guild.id);
      return i.reply({ embeds: [embed(i.guildId).setTitle('⏰ Mensajes temporizados').setDescription(
        rows.map((t) => `**#${t.id}** · <#${t.channel_id}> · cada ${t.interval_min} min\n> ${t.message.slice(0, 80)}`).join('\n') || 'Ninguno.')] });
    }
    if (sub === 'remove') {
      const r = db.prepare('DELETE FROM timers WHERE guild_id = ? AND id = ?').run(i.guild.id, i.options.getInteger('id'));
      return r.changes ? ok(i, 'Mensaje temporizado borrado.') : fail(i, 'No existe ese ID.');
    }
    const ch = i.options.getChannel('canal'); const min = i.options.getInteger('minutos');
    const info = db.prepare('INSERT INTO timers (guild_id, channel_id, interval_min, message, last_sent) VALUES (?, ?, ?, ?, ?)')
      .run(i.guild.id, ch.id, min, i.options.getString('mensaje').replace(/\\n/g, '\n'), Date.now());
    return ok(i, `Mensaje **#${info.lastInsertRowid}** se enviará en ${ch} cada **${min} min**.`);
  },
};

module.exports = [twitch, youtube, customcommand, timer];
