// Sorteos, encuestas, embeds, cumpleaños e información.
const {
  SlashCommandBuilder, PermissionFlagsBits, ChannelType, ModalBuilder, TextInputBuilder, TextInputStyle,
  ActionRowBuilder, EmbedBuilder, MessageFlags,
} = require('discord.js');
const { db, getSettings, updateSettings } = require('../db');
const { embed, ok, fail, parseDuration, unix } = require('../utils');
const gw = require('../modules/giveaways');

const P = PermissionFlagsBits;
const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const giveaway = {
  category: '🎉 Sorteos y encuestas',
  data: new SlashCommandBuilder().setName('giveaway').setDescription('Sorteos')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('start').setDescription('Empieza un sorteo')
      .addStringOption((o) => o.setName('duracion').setDescription('Ej.: 1h, 2d, 30m').setRequired(true))
      .addStringOption((o) => o.setName('premio').setDescription('Qué se sortea').setRequired(true))
      .addIntegerOption((o) => o.setName('ganadores').setDescription('Número de ganadores').setMinValue(1).setMaxValue(20))
      .addChannelOption((o) => o.setName('canal').setDescription('Canal (por defecto este)').addChannelTypes(...TEXT)))
    .addSubcommand((s) => s.setName('end').setDescription('Termina un sorteo ya')
      .addStringOption((o) => o.setName('mensaje_id').setDescription('ID del mensaje del sorteo').setRequired(true)))
    .addSubcommand((s) => s.setName('reroll').setDescription('Elige nuevo(s) ganador(es)')
      .addStringOption((o) => o.setName('mensaje_id').setDescription('ID del mensaje del sorteo').setRequired(true))
      .addIntegerOption((o) => o.setName('ganadores').setDescription('Cuántos').setMinValue(1).setMaxValue(20))),
  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'start') {
      const ms = parseDuration(i.options.getString('duracion'));
      if (!ms) return fail(i, 'Duración no válida. Usa por ejemplo `1h` o `2d`.');
      const ch = i.options.getChannel('canal') || i.channel;
      const g = { prize: i.options.getString('premio'), winners: i.options.getInteger('ganadores') || 1, ends_at: Date.now() + ms,
        host_id: i.user.id, ended: 0, entrants: '[]', winner_ids: '[]' };
      const msg = await ch.send({ embeds: [gw.giveawayEmbed(g, getSettings(i.guild.id).color)], components: [gw.joinButton()] });
      db.prepare('INSERT INTO giveaways (message_id, guild_id, channel_id, prize, winners, ends_at, host_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(msg.id, i.guild.id, ch.id, g.prize, g.winners, g.ends_at, i.user.id);
      return ok(i, `Sorteo creado en ${ch}.`, true);
    }
    const g = db.prepare('SELECT * FROM giveaways WHERE message_id = ? AND guild_id = ?').get(i.options.getString('mensaje_id').trim(), i.guild.id);
    if (!g) return fail(i, 'No encuentro ese sorteo.');
    if (sub === 'end') {
      if (g.ended) return fail(i, 'Ese sorteo ya ha terminado.');
      await gw.end(i.client, g);
      return ok(i, 'Sorteo terminado.', true);
    }
    if (!g.ended) return fail(i, 'El sorteo aún no ha terminado.');
    await gw.end(i.client, g, i.options.getInteger('ganadores') || 1);
    return ok(i, 'Nuevo ganador elegido.', true);
  },
};

const poll = {
  category: '🎉 Sorteos y encuestas',
  data: new SlashCommandBuilder().setName('poll').setDescription('Crea una encuesta')
    .addStringOption((o) => o.setName('pregunta').setDescription('Pregunta').setRequired(true).setMaxLength(300))
    .addStringOption((o) => o.setName('opciones').setDescription('Separadas por | (ej. Sí | No | Quizás). Vacío = Sí/No'))
    .addIntegerOption((o) => o.setName('horas').setDescription('Duración en horas (1-768, por defecto 24)').setMinValue(1).setMaxValue(768))
    .addBooleanOption((o) => o.setName('multiple').setDescription('Permitir varias respuestas'))
    .setDefaultMemberPermissions(P.ManageMessages),
  async execute(i) {
    const raw = i.options.getString('opciones');
    const opts = raw ? raw.split('|').map((s) => s.trim()).filter(Boolean) : ['Sí', 'No'];
    if (opts.length < 2 || opts.length > 10) return fail(i, 'Pon entre 2 y 10 opciones separadas por `|`.');
    return i.reply({ poll: {
      question: { text: i.options.getString('pregunta') },
      answers: opts.map((t) => ({ text: t.slice(0, 55) })),
      duration: i.options.getInteger('horas') || 24,
      allowMultiselect: i.options.getBoolean('multiple') || false,
    } });
  },
};

