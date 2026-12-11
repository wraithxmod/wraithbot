// Bienvenidas, autoroles, automod, roles por reacción y configuración general.
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const { db, getSettings, updateSettings } = require('../db');
const { embed, ok, fail, parseEmoji } = require('../utils');
const { sendWelcome } = require('../modules/welcome');

const P = PermissionFlagsBits;
const VARS = 'Variables: {user} {username} {server} {membercount}';
const text = (c) => [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const onOff = (v) => (v ? '✅' : '❌');

const welcome = {
  category: '👋 Bienvenidas',
  data: new SlashCommandBuilder().setName('welcome').setDescription('Mensajes de bienvenida')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('setup').setDescription('Activa la bienvenida en un canal')
      .addChannelOption((o) => o.setName('canal').setDescription('Canal').setRequired(true).addChannelTypes(...text()))
      .addStringOption((o) => o.setName('mensaje').setDescription(VARS))
      .addBooleanOption((o) => o.setName('tarjeta').setDescription('Enviar tarjeta con imagen (por defecto sí)')))
    .addSubcommand((s) => s.setName('desactivar').setDescription('Desactiva la bienvenida'))
    .addSubcommand((s) => s.setName('test').setDescription('Envía una bienvenida de prueba contigo'))
    .addSubcommand((s) => s.setName('md').setDescription('Mensaje privado al entrar (vacío = desactivar)')
      .addStringOption((o) => o.setName('mensaje').setDescription(VARS))),
  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'setup') {
      const ch = i.options.getChannel('canal');
      const msg = i.options.getString('mensaje');
      const card = i.options.getBoolean('tarjeta');
      updateSettings(i.guild.id, (s) => {
        s.welcome.enabled = true; s.welcome.channel = ch.id;
        if (msg) s.welcome.message = msg;
        if (card !== null) s.welcome.card = card;
      });
      return ok(i, `Bienvenidas activadas en ${ch}. Prueba con \`/welcome test\`.`);
    }
    if (sub === 'desactivar') { updateSettings(i.guild.id, (s) => { s.welcome.enabled = false; }); return ok(i, 'Bienvenidas desactivadas.'); }
    if (sub === 'md') {
      const msg = i.options.getString('mensaje');
      updateSettings(i.guild.id, (s) => { s.welcome.dm = msg || null; });
      return ok(i, msg ? 'Mensaje privado de bienvenida guardado.' : 'Mensaje privado desactivado.');
    }
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const sent = await sendWelcome(i.member).catch(() => false);
    return sent ? ok(i, 'Bienvenida de prueba enviada.') : fail(i, 'Primero configura un canal con `/welcome setup`.');
  },
};

const goodbye = {
  category: '👋 Bienvenidas',
  data: new SlashCommandBuilder().setName('goodbye').setDescription('Mensajes de despedida')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('setup').setDescription('Activa la despedida en un canal')
      .addChannelOption((o) => o.setName('canal').setDescription('Canal').setRequired(true).addChannelTypes(...text()))
      .addStringOption((o) => o.setName('mensaje').setDescription(VARS)))
    .addSubcommand((s) => s.setName('desactivar').setDescription('Desactiva la despedida')),
  async execute(i) {
    if (i.options.getSubcommand() === 'desactivar') {
      updateSettings(i.guild.id, (s) => { s.goodbye.enabled = false; });
      return ok(i, 'Despedidas desactivadas.');
    }
    const ch = i.options.getChannel('canal'); const msg = i.options.getString('mensaje');
    updateSettings(i.guild.id, (s) => { s.goodbye.enabled = true; s.goodbye.channel = ch.id; if (msg) s.goodbye.message = msg; });
    return ok(i, `Despedidas activadas en ${ch}.`);
  },
};

