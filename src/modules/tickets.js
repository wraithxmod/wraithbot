// Sistema de tickets: paneles con botones o menú, varios tipos, formularios,
// reclamar, cerrar con transcripción y registro.
const {
  ChannelType, PermissionFlagsBits: P, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder, EmbedBuilder, MessageFlags,
} = require('discord.js');
const { db, getSettings } = require('../db');
const { embed, fail, fill, memberVars, unix } = require('../utils');

const getType = (guildId, id) => db.prepare('SELECT * FROM ticket_types WHERE guild_id = ? AND id = ?').get(guildId, id);
const listTypes = (guildId) => db.prepare('SELECT * FROM ticket_types WHERE guild_id = ? ORDER BY id').all(guildId);
const ticketByChannel = (channelId) => db.prepare("SELECT * FROM tickets WHERE channel_id = ? AND status = 'open'").get(channelId);
const roles = (type) => (type ? JSON.parse(type.support_roles || '[]') : []);
const questions = (type) => (type?.questions ? type.questions.split('|').map((q) => q.trim()).filter(Boolean).slice(0, 5) : []);

function isStaff(member, type) {
  return member.permissions.has(P.ManageChannels) || roles(type).some((r) => member.roles.cache.has(r));
}

function slug(text) {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'ticket';
}

// ---------- Panel ----------
function panelComponents(types, style) {
  if (style === 'menu') {
    return [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId('ticket_select').setPlaceholder('Elige el tipo de ticket…').addOptions(
        types.slice(0, 25).map((t) => ({
          label: t.name.slice(0, 100), value: String(t.id),
          description: (t.description || 'Abrir un ticket').slice(0, 100), ...(t.emoji ? { emoji: t.emoji } : {}),
        }))
      )
    )];
  }
  const rows = [];
  types.slice(0, 25).forEach((t, n) => {
    if (n % 5 === 0) rows.push(new ActionRowBuilder());
    const b = new ButtonBuilder().setCustomId(`ticket_open:${t.id}`).setLabel(t.name.slice(0, 80)).setStyle(ButtonStyle.Primary);
    if (t.emoji) b.setEmoji(t.emoji);
    rows[rows.length - 1].addComponents(b);
  });
  return rows;
}

function controls(claimed = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket_close').setLabel('Cerrar').setEmoji('🔒').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('ticket_claim').setLabel(claimed ? 'Reclamado' : 'Reclamar').setEmoji('🙋').setStyle(ButtonStyle.Secondary).setDisabled(claimed)
  );
}

// ---------- Abrir ----------
async function startOpen(i, type) {
  if (!type) return fail(i, 'Ese tipo de ticket ya no existe.');
  const qs = questions(type);
  if (qs.length) {
    const modal = new ModalBuilder().setCustomId(`ticket_form:${type.id}`).setTitle(`${type.name}`.slice(0, 45));
    qs.forEach((q, n) => modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId(`q${n}`).setLabel(q.slice(0, 45)).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000)
    )));
    return i.showModal(modal);
  }
  return openTicket(i, type, []);
}