const embedCmd = {
  category: '✍️ Mensajes',
  data: new SlashCommandBuilder().setName('embed').setDescription('Crea un mensaje embed bonito')
    .addChannelOption((o) => o.setName('canal').setDescription('Canal (por defecto este)').addChannelTypes(...TEXT))
    .setDefaultMemberPermissions(P.ManageMessages),
  async execute(i) {
    const ch = i.options.getChannel('canal') || i.channel;
    const field = (id, label, style, required, max) => new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max));
    const modal = new ModalBuilder().setCustomId(`embed_${ch.id}`).setTitle('Crear embed').addComponents(
      field('title', 'Título', TextInputStyle.Short, false, 256),
      field('description', 'Descripción', TextInputStyle.Paragraph, true, 4000),
      field('color', 'Color (#RRGGBB)', TextInputStyle.Short, false, 7),
      field('image', 'URL de imagen', TextInputStyle.Short, false, 500),
      field('footer', 'Pie de página', TextInputStyle.Short, false, 200));
    return i.showModal(modal);
  },
  async modal(i) {
    const ch = i.guild.channels.cache.get(i.customId.slice(6));
    if (!ch) return fail(i, 'Canal no encontrado.');
    const v = (id) => i.fields.getTextInputValue(id)?.trim();
    const color = /^#?[0-9a-f]{6}$/i.test(v('color')) ? (v('color').startsWith('#') ? v('color') : `#${v('color')}`) : getSettings(i.guild.id).color;
    const e = new EmbedBuilder().setColor(color).setDescription(v('description'));
    if (v('title')) e.setTitle(v('title'));
    if (/^https?:\/\//.test(v('image'))) e.setImage(v('image'));
    if (v('footer')) e.setFooter({ text: v('footer') });
    await ch.send({ embeds: [e] });
    return ok(i, `Embed enviado a ${ch}.`, true);
  },
};

const say = {
  category: '✍️ Mensajes',
  data: new SlashCommandBuilder().setName('say').setDescription('El bot escribe un mensaje')
    .addStringOption((o) => o.setName('mensaje').setDescription('Texto (usa \\n para saltos de línea)').setRequired(true))
    .addChannelOption((o) => o.setName('canal').setDescription('Canal (por defecto este)').addChannelTypes(...TEXT))
    .setDefaultMemberPermissions(P.ManageMessages),
  async execute(i) {
    const ch = i.options.getChannel('canal') || i.channel;
    await ch.send({ content: i.options.getString('mensaje').replace(/\\n/g, '\n'), allowedMentions: { parse: ['users', 'roles'] } });
    return ok(i, 'Enviado.', true);
  },
};

const birthday = {
  category: '🎂 Cumpleaños',
  data: new SlashCommandBuilder().setName('birthday').setDescription('Cumpleaños')
    .addSubcommand((s) => s.setName('set').setDescription('Guarda tu cumpleaños')
      .addIntegerOption((o) => o.setName('dia').setDescription('Día').setRequired(true).setMinValue(1).setMaxValue(31))
      .addIntegerOption((o) => o.setName('mes').setDescription('Mes').setRequired(true).setMinValue(1).setMaxValue(12)))
    .addSubcommand((s) => s.setName('remove').setDescription('Borra tu cumpleaños'))
    .addSubcommand((s) => s.setName('list').setDescription('Próximos cumpleaños'))
    .addSubcommand((s) => s.setName('setup').setDescription('(Admin) Canal, rol y mensaje de cumpleaños')
      .addChannelOption((o) => o.setName('canal').setDescription('Canal de felicitaciones').setRequired(true).addChannelTypes(...TEXT))
      .addRoleOption((o) => o.setName('rol').setDescription('Rol que se da ese día'))
      .addStringOption((o) => o.setName('mensaje').setDescription('Variables: {user} {username} {server}'))),
  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'set') {
      const d = i.options.getInteger('dia'); const m = i.options.getInteger('mes');
      if (d > new Date(2024, m, 0).getDate()) return fail(i, 'Esa fecha no existe.');
      db.prepare('INSERT OR REPLACE INTO birthdays VALUES (?, ?, ?, ?)').run(i.guild.id, i.user.id, d, m);
      return ok(i, `Cumpleaños guardado: **${d} de ${MONTHS[m - 1]}** 🎂`, true);
    }
    if (sub === 'remove') {
      db.prepare('DELETE FROM birthdays WHERE guild_id = ? AND user_id = ?').run(i.guild.id, i.user.id);
      return ok(i, 'Cumpleaños borrado.', true);
    }
    if (sub === 'list') {
      const now = new Date(); const key = (r) => ((r.month - 1) * 31 + r.day - (now.getMonth() * 31 + now.getDate()) + 372) % 372;
      const rows = db.prepare('SELECT * FROM birthdays WHERE guild_id = ?').all(i.guild.id).sort((a, b) => key(a) - key(b)).slice(0, 15);
      return i.reply({ embeds: [embed(i.guildId).setTitle('🎂 Próximos cumpleaños')
        .setDescription(rows.map((r) => `**${r.day} de ${MONTHS[r.month - 1]}** · <@${r.user_id}>`).join('\n') || 'Nadie ha guardado su cumpleaños todavía.')] });
    }
    if (!i.memberPermissions.has(P.ManageGuild)) return fail(i, 'Necesitas el permiso **Gestionar servidor**.');
    const ch = i.options.getChannel('canal'); const role = i.options.getRole('rol'); const msg = i.options.getString('mensaje');
    updateSettings(i.guild.id, (s) => { s.birthdays.channel = ch.id; s.birthdays.role = role?.id || null; if (msg) s.birthdays.message = msg; });
    return ok(i, `Las felicitaciones irán a ${ch}${role ? ` y se dará ${role} ese día` : ''}.`);
  },
};

