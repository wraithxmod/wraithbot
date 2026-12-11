// Avisos automáticos de directos de Twitch y vídeos nuevos de YouTube.
const { EmbedBuilder } = require('discord.js');
const { db } = require('../db');
const { fill } = require('../utils');

const DEFAULT_TWITCH = '🔴 **{streamer}** está en directo: **{title}**\n{link}';
const DEFAULT_YOUTUBE = '📺 **{author}** ha subido un vídeo nuevo: **{title}**\n{link}';

// ---------- Twitch ----------
let token = { value: null, exp: 0 };
async function twitchToken() {
  if (token.value && Date.now() < token.exp) return token.value;
  const { TWITCH_CLIENT_ID: id, TWITCH_CLIENT_SECRET: secret } = process.env;
  if (!id || !secret) throw new Error('Faltan TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET en .env');
  const r = await fetch(`https://id.twitch.tv/oauth2/token?client_id=${id}&client_secret=${secret}&grant_type=client_credentials`, { method: 'POST' });
  const j = await r.json();
  if (!j.access_token) throw new Error('No se pudo obtener el token de Twitch');
  token = { value: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000 };
  return token.value;
}

async function twitchApi(pathAndQuery) {
  const r = await fetch(`https://api.twitch.tv/helix/${pathAndQuery}`, {
    headers: { 'Client-Id': process.env.TWITCH_CLIENT_ID, Authorization: `Bearer ${await twitchToken()}` },
  });
  if (r.status === 401) token = { value: null, exp: 0 };
  return (await r.json()).data || [];
}

async function twitchUser(login) {
  const [u] = await twitchApi(`users?login=${encodeURIComponent(login.toLowerCase())}`);
  return u || null;
}

// ---------- YouTube (RSS, no necesita clave de API) ----------
const YT_HEADERS = { 'Accept-Language': 'es-ES,es;q=0.9', Cookie: 'CONSENT=YES+1', 'User-Agent': 'Mozilla/5.0' };

async function resolveYouTube(input) {
  const s = input.trim();
  let m = s.match(/(UC[\w-]{22})/);
  if (m) {
    const v = await latestVideo(m[1]).catch(() => null);
    return { id: m[1], name: v?.author || m[1] };
  }
  m = s.match(/@([\w.-]+)/) || [null, s.replace(/^https?:\/\/(www\.)?youtube\.com\//, '')];
  const r = await fetch(`https://www.youtube.com/@${m[1]}`, { headers: YT_HEADERS });
  const html = await r.text();
  const id = (html.match(/"externalId":"(UC[\w-]{22})"/) || html.match(/"channelId":"(UC[\w-]{22})"/) || [])[1];
  if (!id) return null;
  const name = (html.match(/<meta property="og:title" content="([^"]+)"/) || [])[1] || m[1];
  return { id, name };
}

async function latestVideo(channelId) {
  const r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, { headers: YT_HEADERS });
  if (!r.ok) return null;
  const xml = await r.text();
  const entry = (xml.match(/<entry>([\s\S]*?)<\/entry>/) || [])[1];
  if (!entry) return null;
  const pick = (re) => (entry.match(re) || [])[1];
  const decode = (t) => (t || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const id = pick(/<yt:videoId>(.*?)<\/yt:videoId>/);
  return { id, title: decode(pick(/<title>(.*?)<\/title>/)), author: decode(pick(/<name>(.*?)<\/name>/)), link: `https://www.youtube.com/watch?v=${id}` };
}

// ---------- Bucle de comprobación ----------
async function checkTwitch(client) {
  const rows = db.prepare("SELECT * FROM alerts WHERE platform = 'twitch'").all();
  if (!rows.length || !process.env.TWITCH_CLIENT_ID) return;
  const logins = [...new Set(rows.map((r) => r.account))];
  const live = new Map();
  for (let i = 0; i < logins.length; i += 100) {
    const q = logins.slice(i, i + 100).map((l) => `user_login=${l}`).join('&');
    for (const s of await twitchApi(`streams?${q}`)) live.set(s.user_login.toLowerCase(), s);
  }
  for (const row of rows) {
    const s = live.get(row.account);
    if (!s || s.id === row.last_id) continue;
    db.prepare('UPDATE alerts SET last_id = ? WHERE id = ?').run(s.id, row.id);
    const ch = client.channels.cache.get(row.channel_id);
    if (!ch) continue;
    const link = `https://twitch.tv/${s.user_login}`;
    const e = new EmbedBuilder().setColor('#9146FF').setAuthor({ name: `${s.user_name} está en directo`, url: link })
      .setTitle(s.title || 'Directo').setURL(link)
      .addFields({ name: 'Juego', value: s.game_name || '—', inline: true }, { name: 'Espectadores', value: String(s.viewer_count), inline: true })
      .setImage(`${s.thumbnail_url.replace('{width}', '1280').replace('{height}', '720')}?t=${Date.now()}`).setTimestamp();
    await ch.send({
      content: fill(row.message || DEFAULT_TWITCH, { streamer: s.user_name, title: s.title, game: s.game_name, link }),
      embeds: [e], allowedMentions: { parse: ['everyone', 'roles'] },
    }).catch(() => {});
  }
}

async function checkYouTube(client) {
  const rows = db.prepare("SELECT * FROM alerts WHERE platform = 'youtube'").all();
  const cache = new Map();
  for (const row of rows) {
    if (!cache.has(row.account)) cache.set(row.account, await latestVideo(row.account).catch(() => null));
    const v = cache.get(row.account);
    if (!v?.id || v.id === row.last_id) continue;
    db.prepare('UPDATE alerts SET last_id = ? WHERE id = ?').run(v.id, row.id);
    if (!row.last_id) continue; // primera comprobación: solo guarda el último vídeo
    const ch = client.channels.cache.get(row.channel_id);
    if (!ch) continue;
    const e = new EmbedBuilder().setColor('#FF0000').setAuthor({ name: v.author }).setTitle(v.title).setURL(v.link)
      .setImage(`https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`).setTimestamp();
    await ch.send({
      content: fill(row.message || DEFAULT_YOUTUBE, { author: v.author, title: v.title, link: v.link }),
      embeds: [e], allowedMentions: { parse: ['everyone', 'roles'] },
    }).catch(() => {});
  }
}

async function check(client) {
  await checkTwitch(client).catch((e) => console.error('[Twitch]', e.message));
  await checkYouTube(client).catch((e) => console.error('[YouTube]', e.message));
}

module.exports = { check, twitchUser, resolveYouTube, latestVideo, DEFAULT_TWITCH, DEFAULT_YOUTUBE };
