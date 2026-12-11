// Tarjetas de imagen: rango (/rank) y bienvenida.
const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const { compact } = require('./utils');

const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');
GlobalFonts.registerFromPath(path.join(FONT_DIR, 'Poppins-Bold.ttf'), 'WBBold');
GlobalFonts.registerFromPath(path.join(FONT_DIR, 'Poppins-Regular.ttf'), 'WBRegular');

async function loadAvatar(src) {
  try {
    if (Buffer.isBuffer(src)) return await loadImage(src);
    const res = await fetch(src);
    return await loadImage(Buffer.from(await res.arrayBuffer()));
  } catch {
    return null;
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx, text, font, maxW, size) {
  let s = size;
  do { ctx.font = `${s}px ${font}`; s -= 2; } while (ctx.measureText(text).width > maxW && s > 14);
  let t = text;
  while (ctx.measureText(t).width > maxW && t.length > 1) t = t.slice(0, -2) + '…';
  return t;
}

function drawAvatar(ctx, img, cx, cy, r, color, fallbackLetter) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r + 6, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.closePath(); ctx.clip();
  if (img) ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  else {
    ctx.fillStyle = '#2B2540'; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = '#fff'; ctx.font = `${r}px WBBold`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText((fallbackLetter || '?').toUpperCase(), cx, cy + 4);
  }
  ctx.restore();
}

function background(ctx, W, H, color) {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#17132A');
  g.addColorStop(1, '#0C0A16');
  roundRect(ctx, 0, 0, W, H, 28); ctx.fillStyle = g; ctx.fill();
  // brillo de color en una esquina
  ctx.save(); roundRect(ctx, 0, 0, W, H, 28); ctx.clip();
  const glow = ctx.createRadialGradient(W, 0, 0, W, 0, W * 0.6);
  glow.addColorStop(0, color + '55'); glow.addColorStop(1, color + '00');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

async function rankCard({ avatar, username, level, rank, current, needed, totalXp, color = '#7C3AED' }) {
  const W = 934, H = 282;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  background(ctx, W, H, color);

  drawAvatar(ctx, await loadAvatar(avatar), 141, 141, 92, color, username[0]);

  // Rango y nivel (arriba a la derecha)
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'right';
  let x = W - 48;
  ctx.font = '60px WBBold'; ctx.fillStyle = color;
  const lv = String(level); ctx.fillText(lv, x, 92); x -= ctx.measureText(lv).width + 10;
  ctx.font = '24px WBRegular'; ctx.fillStyle = '#C9C3E6';
  ctx.fillText('NIVEL', x, 92); x -= ctx.measureText('NIVEL').width + 28;
  ctx.font = '60px WBBold'; ctx.fillStyle = '#FFFFFF';
  const rk = `#${rank}`; ctx.fillText(rk, x, 92); x -= ctx.measureText(rk).width + 10;
  ctx.font = '24px WBRegular'; ctx.fillStyle = '#C9C3E6';
  ctx.fillText('RANGO', x, 92);

  // Nombre
  ctx.textAlign = 'left';
  ctx.fillStyle = '#FFFFFF';
  const name = fitText(ctx, username, 'WBBold', 380, 40);
  ctx.fillText(name, 270, 175);

  // XP
  ctx.textAlign = 'right';
  ctx.font = '24px WBRegular'; ctx.fillStyle = '#C9C3E6';
  ctx.fillText(`${compact(current)} / ${compact(needed)} XP`, W - 48, 175);

  // Barra de progreso
  const bx = 270, by = 198, bw = W - 48 - 270, bh = 38;
  roundRect(ctx, bx, by, bw, bh, bh / 2); ctx.fillStyle = '#2B2540'; ctx.fill();
  const pct = Math.max(0, Math.min(1, needed ? current / needed : 0));
  if (pct > 0) {
    const fw = Math.max(bh, bw * pct);
    const bar = ctx.createLinearGradient(bx, 0, bx + fw, 0);
    bar.addColorStop(0, color); bar.addColorStop(1, '#C084FC');
    roundRect(ctx, bx, by, fw, bh, bh / 2); ctx.fillStyle = bar; ctx.fill();
  }

  ctx.textAlign = 'left'; ctx.font = '18px WBRegular'; ctx.fillStyle = '#8F88B0';
  ctx.fillText(`XP total: ${compact(totalXp ?? current)}`, 270, 262);

  return canvas.toBuffer('image/png');
}

async function welcomeCard({ avatar, username, serverName, memberCount, color = '#7C3AED', title = 'BIENVENIDO/A' }) {
  const W = 1024, H = 450;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  background(ctx, W, H, color);

  drawAvatar(ctx, await loadAvatar(avatar), W / 2, 140, 95, color, username[0]);

  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.font = '54px WBBold'; ctx.fillStyle = '#FFFFFF';
  ctx.fillText(title, W / 2, 310);
  ctx.fillStyle = color;
  ctx.fillText(fitText(ctx, username, 'WBBold', 800, 40), W / 2, 362);
  ctx.font = '24px WBRegular'; ctx.fillStyle = '#C9C3E6';
  ctx.fillText(fitText(ctx, `Miembro #${memberCount} de ${serverName}`, 'WBRegular', 860, 24), W / 2, 408);

  return canvas.toBuffer('image/png');
}

module.exports = { rankCard, welcomeCard };
