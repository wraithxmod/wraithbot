const { SlashCommandBuilder, PermissionFlagsBits: P, ChannelType, AttachmentBuilder, MessageFlags } = require('discord.js');
const { db, getSettings, updateSettings } = require('../db');
const { embed, ok, fail } = require('../utils');
const tickets = require('../modules/tickets');

const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

async function fetchImage(att) {
  if (!att) return null;
  if (!att.contentType?.startsWith('image/')) throw new Error('El archivo tiene que ser una imagen (png, jpg, gif o webp).');
  const ext = (att.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const buf = Buffer.from(await (await fetch(att.url)).arrayBuffer());
  return { buf, name: `imagen.${ext}` };
}

const ticketConfig = {
  category: '🎫 Tickets',
  data: new SlashCommandBuilder().setName('ticket-config').setDescription('Configura el sistema de tickets')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('tipo-crear').setDescription('Crea un tipo de ticket (Soporte, Reportes, Partners…)')
      .addStringOption((o) => o.setName('nombre').setDescription('Ej.: Soporte').setRequired(true).setMaxLength(40))
      .addRoleOption((o) => o.setName('rol_soporte').setDescription('Rol que atiende estos tickets').setRequired(true))
      .addChannelOption((o) => o.setName('categoria').setDescription('Categoría donde se crean los canales').addChannelTypes(ChannelType.GuildCategory))
      .addStringOption((o) => o.setName('emoji').setDescription('Ej.: 🛠️'))
      .addStringOption((o) => o.setName('descripcion').setDescription('Texto corto que se ve en el menú').setMaxLength(100))
      .addStringOption((o) => o.setName('mensaje').setDescription('Mensaje de bienvenida del ticket. Variables: {user} {username} {server}').setMaxLength(1500))
      .addStringOption((o) => o.setName('preguntas').setDescription('Formulario al abrir, separadas por | (máx. 5). Ej.: ¿Tu usuario? | ¿Qué ha pasado?').setMaxLength(500))
      .addRoleOption((o) => o.setName('rol_soporte_2').setDescription('Otro rol de soporte (opcional)')))
    .addSubcommand((s) => s.setName('tipo-editar').setDescription('Cambia la categoría, roles, mensaje o preguntas de un tipo')
      .addIntegerOption((o) => o.setName('id').setDescription('ID (mira /ticket-config tipos)').setRequired(true))
      .addChannelOption((o) => o.setName('categoria').setDescription('Nueva categoría donde se crean los tickets').addChannelTypes(ChannelType.GuildCategory))
      .addBooleanOption((o) => o.setName('sin_categoria').setDescription('Crear los tickets fuera de cualquier categoría'))
      .addStringOption((o) => o.setName('nombre').setDescription('Nuevo nombre').setMaxLength(40))
      .addRoleOption((o) => o.setName('rol_soporte').setDescription('Nuevo rol de soporte (sustituye a los anteriores)'))
      .addRoleOption((o) => o.setName('rol_soporte_2').setDescription('Segundo rol de soporte'))
      .addStringOption((o) => o.setName('emoji').setDescription('Nuevo emoji'))
      .addStringOption((o) => o.setName('descripcion').setDescription('Nueva descripción').setMaxLength(100))
      .addStringOption((o) => o.setName('mensaje').setDescription('Nuevo mensaje de bienvenida').setMaxLength(1500))
      .addStringOption((o) => o.setName('preguntas').setDescription('Nuevas preguntas separadas por | ("ninguna" para quitarlas)').setMaxLength(500)))
    .addSubcommand((s) => s.setName('tipo-borrar').setDescription('Borra un tipo de ticket')
      .addIntegerOption((o) => o.setName('id').setDescription('ID (mira /ticket-config tipos)').setRequired(true)))
    .addSubcommand((s) => s.setName('tipos').setDescription('Lista de tipos de ticket'))
    .addSubcommand((s) => s.setName('panel').setDescription('Publica el panel para abrir tickets')
      .addChannelOption((o) => o.setName('canal').setDescription('Canal').setRequired(true).addChannelTypes(...TEXT))
      .addStringOption((o) => o.setName('titulo').setDescription('Título del panel').setMaxLength(256))
      .addStringOption((o) => o.setName('descripcion').setDescription('Texto del panel (usa \\n para saltos de línea)').setMaxLength(2000))
      .addAttachmentOption((o) => o.setName('imagen').setDescription('Imagen grande del panel'))
      .addStringOption((o) => o.setName('estilo').setDescription('Botones o menú desplegable')
        .addChoices({ name: 'Botones', value: 'botones' }, { name: 'Menú desplegable', value: 'menu' }))
      .addStringOption((o) => o.setName('tipos').setDescription('IDs de los tipos a mostrar, separados por comas (vacío = todos)')))
    .addSubcommand((s) => s.setName('logs').setDescription('Canal donde se guardan las transcripciones')
      .addChannelOption((o) => o.setName('canal').setDescription('Vacío = usar el canal de registros general').addChannelTypes(...TEXT)))
    .addSubcommand((s) => s.setName('max').setDescription('Tickets abiertos a la vez por usuario')
      .addIntegerOption((o) => o.setName('numero').setDescription('1-10').setRequired(true).setMinValue(1).setMaxValue(10))),
  async execute(i) {
    const sub = i.options.getSubcommand();
    const g = i.guild.id;
    switch (sub) {
      case 'tipo-crear': {
        const rolesIds = [i.options.getRole('rol_soporte'), i.options.getRole('rol_soporte_2')].filter(Boolean).map((r) => r.id);
        const cat = i.options.getChannel('categoria');
        const qs = (i.options.getString('preguntas') || '').split('|').map((q) => q.trim()).filter(Boolean);
        if (qs.length > 5) return fail(i, 'Máximo 5 preguntas.');
        if (qs.some((q) => q.length > 45)) return fail(i, 'Cada pregunta puede tener como máximo 45 caracteres (límite de Discord).');
        const info = db.prepare(`INSERT INTO ticket_types (guild_id, name, emoji, description, category_id, support_roles, message, questions)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(g, i.options.getString('nombre'), i.options.getString('emoji'), i.options.getString('descripcion'),
          cat?.id || null, JSON.stringify(rolesIds), i.options.getString('mensaje')?.replace(/\\n/g, '\n') || null, qs.join(' | ') || null);
        return ok(i, `Tipo **${i.options.getString('nombre')}** creado (ID **${info.lastInsertRowid}**). Publica el panel con \`/ticket-config panel\`.`);
      }
      case 'tipo-editar': {
        const t = tickets.getType(g, i.options.getInteger('id'));
        if (!t) return fail(i, 'No existe ese ID. Mira `/ticket-config tipos`.');
        const cat = i.options.getChannel('categoria');
        const r1 = i.options.getRole('rol_soporte'); const r2 = i.options.getRole('rol_soporte_2');
        const q = i.options.getString('preguntas');
        let questions = t.questions;
        if (q !== null) {
          const qs = q.trim().toLowerCase() === 'ninguna' ? [] : q.split('|').map((x) => x.trim()).filter(Boolean);
          if (qs.length > 5 || qs.some((x) => x.length > 45)) return fail(i, 'Máximo 5 preguntas de 45 caracteres cada una.');
          questions = qs.join(' | ') || null;
        }
        const roles = r1 || r2 ? JSON.stringify([r1, r2].filter(Boolean).map((r) => r.id)) : t.support_roles;
        const category = i.options.getBoolean('sin_categoria') ? null : (cat?.id ?? t.category_id);
        db.prepare(`UPDATE ticket_types SET name = ?, emoji = ?, description = ?, category_id = ?, support_roles = ?, message = ?, questions = ? WHERE id = ?`)
          .run(i.options.getString('nombre') ?? t.name, i.options.getString('emoji') ?? t.emoji, i.options.getString('descripcion') ?? t.description,
            category, roles, i.options.getString('mensaje')?.replace(/\\n/g, '\n') ?? t.message, questions, t.id);
        return ok(i, `Tipo **#${t.id}** actualizado. Los tickets nuevos se crearán en ${category ? `<#${category}>` : 'ninguna categoría'}.${
          i.options.getString('nombre') || i.options.getString('emoji') ? ' Vuelve a publicar el panel para ver el nuevo nombre o emoji.' : ''}`);
      }
      case 'tipo-borrar': {
        const r = db.prepare('DELETE FROM ticket_types WHERE guild_id = ? AND id = ?').run(g, i.options.getInteger('id'));
        return r.changes ? ok(i, 'Tipo borrado. Vuelve a publicar el panel para que desaparezca el botón.') : fail(i, 'No existe ese ID.');
      }
      case 'tipos': {
        const types = tickets.listTypes(g);
        const e = embed(g).setTitle('🎫 Tipos de ticket').setDescription(types.length ? null : 'Todavía no hay tipos. Crea uno con `/ticket-config tipo-crear`.');
        for (const t of types.slice(0, 25)) {
          e.addFields({ name: `#${t.id} · ${t.emoji || ''} ${t.name}`, value: [
            `Soporte: ${JSON.parse(t.support_roles).map((r) => `<@&${r}>`).join(' ') || '—'}`,
            `Categoría: ${t.category_id ? `<#${t.category_id}>` : '—'}`,
            t.questions ? `Preguntas: ${t.questions}` : null,
          ].filter(Boolean).join('\n') });
        }
        const s = getSettings(g).tickets;
        e.setFooter({ text: `Máx. ${s.maxOpen} abierto(s) por usuario` });
        return i.reply({ embeds: [e] });
      }
      case 'panel': {
        let types = tickets.listTypes(g);
        const only = i.options.getString('tipos');
        if (only) { const ids = only.split(',').map((x) => Number(x.trim())); types = types.filter((t) => ids.includes(t.id)); }
        if (!types.length) return fail(i, 'No hay tipos de ticket. Crea uno primero con `/ticket-config tipo-crear`.');
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        let img;
        try { img = await fetchImage(i.options.getAttachment('imagen')); } catch (e) { return fail(i, e.message); }
        const ch = i.options.getChannel('canal');
        const e = embed(g).setTitle(i.options.getString('titulo') || '🎫 Centro de soporte')
          .setDescription((i.options.getString('descripcion') || '¿Necesitas ayuda? Elige una opción para abrir un ticket privado con el equipo.')
            .replace(/\\n/g, '\n'));
        if (img) e.setImage(`attachment://${img.name}`);
        await ch.send({
          embeds: [e], components: tickets.panelComponents(types, i.options.getString('estilo') || (types.length > 5 ? 'menu' : 'botones')),
          files: img ? [new AttachmentBuilder(img.buf, { name: img.name })] : [],
        });
        return ok(i, `Panel publicado en ${ch}.`);
      }
      case 'logs': {
        const ch = i.options.getChannel('canal');
        updateSettings(g, (s) => { s.tickets.logChannel = ch?.id || null; });
        return ok(i, ch ? `Las transcripciones irán a ${ch}.` : 'Se usará el canal de registros general.');
      }
      case 'max': {
        const n = i.options.getInteger('numero');
        updateSettings(g, (s) => { s.tickets.maxOpen = n; });
        return ok(i, `Cada usuario podrá tener **${n}** ticket(s) abierto(s).`);
      }
    }
  },
};

