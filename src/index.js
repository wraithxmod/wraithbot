require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client, GatewayIntentBits, Partials, Collection, Events, ActivityType, MessageFlags } = require('discord.js');
const { getSettings } = require('./db');
const { fail } = require('./utils');
const automod = require('./modules/automod');
const leveling = require('./modules/leveling');
const welcome = require('./modules/welcome');
const misc = require('./modules/misc');
const giveaways = require('./modules/giveaways');
const tickets = require('./modules/tickets');
const { db } = require('./db');
const scheduler = require('./modules/scheduler');


const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildModeration,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.User, Partials.GuildMember],
});

client.commands = new Collection();
const dir = path.join(__dirname, 'commands');
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
  for (const cmd of [].concat(require(path.join(dir, file)))) client.commands.set(cmd.data.name, cmd);
}

client.once(Events.ClientReady, async (c) => {
  console.log(`✅ Conectado como ${c.user.tag} en ${c.guilds.cache.size} servidor(es)`);
  c.user.setActivity('/help', { type: ActivityType.Watching });

  const body = client.commands.map((cmd) => cmd.data.toJSON());
  try {
    if (process.env.DEV_GUILD_ID) {
      await c.guilds.cache.get(process.env.DEV_GUILD_ID)?.commands.set(body);
      console.log(`📝 ${body.length} comandos registrados en el servidor de pruebas (al instante)`);
    } else {
      await c.application.commands.set(body);
      console.log(`📝 ${body.length} comandos registrados globalmente (pueden tardar unos minutos en aparecer)`);
    }
  } catch (e) {
    console.error('Error registrando comandos:', e.message);
  }

  // Cargar miembros para que funcionen bien recompensas y cumpleaños
  for (const g of c.guilds.cache.values()) await g.members.fetch().catch(() => {});
  scheduler.start(c);
});

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (i.isChatInputCommand()) {
      if (!i.inGuild()) return i.reply({ content: 'Usa los comandos dentro de un servidor.', flags: MessageFlags.Ephemeral });
      const cmd = client.commands.get(i.commandName);
      if (cmd) await cmd.execute(i);
    } else if (i.isButton()) {
      if (i.customId === 'gw_join') await giveaways.handleJoin(i);
      else if (i.customId.startsWith('ticket_')) await tickets.handleButton(i);
    } else if (i.isStringSelectMenu() && i.customId === 'ticket_select') {
      await tickets.handleSelect(i);
    } else if (i.isModalSubmit()) {
      if (i.customId.startsWith('ticket_form:')) await tickets.handleModal(i);
      else if (i.customId === 'embed_modal') await client.commands.get('embed').modal(i);
    }
  } catch (e) {
    console.error(`Error en /${i.commandName || i.customId}:`, e);
    if (i.isRepliable()) await fail(i, 'Ha ocurrido un error. Revisa que tengo los permisos necesarios.').catch(() => {});
  }
});

client.on(Events.MessageCreate, async (message) => {
  if (!message.guild || message.author.bot) return;
  try {
    const settings = getSettings(message.guild.id);
    if (await automod.handle(message, settings)) return;
    await misc.customCommand(message, settings);
    await leveling.handle(message, settings);
  } catch (e) {
    console.error('Error en mensaje:', e.message);
  }
});

client.on(Events.GuildMemberAdd, (m) => welcome.onJoin(m).catch(console.error));
client.on(Events.GuildMemberRemove, (m) => welcome.onLeave(m).catch(console.error));
client.on(Events.MessageReactionAdd, (r, u) => misc.reaction(r, u, true).catch(console.error));
client.on(Events.MessageReactionRemove, (r, u) => misc.reaction(r, u, false).catch(console.error));
client.on(Events.ChannelDelete, (c) => db.prepare("UPDATE tickets SET status = 'closed', closed_at = ? WHERE channel_id = ? AND status = 'open'").run(Date.now(), c.id));
client.on(Events.MessageDelete, (m) => misc.messageDelete(m).catch(() => {}));
client.on(Events.MessageUpdate, (a, b) => misc.messageUpdate(a, b).catch(() => {}));

process.on('unhandledRejection', (e) => console.error('Error no controlado:', e));

if (process.env.DISCORD_TOKEN) client.login(process.env.DISCORD_TOKEN).catch((e) => console.error('❌ No se pudo conectar a Discord:', e.message));
else console.error('❌ Falta DISCORD_TOKEN: el bot no se conectará a Discord hasta que lo pongas.');

require('./api')(client);
