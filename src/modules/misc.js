// Roles por reacción, comandos personalizados y registros (logs) de mensajes.
const { db } = require('../db');
const { fill, memberVars, embed, sendLog } = require('../utils');

async function reaction(reaction, user, add) {
  if (user.bot) return;
  try {
    if (reaction.partial) await reaction.fetch();
  } catch { return; }
  const guild = reaction.message.guild;
  if (!guild) return;
  const key = reaction.emoji.id || reaction.emoji.name;
  const row = db.prepare('SELECT role_id FROM reaction_roles WHERE message_id = ? AND emoji = ?').get(reaction.message.id, key);
  if (!row) return;
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) return;
  if (add) await member.roles.add(row.role_id, 'Rol por reacción').catch(() => {});
  else await member.roles.remove(row.role_id, 'Rol por reacción').catch(() => {});
}

async function customCommand(message, settings) {
  const prefix = settings.prefix;
  if (!message.content.startsWith(prefix)) return;
  const [name, ...args] = message.content.slice(prefix.length).trim().split(/\s+/);
  if (!name) return;
  const row = db.prepare('SELECT response FROM custom_commands WHERE guild_id = ? AND name = ?').get(message.guild.id, name.toLowerCase());
  if (!row) return;
  await message.channel.send({
    content: fill(row.response, { ...memberVars(message.member), channel: `<#${message.channel.id}>`, args: args.join(' ') }),
    allowedMentions: { parse: ['users'] },
  });
}

async function messageDelete(message) {
  if (!message.guild || message.partial || message.author?.bot) return;
  await sendLog(message.guild, embed(message.guild.id).setTitle('🗑️ Mensaje eliminado').addFields(
    { name: 'Autor', value: `${message.author}`, inline: true },
    { name: 'Canal', value: `${message.channel}`, inline: true },
    { name: 'Contenido', value: (message.content || '*(sin texto)*').slice(0, 1000) }
  ));
}

async function messageUpdate(oldMsg, newMsg) {
  if (!newMsg.guild || oldMsg.partial || newMsg.author?.bot || oldMsg.content === newMsg.content) return;
  await sendLog(newMsg.guild, embed(newMsg.guild.id).setTitle('✏️ Mensaje editado').setURL(newMsg.url).addFields(
    { name: 'Autor', value: `${newMsg.author}`, inline: true },
    { name: 'Canal', value: `${newMsg.channel}`, inline: true },
    { name: 'Antes', value: (oldMsg.content || '*(vacío)*').slice(0, 1000) },
    { name: 'Después', value: (newMsg.content || '*(vacío)*').slice(0, 1000) }
  ));
}

module.exports = { reaction, customCommand, messageDelete, messageUpdate };
