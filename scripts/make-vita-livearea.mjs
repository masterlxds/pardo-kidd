// Gera os 3 PNGs da LiveArea do PS Vita usando sprites reais do jogo (zero deps externas).
// CRÍTICO: o firmware do PS Vita (ScePromoterUtil) exige PNG 8-bit indexado (colorType = 3,
// bitDepth = 8, com chunk PLTE e sem canal alpha). RGB 24-bit causa erro 0x8010113D nos 99% do VPK.
// Uso: node scripts/make-vita-livearea.mjs

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

import { PALETTE } from '../src/gfx/palette.ts';
import { PARDO } from '../src/gfx/art/pardo.ts';
import { WORLD } from '../src/gfx/art/world.ts';
import { DECOR } from '../src/gfx/art/decor.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

// ─── Paleta RGB e utilitários de buffer ─────────────────────────────────────

/** Converte cor hexadecimal `#rrggbb` da paleta em `[r, g, b]`. */
function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

const RGB_PALETTE = Object.fromEntries(
  Object.entries(PALETTE).map(([k, hex]) => [k, hexToRgb(hex)]),
);

function col(key) {
  const c = RGB_PALETTE[key];
  if (!c) throw new Error(`Cor fora da paleta: "${key}"`);
  return c;
}

/** Cria um canvas RGB 24-bit em memória (sem canal alpha). */
function createRgbCanvas(width, height) {
  const data = new Uint8Array(width * height * 3);
  return { width, height, data };
}

function setPx(cv, x, y, rgb, clip = null) {
  const ix = x | 0;
  const iy = y | 0;
  if (ix < 0 || iy < 0 || ix >= cv.width || iy >= cv.height) return;
  if (clip && (ix < clip.x0 || iy < clip.y0 || ix >= clip.x1 || iy >= clip.y1)) return;
  const i = (iy * cv.width + ix) * 3;
  cv.data[i] = rgb[0];
  cv.data[i + 1] = rgb[1];
  cv.data[i + 2] = rgb[2];
}

function fillRect(cv, x, y, w, h, rgb, clip = null) {
  const x0 = Math.max(clip ? clip.x0 : 0, x | 0);
  const y0 = Math.max(clip ? clip.y0 : 0, y | 0);
  const x1 = Math.min(clip ? clip.x1 : cv.width, (x + w) | 0);
  const y1 = Math.min(clip ? clip.y1 : cv.height, (y + h) | 0);
  if (x1 <= x0 || y1 <= y0) return;
  for (let py = y0; py < y1; py++) {
    let idx = (py * cv.width + x0) * 3;
    for (let px = x0; px < x1; px++) {
      cv.data[idx] = rgb[0];
      cv.data[idx + 1] = rgb[1];
      cv.data[idx + 2] = rgb[2];
      idx += 3;
    }
  }
}

function ditherBand(cv, x0, y0, w, h, rgbA, rgbB) {
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      const px = x0 + dx;
      const py = y0 + dy;
      setPx(cv, px, py, ((px + py) & 1) === 0 ? rgbA : rgbB);
    }
  }
}

function fillCircle(cv, cx, cy, r, rgb) {
  for (let dy = -r; dy <= r; dy++) {
    const half = Math.floor(Math.sqrt(r * r - dy * dy));
    fillRect(cv, cx - half, cy + dy, half * 2 + 1, 1, rgb);
  }
}

function drawSprite(cv, rows, dx, dy, scale = 1, flipX = false, clip = null) {
  const h = rows.length;
  const w = rows[0]?.length ?? 0;
  for (let sy = 0; sy < h; sy++) {
    const row = rows[sy];
    for (let sx = 0; sx < w; sx++) {
      const ch = row[flipX ? w - 1 - sx : sx];
      if (!ch || ch === '.') continue;
      fillRect(cv, dx + sx * scale, dy + sy * scale, scale, scale, col(ch), clip);
    }
  }
}

/** Amplia um canvas RGB por fator inteiro (vizinho mais próximo, pixel art nítida). */
function upscaleCanvas(src, factor) {
  const dst = createRgbCanvas(src.width * factor, src.height * factor);
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const si = (y * src.width + x) * 3;
      const r = src.data[si];
      const g = src.data[si + 1];
      const b = src.data[si + 2];
      for (let fy = 0; fy < factor; fy++) {
        const dy = y * factor + fy;
        let di = (dy * dst.width + x * factor) * 3;
        for (let fx = 0; fx < factor; fx++) {
          dst.data[di] = r;
          dst.data[di + 1] = g;
          dst.data[di + 2] = b;
          di += 3;
        }
      }
    }
  }
  return dst;
}

