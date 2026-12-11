// Configuración por defecto de cada servidor. Se guarda en la base de datos
// solo lo que el servidor cambia; el resto sale de aquí.
module.exports = {
  prefix: '!',
  color: '#7C3AED',
  modlog: null,

  levels: {
    enabled: true,
    announce: true,
    channel: null, // null = anuncia en el mismo canal donde se sube de nivel
    message: '🎉 ¡GG {user}! Has subido al **nivel {level}**.',
    noXpChannels: [],
    noXpRoles: [],
    stackRewards: true,
    xpMin: 15,
    xpMax: 25,
    cooldown: 60, // segundos entre mensajes que dan XP
  },

  welcome: {
    enabled: false,
    channel: null,
    message: '👋 ¡Bienvenido/a {user} a **{server}**! Ya somos **{membercount}** miembros.',
    card: true,
    dm: null,
    autoroles: [],
  },

  goodbye: {
    enabled: false,
    channel: null,
    message: '😢 **{username}** ha abandonado el servidor. Quedamos {membercount}.',
  },

  automod: {
    enabled: false,
    filters: {
      badwords: true,
      invites: false,
      links: false,
      caps: false,
      spam: false,
      mentions: false,
    },
    badwords: [],
    maxMentions: 5,
    action: 'delete', // delete | warn | mute
    ignoredChannels: [],
    ignoredRoles: [],
  },

  tickets: {
    logChannel: null, // null = canal de registros general
    maxOpen: 1,
  },

  birthdays: {
    channel: null,
    role: null,
    message: '🎂 ¡Feliz cumpleaños {user}! Que lo pases genial 🎉',
  },
};