async function openTicket(i, type, answers) {
  const { guild, user } = i;
  const cfg = getSettings(guild.id).tickets;
  const open = db.prepare("SELECT channel_id FROM tickets WHERE guild_id = ? AND user_id = ? AND status = 'open'").all(guild.id, user.id)
    .filter((t) => guild.channels.cache.has(t.channel_id));
  if (open.length >= cfg.maxOpen) {
    return fail(i, `Ya tienes ${open.length === 1 ? 'un ticket abierto' : `${open.length} tickets abiertos`}: ${open.map((t) => `<#${t.channel_id}>`).join(', ')}`);
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  const number = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM tickets WHERE guild_id = ?').get(guild.id).n;
  const support = roles(type).filter((r) => guild.roles.cache.has(r));
  const parent = type.category_id && guild.channels.cache.get(type.category_id)?.type === ChannelType.GuildCategory ? type.category_id : null;

  let channel;
  try {
    channel = await guild.channels.create({
      name: `${slug(type.name)}-${String(number).padStart(4, '0')}`,
      type: ChannelType.GuildText,
      parent,
      topic: `Ticket #${number} · ${type.name} · abierto por ${user.tag} (${user.id})`,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [P.ViewChannel] },
        { id: user.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks] },
        { id: i.client.user.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks, P.ManageChannels, P.ManageMessages] },
        ...support.map((r) => ({ id: r, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks, P.ManageMessages] })),
      ],
    });
  } catch (e) {
    console.error('[Tickets]', e.message);
    return fail(i, 'No he podido crear el canal. Necesito el permiso **Gestionar canales** (y acceso a la categoría).');
  }

  db.prepare('INSERT INTO tickets (guild_id, channel_id, user_id, type_id, number, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(guild.id, channel.id, user.id, type.id, number, 'open', Date.now());

  const e = embed(guild.id)
    .setTitle(`${type.emoji ? `${type.emoji} ` : ''}${type.name} · Ticket #${number}`)
    .setDescription(fill(type.message || 'Gracias por abrir un ticket, {user}. El equipo te atenderá lo antes posible.\nExplica tu caso con todo el detalle que puedas.', memberVars(i.member)))
    .setThumbnail(user.displayAvatarURL())
    .setFooter({ text: 'Pulsa 🔒 Cerrar cuando esté resuelto' })
    .setTimestamp();
  questions(type).forEach((q, n) => answers[n] && e.addFields({ name: q.slice(0, 256), value: answers[n].slice(0, 1024) }));

  await channel.send({
    content: `${user} ${support.map((r) => `<@&${r}>`).join(' ')}`,
    embeds: [e], components: [controls()],
    allowedMentions: { users: [user.id], roles: support },
  });

  await log(guild, embed(guild.id).setTitle('🎫 Ticket abierto').addFields(
    { name: 'Ticket', value: `${channel} (#${number})`, inline: true },
    { name: 'Tipo', value: type.name, inline: true },
    { name: 'Usuario', value: `${user} (\`${user.id}\`)`, inline: true }
  ));
  return i.editReply({ embeds: [embed(guild.id).setDescription(`✅ Ticket creado: ${channel}`)] });
}

// ---------- Cerrar ----------
async function transcript(channel) {
  let all = [];
  let before;
  for (let n = 0; n < 10; n++) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    if (!batch.size) break;
    all = all.concat([...batch.values()]);
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  all.reverse();
  const fmt = (ms) => new Date(ms).toLocaleString('es-ES', { timeZone: process.env.TZ || 'Europe/Madrid' });
  const lines = all.map((m) => {
    const parts = [m.content];
    for (const em of m.embeds) parts.push(`[embed] ${em.title || ''} ${em.description || ''}`.trim());
    for (const a of m.attachments.values()) parts.push(`[adjunto] ${a.url}`);
    return `[${fmt(m.createdTimestamp)}] ${m.author.tag}: ${parts.filter(Boolean).join(' | ')}`;
  });
  return Buffer.from(`Transcripción de #${channel.name}\nServidor: ${channel.guild.name}\nMensajes: ${all.length}\n${'-'.repeat(50)}\n${lines.join('\n')}\n`, 'utf8');
}