// ─── Fonte bitmap 5×7 (compatível com src/gfx/font.ts) ──────────────────────

const GLYPHS = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};

function drawText(cv, text, x, y, scale, rgb, shadowRgb = null) {
  const ACCENTS = { Á: ['A', '...#.'], Ã: ['A', '.#.#.'] };
  const drawPass = (ox, oy, c) => {
    for (let i = 0; i < text.length; i++) {
      const rawCh = text[i].toUpperCase();
      const acc = ACCENTS[rawCh];
      const ch = acc ? acc[0] : rawCh;
      const rows = GLYPHS[ch];
      if (!rows) continue;
      const gx = ox + i * 6 * scale;
      if (acc) {
        for (let k = 0; k < 5; k++) {
          if (acc[1][k] === '#') fillRect(cv, gx + k * scale, oy - scale, scale, scale, c);
        }
      }
      for (let r = 0; r < 7; r++) {
        for (let k = 0; k < 5; k++) {
          if (rows[r][k] === '#') {
            fillRect(cv, gx + k * scale, oy + r * scale, scale, scale, c);
          }
        }
      }
    }
  };
  if (shadowRgb) {
    const off = Math.max(1, Math.floor(scale * 0.75));
    drawPass(x + off, y + off, shadowRgb);
  }
  drawPass(x, y, rgb);
}

// ─── Elementos do Sertão de Quixadá ─────────────────────────────────────────

function drawSun(cv, cx, cy, r) {
  fillCircle(cv, cx, cy, r, col('y'));
  fillCircle(cv, cx + Math.floor(r * 0.2), cy - Math.floor(r * 0.2), Math.max(2, Math.floor(r * 0.45)), col('a'));
  // Raios cardinais e diagonais estilo 8-bit
  const m = col('m');
  const rayStart = r + 3;
  const rayLen = Math.max(3, Math.floor(r * 0.45));
  for (let d = rayStart; d < rayStart + rayLen; d++) {
    setPx(cv, cx + d, cy, m);
    setPx(cv, cx - d, cy, m);
    setPx(cv, cx, cy + d, m);
    setPx(cv, cx, cy - d, m);
  }
  const diagStart = Math.floor((r + 3) * 0.72);
  const diagLen = Math.max(2, Math.floor(rayLen * 0.65));
  for (let d = diagStart; d < diagStart + diagLen; d++) {
    setPx(cv, cx + d, cy + d, m);
    setPx(cv, cx - d, cy + d, m);
    setPx(cv, cx + d, cy - d, m);
    setPx(cv, cx - d, cy - d, m);
  }
}

/** Desenha um monólito/domo elíptico com topo iluminado, estrato e sombra lateral. */
function drawMonolith(cv, cx, hw, baseY, h, power, tones, arch = null) {
  const topC = col(tones.top);
  const bodyC = col(tones.body);
  const shadeC = col(tones.shade);
  const strataC = col(tones.strata);

  for (let x = cx - hw; x <= cx + hw; x++) {
    const u = (x - cx) / hw;
    const topY = Math.round(baseY - h * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(u), power))));
    const shaded = (x - cx) > hw * 0.3;
    for (let y = topY; y < baseY; y++) {
      if (arch) {
        const dx = x - arch.cx;
        const dy = y - arch.cy;
        const insideArch =
          Math.abs(dx) <= arch.r &&
          (dy >= 0 || dx * dx + dy * dy <= arch.r * arch.r) &&
          y <= arch.bottomY;
        if (insideArch) continue;
      }
      if (y === topY) setPx(cv, x, y, topC);
      else if (y % 9 === 4) setPx(cv, x, y, strataC);
      else setPx(cv, x, y, shaded ? shadeC : bodyC);
    }
  }
}

