// High-craft procedural textures: 2048px board sheet, 1024x480 GAME banknotes, textured sand + bumpMap, 512px dice

import * as THREE from 'three';
import { BOARD_SPEC, CURRENCY_META, type Denomination, type TableLayout } from '../config.ts';
import { getBoardCellBounds, getDicePitBounds } from './layout.ts';

export function createBoardSheetTexture(layout: TableLayout = 'classic', maxAnisotropy = 4): THREE.CanvasTexture {
  const width = 2048;
  const height = Math.round(width * (BOARD_SPEC.sheetDepth / BOARD_SPEC.sheetWidth));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const toPxX = (worldX: number) => (worldX + BOARD_SPEC.sheetWidth / 2) * (width / BOARD_SPEC.sheetWidth);
  const toPxY = (worldZ: number) => (worldZ + BOARD_SPEC.sheetDepth / 2) * (height / BOARD_SPEC.sheetDepth);
  const sx = width / BOARD_SPEC.sheetWidth;
  const sy = height / BOARD_SPEC.sheetDepth;

  // Clean cotton-linen heavy sheet
  ctx.fillStyle = '#F7F3EB';
  ctx.fillRect(0, 0, width, height);

  // Fine woven linen texture
  ctx.fillStyle = 'rgba(105, 84, 58, 0.018)';
  for (let y = 0; y < height; y += 4) {
    ctx.fillRect(0, y, width, 1);
  }
  ctx.fillStyle = 'rgba(105, 84, 58, 0.012)';
  for (let x = 0; x < width; x += 6) {
    ctx.fillRect(x, 0, 1, height);
  }
  for (let i = 0; i < 6500; i++) {
    ctx.fillStyle = `rgba(98, 76, 52, ${(Math.random() * 0.025).toFixed(3)})`;
    ctx.fillRect(Math.random() * width, Math.random() * height, 2, 2);
  }

  // Outer double printed frame rule
  const mx = BOARD_SPEC.cellMarginX * sx;
  const my = BOARD_SPEC.cellMarginZ * sy;
  ctx.strokeStyle = '#2A1A11';
  ctx.lineWidth = 6;
  ctx.strokeRect(mx - 14, my - 14, width - (mx - 14) * 2, height - (my - 14) * 2);
  ctx.strokeStyle = 'rgba(122, 78, 52, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(mx - 7, my - 7, width - (mx - 7) * 2, height - (my - 7) * 2);

  for (const cell of getBoardCellBounds(layout)) {
    const x = toPxX(cell.centerX - cell.width / 2);
    const y = toPxY(cell.centerZ - cell.depth / 2);
    const w = cell.width * sx;
    const h = cell.depth * sy;

    ctx.fillStyle = '#FCF9F4';
    ctx.fillRect(x, y, w, h);

    // Subtle inset paper bevel
    ctx.strokeStyle = '#261810';
    ctx.lineWidth = 5;
    ctx.strokeRect(x, y, w, h);

    ctx.strokeStyle = 'rgba(140, 74, 51, 0.32)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 12, y + 12, w - 24, h - 24);

    // Small engraved corner ticks
    ctx.strokeStyle = '#6E462C';
    ctx.lineWidth = 3;
    const tk = 16;
    const corners = [
      [x + 12, y + 12, 1, 1],
      [x + w - 12, y + 12, -1, 1],
      [x + 12, y + h - 12, 1, -1],
      [x + w - 12, y + h - 12, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + dy * tk);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + dx * tk, cy);
      ctx.stroke();
    }

    const fontPx = Math.round(Math.min(w, h) * 0.56);
    ctx.fillStyle = '#7E3C26';
    ctx.font = `700 ${fontPx}px "Bitter", Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(cell.number), x + w / 2, y + h / 2 + fontPx * 0.04);

    // Subtle playing-card inverted corner index so players seated opposite read numbers upright
    const miniPx = Math.round(Math.min(w, h) * 0.14);
    ctx.font = `700 ${miniPx}px "Bitter", Georgia, serif`;
    ctx.fillStyle = 'rgba(110, 56, 36, 0.58)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(String(cell.number), x + 28, y + h - 22);
    ctx.save();
    ctx.translate(x + w - 28, y + 22);
    ctx.rotate(Math.PI);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(String(cell.number), 0, 0);
    ctx.restore();
  }

  // Dice throw pit area — subtle darker matte linen/wood rolling surface
  const pit = getDicePitBounds(layout);
  const px = toPxX(pit.centerX - pit.width / 2);
  const py = toPxY(pit.centerZ - pit.depth / 2);
  const pw = pit.width * sx;
  const ph = pit.depth * sy;

  ctx.fillStyle = '#DFD5C3';
  ctx.fillRect(px, py, pw, ph);

  // Subtle recessed inner shadow along pit rim
  const gradTop = ctx.createLinearGradient(px, py, px, py + 28);
  gradTop.addColorStop(0, 'rgba(42, 26, 17, 0.16)');
  gradTop.addColorStop(1, 'rgba(42, 26, 17, 0)');
  ctx.fillStyle = gradTop;
  ctx.fillRect(px, py, pw, 28);

  const gradLeft = ctx.createLinearGradient(px, py, px + 28, py);
  gradLeft.addColorStop(0, 'rgba(42, 26, 17, 0.12)');
  gradLeft.addColorStop(1, 'rgba(42, 26, 17, 0)');
  ctx.fillStyle = gradLeft;
  ctx.fillRect(px, py, 28, ph);

  ctx.strokeStyle = '#3E2B1E';
  ctx.lineWidth = 4;
  ctx.strokeRect(px, py, pw, ph);
  ctx.strokeStyle = 'rgba(42, 26, 17, 0.25)';
  ctx.lineWidth = 2;
  ctx.setLineDash([12, 10]);
  ctx.strokeRect(px + 14, py + 14, pw - 28, ph - 28);
  ctx.setLineDash([]);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

export function createSandTextures(maxAnisotropy = 4): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 768;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const colorImg = cCtx.createImageData(size, size);
  const bumpImg = bCtx.createImageData(size, size);
  const cd = colorImg.data;
  const bd = bumpImg.data;

  const hash = (x: number, y: number) => {
    let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
    n = (n ^ (n >>> 13)) >>> 0;
    n = Math.imul(n, 1274126177) >>> 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const valueNoise = (x: number, y: number, period: number) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = smooth(x - x0);
    const fy = smooth(y - y0);
    const wx0 = ((x0 % period) + period) % period;
    const wy0 = ((y0 % period) + period) % period;
    const wx1 = (wx0 + 1) % period;
    const wy1 = (wy0 + 1) % period;
    const a = hash(wx0, wy0);
    const b = hash(wx1, wy0);
    const c = hash(wx0, wy1);
    const d = hash(wx1, wy1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };

  for (let y = 0; y < size; y++) {
    const ripple = Math.sin((y / size) * Math.PI * 18 + Math.sin((y / size) * Math.PI * 6) * 0.65) * 0.5 + 0.5;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const coarse = valueNoise((x / size) * 8, (y / size) * 8, 8);
      const med = valueNoise((x / size) * 28, (y / size) * 28, 28);
      const fine = hash(x, y);
      const grit = hash(x + 173, y + 419);

      const h = coarse * 0.34 + med * 0.24 + ripple * 0.14 + fine * 0.28;
      let speck = 0;
      if (grit > 0.962) speck = 30;
      else if (grit < 0.05) speck = -38;
      else if (grit < 0.15) speck = -17;

      const r = 176 + (h - 0.5) * 62 + speck;
      const g = 144 + (h - 0.5) * 52 + speck * 0.88;
      const b = 104 + (h - 0.5) * 40 + speck * 0.72;

      cd[idx] = Math.max(0, Math.min(255, r));
      cd[idx + 1] = Math.max(0, Math.min(255, g));
      cd[idx + 2] = Math.max(0, Math.min(255, b));
      cd[idx + 3] = 255;

      const bVal = Math.max(0, Math.min(255, h * 210 + (fine - 0.5) * 95 + speck));
      bd[idx] = bVal;
      bd[idx + 1] = bVal;
      bd[idx + 2] = bVal;
      bd[idx + 3] = 255;
    }
  }

  cCtx.putImageData(colorImg, 0, 0);
  bCtx.putImageData(bumpImg, 0, 0);

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(5, 4);
  map.anisotropy = Math.min(8, maxAnisotropy);
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(5, 4);
  bumpMap.anisotropy = Math.min(8, maxAnisotropy);
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

/** High-resolution 1024x480 original non-redeemable Indian-inspired GAME banknote artwork. */
export function createBanknoteTexture(denom: Denomination, maxAnisotropy = 4): THREE.CanvasTexture {
  const meta = CURRENCY_META[denom];
  const w = 1024;
  const h = 480;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Cotton paper base with gentle center-to-edge warmth
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, meta.base);
  bg.addColorStop(0.5, '#FBF8F3');
  bg.addColorStop(1, meta.base);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle paper fiber grain
  for (let i = 0; i < 4800; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(60, 40, 25, 0.03)' : 'rgba(255, 255, 255, 0.045)';
    ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }

  // Left engraved vertical security band & micro-ticks
  ctx.fillStyle = meta.dark;
  ctx.fillRect(0, 0, 56, h);
  ctx.fillStyle = meta.accent;
  ctx.fillRect(56, 0, 12, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 2;
  for (let y = 16; y < h; y += 22) {
    ctx.beginPath();
    ctx.moveTo(10, y);
    ctx.lineTo(44, y + 8);
    ctx.stroke();
  }

  // Embedded security thread shimmer
  ctx.fillStyle = meta.dark;
  ctx.globalAlpha = 0.25;
  ctx.fillRect(w * 0.62, 0, 8, h);
  ctx.globalAlpha = 1;

  // Watermark panel on right
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.fillRect(w - 280, 38, 240, h - 76);
  ctx.strokeStyle = meta.dark;
  ctx.globalAlpha = 0.22;
  ctx.lineWidth = 2;
  ctx.strokeRect(w - 280, 38, 240, h - 76);
  ctx.globalAlpha = 1;

  // Engraved guilloche sine-wave lattice across main body
  ctx.strokeStyle = meta.dark;
  ctx.lineWidth = 1.6;
  ctx.globalAlpha = 0.13;
  for (let i = 0; i < 16; i++) {
    const baseY = 46 + i * 25;
    ctx.beginPath();
    for (let x = 68; x <= w - 290; x += 12) {
      const y = baseY + Math.sin((x / 95) + i * 0.55) * 14;
      if (x === 68) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Crisp double-line engraved border
  ctx.strokeStyle = meta.accent;
  ctx.lineWidth = 10;
  ctx.strokeRect(18, 18, w - 36, h - 36);
  ctx.strokeStyle = meta.dark;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(32, 32, w - 64, h - 64);

  // Corner rosette squares
  const drawRosette = (rx: number, ry: number) => {
    ctx.fillStyle = meta.accent;
    ctx.fillRect(rx - 14, ry - 14, 28, 28);
    ctx.strokeStyle = '#FCF9F3';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(rx, ry, 7, 0, Math.PI * 2);
    ctx.stroke();
  };
  drawRosette(32, 32);
  drawRosette(w - 32, 32);
  drawRosette(32, h - 32);
  drawRosette(w - 32, h - 32);

  // Ornate concentric medallion behind center denomination
  const cx = 376;
  const cy = h / 2;
  ctx.strokeStyle = meta.dark;
  ctx.globalAlpha = 0.34;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 136, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.arc(cx, cy, 118, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 98, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Header strip & corner denominations
  ctx.fillStyle = meta.ink;
  ctx.font = '700 28px "IBM Plex Sans", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('DICE GAME NOTE', 92, 48);

  ctx.textAlign = 'right';
  ctx.font = '700 60px "Bitter", Georgia, serif';
  ctx.fillStyle = meta.accent;
  ctx.fillText(meta.label, w - 58, 48);

  // Hero center denomination numeral
  ctx.fillStyle = meta.ink;
  ctx.font = '700 154px "Bitter", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(meta.label, cx, cy + 4);

  // Crisp engraved word banner at bottom
  ctx.fillStyle = meta.accent;
  ctx.fillRect(92, h - 98, 568, 48);
  ctx.fillStyle = '#FCF9F3';
  ctx.font = '700 23px "IBM Plex Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`GAME · ${meta.code} · PLAY ONLY`, 376, h - 74);

  // Right watermark emblem
  ctx.fillStyle = meta.dark;
  ctx.globalAlpha = 0.28;
  ctx.beginPath();
  ctx.arc(w - 160, h / 2 - 10, 68, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FCF9F3';
  ctx.globalAlpha = 0.85;
  ctx.font = '700 32px "Bitter", Georgia, serif';
  ctx.fillText('DG', w - 160, h / 2 - 8);
  ctx.globalAlpha = 1;

  // Serial footer
  ctx.fillStyle = meta.ink;
  ctx.font = '700 24px "IBM Plex Sans", sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`SPECIMEN · ${denom}`, w - 56, h - 52);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(16, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/** Crisp 512px multiplier badge (`×2`..`×6`) overlaid on matching board cells. */
export function createMultiplierBadgeTexture(count: number, maxAnisotropy = 4): THREE.CanvasTexture {
  const w = 256;
  const h = 168;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#33593E';
  ctx.fillRect(8, 8, w - 16, h - 16);
  ctx.strokeStyle = '#FCF9F3';
  ctx.lineWidth = 8;
  ctx.strokeRect(18, 18, w - 36, h - 36);

  ctx.fillStyle = '#FCF9F3';
  ctx.font = '700 94px "Bitter", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`×${count}`, w / 2, h / 2 + 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/** Crisp 512px rounded-border die face texture with soft pip recess shading. */
export function createDieFaceTexture(val: 1 | 2 | 3 | 4 | 5 | 6, maxAnisotropy = 4): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const g = ctx.createRadialGradient(size * 0.42, size * 0.4, 20, size / 2, size / 2, size * 0.72);
  g.addColorStop(0, '#FFFDF9');
  g.addColorStop(1, '#EBE2D2');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = '#C9BBA3';
  ctx.lineWidth = 14;
  ctx.strokeRect(14, 14, size - 28, size - 28);

  const dots: Record<number, Array<[number, number]>> = {
    1: [[0.5, 0.5]],
    2: [[0.27, 0.27], [0.73, 0.73]],
    3: [[0.26, 0.26], [0.5, 0.5], [0.74, 0.74]],
    4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
    5: [[0.26, 0.26], [0.74, 0.26], [0.5, 0.5], [0.26, 0.74], [0.74, 0.74]],
    6: [[0.28, 0.24], [0.72, 0.24], [0.28, 0.5], [0.72, 0.5], [0.28, 0.76], [0.72, 0.76]],
  };

  for (const [nx, ny] of dots[val]) {
    const px = nx * size;
    const py = ny * size;
    const r = val === 1 ? 52 : 42;
    ctx.fillStyle = 'rgba(40, 26, 16, 0.14)';
    ctx.beginPath();
    ctx.arc(px, py + 4, r + 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = val === 1 || val === 4 ? '#9A3026' : '#221710';
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}