const autorole = {
  category: '👋 Bienvenidas',
  data: new SlashCommandBuilder().setName('autorole').setDescription('Roles que se dan automáticamente al entrar')
    .setDefaultMemberPermissions(P.ManageRoles)
    .addSubcommand((s) => s.setName('add').setDescription('Añade un autorol').addRoleOption((o) => o.setName('rol').setDescription('Rol').setRequired(true)))
    .addSubcommand((s) => s.setName('remove').setDescription('Quita un autorol').addRoleOption((o) => o.setName('rol').setDescription('Rol').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Lista de autoroles')),
  async execute(i) {
    const sub = i.options.getSubcommand();
    const role = i.options.getRole('rol');
    if (sub === 'add') {
      if (role.position >= i.guild.members.me.roles.highest.position) return fail(i, 'Ese rol está por encima del mío.');
      updateSettings(i.guild.id, (s) => { if (!s.welcome.autoroles.includes(role.id)) s.welcome.autoroles.push(role.id); });
      return ok(i, `${role} se dará a los nuevos miembros.`);
    }
    if (sub === 'remove') {
      updateSettings(i.guild.id, (s) => { s.welcome.autoroles = s.welcome.autoroles.filter((r) => r !== role.id); });
      return ok(i, `${role} ya no es autorol.`);
    }
    const list = getSettings(i.guild.id).welcome.autoroles;
    return i.reply({ embeds: [embed(i.guildId).setTitle('🎭 Autoroles').setDescription(list.map((r) => `<@&${r}>`).join('\n') || 'Ninguno.')] });
  },
};

const FILTERS = [
  { name: 'Palabras prohibidas', value: 'badwords' }, { name: 'Invitaciones de Discord', value: 'invites' },
  { name: 'Enlaces', value: 'links' }, { name: 'Mayúsculas', value: 'caps' },
  { name: 'Spam (flood)', value: 'spam' }, { name: 'Menciones masivas', value: 'mentions' },
];

const automod = {
  category: '🤖 AutoMod',
  data: new SlashCommandBuilder().setName('automod').setDescription('Moderación automática')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('activar').setDescription('Activa o desactiva el AutoMod')
      .addBooleanOption((o) => o.setName('estado').setDescription('Activado').setRequired(true)))
    .addSubcommand((s) => s.setName('filtro').setDescription('Activa o desactiva un filtro')
      .addStringOption((o) => o.setName('tipo').setDescription('Filtro').setRequired(true).addChoices(...FILTERS))
      .addBooleanOption((o) => o.setName('estado').setDescription('Activado').setRequired(true)))
    .addSubcommand((s) => s.setName('palabra-add').setDescription('Añade palabras prohibidas (separadas por comas)')
      .addStringOption((o) => o.setName('palabras').setDescription('palabra1, palabra2').setRequired(true)))
    .addSubcommand((s) => s.setName('palabra-remove').setDescription('Quita una palabra prohibida')
      .addStringOption((o) => o.setName('palabra').setDescription('Palabra').setRequired(true)))
    .addSubcommand((s) => s.setName('accion').setDescription('Qué hacer al detectar algo')
      .addStringOption((o) => o.setName('accion').setDescription('Acción').setRequired(true).addChoices(
        { name: 'Solo borrar', value: 'delete' }, { name: 'Borrar + advertencia', value: 'warn' }, { name: 'Borrar + silencio 5 min', value: 'mute' })))
    .addSubcommand((s) => s.setName('menciones').setDescription('Máximo de menciones por mensaje')
      .addIntegerOption((o) => o.setName('max').setDescription('Número').setRequired(true).setMinValue(2).setMaxValue(50)))
    .addSubcommand((s) => s.setName('ignorar-canal').setDescription('Añade/quita un canal ignorado')
      .addChannelOption((o) => o.setName('canal').setDescription('Canal').setRequired(true)))
    .addSubcommand((s) => s.setName('ignorar-rol').setDescription('Añade/quita un rol ignorado')
      .addRoleOption((o) => o.setName('rol').setDescription('Rol').setRequired(true)))
    .addSubcommand((s) => s.setName('ver').setDescription('Muestra la configuración del AutoMod')),
  async execute(i) {
    const sub = i.options.getSubcommand();
    const g = i.guild.id;
    switch (sub) {
      case 'activar': {
        const v = i.options.getBoolean('estado');
        updateSettings(g, (s) => { s.automod.enabled = v; });
        return ok(i, `AutoMod **${v ? 'activado' : 'desactivado'}**.`);
      }
      case 'filtro': {
        const t = i.options.getString('tipo'); const v = i.options.getBoolean('estado');
        updateSettings(g, (s) => { s.automod.filters[t] = v; });
        return ok(i, `Filtro **${FILTERS.find((f) => f.value === t).name}**: ${onOff(v)}`);
      }
      case 'palabra-add': {
        const words = i.options.getString('palabras').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
        updateSettings(g, (s) => { s.automod.badwords = [...new Set([...s.automod.badwords, ...words])]; });
        return ok(i, `Añadidas **${words.length}** palabra(s).`, true);
      }
      case 'palabra-remove': {
        const w = i.options.getString('palabra').trim().toLowerCase();
        updateSettings(g, (s) => { s.automod.badwords = s.automod.badwords.filter((x) => x !== w); });
        return ok(i, 'Palabra eliminada.', true);
      }
      case 'accion': {
        const a = i.options.getString('accion');
        updateSettings(g, (s) => { s.automod.action = a; });
        return ok(i, 'Acción guardada.');
      }
      case 'menciones': {
        const n = i.options.getInteger('max');
        updateSettings(g, (s) => { s.automod.maxMentions = n; s.automod.filters.mentions = true; });
        return ok(i, `Máximo **${n}** menciones por mensaje.`);
      }
      case 'ignorar-canal': case 'ignorar-rol': {
        const isCh = sub === 'ignorar-canal';
        const id = isCh ? i.options.getChannel('canal').id : i.options.getRole('rol').id;
        let added;
        updateSettings(g, (s) => {
          const list = isCh ? s.automod.ignoredChannels : s.automod.ignoredRoles;
          const idx = list.indexOf(id);
          added = idx === -1; if (added) list.push(id); else list.splice(idx, 1);
        });
        return ok(i, `${isCh ? `<#${id}>` : `<@&${id}>`} ${added ? 'ahora se ignora' : 'ya no se ignora'}.`);
      }
      case 'ver': {
        const a = getSettings(g).automod;
        const e = embed(g).setTitle('🤖 AutoMod').setDescription(`Estado: ${onOff(a.enabled)}  ·  Acción: **${a.action}**`)
          .addFields(
            { name: 'Filtros', value: FILTERS.map((f) => `${onOff(a.filters[f.value])} ${f.name}`).join('\n') },
            { name: 'Palabras prohibidas', value: a.badwords.length ? `||${a.badwords.join(', ').slice(0, 1000)}||` : 'Ninguna' },
            { name: 'Ignorados', value: [...a.ignoredChannels.map((c) => `<#${c}>`), ...a.ignoredRoles.map((r) => `<@&${r}>`)].join(' ') || 'Nada' }
          );
        return i.reply({ embeds: [e], flags: MessageFlags.Ephemeral });
      }
    }
  },
};

const reactionrole = {
  category: '🎭 Roles',
  data: new SlashCommandBuilder().setName('reactionrole').setDescription('Roles por reacción')
    .setDefaultMemberPermissions(P.ManageRoles)
    .addSubcommand((s) => s.setName('add').setDescription('Vincula un emoji de un mensaje a un rol')
      .addStringOption((o) => o.setName('mensaje_id').setDescription('ID del mensaje').setRequired(true))
      .addStringOption((o) => o.setName('emoji').setDescription('Emoji').setRequired(true))
      .addRoleOption((o) => o.setName('rol').setDescription('Rol').setRequired(true))
      .addChannelOption((o) => o.setName('canal').setDescription('Canal del mensaje (por defecto este)').addChannelTypes(...text())))
    .addSubcommand((s) => s.setName('remove').setDescription('Quita un rol por reacción')
      .addStringOption((o) => o.setName('mensaje_id').setDescription('ID del mensaje').setRequired(true))
      .addStringOption((o) => o.setName('emoji').setDescription('Emoji').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Lista de roles por reacción')),
  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'list') {
      const rows = db.prepare('SELECT * FROM reaction_roles WHERE guild_id = ?').all(i.guild.id);
      const lines = rows.map((r) => `[Mensaje](https://discord.com/channels/${i.guild.id}/${r.channel_id}/${r.message_id}) · ${/^\d+$/.test(r.emoji) ? `<:e:${r.emoji}>` : r.emoji} → <@&${r.role_id}>`);
      return i.reply({ embeds: [embed(i.guildId).setTitle('🎭 Roles por reacción').setDescription(lines.join('\n') || 'Ninguno.')] });
    }
    const msgId = i.options.getString('mensaje_id').trim();
    const emoji = parseEmoji(i.options.getString('emoji'));
    if (sub === 'remove') {
      const r = db.prepare('DELETE FROM reaction_roles WHERE message_id = ? AND emoji = ?').run(msgId, emoji.key);
      return r.changes ? ok(i, 'Rol por reacción eliminado.') : fail(i, 'No existe ese rol por reacción.');
    }
    const ch = i.options.getChannel('canal') || i.channel;
    const role = i.options.getRole('rol');
    if (role.position >= i.guild.members.me.roles.highest.position) return fail(i, 'Ese rol está por encima del mío.');
    const msg = await ch.messages.fetch(msgId).catch(() => null);
    if (!msg) return fail(i, `No encuentro ese mensaje en ${ch}.`);
    try { await msg.react(emoji.react); } catch { return fail(i, 'No puedo usar ese emoji (¿es de otro servidor?).'); }
    db.prepare('INSERT OR REPLACE INTO reaction_roles VALUES (?, ?, ?, ?, ?)').run(i.guild.id, ch.id, msgId, emoji.key, role.id);
    return ok(i, `Reaccionar con ${emoji.react} dará ${role}.`);
  },
};

const config = {
  category: '⚙️ Configuración',
  data: new SlashCommandBuilder().setName('config').setDescription('Configuración general del bot')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('ver').setDescription('Resumen de la configuración'))
    .addSubcommand((s) => s.setName('prefijo').setDescription('Prefijo de los comandos personalizados')
      .addStringOption((o) => o.setName('prefijo').setDescription('Ej.: !').setRequired(true).setMaxLength(5)))
    .addSubcommand((s) => s.setName('logs').setDescription('Canal de registros de moderación (vacío = desactivar)')
      .addChannelOption((o) => o.setName('canal').setDescription('Canal').addChannelTypes(...text())))
    .addSubcommand((s) => s.setName('color').setDescription('Color de los embeds y tarjetas')
      .addStringOption((o) => o.setName('hex').setDescription('Ej.: #7C3AED').setRequired(true))),
  async execute(i) {
    const sub = i.options.getSubcommand();
    const g = i.guild.id;
    if (sub === 'prefijo') {
      const p = i.options.getString('prefijo');
      updateSettings(g, (s) => { s.prefix = p; });
      return ok(i, `Prefijo cambiado a \`${p}\`.`);
    }
    if (sub === 'logs') {
      const ch = i.options.getChannel('canal');
      updateSettings(g, (s) => { s.modlog = ch?.id || null; });
      return ok(i, ch ? `Los registros irán a ${ch}.` : 'Registros desactivados.');
    }
    if (sub === 'color') {
      const hex = i.options.getString('hex').trim();
      if (!/^#?[0-9a-f]{6}$/i.test(hex)) return fail(i, 'Color no válido. Usa formato `#RRGGBB`.');
      updateSettings(g, (s) => { s.color = hex.startsWith('#') ? hex : `#${hex}`; });
      return ok(i, 'Color actualizado.');
    }
    const s = getSettings(g);
    const ch = (id) => (id ? `<#${id}>` : '—');
    const e = embed(g).setTitle(`⚙️ Configuración de ${i.guild.name}`).addFields(
      { name: 'General', value: `Prefijo: \`${s.prefix}\`\nLogs: ${ch(s.modlog)}\nColor: \`${s.color}\``, inline: true },
      { name: 'Niveles', value: `${onOff(s.levels.enabled)} · anuncios ${onOff(s.levels.announce)}\nCanal: ${s.levels.channel ? ch(s.levels.channel) : 'el mismo'}`, inline: true },
      { name: 'Bienvenidas', value: `${onOff(s.welcome.enabled)} ${ch(s.welcome.channel)}\nDespedidas: ${onOff(s.goodbye.enabled)} ${ch(s.goodbye.channel)}`, inline: true },
      { name: 'AutoMod', value: `${onOff(s.automod.enabled)} · acción ${s.automod.action}`, inline: true },
      { name: 'Cumpleaños', value: ch(s.birthdays.channel), inline: true }
    );
    return i.reply({ embeds: [e] });
  },
};

module.exports = [welcome, goodbye, autorole, automod, reactionrole, config];