/** Silhueta da Pedra da Galinha Choca (base larga, pescoço estreito, cabeça e crista). */
function drawGalinhaChoca(cv, cx, baseY, scale = 1, tones) {
  drawMonolith(cv, cx, Math.round(32 * scale), baseY, Math.round(28 * scale), 3, tones);
  drawMonolith(cv, cx - Math.round(4 * scale), Math.round(14 * scale), baseY - Math.round(22 * scale), Math.round(20 * scale), 2, tones);
  drawMonolith(cv, cx + Math.round(10 * scale), Math.round(11 * scale), baseY - Math.round(34 * scale), Math.round(14 * scale), 2, tones);
  // Bico / crista
  fillRect(
    cv,
    cx + Math.round(16 * scale),
    baseY - Math.round(44 * scale),
    Math.round(7 * scale),
    Math.round(4 * scale),
    col(tones.top),
  );
}

/** Capela sertaneja em miniatura para colinas distantes. */
function drawMiniChapel(cv, cx, baseY) {
  fillRect(cv, cx - 5, baseY - 8, 11, 8, col('w'));
  fillRect(cv, cx + 5, baseY - 8, 1, 8, col('W'));
  fillRect(cv, cx - 1, baseY - 4, 2, 4, col('N'));
  fillRect(cv, cx - 4, baseY - 7, 2, 2, col('K'));
  const roof = [6, 5, 3, 1];
  roof.forEach((hw, k) => fillRect(cv, cx - hw, baseY - 9 - k, hw * 2 + 1, 1, col('t')));
  fillRect(cv, cx, baseY - 16, 1, 4, col('k'));
  fillRect(cv, cx - 1, baseY - 15, 3, 1, col('k'));
}

// ─── 1. icon0.png (128×128, PNG 8-bit indexado) ──────────────────────────────

function buildIcon0() {
  const W = 128;
  const H = 128;
  const cv = createRgbCanvas(W, H);

  // Céu sertanejo quente com dithering 8-bit
  fillRect(cv, 0, 0, W, 24, col('C'));
  ditherBand(cv, 0, 24, W, 10, col('C'), col('c'));
  fillRect(cv, 0, 34, W, 24, col('c'));
  ditherBand(cv, 0, 58, W, 10, col('c'), col('p'));
  fillRect(cv, 0, 68, W, 32, col('p'));

  // Sol sertanejo no quadrante superior direito (dentro do círculo seguro)
  drawSun(cv, 96, 30, 9);

  // Monólitos distantes de Quixadá atrás do horizonte
  const backTones = { top: 'v', body: 'l', shade: 'L', strata: 'T' };
  drawGalinhaChoca(cv, 32, 98, 0.72, backTones);
  drawMonolith(cv, 98, 28, 98, 22, 6, { top: 'o', body: 'O', shade: 't', strata: 'T' });

  // Chão de sertão (4 tiles de 32×32 = 128px de largura)
  for (let tx = 0; tx < 4; tx++) {
    drawSprite(cv, WORLD.tile_ground_top[tx % 2], tx * 32, 96, 1);
  }

  // Pardo Kidd ampliado (40×48 × 2 = 80×96) centralizado para caber na bolha circular do LiveArea
  drawSprite(cv, PARDO.pardo_idle[0], 24, 12, 2);

  // Itens icônicos flanqueando o herói (dentro do raio seguro do ícone)
  drawSprite(cv, WORLD.coin[0], 14, 56, 1);
  drawSprite(cv, WORLD.drop[0], 98, 54, 1);

  return cv;
}

// ─── 2. bg.png (840×500, PNG 8-bit indexado) ─────────────────────────────────

