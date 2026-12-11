const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, AttachmentBuilder } = require('discord.js');
const { db, getSettings, updateSettings } = require('../db');
const { embed, ok, fail, levelInfo, compact } = require('../utils');
const { rankCard } = require('../cards');
const leveling = require('../modules/leveling');

const MEDALS = ['🥇', '🥈', '🥉'];

async function syncRewards(guild, userId) {
  const member = await guild.members.fetch(userId).catch(() => null);
  const row = leveling.getRow(guild.id, userId);
  if (member) await leveling.applyRewards(member, row ? levelInfo(row.xp).level : 0, getSettings(guild.id).levels.stackRewards);
}

module.exports = [
  {
    data: new SlashCommandBuilder().setName('rank').setDescription('Muestra tu tarjeta de nivel')
      .addUserOption((o) => o.setName('usuario').setDescription('Ver la de otro usuario')),
    async execute(i) {
      const user = i.options.getUser('usuario') || i.user;
      if (user.bot) return fail(i, 'Los bots no tienen nivel.');
      await i.deferReply();
      const row = leveling.getRow(i.guild.id, user.id);
      const xp = row?.xp || 0;
      const info = levelInfo(xp);
      const member = await i.guild.members.fetch(user.id).catch(() => null);
      const buf = await rankCard({
        avatar: (member || user).displayAvatarURL({ extension: 'png', size: 256 }),
        username: member?.displayName || user.globalName || user.username,
        level: info.level, rank: row ? leveling.getRank(i.guild.id, xp) : '—',
        current: info.current, needed: info.needed, totalXp: xp, color: getSettings(i.guild.id).color,
      });
      return i.editReply({ files: [new AttachmentBuilder(buf, { name: 'rank.png' })] });
    },
  },
  {
    data: new SlashCommandBuilder().setName('leaderboard').setDescription('Clasificación de niveles del servidor')
      .addIntegerOption((o) => o.setName('pagina').setDescription('Página').setMinValue(1)),
    async execute(i) {
      const page = (i.options.getInteger('pagina') || 1) - 1;
      const total = db.prepare('SELECT COUNT(*) c FROM levels WHERE guild_id = ?').get(i.guild.id).c;
      const rows = db.prepare('SELECT * FROM levels WHERE guild_id = ? ORDER BY xp DESC LIMIT 10 OFFSET ?').all(i.guild.id, page * 10);
      if (!rows.length) return fail(i, 'Todavía no hay nadie en esa página.');
      const lines = rows.map((r, n) => {
        const pos = page * 10 + n;
        return `${MEDALS[pos] || `**#${pos + 1}**`} <@${r.user_id}> · Nivel **${levelInfo(r.xp).level}** · ${compact(r.xp)} XP · ${compact(r.messages)} msgs`;
      });
      const e = embed(i.guildId).setTitle(`🏆 Clasificación de ${i.guild.name}`).setThumbnail(i.guild.iconURL())
        .setDescription(lines.join('\n')).setFooter({ text: `Página ${page + 1} de ${Math.ceil(total / 10)}` });
      return i.reply({ embeds: [e] });
    },
  },
  {
    data: new SlashCommandBuilder().setName('give-xp').setDescription('Da XP a un usuario')
      .addUserOption((o) => o.setName('usuario').setDescription('Usuario').setRequired(true))
      .addIntegerOption((o) => o.setName('cantidad').setDescription('XP').setRequired(true).setMinValue(1))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
    async execute(i) {
      const user = i.options.getUser('usuario');
      const r = leveling.addXp(i.guild.id, user.id, i.options.getInteger('cantidad'));
      await syncRewards(i.guild, user.id);
      return ok(i, `${user} ahora tiene **${compact(r.xp)} XP** (nivel ${r.newLevel}).`);
    },
  },
  {
    data: new SlashCommandBuilder().setName('remove-xp').setDescription('Quita XP a un usuario')
      .addUserOption((o) => o.setName('usuario').setDescription('Usuario').setRequired(true))
      .addIntegerOption((o) => o.setName('cantidad').setDescription('XP').setRequired(true).setMinValue(1))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
    async execute(i) {
      const user = i.options.getUser('usuario');
      const r = leveling.addXp(i.guild.id, user.id, -i.options.getInteger('cantidad'));
      await syncRewards(i.guild, user.id);
      return ok(i, `${user} ahora tiene **${compact(r.xp)} XP** (nivel ${r.newLevel}).`);
    },
  },
  {
    data: new SlashCommandBuilder().setName('reset-xp').setDescription('Reinicia la XP de un usuario o de todo el servidor')
      .addUserOption((o) => o.setName('usuario').setDescription('Vacío = TODO el servidor'))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    async execute(i) {
      const user = i.options.getUser('usuario');
      if (user) {
        db.prepare('DELETE FROM levels WHERE guild_id = ? AND user_id = ?').run(i.guild.id, user.id);
        await syncRewards(i.guild, user.id);
        return ok(i, `XP de ${user} reiniciada.`);
      }
      const r = db.prepare('DELETE FROM levels WHERE guild_id = ?').run(i.guild.id);
      return ok(i, `XP de todo el servidor reiniciada (${r.changes} usuarios).`);
    },
  },
  {
    data: new SlashCommandBuilder().setName('levels').setDescription('Configura el sistema de niveles')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addSubcommand((s) => s.setName('activar').setDescription('Activa o desactiva los niveles')
        .addBooleanOption((o) => o.setName('estado').setDescription('Activado').setRequired(true)))
      .addSubcommand((s) => s.setName('canal').setDescription('Canal de anuncios de subida de nivel')
        .addChannelOption((o) => o.setName('canal').setDescription('Vacío = el mismo canal donde se sube').addChannelTypes(ChannelType.GuildText)))
      .addSubcommand((s) => s.setName('mensaje').setDescription('Mensaje al subir de nivel ({user}, {level}, {username}, {server}). "off" = sin anuncios')
        .addStringOption((o) => o.setName('texto').setDescription('Mensaje').setRequired(true)))
      .addSubcommand((s) => s.setName('recompensa-add').setDescription('Da un rol al llegar a un nivel')
        .addIntegerOption((o) => o.setName('nivel').setDescription('Nivel').setRequired(true).setMinValue(1))
        .addRoleOption((o) => o.setName('rol').setDescription('Rol').setRequired(true)))
      .addSubcommand((s) => s.setName('recompensa-remove').setDescription('Quita la recompensa de un nivel')
        .addIntegerOption((o) => o.setName('nivel').setDescription('Nivel').setRequired(true)))
      .addSubcommand((s) => s.setName('recompensas').setDescription('Lista de recompensas'))
      .addSubcommand((s) => s.setName('acumular').setDescription('¿Mantener los roles de niveles anteriores?')
        .addBooleanOption((o) => o.setName('estado').setDescription('Acumular').setRequired(true)))
      .addSubcommand((s) => s.setName('sin-xp-canal').setDescription('Añade/quita un canal donde no se gana XP')
        .addChannelOption((o) => o.setName('canal').setDescription('Canal').setRequired(true)))
      .addSubcommand((s) => s.setName('sin-xp-rol').setDescription('Añade/quita un rol que no gana XP')
        .addRoleOption((o) => o.setName('rol').setDescription('Rol').setRequired(true)))
      .addSubcommand((s) => s.setName('xp').setDescription('Ajusta la XP por mensaje y el tiempo de espera')
        .addIntegerOption((o) => o.setName('min').setDescription('XP mínima').setRequired(true).setMinValue(1).setMaxValue(500))
        .addIntegerOption((o) => o.setName('max').setDescription('XP máxima').setRequired(true).setMinValue(1).setMaxValue(500))
        .addIntegerOption((o) => o.setName('espera').setDescription('Segundos entre mensajes que cuentan').setMinValue(0).setMaxValue(3600))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      const g = i.guild.id;
      const toggle = (list, id) => (list.includes(id) ? list.splice(list.indexOf(id), 1) && false : list.push(id) && true);
      switch (sub) {
        case 'activar': {
          const v = i.options.getBoolean('estado');
          updateSettings(g, (s) => { s.levels.enabled = v; });
          return ok(i, `Niveles **${v ? 'activados' : 'desactivados'}**.`);
        }
        case 'canal': {
          const ch = i.options.getChannel('canal');
          updateSettings(g, (s) => { s.levels.channel = ch?.id || null; });
          return ok(i, ch ? `Los anuncios irán a ${ch}.` : 'Los anuncios saldrán en el canal donde se sube de nivel.');
        }
        case 'mensaje': {
          const t = i.options.getString('texto');
          updateSettings(g, (s) => { if (t.toLowerCase() === 'off') s.levels.announce = false; else { s.levels.announce = true; s.levels.message = t; } });
          return ok(i, t.toLowerCase() === 'off' ? 'Anuncios de nivel desactivados.' : `Mensaje guardado:\n> ${t}`);
        }
        case 'recompensa-add': {
          const role = i.options.getRole('rol');
          if (role.position >= i.guild.members.me.roles.highest.position) return fail(i, 'Ese rol está por encima del mío; súbeme en la lista de roles.');
          db.prepare('INSERT OR REPLACE INTO level_rewards VALUES (?, ?, ?)').run(g, i.options.getInteger('nivel'), role.id);
          return ok(i, `Al llegar al nivel **${i.options.getInteger('nivel')}** se dará ${role}.`);
        }
        case 'recompensa-remove': {
          const r = db.prepare('DELETE FROM level_rewards WHERE guild_id = ? AND level = ?').run(g, i.options.getInteger('nivel'));
          return r.changes ? ok(i, 'Recompensa eliminada.') : fail(i, 'No hay recompensa en ese nivel.');
        }
        case 'recompensas': {
          const rows = db.prepare('SELECT * FROM level_rewards WHERE guild_id = ? ORDER BY level').all(g);
          return i.reply({ embeds: [embed(g).setTitle('🎁 Recompensas de nivel')
            .setDescription(rows.length ? rows.map((r) => `Nivel **${r.level}** → <@&${r.role_id}>`).join('\n') : 'No hay recompensas.')] });
        }
        case 'acumular': {
          const v = i.options.getBoolean('estado');
          updateSettings(g, (s) => { s.levels.stackRewards = v; });
          return ok(i, v ? 'Se mantendrán todos los roles de recompensa.' : 'Solo se mantendrá el rol del nivel más alto.');
        }
        case 'sin-xp-canal': {
          const ch = i.options.getChannel('canal'); let added;
          updateSettings(g, (s) => { added = toggle(s.levels.noXpChannels, ch.id); });
          return ok(i, added ? `En ${ch} ya no se gana XP.` : `En ${ch} vuelve a ganarse XP.`);
        }
        case 'sin-xp-rol': {
          const role = i.options.getRole('rol'); let added;
          updateSettings(g, (s) => { added = toggle(s.levels.noXpRoles, role.id); });
          return ok(i, added ? `${role} ya no gana XP.` : `${role} vuelve a ganar XP.`);
        }
        case 'xp': {
          const min = i.options.getInteger('min'); const max = i.options.getInteger('max');
          if (min > max) return fail(i, 'El mínimo no puede ser mayor que el máximo.');
          const wait = i.options.getInteger('espera');
          updateSettings(g, (s) => { s.levels.xpMin = min; s.levels.xpMax = max; if (wait !== null) s.levels.cooldown = wait; });
          return ok(i, `XP por mensaje: **${min}-${max}**${wait !== null ? `, cada **${wait} s**` : ''}.`);
        }
      }
    },
  },
].map((c) => ({ category: '📈 Niveles', ...c }));