async function closeTicket(i, reason) {
  const t = ticketByChannel(i.channel.id);
  if (!t) return fail(i, 'Este canal no es un ticket abierto.');
  const type = getType(i.guild.id, t.type_id);
  if (t.user_id !== i.user.id && !isStaff(i.member, type)) return fail(i, 'Solo quien abrió el ticket o el equipo de soporte pueden cerrarlo.');

  if (!i.deferred && !i.replied) await i.deferReply();
  db.prepare("UPDATE tickets SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?").run(Date.now(), i.user.id, t.id);

  const buf = await transcript(i.channel).catch(() => null);
  const file = () => (buf ? [new AttachmentBuilder(buf, { name: `ticket-${t.number}.txt` })] : []);
  const info = embed(i.guild.id).setTitle(`🔒 Ticket #${t.number} cerrado`).addFields(
    { name: 'Tipo', value: type?.name || '—', inline: true },
    { name: 'Abierto por', value: `<@${t.user_id}>`, inline: true },
    { name: 'Cerrado por', value: `${i.user}`, inline: true },
    { name: 'Reclamado por', value: t.claimed_by ? `<@${t.claimed_by}>` : '—', inline: true },
    { name: 'Abierto', value: `<t:${unix(t.created_at)}:f>`, inline: true },
    { name: 'Razón', value: reason || 'Sin razón' }
  );
  await log(i.guild, info, file());
  const owner = await i.client.users.fetch(t.user_id).catch(() => null);
  await owner?.send({ content: `Tu ticket en **${i.guild.name}** se ha cerrado. Aquí tienes la conversación:`, embeds: [info], files: file() }).catch(() => {});

  await i.editReply({ embeds: [embed(i.guild.id).setDescription(`🔒 Ticket cerrado por ${i.user}. Este canal se borrará en 5 segundos…`)], components: [] });
  setTimeout(() => i.channel.delete('Ticket cerrado').catch(() => {}), 5000);
}

async function log(guild, e, files = []) {
  const { tickets, modlog } = getSettings(guild.id);
  const ch = guild.channels.cache.get(tickets.logChannel || modlog);
  if (ch) await ch.send({ embeds: [e.setTimestamp()], files }).catch(() => {});
}

// ---------- Interacciones ----------
async function handleButton(i) {
  const id = i.customId;
  if (id.startsWith('ticket_open:')) return startOpen(i, getType(i.guild.id, Number(id.split(':')[1])));

  if (id === 'ticket_close') {
    if (!ticketByChannel(i.channel.id)) return fail(i, 'Este canal no es un ticket abierto.');
    return i.reply({
      embeds: [embed(i.guild.id).setDescription('¿Seguro que quieres cerrar el ticket?')],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ticket_close_confirm').setLabel('Sí, cerrar').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ticket_close_cancel').setLabel('Cancelar').setStyle(ButtonStyle.Secondary)
      )],
    });
  }
  if (id === 'ticket_close_cancel') return i.update({ embeds: [embed(i.guild.id).setDescription('Cierre cancelado.')], components: [] });
  if (id === 'ticket_close_confirm') { await i.update({ components: [] }); return closeTicket(i, null); }

  if (id === 'ticket_claim') return claim(i);
}

async function claim(i) {
  const t = ticketByChannel(i.channel.id);
  if (!t) return fail(i, 'Este canal no es un ticket abierto.');
  if (!isStaff(i.member, getType(i.guild.id, t.type_id))) return fail(i, 'Solo el equipo de soporte puede reclamar tickets.');
  if (t.claimed_by) return fail(i, `Este ticket ya lo lleva <@${t.claimed_by}>.`);
  db.prepare('UPDATE tickets SET claimed_by = ? WHERE id = ?').run(i.user.id, t.id);
  if (i.isButton()) await i.message.edit({ components: [controls(true)] }).catch(() => {});
  return i.reply({ embeds: [embed(i.guild.id).setDescription(`🙋 ${i.user} se encarga de este ticket.`)] });
}

async function handleSelect(i) {
  return startOpen(i, getType(i.guild.id, Number(i.values[0])));
}

async function handleModal(i) {
  const type = getType(i.guild.id, Number(i.customId.split(':')[1]));
  if (!type) return fail(i, 'Ese tipo de ticket ya no existe.');
  const answers = questions(type).map((_, n) => i.fields.getTextInputValue(`q${n}`));
  return openTicket(i, type, answers);
}

module.exports = {
  getType, listTypes, ticketByChannel, isStaff, panelComponents, closeTicket, claim, handleButton, handleSelect, handleModal,
};