function buildBg() {
  // Desenha em grade 8-bit 420×250 e amplia 2× → 840×500 com pixels nítidos
  const LW = 420;
  const LH = 250;
  const cv = createRgbCanvas(LW, LH);

  // Céu sertanejo em faixas + dithering
  fillRect(cv, 0, 0, LW, 42, col('C'));
  ditherBand(cv, 0, 42, LW, 18, col('C'), col('c'));
  fillRect(cv, 0, 60, LW, 46, col('c'));
  ditherBand(cv, 0, 106, LW, 18, col('c'), col('p'));
  fillRect(cv, 0, 124, LW, 44, col('p'));
  fillRect(cv, 0, 168, LW, 26, col('P'));

  // Sol de Quixadá
  drawSun(cv, 344, 48, 17);

  // Serra e monólitos distantes (camada traseira)
  const serraTones = { top: 'v', body: 'l', shade: 'L', strata: 'T' };
  drawMonolith(cv, 165, 58, 176, 36, 6, serraTones);
  drawMonolith(cv, 255, 50, 176, 30, 2, serraTones);
  drawGalinhaChoca(cv, 72, 176, 1.35, serraTones);
  drawMonolith(
    cv,
    350,
    56,
    176,
    48,
    5,
    serraTones,
    { cx: 350, cy: 150, r: 12, bottomY: 176 },
  );

  // Colinas médias em ocre/terracota (emoldurando as laterais)
  const colinaTones = { top: 'o', body: 'O', shade: 't', strata: 'T' };
  drawMonolith(cv, 44, 72, 192, 26, 2, colinaTones);
  drawMonolith(cv, 195, 95, 192, 18, 2, colinaTones);
  drawMonolith(cv, 372, 84, 192, 24, 2, colinaTones);
  drawMiniChapel(cv, 195, 174);

  // Chão em primeiro plano (tiles reais 32×32)
  const groundY = 192;
  for (let tx = 0; tx < Math.ceil(LW / 32); tx++) {
    drawSprite(cv, WORLD.tile_ground_top[tx % 2], tx * 32, groundY, 1);
    drawSprite(cv, WORLD.tile_ground[tx % 2], tx * 32, groundY + 32, 1);
  }

  // Adereços e cena do sertão (mantendo o miolo central mais livre para o portão startup.png)
  drawSprite(cv, DECOR.mandacaru[0], 14, groundY - 56, 1);
  drawSprite(cv, DECOR.fence[0], 138, groundY - 24, 1);
  drawSprite(cv, DECOR.skull[0], 254, groundY - 12, 1);
  drawSprite(cv, WORLD.cactus_water[0], 304, groundY - 56, 1);
  drawSprite(cv, WORLD.mug[0], 362, groundY - 22, 1);

  // Pardo em pose de Soco da Caatinga à esquerda + arco de moedas/gota
  drawSprite(cv, PARDO.pardo_punch[0], 54, groundY - 40, 1);
  drawSprite(cv, PARDO.fist[0], 92, groundY - 24, 1);
  drawSprite(cv, DECOR.impact[0], 112, groundY - 28, 1);
  drawSprite(cv, WORLD.coin[0], 172, groundY - 58, 1);
  drawSprite(cv, WORLD.coin[1], 202, groundY - 68, 1);
  drawSprite(cv, WORLD.coin[2], 232, groundY - 58, 1);
  drawSprite(cv, WORLD.drop[0], 278, groundY - 38, 1);

  return upscaleCanvas(cv, 2);
}

// ─── 3. startup.png (280×158, PNG 8-bit indexado) ────────────────────────────

function buildStartup() {
  const W = 280;
  const H = 158;
  const cv = createRgbCanvas(W, H);

  // Moldura 8-bit externa (preto contorno + chanfro dourado/âmbar)
  fillRect(cv, 0, 0, W, H, col('k'));
  fillRect(cv, 2, 2, W - 4, H - 4, col('y'));
  fillRect(cv, 4, 4, W - 6, H - 6, col('O'));
  fillRect(cv, 4, 4, W - 8, H - 8, col('k'));

  const clip = { x0: 5, y0: 5, x1: W - 5, y1: H - 5 };

  // Fundo crepúsculo do sertão dentro da moldura (alto contraste para texto e herói)
  fillRect(cv, 5, 5, W - 10, 26, col('D'));
  ditherBand(cv, 5, 31, W - 10, 10, col('D'), col('B'));
  fillRect(cv, 5, 41, W - 10, 26, col('B'));
  ditherBand(cv, 5, 67, W - 10, 10, col('B'), col('T'));
  fillRect(cv, 5, 77, W - 10, 22, col('T'));
  ditherBand(cv, 5, 99, W - 10, 8, col('T'), col('O'));
  fillRect(cv, 5, 107, W - 10, 18, col('O'));

  // Estrelinhas discretas no céu superior
  for (const [sx, sy] of [[24, 14], [96, 12], [254, 15], [262, 34], [18, 36]]) {
    setPx(cv, sx, sy, col('a'), clip);
  }

  // Faixa de solo de Quixadá na base da moldura
  for (let tx = 0; tx < 9; tx++) {
    drawSprite(cv, WORLD.tile_ground_top[tx % 2], 5 + tx * 32, 123, 1, false, clip);
  }

  // Pardo Kidd ampliado 2× (80×96) no lado esquerdo
  drawSprite(cv, PARDO.pardo_idle[0], 14, 28, 2, false, clip);

  // Título em fonte 8-bit com sombra marcada
  drawText(cv, 'PARDO', 120, 15, 4, col('y'), col('k'));
  drawText(cv, 'KIDD', 134, 47, 4, col('w'), col('k'));
  drawText(cv, 'QUIXADÁ WORLD', 110, 81, 2, col('c'), col('k'));

  // Botão/plaqueta "INICIAR" no canto inferior direito
  const bx = 114;
  const by = 104;
  const bw = 148;
  const bh = 32;
  fillRect(cv, bx, by, bw, bh, col('k'));
  fillRect(cv, bx + 2, by + 2, bw - 4, bh - 4, col('e'));
  fillRect(cv, bx + 2, by + 2, bw - 4, 3, col('j'));
  fillRect(cv, bx + 2, by + bh - 5, bw - 4, 3, col('d'));
  // Pequena gota d'água ao lado do rótulo do botão
  drawSprite(cv, WORLD.drop[0], bx + 10, by + 6, 1);
  drawText(cv, 'INICIAR', bx + 34, by + 9, 2, col('w'), col('k'));

  return cv;
}