const info = [
  {
    data: new SlashCommandBuilder().setName('ping').setDescription('Latencia del bot'),
    execute: (i) => ok(i, `🏓 Pong: **${i.client.ws.ping} ms**`),
  },
  {
    data: new SlashCommandBuilder().setName('avatar').setDescription('Muestra el avatar de un usuario')
      .addUserOption((o) => o.setName('usuario').setDescription('Usuario')),
    execute(i) {
      const u = i.options.getUser('usuario') || i.user;
      const url = u.displayAvatarURL({ size: 1024 });
      return i.reply({ embeds: [embed(i.guildId).setTitle(`Avatar de ${u.username}`).setURL(url).setImage(url)] });
    },
  },
  {
    data: new SlashCommandBuilder().setName('userinfo').setDescription('Información de un usuario')
      .addUserOption((o) => o.setName('usuario').setDescription('Usuario')),
    async execute(i) {
      const u = await (i.options.getUser('usuario') || i.user).fetch();
      const m = await i.guild.members.fetch(u.id).catch(() => null);
      const roles = m ? m.roles.cache.filter((r) => r.id !== i.guild.id).sort((a, b) => b.position - a.position).map((r) => `${r}`) : [];
      const e = embed(i.guildId).setAuthor({ name: u.tag, iconURL: u.displayAvatarURL() }).setThumbnail(u.displayAvatarURL({ size: 256 }))
        .addFields(
          { name: 'ID', value: u.id, inline: true },
          { name: 'Cuenta creada', value: `<t:${unix(u.createdTimestamp)}:D>`, inline: true },
          { name: 'Se unió', value: m ? `<t:${unix(m.joinedTimestamp)}:D>` : '—', inline: true },
          { name: `Roles (${roles.length})`, value: roles.slice(0, 20).join(' ') || 'Ninguno' }
        );
      if (u.banner) e.setImage(u.bannerURL({ size: 1024 }));
      return i.reply({ embeds: [e] });
    },
  },
  {
    data: new SlashCommandBuilder().setName('serverinfo').setDescription('Información del servidor'),
    async execute(i) {
      const g = i.guild;
      const owner = await g.fetchOwner().catch(() => null);
      const chans = g.channels.cache;
      const e = embed(g.id).setTitle(g.name).setThumbnail(g.iconURL({ size: 256 })).addFields(
        { name: 'Propietario', value: owner ? `${owner}` : '—', inline: true },
        { name: 'Miembros', value: String(g.memberCount), inline: true },
        { name: 'Creado', value: `<t:${unix(g.createdTimestamp)}:D>`, inline: true },
        { name: 'Canales', value: `💬 ${chans.filter((c) => c.type === ChannelType.GuildText).size} · 🔊 ${chans.filter((c) => c.type === ChannelType.GuildVoice).size}`, inline: true },
        { name: 'Roles', value: String(g.roles.cache.size - 1), inline: true },
        { name: 'Mejoras', value: `Nivel ${g.premiumTier} · ${g.premiumSubscriptionCount || 0} boosts`, inline: true }
      );
      if (g.bannerURL()) e.setImage(g.bannerURL({ size: 1024 }));
      return i.reply({ embeds: [e] });
    },
  },
  {
    data: new SlashCommandBuilder().setName('help').setDescription('Lista de comandos'),
    execute(i) {
      const cats = new Map();
      for (const c of i.client.commands.values()) {
        if (!cats.has(c.category)) cats.set(c.category, []);
        cats.get(c.category).push(`\`/${c.data.name}\``);
      }
      const e = embed(i.guildId).setTitle(`📖 Comandos de ${i.client.user.username}`).setThumbnail(i.client.user.displayAvatarURL())
        .setDescription(`Comandos personalizados con prefijo \`${getSettings(i.guild.id).prefix}\` → \`/customcommand list\``)
        .addFields([...cats].map(([name, list]) => ({ name, value: list.join(' ') })));
      return i.reply({ embeds: [e], flags: MessageFlags.Ephemeral });
    },
  },
].map((c) => ({ category: 'ℹ️ Información', ...c }));

module.exports = [giveaway, poll, embedCmd, say, birthday, ...info];
