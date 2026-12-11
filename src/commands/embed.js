// Creador de embeds para moderadores, con fotos subidas desde el móvil o el PC.
const {
  SlashCommandBuilder, PermissionFlagsBits: P, ChannelType, ModalBuilder, TextInputBuilder, TextInputStyle,
  ActionRowBuilder, EmbedBuilder, AttachmentBuilder, MessageFlags,
} = require('discord.js');
const { getSettings } = require('../db');
const { ok, fail } = require('../utils');

const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const pending = new Map(); // userId -> datos del embed en preparación

function imageInfo(att, base) {
  if (!att) return null;
  if (!att.contentType?.startsWith('image/')) throw new Error('Los archivos tienen que ser imágenes (png, jpg, gif o webp).');
  const ext = (att.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  return { url: att.url, name: `${base}.${ext}` };
}

function modal(values = {}) {
  const field = (id, label, style, max, value, placeholder) => {
    const input = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(id === 'description').setMaxLength(max);
    if (value) input.setValue(String(value).slice(0, max));
    if (placeholder) input.setPlaceholder(placeholder);
    return new ActionRowBuilder().addComponents(input);
  };
  return new ModalBuilder().setCustomId('embed_modal').setTitle(values.editing ? 'Editar embed' : 'Crear embed').addComponents(
    field('title', 'Título', TextInputStyle.Short, 256, values.title),
    field('description', 'Descripción', TextInputStyle.Paragraph, 4000, values.description),
    field('color', 'Color (#RRGGBB)', TextInputStyle.Short, 7, values.color, '#7C3AED'),
    field('author', 'Autor (texto pequeño arriba)', TextInputStyle.Short, 256, values.author),
    field('footer', 'Pie de página', TextInputStyle.Short, 2048, values.footer)
  );
}

const imageOpts = (s) => s
  .addAttachmentOption((o) => o.setName('imagen').setDescription('Foto grande del embed'))
  .addAttachmentOption((o) => o.setName('miniatura').setDescription('Foto pequeña arriba a la derecha'))
  .addStringOption((o) => o.setName('imagen_url').setDescription('O un enlace a una imagen'));

module.exports = {
  category: '✍️ Mensajes',
  data: new SlashCommandBuilder().setName('embed').setDescription('Crea o edita mensajes embed con fotos')
    .setDefaultMemberPermissions(P.ManageMessages)
    .addSubcommand((s) => imageOpts(s.setName('crear').setDescription('Crea un embed nuevo')
      .addChannelOption((o) => o.setName('canal').setDescription('Canal (por defecto este)').addChannelTypes(...TEXT))
      .addRoleOption((o) => o.setName('mencion').setDescription('Rol al que avisar junto al embed'))))
    .addSubcommand((s) => imageOpts(s.setName('editar').setDescription('Edita un embed enviado por el bot')
      .addStringOption((o) => o.setName('mensaje_id').setDescription('ID del mensaje').setRequired(true))
      .addChannelOption((o) => o.setName('canal').setDescription('Canal del mensaje (por defecto este)').addChannelTypes(...TEXT))
      .addBooleanOption((o) => o.setName('quitar_imagenes').setDescription('Quitar la imagen y la miniatura actuales')))),

  async execute(i) {
    const sub = i.options.getSubcommand();
    const ch = i.options.getChannel('canal') || i.channel;
    let image, thumb;
    try {
      image = imageInfo(i.options.getAttachment('imagen'), 'imagen');
      thumb = imageInfo(i.options.getAttachment('miniatura'), 'miniatura');
    } catch (e) { return fail(i, e.message); }
    const imageUrl = i.options.getString('imagen_url');
    if (imageUrl && !/^https?:\/\/\S+$/i.test(imageUrl)) return fail(i, 'El enlace de la imagen no es válido.');

    const data = { channelId: ch.id, image, thumb, imageUrl, mention: i.options.getRole('mencion')?.id || null };
    let values = {};
    if (sub === 'editar') {
      const msg = await ch.messages.fetch(i.options.getString('mensaje_id').trim()).catch(() => null);
      if (!msg) return fail(i, `No encuentro ese mensaje en ${ch}.`);
      if (msg.author.id !== i.client.user.id || !msg.embeds[0]) return fail(i, 'Solo puedo editar embeds que haya enviado yo.');
      const em = msg.embeds[0];
      values = { editing: true, title: em.title, description: em.description, color: em.hexColor, author: em.author?.name, footer: em.footer?.text };
      Object.assign(data, { editId: msg.id, clearImages: i.options.getBoolean('quitar_imagenes') || false });
    }
    pending.set(i.user.id, data);
    setTimeout(() => pending.get(i.user.id) === data && pending.delete(i.user.id), 15 * 60_000);
    return i.showModal(modal(values));
  },

  async modal(i) {
    const data = pending.get(i.user.id);
    if (!data) return fail(i, 'El formulario ha caducado. Vuelve a usar `/embed`.');
    pending.delete(i.user.id);
    const ch = i.guild.channels.cache.get(data.channelId);
    if (!ch) return fail(i, 'Canal no encontrado.');
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    const v = (id) => i.fields.getTextInputValue(id)?.trim();
    const hex = v('color');
    const color = /^#?[0-9a-f]{6}$/i.test(hex) ? (hex.startsWith('#') ? hex : `#${hex}`) : getSettings(i.guild.id).color;
    const e = new EmbedBuilder().setColor(color).setDescription(v('description'));
    if (v('title')) e.setTitle(v('title'));
    if (v('author')) e.setAuthor({ name: v('author') });
    if (v('footer')) e.setFooter({ text: v('footer') });

    const files = [];
    for (const [key, info] of [['image', data.image], ['thumb', data.thumb]]) {
      if (!info) continue;
      const buf = Buffer.from(await (await fetch(info.url)).arrayBuffer());
      files.push(new AttachmentBuilder(buf, { name: info.name }));
      if (key === 'image') e.setImage(`attachment://${info.name}`); else e.setThumbnail(`attachment://${info.name}`);
    }
    if (data.imageUrl && !data.image) e.setImage(data.imageUrl);

    try {
      if (data.editId) {
        const msg = await ch.messages.fetch(data.editId);
        const old = msg.embeds[0];
        const keep = [];
        if (!data.clearImages) {
          // Conserva las fotos anteriores que no se han cambiado
          if (!data.image && !data.imageUrl && old?.image) {
            const a = msg.attachments.find((x) => old.image.url.includes(x.name) || old.image.proxyURL?.includes(x.name));
            if (a) { keep.push(a.id); e.setImage(`attachment://${a.name}`); } else e.setImage(old.image.url);
          }
          if (!data.thumb && old?.thumbnail) {
            const a = msg.attachments.find((x) => old.thumbnail.url.includes(x.name) || old.thumbnail.proxyURL?.includes(x.name));
            if (a) { keep.push(a.id); e.setThumbnail(`attachment://${a.name}`); } else e.setThumbnail(old.thumbnail.url);
          }
        }
        await msg.edit({ embeds: [e], files, attachments: msg.attachments.filter((a) => keep.includes(a.id)).map((a) => a) });
        return ok(i, `Embed editado en ${ch}.`);
      }
      await ch.send({
        content: data.mention ? `<@&${data.mention}>` : undefined,
        embeds: [e], files, allowedMentions: { roles: data.mention ? [data.mention] : [] },
      });
      return ok(i, `Embed enviado a ${ch}.`);
    } catch (err) {
      console.error('[Embed]', err.message);
      return fail(i, 'No he podido enviarlo. Revisa que tengo permiso para escribir y adjuntar archivos en ese canal.');
    }
  },
};