// ─── Encoder PNG puro (8-bit indexado / colormap, colorType = 3, sem alpha) ──

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body) >>> 0, 0);
  return Buffer.concat([len, body, crcBuf]);
}

function encodePngIndexed8(cv) {
  const { width, height, data } = cv;
  if (data.length !== width * height * 3) {
    throw new Error(`Tamanho de buffer RGB inválido: ${data.length}`);
  }

  // Constrói paleta PLTE (≤ 256 cores) e mapeia cada pixel RGB para seu índice 8-bit
  const colorToIndex = new Map();
  const paletteRgb = [];
  const raw = Buffer.alloc((width + 1) * height);

  for (let y = 0; y < height; y++) {
    const rowDst = y * (width + 1);
    raw[rowDst] = 0; // filtro None (0)
    const rowSrc = y * width * 3;
    for (let x = 0; x < width; x++) {
      const si = rowSrc + x * 3;
      const r = data[si];
      const g = data[si + 1];
      const b = data[si + 2];
      const key = (r << 16) | (g << 8) | b;
      let idx = colorToIndex.get(key);
      if (idx === undefined) {
        idx = paletteRgb.length / 3;
        if (idx >= 256) {
          throw new Error(`Imagem excede 256 cores para PNG 8-bit indexado do PS Vita`);
        }
        colorToIndex.set(key, idx);
        paletteRgb.push(r, g, b);
      }
      raw[rowDst + 1 + x] = idx;
    }
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bitDepth = 8
  ihdr[9] = 3; // colorType = 3 (8-bit indexed/colormap — exigido pelo ScePromoterUtil do PS Vita)
  ihdr[10] = 0; // compressão zlib padrão
  ihdr[11] = 0; // filtro adaptativo padrão
  ihdr[12] = 0; // sem entrelaçamento

  const plte = Buffer.from(paletteRgb);
  const idat = deflateSync(raw, { level: 9 });
  return {
    png: Buffer.concat([
      signature,
      makeChunk('IHDR', ihdr),
      makeChunk('PLTE', plte),
      makeChunk('IDAT', idat),
      makeChunk('IEND', Buffer.alloc(0)),
    ]),
    colors: paletteRgb.length / 3,
  };
}

function writePng(relPath, cv) {
  const absPath = resolve(ROOT, relPath);
  mkdirSync(dirname(absPath), { recursive: true });
  const { png, colors } = encodePngIndexed8(cv);
  writeFileSync(absPath, png);
  console.log(
    `[livearea] Gerado ${relPath} (${cv.width}x${cv.height}, 8-bit indexed, ${colors} cores, ${png.length} bytes)`,
  );
}

writePng('vita/sce_sys/icon0.png', buildIcon0());
writePng('vita/sce_sys/livearea/contents/bg.png', buildBg());
writePng('vita/sce_sys/livearea/contents/startup.png', buildStartup());
