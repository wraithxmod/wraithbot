const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } = require('discord.js');
const { db, getSettings } = require('../db');
const { unix } = require('../utils');

function giveawayEmbed(g, color) {
  const entrants = JSON.parse(g.entrants);
  const e = new EmbedBuilder().setColor(color).setTitle(`🎉 ${g.prize}`);
  if (g.ended) {
    const w = JSON.parse(g.winner_ids);
    e.setDescription(`**Sorteo terminado**\nGanador${w.length === 1 ? '' : 'es'}: ${w.length ? w.map((id) => `<@${id}>`).join(', ') : 'nadie participó'}\nOrganiza: <@${g.host_id}>`);
  } else {
    e.setDescription(`Pulsa **🎉 Participar** para entrar.\n\nTermina: <t:${unix(g.ends_at)}:R> (<t:${unix(g.ends_at)}:f>)\nGanadores: **${g.winners}**\nOrganiza: <@${g.host_id}>`);
  }
  return e.setFooter({ text: `${entrants.length} participante${entrants.length === 1 ? '' : 's'}` });
}

function joinButton(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('gw_join').setLabel('Participar').setEmoji('🎉').setStyle(ButtonStyle.Primary).setDisabled(disabled)
  );
}

function pick(list, n) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

async function handleJoin(i) {
  const g = db.prepare('SELECT * FROM giveaways WHERE message_id = ?').get(i.message.id);
  if (!g || g.ended) return i.reply({ content: 'Este sorteo ya ha terminado.', flags: MessageFlags.Ephemeral });
  const entrants = JSON.parse(g.entrants);
  const idx = entrants.indexOf(i.user.id);
  if (idx === -1) entrants.push(i.user.id); else entrants.splice(idx, 1);
  db.prepare('UPDATE giveaways SET entrants = ? WHERE message_id = ?').run(JSON.stringify(entrants), g.message_id);
  g.entrants = JSON.stringify(entrants);
  await i.update({ embeds: [giveawayEmbed(g, getSettings(g.guild_id).color)], components: [joinButton()] });
  await i.followUp({ content: idx === -1 ? '🎉 ¡Estás participando!' : 'Has salido del sorteo.', flags: MessageFlags.Ephemeral });
}

async function end(client, g, rerollCount) {
  const entrants = JSON.parse(g.entrants);
  const winners = pick(entrants, rerollCount || g.winners);
  db.prepare('UPDATE giveaways SET ended = 1, winner_ids = ? WHERE message_id = ?').run(JSON.stringify(winners), g.message_id);
  g.ended = 1; g.winner_ids = JSON.stringify(winners);
  const ch = await client.channels.fetch(g.channel_id).catch(() => null);
  if (!ch) return winners;
  const msg = await ch.messages.fetch(g.message_id).catch(() => null);
  if (msg && !rerollCount) await msg.edit({ embeds: [giveawayEmbed(g, getSettings(g.guild_id).color)], components: [joinButton(true)] }).catch(() => {});
  await ch.send({
    content: winners.length
      ? `🎉 ¡Felicidades ${winners.map((id) => `<@${id}>`).join(', ')}! ${rerollCount ? 'Nuevo sorteo: ' : ''}Habéis ganado **${g.prize}**.`
      : `😕 Nadie participó en el sorteo de **${g.prize}**.`,
    reply: msg ? { messageReference: msg.id, failIfNotExists: false } : undefined,
  }).catch(() => {});
  return winners;
}

async function check(client) {
  const due = db.prepare('SELECT * FROM giveaways WHERE ended = 0 AND ends_at <= ?').all(Date.now());
  for (const g of due) await end(client, g).catch((e) => console.error('[Sorteo]', e.message));
}

module.exports = { giveawayEmbed, joinButton, handleJoin, end, check };