const ticket = {
  category: '🎫 Tickets',
  data: new SlashCommandBuilder().setName('ticket').setDescription('Acciones dentro de un ticket')
    .addSubcommand((s) => s.setName('cerrar').setDescription('Cierra este ticket')
      .addStringOption((o) => o.setName('razon').setDescription('Motivo del cierre')))
    .addSubcommand((s) => s.setName('reclamar').setDescription('Te encargas de este ticket'))
    .addSubcommand((s) => s.setName('agregar').setDescription('Añade a alguien al ticket')
      .addUserOption((o) => o.setName('usuario').setDescription('Usuario').setRequired(true)))
    .addSubcommand((s) => s.setName('quitar').setDescription('Quita a alguien del ticket')
      .addUserOption((o) => o.setName('usuario').setDescription('Usuario').setRequired(true)))
    .addSubcommand((s) => s.setName('renombrar').setDescription('Cambia el nombre del canal del ticket')
      .addStringOption((o) => o.setName('nombre').setDescription('Nuevo nombre').setRequired(true).setMaxLength(90))),
  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'cerrar') return tickets.closeTicket(i, i.options.getString('razon'));
    if (sub === 'reclamar') return tickets.claim(i);
    const t = tickets.ticketByChannel(i.channel.id);
    if (!t) return fail(i, 'Usa este comando dentro de un ticket abierto.');
    if (!tickets.isStaff(i.member, tickets.getType(i.guild.id, t.type_id))) return fail(i, 'Solo el equipo de soporte puede hacer esto.');
    if (sub === 'renombrar') {
      await i.channel.setName(i.options.getString('nombre'));
      return ok(i, 'Nombre cambiado.');
    }
    const user = i.options.getUser('usuario');
    if (sub === 'agregar') {
      await i.channel.permissionOverwrites.edit(user.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true });
      return ok(i, `${user} ahora puede ver este ticket.`);
    }
    if (user.id === t.user_id) return fail(i, 'No puedes quitar a quien abrió el ticket.');
    await i.channel.permissionOverwrites.delete(user.id).catch(() => {});
    return ok(i, `${user} ya no ve este ticket.`);
  },
};

module.exports = [ticketConfig, ticket];
module.exports.fetchImage = fetchImage;
