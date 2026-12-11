const { db } = require('../db');
const { levelInfo, fill, memberVars } = require('../utils');

function getRow(guildId, userId) {
  return db.prepare('SELECT * FROM levels WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
}

function getRank(guildId, xp) {
  return db.prepare('SELECT COUNT(*) AS c FROM levels WHERE guild_id = ? AND xp > ?').get(guildId, xp).c + 1;
}

// Suma (o resta) XP y devuelve el nivel anterior y el nuevo.
function addXp(guildId, userId, delta, fromMessage = false) {
  const row = getRow(guildId, userId) || { xp: 0, messages: 0, last_xp_at: 0 };
  const xp = Math.max(0, row.xp + delta);
  const oldLevel = levelInfo(row.xp).level;
  const newLevel = levelInfo(xp).level;
  db.prepare(`INSERT INTO levels (guild_id, user_id, xp, level, messages, last_xp_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, user_id) DO UPDATE SET xp = excluded.xp, level = excluded.level,
    messages = excluded.messages, last_xp_at = excluded.last_xp_at`).run(
    guildId, userId, xp, newLevel, row.messages + (fromMessage ? 1 : 0), fromMessage ? Date.now() : row.last_xp_at
  );
  return { oldLevel, newLevel, xp };
}

// Da/quita los roles de recompensa según el nivel actual.
async function applyRewards(member, level, stack) {
  const rewards = db.prepare('SELECT * FROM level_rewards WHERE guild_id = ? ORDER BY level ASC').all(member.guild.id);
  if (!rewards.length) return;
  const eligible = rewards.filter((r) => r.level <= level);
  const keep = new Set(stack ? eligible.map((r) => r.role_id) : eligible.slice(-1).map((r) => r.role_id));
  for (const r of rewards) {
    const has = member.roles.cache.has(r.role_id);
    try {
      if (keep.has(r.role_id) && !has) await member.roles.add(r.role_id, `Recompensa de nivel ${r.level}`);
      if (!keep.has(r.role_id) && has) await member.roles.remove(r.role_id, 'Ajuste de recompensas de nivel');
    } catch { /* rol por encima del bot o borrado */ }
  }
}

async function handle(message, settings) {
  const cfg = settings.levels;
  if (!cfg.enabled || !message.member) return;
  if (cfg.noXpChannels.includes(message.channel.id)) return;
  if (cfg.noXpRoles.some((r) => message.member.roles.cache.has(r))) return;

  const row = getRow(message.guild.id, message.author.id);
  if (row && Date.now() - row.last_xp_at < cfg.cooldown * 1000) return;

  const gain = Math.floor(Math.random() * (cfg.xpMax - cfg.xpMin + 1)) + cfg.xpMin;
  const { oldLevel, newLevel } = addXp(message.guild.id, message.author.id, gain, true);
  if (newLevel <= oldLevel) return;

  await applyRewards(message.member, newLevel, cfg.stackRewards);
  if (!cfg.announce) return;
  const ch = cfg.channel ? message.guild.channels.cache.get(cfg.channel) : message.channel;
  await ch?.send({
    content: fill(cfg.message, { ...memberVars(message.member), level: newLevel }),
    allowedMentions: { users: [message.author.id] },
  }).catch(() => {});
}

module.exports = { handle, addXp, applyRewards, getRow, getRank };
