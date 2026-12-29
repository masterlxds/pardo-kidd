import type { Background } from '../core/types';
import { RENDER_SCALE, TILE, VIEW_H, VIEW_W } from '../core/constants';

/*
 * Parallax da Fase 8 — "Data Center Infinito (Preso no Prompt)".
 *
 * 100% Canvas 2D procedural e determinístico (zero Math.random), sem assets externos.
 * Todas as camadas estruturais são pré-renderizadas uma única vez em canvases offscreen
 * na escala RENDER_SCALE (2×) com imageSmoothingEnabled = false.
 *
 * Mapa novo: 250 colunas × 14 linhas (cols 0..249):
 *  - Ato 1 (cols 0..49):
 *      • Externo — Pátio do Protesto (cols 0..17): pôr do sol roxo-alaranjado seco de Quixadá,
 *        silhueta dos monólitos e Pedra da Galinha Choca, terra rachada com poça secando,
 *        adutoras metálicas gigantes puxando a última água azul para a fachada monumental
 *        do Data Center da Muse à direita.
 *      • Transição suave (centerCol 16.5 → 23.5) para o Lobby Verde-Terminal (cols 18..49).
 *  - Ato 2 (cols 50..107): Corredor Frio Azul/Ciano — racks em perspectiva, dutos azuis
 *    de refrigeração e tubulações de vidro com água azul correndo ao fundo.
 *  - Ato 3 (cols 108..167): Fornalha de GPUs (Âmbar/Vermelho) — calor intenso atrás das grades,
 *    ventoinhas gigantes girando em silhueta ao longe e névoa térmica subindo.
 *  - Ato 4 (cols 168..229): Cluster de Treinamento AGI (Roxo/Magenta/Neon) — catedral de
 *    servidores neurais, fluxos de dados e telões distantes com gráficos de perda/temperatura.
 *  - Ato 5 (cols 230..249): Reservatório Central / Arena do Muse (Azul-Profundo com Domo Crio)
 *    — paredões curvos de aço, janelões circulares com tanques de água azul iluminada atrás
 *    e iluminação dramática de arena.
 *
 * 4 camadas:
 *  1. Fundo distante (0.12×)
 *  2. Plano médio (0.35×): passarelas, vigas, turbinas de parede e dutos de fibra com pulsos
 *  3. Detalhes dinâmicos determinísticos (LEDs, água, ventoinhas, telões, fluxos neurais)
 *  4. Primeiro plano sutil (1.15×): poucos cabos finos + poeira fria azul ou brasas (alfa <= 0.35)
 */

const S = RENDER_SCALE;
/** Margem superior (lógica) dos canvases para absorver o deslocamento vertical da câmera. */
const MT = 44;
/** Altura lógica total das camadas de fundo e plano médio. */
const LH = 240;
/** camY típico com o Pardo no chão (14 * 16 - 180 = 44). */
const BASE_CAM_Y = 44;
/** Linha do piso em tela com camY = BASE_CAM_Y (topo dos tiles da linha 11 fica em y = 132). */
const GY = 136;

const P_FAR = 512;
const P_MID = 384;
const P_FG = 420;

const EXT_FAR_W = 560;
const EXT_MID_W = 640;
/** Posição inicial da fachada monumental da Muse no plano médio exterior (em camX = 0). */
const FACADE_X = 226;
/** Centro horizontal (mundo) da Arena do Muse no Ato 5 (cols 230..249 → centro em col 240). */
const ARENA_WORLD_CX = 240 * TILE;
const ARENA_W = 384;

type Rnd = () => number;
type Ctx = CanvasRenderingContext2D;
type Cv = HTMLCanvasElement;
type Rgb = readonly [number, number, number];

// ─── paletas dos atos interiores (luminância média controlada ~15–26%) ───────

interface ActPalette {
  readonly wallTop: string;
  readonly wallBot: string;
  readonly backRack: string;
  readonly rack: string;
  readonly rackDark: string;
  readonly edge: string;
  readonly slot: string;
  readonly duct: string;
  readonly ductDark: string;
  readonly glow: Rgb;
  readonly ledA: string;
  readonly ledB: string;
  readonly ledC: string;
  readonly fiber: string;
  readonly rail: string;
}

/**
 * 0: Lobby Verde-Terminal · 1: Corredor Frio Azul/Ciano · 2: Fornalha de GPUs Âmbar/Vermelho
 * 3: Cluster AGI Roxo/Magenta/Neon · 4: Reservatório / Arena do Muse Azul-Profundo.
 */
const ACT_PALETTES: readonly ActPalette[] = [
  {
    wallTop: '#0d201a', wallBot: '#16352b', backRack: '#112921',
    rack: '#1c3e32', rackDark: '#0b1b16', edge: '#2f6550', slot: '#0d211b',
    duct: '#1b3a30', ductDark: '#0f231d',
    glow: [60, 224, 152], ledA: '#3ef095', ledB: '#a6ed6e', ledC: '#e8b654',
    fiber: '#36dc92', rail: '#254c3e',
  },
  {
    wallTop: '#0c1c30', wallBot: '#163050', backRack: '#10243d',
    rack: '#1b3759', rackDark: '#0b192b', edge: '#2f5f8f', slot: '#0d1e34',
    duct: '#1a3a5e', ductDark: '#0f243b',
    glow: [76, 198, 255], ledA: '#42cbff', ledB: '#7bf2dc', ledC: '#cbeeff',
    fiber: '#3ec2ff', rail: '#254b72',
  },
  {
    wallTop: '#24100b', wallBot: '#3a1a10', backRack: '#2a140d',
    rack: '#3f2016', rackDark: '#1b0c08', edge: '#753924', slot: '#22100b',
    duct: '#472417', ductDark: '#26120c',
    glow: [255, 118, 48], ledA: '#ffa440', ledB: '#ff5a3a', ledC: '#ffd77d',
    fiber: '#ff7a36', rail: '#592c1d',
  },
  {
    wallTop: '#160c2b', wallBot: '#261447', backRack: '#1c1036',
    rack: '#2c1a4f', rackDark: '#120924', edge: '#54338f', slot: '#160c2b',
    duct: '#311d57', ductDark: '#1a0f30',
    glow: [198, 98, 255], ledA: '#c678ff', ledB: '#ff5ec4', ledC: '#58e4ff',
    fiber: '#d66bff', rail: '#412770',
  },
  {
    wallTop: '#09172b', wallBot: '#102744', backRack: '#0d1f38',
    rack: '#152f50', rackDark: '#081424', edge: '#2b5987', slot: '#0a1a2e',
    duct: '#163152', ductDark: '#0b1b30',
    glow: [78, 192, 255], ledA: '#54c4ff', ledB: '#86fae3', ledC: '#cfe8ff',
    fiber: '#4db8f0', rail: '#21466d',
  },
];

/** Coluna do centro da câmera → ato interior fracionário (0..4). */
const ACT_KEYS: readonly (readonly [col: number, act: number])[] = [
  [0, 0], [44, 0], [56, 1], [102, 1], [114, 2],
  [162, 2], [174, 3], [224, 3], [234, 4], [260, 4],
];

function smoothstep(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

function actAt(camX: number): number {
  const col = (camX + VIEW_W / 2) / TILE;
  for (let i = 0; i < ACT_KEYS.length - 1; i++) {
    const a = ACT_KEYS[i];
    const b = ACT_KEYS[i + 1];
    if (!a || !b) break;
    if (col <= b[0]) {
      const t = (col - a[0]) / Math.max(1, b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * smoothstep(t);
    }
  }
  return 4;
}

/** Peso do exterior de Quixadá: 1 em cols 0..17, crossfade limpo até col 23.5. */
function exteriorAlphaAt(camX: number): number {
  const centerCol = (camX + VIEW_W / 2) / TILE;
  if (centerCol <= 16.5) return 1;
  if (centerCol >= 23.5) return 0;
  return 1 - smoothstep((centerCol - 16.5) / 7);
}

// ─── utilidades determinísticas ──────────────────────────────────────────────

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function mulberry32(seed: number): Rnd {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hash 2D determinístico em [0, 1). */
function h2(x: number, y: number, seed: number): number {
  let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
function bayer(x: number, y: number): number {
  return ((BAYER[(y & 3) * 4 + (x & 3)] ?? 0) + 0.5) / 16;
}

const snap = (v: number): number => Math.round(v * S) / S;

function rgbOf(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, a: number): string {
  const [r, g, b] = rgbOf(hex);
  return `rgba(${r},${g},${b},${a.toFixed(3)})`;
}

function rgbaRgb(rgb: Rgb, a: number): string {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a.toFixed(3)})`;
}

// ─── primitivas pixel-art em escala 2× ───────────────────────────────────────

function mk(w: number, h: number, margin: number): { cv: Cv; c: Ctx } {
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * S);
  cv.height = Math.round(h * S);
  const c = cv.getContext('2d');
  if (!c) throw new Error('Canvas 2D indisponível para o cenário do data center');
  c.imageSmoothingEnabled = false;
  c.scale(S, S);
  c.translate(0, margin);
  return { cv, c };
}

function R(c: Ctx, x: number, y: number, w: number, h: number, col: string): void {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rw = Math.round(w);
  const rh = Math.round(h);
  if (rw <= 0 || rh <= 0) return;
  c.fillStyle = col;
  c.fillRect(rx, ry, rw, rh);
}

/** Linha pixelada nítida feita de blocos inteiros. */
function pline(c: Ctx, x0: number, y0: number, x1: number, y1: number, w: number, col: string): void {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
  const bw = Math.max(1, Math.round(w));
  const half = bw / 2;
  c.fillStyle = col;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    c.fillRect(Math.round(x0 + (x1 - x0) * t - half), Math.round(y0 + (y1 - y0) * t - half), bw, bw);
  }
}

/** Disco pixelado sólido usando faixas horizontais (zero anti-aliasing). */
function pdisc(c: Ctx, cx: number, cy: number, r: number, col: string): void {
  const rr = Math.round(r);
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  c.fillStyle = col;
  for (let dy = -rr; dy <= rr; dy++) {
    const half = Math.floor(Math.sqrt(rr * rr - dy * dy));
    c.fillRect(icx - half, icy + dy, half * 2 + 1, 1);
  }
}

/** Anel pixelado de espessura `thick`. */
function pring(c: Ctx, cx: number, cy: number, rOuter: number, thick: number, col: string): void {
  const ro = Math.round(rOuter);
  const ri = Math.max(0, ro - Math.max(1, Math.round(thick)));
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  c.fillStyle = col;
  for (let dy = -ro; dy <= ro; dy++) {
    const ho = Math.floor(Math.sqrt(ro * ro - dy * dy));
    if (Math.abs(dy) >= ri) {
      c.fillRect(icx - ho, icy + dy, ho * 2 + 1, 1);
    } else {
      const hi = Math.floor(Math.sqrt(ri * ri - dy * dy));
      const w = ho - hi;
      if (w > 0) {
        c.fillRect(icx - ho, icy + dy, w, 1);
        c.fillRect(icx + hi + 1, icy + dy, w, 1);
      }
    }
  }
}

/** Dither ordenado 4×4 entre duas faixas de cor. */
function ditherBand(c: Ctx, w: number, y0: number, h: number, colTop: string, colBot: string): void {
  c.fillStyle = colTop;
  c.fillRect(0, y0, w, h);
  c.fillStyle = colBot;
  for (let y = 0; y < h; y++) {
    const t = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      if (bayer(x, y0 + y) < t) c.fillRect(x, y0 + y, 1, 1);
    }
  }
}

function rep(c: Ctx, period: number, fn: () => void): void {
  for (const dx of [0, -period]) {
    c.save();
    c.translate(dx, 0);
    fn();
    c.restore();
  }
}

function drawTiled(ctx: Ctx, img: Cv, period: number, offset: number, y: number): void {
  const w = img.width / S;
  const h = img.height / S;
  for (let x = -mod(offset, period); x < VIEW_W; x += period) {
    ctx.drawImage(img, snap(x), snap(y), w, h);
  }
}

// ─── metadados animados (100% determinísticos) ───────────────────────────────

interface Led {
  readonly x: number;
  readonly y: number;
  /** 0/1/2 = ledA/ledB/ledC; 3 = cursor de terminal (4×2); 4 = barrinha de dado (3×1) */
  readonly kind: 0 | 1 | 2 | 3 | 4;
  readonly phase: number;
  readonly rate: number;
  readonly duty: number;
}

interface FanSpec {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly blades: number;
  readonly speed: number;
  readonly phase: number;
  readonly color: string;
  readonly hubColor: string;
  readonly glowRgb?: Rgb;
}

interface FiberLine {
  readonly y: number;
  readonly h: number;
  readonly color: string;
  readonly speed: number;
  readonly spacing: number;
  readonly phase: number;
  readonly dir: 1 | -1;
}

interface GlassPipe {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly vertical: boolean;
  readonly speed: number;
  readonly phase: number;
}

interface ScreenSpec {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly kind: 'loss' | 'temp';
  readonly phase: number;
}

interface ParticleSpec {
  readonly x: number;
  readonly y: number;
  readonly speed: number;
  readonly drift: number;
  readonly size: 1 | 2;
  readonly phase: number;
}

interface NeuralTrack {
  readonly x: number;
  readonly y: number;
  readonly len: number;
  readonly vertical: boolean;
  readonly color: string;
  readonly speed: number;
  readonly phase: number;
}

function ledKind(v: number): 0 | 1 | 2 {
  return v < 0.62 ? 0 : v < 0.85 ? 1 : 2;
}

// ─── EXTERIOR: Sertão árido de Quixadá + adutoras + fachada da Muse ──────────

interface Mass {
  readonly cx: number;
  readonly hw: number;
  readonly base: number;
  readonly h: number;
  readonly p: number;
}

function massTop(m: Mass, x: number): number | null {
  const u = (x - m.cx) / m.hw;
  if (Math.abs(u) > 1) return null;
  return Math.round(m.base - m.h * Math.sqrt(1 - Math.pow(Math.abs(u), m.p)));
}

function buildExtFar(): Cv {
  const { cv, c } = mk(EXT_FAR_W, LH, MT);
  const horizon = 94;

  // Céu crepuscular roxo-alaranjado seco (em faixas com dither pixelado).
  R(c, 0, -MT, EXT_FAR_W, MT + 18, '#20122c');
  ditherBand(c, EXT_FAR_W, 18, 12, '#20122c', '#361a39');
  R(c, 0, 30, EXT_FAR_W, 16, '#361a39');
  ditherBand(c, EXT_FAR_W, 46, 12, '#361a39', '#5a283f');
  R(c, 0, 58, EXT_FAR_W, 12, '#5a283f');
  ditherBand(c, EXT_FAR_W, 70, 10, '#5a283f', '#893f34');
  R(c, 0, 80, EXT_FAR_W, 8, '#893f34');
  ditherBand(c, EXT_FAR_W, 88, 6, '#893f34', '#aa5b3a');
  R(c, 0, horizon, EXT_FAR_W, LH - MT - horizon, '#3b1f16');

  // Estrelas tênues no topo roxo.
  for (let i = 0; i < 42; i++) {
    const sx = Math.floor(h2(i, 1, 701) * (EXT_FAR_W - 140));
    const sy = Math.floor(h2(i, 2, 702) * 44) - 4;
    if (sy > -12) R(c, sx, sy, 1, 1, h2(i, 3, 703) > 0.65 ? '#e4c2d8' : '#8a6b8f');
  }

  // Nuvens secas compridas em silhueta crepuscular.
  const clouds: readonly (readonly [number, number, number, number])[] = [
    [22, 42, 46, 3], [148, 36, 54, 4], [76, 58, 36, 2], [186, 54, 28, 2],
  ];
  for (const [cx, cy, cw, ch] of clouds) {
    R(c, cx, cy, cw, ch, '#6e3242');
    R(c, cx + 4, cy - 2, cw - 12, 2, '#4d233a');
    R(c, cx + 2, cy + ch, cw - 4, 1, '#9b4f3a');
  }

  // Sol baixo poeirento se pondo atrás da serra de Quixadá.
  const sunX = 114;
  const sunY = 74;
  pdisc(c, sunX, sunY, 22, 'rgba(205,98,58,0.22)');
  pdisc(c, sunX, sunY, 17, '#c7663c');
  pdisc(c, sunX, sunY, 13, '#de8a4c');
  pdisc(c, sunX, sunY, 7, '#eab36a');
  // Linhas horizontais de mormaço cortando o sol.
  R(c, sunX - 18, sunY + 5, 36, 1, 'rgba(90,40,63,0.45)');
  R(c, sunX - 16, sunY + 9, 32, 1, 'rgba(137,63,52,0.55)');

  // Silhueta distante dos monólitos de Quixadá (inclui Pedra da Galinha Choca + arco natural).
  const masses: readonly Mass[] = [
    // Mesa oeste
    { cx: 18, hw: 24, base: horizon + 3, h: 24, p: 6 },
    // Serra baixa
    { cx: 60, hw: 28, base: horizon + 3, h: 11, p: 3 },
    // Pedra da Galinha Choca: corpo arredondado + "cabeça" saliente à direita
    { cx: 108, hw: 18, base: horizon + 3, h: 42, p: 2 },
    { cx: 132, hw: 8, base: horizon - 4, h: 17, p: 2 },
    // Agulha rochosa
    { cx: 164, hw: 9, base: horizon + 3, h: 31, p: 3 },
    // Monólito com arco natural à direita
    { cx: 196, hw: 18, base: horizon + 3, h: 35, p: 6 },
  ];
  for (let x = 0; x < 260; x++) {
    const t = (x / 260) * Math.PI * 2;
    let top = Math.round(horizon - 7 - 2.5 * Math.sin(3 * t) - 1.5 * Math.sin(7 * t + 0.8));
    let onMass = false;
    let shaded = false;
    for (const m of masses) {
      const mt = massTop(m, x);
      if (mt !== null && mt < top) {
        top = mt;
        onMass = true;
        shaded = x - m.cx > m.hw * 0.28;
      }
    }
    const h = horizon + 3 - top;
    R(c, x, top, 1, h, onMass ? (shaded ? '#25121d' : '#351c29') : '#2e1824');
    // Luz de recorte quente do pôr do sol no topo das rochas.
    R(c, x, top, 1, 1, onMass ? (shaded ? '#5a2d33' : '#9c5138') : '#753831');
    if (onMass) {
      for (let y = top + 7; y < horizon; y += 8) {
        if (h2(x, y, 811) > 0.35) R(c, x, y, 1, 1, '#24121b');
      }
    }
  }
  // Recorte do arco natural no monólito em x = 196.
  pdisc(c, 196, horizon - 4, 5, '#893f34');
  R(c, 191, horizon - 4, 10, 6, '#893f34');

  // Colina baixa escura na frente da serra para dar profundidade.
  for (let x = 0; x < 260; x++) {
    const top = Math.round(97 + 2 * Math.sin(x * 0.045) + Math.sin(x * 0.11 + 1.2));
    R(c, x, top, 1, horizon + 12 - top, '#2b1613');
    R(c, x, top, 1, 1, '#5d3124');
  }

  // Mega-complexo distante do Data Center da Muse erguendo-se na direita.
  R(c, 224, 4, EXT_FAR_W - 224, 134, '#131926');
  R(c, 224, 4, 2, 134, '#364663');
  R(c, 224, 4, EXT_FAR_W - 224, 2, '#2d3b54');
  // Torres de resfriamento e chaminés de exaustão ao longe.
  for (const tx of [250, 286, 336, 384]) {
    R(c, tx, -18, 18, 24, '#171f30');
    R(c, tx, -18, 2, 24, '#2d3b54');
    R(c, tx + 3, -15, 12, 2, 'rgba(62,216,148,0.28)');
    // Vapor térmico pálido subindo das chaminés.
    for (let s = 0; s < 5; s++) {
      R(c, tx + 2 + s * 2, -23 - s * 5, 14 - s, 4, `rgba(170,130,140,${(0.14 - s * 0.022).toFixed(3)})`);
    }
  }
  // Aletas e janelinhas discretas no complexo distante.
  for (let x = 236; x < EXT_FAR_W; x += 24) {
    R(c, x, 12, 2, 120, '#0d121c');
    for (let y = 20; y < 90; y += 12) {
      if (h2(x, y, 819) > 0.32) {
        R(c, x + 6, y, 10, 2, h2(x, y, 820) > 0.72 ? 'rgba(66,204,255,0.24)' : 'rgba(56,220,148,0.2)');
      }
    }
  }

  // Solo árido distante + terra rachada seca até o piso.
  R(c, 0, 101, 240, LH - MT - 101, '#3f2218');
  R(c, 0, 101, 240, 1, '#6f3d28');
  for (let i = 0; i < 90; i++) {
    const px = Math.floor(h2(i, 4, 830) * 234);
    const py = 104 + Math.floor(h2(i, 5, 831) * 32);
    R(c, px, py, 3 + Math.floor(h2(i, 6, 832) * 7), 1, h2(i, 7, 833) > 0.5 ? '#542e20' : '#2e1710');
  }
  // Rede de rachaduras profundas no chão seco.
  const rnd = mulberry32(8840);
  for (let k = 0; k < 14; k++) {
    let cx = 6 + Math.floor(rnd() * 212);
    let cy = 105 + Math.floor(rnd() * 26);
    for (let seg = 0; seg < 10; seg++) {
      const nx = cx + Math.floor(rnd() * 7) - 2;
      const ny = cy + Math.floor(rnd() * 4) - 1;
      pline(c, cx, cy, nx, ny, 1, '#1a0c08');
      if (seg === 4) {
        pline(c, nx, ny, nx + 5, ny + 4, 1, '#1a0c08');
      }
      cx = nx;
      cy = ny;
    }
  }

  // Mandacarus secos em silhueta longe (lembrança de Quixadá).
  const cacti: readonly (readonly [number, number, number])[] = [
    [34, 104, 11], [82, 106, 13], [150, 105, 10], [182, 107, 12],
  ];
  for (const [x, base, h] of cacti) {
    R(c, x, base - h, 2, h, '#221413');
    R(c, x - 3, base - Math.floor(h * 0.6), 3, 2, '#221413');
    R(c, x - 3, base - Math.floor(h * 0.6) - 4, 2, 5, '#221413');
    R(c, x + 2, base - Math.floor(h * 0.4), 3, 2, '#221413');
    R(c, x + 3, base - Math.floor(h * 0.4) - 3, 2, 4, '#221413');
  }

  // Poça final do açude secando à esquerda (a última água azul sendo sugada).
  R(c, 10, 118, 66, 9, '#23120c');
  R(c, 14, 119, 58, 7, '#0f3959');
  R(c, 18, 120, 48, 5, '#196394');
  R(c, 24, 121, 32, 2, '#3ba5df');
  R(c, 28, 121, 14, 1, '#84d8ff');

  return cv;
}

function buildExtMid(): { cv: Cv; pipes: GlassPipe[]; leds: Led[] } {
  const { cv, c } = mk(EXT_MID_W, LH, MT);
  const pipes: GlassPipe[] = [];
  const leds: Led[] = [];

  // Estação de bombeamento na poça à esquerda (suga a água de Quixadá).
  R(c, 18, 100, 26, 26, '#232c3d');
  R(c, 18, 100, 26, 2, '#475773');
  R(c, 18, 100, 2, 26, '#39465e');
  R(c, 21, 122, 6, 12, '#18202e');
  R(c, 33, 122, 6, 12, '#18202e');
  // Tanque/visor da bomba.
  R(c, 23, 105, 16, 10, '#0f3959');
  R(c, 24, 106, 14, 8, '#1a6da6');
  R(c, 25, 107, 12, 2, '#5cc6ff');
  // Tubo de sucção descendo até a poça d'água.
  R(c, 10, 82, 8, 42, '#2d374a');
  R(c, 11, 82, 2, 42, '#536482');
  R(c, 8, 118, 12, 4, '#475773');

  // ── Adutora metálica gigante SUPERIOR (y = 76..89), atravessa o sertão até a Muse ──
  const topY = 76;
  const topH = 13;
  // Torres/cavaletes metálicos de sustentação.
  for (const sx of [52, 104, 156, 204]) {
    R(c, sx, topY + topH, 3, GY - (topY + topH), '#1c2330');
    R(c, sx + 9, topY + topH, 3, GY - (topY + topH), '#141924');
    pline(c, sx + 2, topY + topH + 2, sx + 10, topY + topH + 20, 1, '#2b364a');
    pline(c, sx + 10, topY + topH + 2, sx + 2, topY + topH + 20, 1, '#2b364a');
    pline(c, sx + 2, topY + topH + 22, sx + 10, GY - 2, 1, '#252f42');
    R(c, sx - 2, topY - 2, 16, 4, '#364359');
    R(c, sx - 2, topY + topH - 2, 16, 4, '#283347');
  }
  // Corpo da adutora superior.
  R(c, -10, topY, FACADE_X + 16, topH, '#2c3648');
  R(c, -10, topY, FACADE_X + 16, 2, '#566887');
  R(c, -10, topY + 2, FACADE_X + 16, 2, '#3d4c66');
  R(c, -10, topY + topH - 3, FACADE_X + 16, 3, '#1a212e');
  // Flanges / anéis com rebites.
  for (let fx = 16; fx < FACADE_X + 6; fx += 34) {
    R(c, fx, topY - 2, 4, topH + 4, '#3f4f6b');
    R(c, fx + 1, topY - 2, 1, topH + 4, '#6b7fa3');
    R(c, fx + 3, topY - 2, 1, topH + 4, '#1b2230');
  }
  // Janelas de vidro na adutora mostrando a água azul roubada correndo pra direita.
  for (const wx of [28, 72, 122, 174]) {
    R(c, wx, topY + 3, 22, 7, '#0c2c45');
    R(c, wx, topY + 3, 22, 1, '#1d699e');
    pipes.push({ x: wx, y: topY + 4, w: 22, h: 5, vertical: false, speed: 34, phase: wx * 0.05 });
  }
  // Seta metálica discreta indicando sucção → direita.
  for (const ax of [62, 114, 164]) {
    R(c, ax, topY + 6, 4, 1, '#84b8e0');
    R(c, ax + 2, topY + 5, 1, 3, '#84b8e0');
  }

  // ── Adutora metálica INFERIOR (y = 104..113) saindo da bomba ──
  const botY = 104;
  const botH = 9;
  R(c, 42, botY, FACADE_X - 36, botH, '#252e40');
  R(c, 42, botY, FACADE_X - 36, 2, '#495975');
  R(c, 42, botY + botH - 2, FACADE_X - 36, 2, '#161c28');
  for (let fx = 64; fx < FACADE_X + 2; fx += 40) {
    R(c, fx, botY - 1, 3, botH + 2, '#3a4861');
    R(c, fx + 1, botY - 1, 1, botH + 2, '#627494');
  }
  for (const wx of [80, 140, 194]) {
    R(c, wx, botY + 2, 18, 5, '#0b2a42');
    pipes.push({ x: wx, y: botY + 3, w: 18, h: 3, vertical: false, speed: 44, phase: wx * 0.09 });
  }

  // Curva metálica ligando tubo de sucção vertical à adutora superior.
  R(c, 8, topY, 14, 13, '#3c4a63');
  R(c, 10, topY + 2, 10, 9, '#2c3648');

  // ── FACHADA MONUMENTAL DO DATA CENTER DA MUSE (à direita, soldada às adutoras!) ──
  const fx = FACADE_X;
  R(c, fx, -MT, EXT_MID_W - fx, LH, '#141a26');
  // Borda chanfrada monumental à esquerda.
  R(c, fx, -MT, 5, LH, '#263247');
  R(c, fx, -MT, 2, LH, '#465878');
  // Moldura horizontal brutalista no alto.
  R(c, fx + 2, 14, EXT_MID_W - fx, 6, '#1f283b');
  R(c, fx + 2, 14, EXT_MID_W - fx, 1, '#4b5f80');
  R(c, fx + 2, 20, EXT_MID_W - fx, 2, '#0d121c');

  // Faixa-letreiro / emblema estilizado "M" da Muse (pixel-art discreto).
  const mx = fx + 20;
  const my = 28;
  R(c, mx - 6, my - 3, 56, 26, '#0d1622');
  R(c, mx - 6, my - 3, 56, 1, '#2f5c52');
  R(c, mx - 6, my + 22, 56, 1, '#2f5c52');
  // Letra "M" estilizada em neon verde-ciano moderado.
  const mCol = '#35d198';
  R(c, mx, my + 2, 3, 15, mCol);
  R(c, mx + 14, my + 2, 3, 15, mCol);
  pline(c, mx + 2, my + 4, mx + 8, my + 12, 2, mCol);
  pline(c, mx + 15, my + 4, mx + 8, my + 12, 2, mCol);
  // Linhas estilizadas "MUSE" / status à direita do emblema.
  R(c, mx + 22, my + 4, 20, 2, 'rgba(66,204,255,0.65)');
  R(c, mx + 22, my + 9, 16, 2, 'rgba(62,230,152,0.52)');
  R(c, mx + 22, my + 14, 12, 2, 'rgba(62,230,152,0.34)');

  // Grelhas laterais e painéis verticais de aço na fachada.
  for (let px = fx + 12; px < EXT_MID_W; px += 32) {
    R(c, px, 60, 2, GY - 60, '#0c111a');
    R(c, px + 2, 60, 1, GY - 60, '#2a374f');
  }
  for (let gy = 58; gy < 72; gy += 3) {
    R(c, fx + 14, gy, 54, 1, '#0c1018');
  }

  // Bocais circulares monumentais onde as duas adutoras engatam na parede da Muse.
  pdisc(c, fx + 5, topY + 6, 12, '#344259');
  pdisc(c, fx + 5, topY + 6, 9, '#192230');
  pring(c, fx + 5, topY + 6, 12, 2, '#5a6e8f');
  R(c, fx - 2, topY - 1, 8, topH + 2, '#40506b');
  leds.push({ x: fx + 8, y: topY - 6, kind: 2, phase: 0.2, rate: 1.4, duty: 0.5 });

  pdisc(c, fx + 5, botY + 4, 8, '#303e54');
  pdisc(c, fx + 5, botY + 4, 5, '#151c29');
  R(c, fx - 2, botY - 1, 6, botH + 2, '#3c4c66');

  // Pórtico industrial aberto mostrando o brilho verde-terminal do Lobby lá dentro.
  const px = fx + 36;
  const py = 86;
  R(c, px - 4, py - 4, 62, GY - py + 8, '#232f42');
  R(c, px - 4, py - 4, 62, 3, '#4b6080');
  R(c, px, py, 54, GY - py + 4, '#081812');
  // Luz verde-terminal vazando suavemente da entrada.
  const entry = c.createLinearGradient(px, py, px, GY);
  entry.addColorStop(0, 'rgba(54,218,148,0.22)');
  entry.addColorStop(1, 'rgba(54,218,148,0.06)');
  c.fillStyle = entry;
  c.fillRect(px, py, 54, GY - py);
  // Silhueta de racks lá dentro do pórtico para dar continuidade com o Ato 1!
  for (let rx = px + 6; rx < px + 50; rx += 14) {
    R(c, rx, py + 8, 10, GY - py - 8, '#102820');
    R(c, rx + 2, py + 14, 6, 1, '#2d6e54');
    R(c, rx + 2, py + 20, 6, 1, '#2d6e54');
    leds.push({ x: rx + 7, y: py + 14, kind: 0, phase: rx * 0.07, rate: 0.9, duty: 0.65 });
  }
  // Faixa de alerta diagonal discreta na soleira superior do pórtico.
  for (let sx = px; sx < px + 54; sx += 8) {
    R(c, sx, py - 2, 4, 2, '#9e7030');
  }

  // Continuação direita da fachada (para nunca faltar cobertura durante o crossfade).
  for (let ox = fx + 108; ox < EXT_MID_W - 20; ox += 48) {
    R(c, ox, 28, 30, 14, '#0c1c18');
    R(c, ox + 2, 30, 26, 10, 'rgba(48,196,136,0.24)');
    R(c, ox, 66, 30, 48, '#102420');
    for (let y = 72; y < 110; y += 8) {
      R(c, ox + 4, y, 22, 3, '#0a1714');
    }
  }

  // Base de concreto abaixo da linha do piso (caso câmera desça ou haja abertura).
  R(c, fx, GY, EXT_MID_W - fx, LH - MT - GY, '#101520');

  return { cv, pipes, leds };
}

// ─── INTERIOR: Fundo distante por Ato (0.12×) ────────────────────────────────

interface FarActBundle {
  readonly cv: Cv;
  readonly leds: Led[];
  readonly fans: FanSpec[];
  readonly pipes: GlassPipe[];
  readonly screens: ScreenSpec[];
  readonly neuralTracks: NeuralTrack[];
}

function paintWallBase(c: Ctx, p: ActPalette): void {
  const wall = c.createLinearGradient(0, -MT, 0, GY);
  wall.addColorStop(0, p.wallTop);
  wall.addColorStop(1, p.wallBot);
  c.fillStyle = wall;
  c.fillRect(0, -MT, P_FAR, GY + MT);
  R(c, 0, -MT, P_FAR, MT + 12, p.rackDark);
  R(c, 0, 12, P_FAR, 2, rgba(p.edge, 0.42));
  // Piso elevado escuro com reflexo sutil.
  R(c, 0, GY, P_FAR, LH - MT - GY, p.wallTop);
  R(c, 0, GY, P_FAR, 1, rgbaRgb(p.glow, 0.32));
  for (const fy of [GY + 10, GY + 24, GY + 40]) {
    R(c, 0, fy, P_FAR, 1, rgba(p.edge, 0.22));
  }
  for (let x = 0; x < P_FAR; x += 32) {
    R(c, x, GY, 1, LH - MT - GY, rgba(p.edge, 0.14));
  }
}

function paintCeilingLamp(c: Ctx, x: number, w: number, p: ActPalette, strength = 0.26): void {
  R(c, x, 13, w, 2, rgbaRgb(p.glow, strength + 0.14));
  const cone = c.createLinearGradient(0, 15, 0, 68);
  cone.addColorStop(0, rgbaRgb(p.glow, strength * 0.32));
  cone.addColorStop(1, rgbaRgb(p.glow, 0));
  c.fillStyle = cone;
  c.fillRect(x - 6, 15, w + 12, 53);
}

/** Ato 1 — Lobby Verde-Terminal (racks, monitores CRT e corredores). */
function buildLobbyFar(p: ActPalette): FarActBundle {
  const { cv, c } = mk(P_FAR, LH, MT);
  const leds: Led[] = [];
  paintWallBase(c, p);

  // Luminárias do teto.
  for (let i = 0; i < P_FAR / 64; i++) {
    paintCeilingLamp(c, i * 64 + 14, 36, p, 0.24);
    R(c, i * 64, 14, 1, GY - 14, rgba(p.edge, 0.18));
  }

  // Fileira de trás (efeito de corredor em profundidade).
  for (let i = 0; i < P_FAR / 64; i++) {
    const x = i * 64 + 34;
    rep(c, P_FAR, () => {
      R(c, x, 42, 50, GY - 42, p.backRack);
      R(c, x, 42, 50, 1, rgba(p.edge, 0.45));
      for (let r = 0; r < 8; r++) {
        const y = 49 + r * 10;
        R(c, x + 5, y, 40, 7, p.slot);
        for (let k = 0; k < 4; k++) {
          if (h2(i * 7 + r, k, 101) < 0.72) R(c, x + 8 + k * 7, y + 3, 5, 1, rgba(p.edge, 0.42));
        }
      }
    });
  }

  // Fileira principal: racks altos + telas de terminal `>`.
  for (let i = 0; i < P_FAR / 64; i++) {
    const x = i * 64 + 4;
    const isTerminal = i % 2 === 1;
    R(c, x + 12, 14, 2, 12, p.rackDark);
    R(c, x + 40, 14, 2, 12, p.rackDark);
    R(c, x, 26, 54, GY - 26, p.rack);
    R(c, x, 26, 54, 2, p.edge);
    R(c, x, 26, 2, GY - 26, rgba(p.edge, 0.72));
    R(c, x + 51, 26, 3, GY - 26, p.rackDark);
    R(c, x, GY - 5, 54, 5, p.rackDark);

    for (let r = 0; r < 10; r++) {
      const y = 34 + r * 10;
      if (isTerminal && r >= 2 && r <= 4) {
        if (r === 2) {
          R(c, x + 5, y, 44, 27, p.slot);
          R(c, x + 5, y, 44, 27, rgbaRgb(p.glow, 0.11));
          R(c, x + 5, y, 44, 1, rgba(p.edge, 0.85));
          // Prompt '>' e linhas de log.
          pline(c, x + 9, y + 6, x + 12, y + 8, 1, rgbaRgb(p.glow, 0.72));
          pline(c, x + 12, y + 8, x + 9, y + 10, 1, rgbaRgb(p.glow, 0.72));
          for (let ln = 0; ln < 3; ln++) {
            const w = 12 + Math.floor(h2(i, ln, 117) * 20);
            R(c, x + 15, y + 6 + ln * 5, w, 2, rgbaRgb(p.glow, 0.42 - ln * 0.08));
          }
          leds.push({ x: x + 15, y: y + 21, kind: 3, phase: h2(i, 4, 121), rate: 1.2, duty: 0.55 });
        }
        continue;
      }
      R(c, x + 5, y, 44, 7, p.slot);
      R(c, x + 5, y, 44, 1, rgba(p.edge, 0.35));
      for (let k = 0; k < 3; k++) {
        if (h2(i * 11 + r, k, 131) < 0.78) R(c, x + 8 + k * 7, y + 3, 5, 1, rgba(p.edge, 0.52));
      }
      for (const lx of [x + 41, x + 45]) {
        const v = h2(lx, y, 139);
        leds.push({
          x: lx, y: y + 3, kind: ledKind(v),
          phase: h2(lx, y, 141), rate: 0.4 + h2(lx, y, 143) * 1.6,
          duty: v < 0.28 ? 1 : 0.38 + h2(lx, y, 147) * 0.42,
        });
      }
    }

    // Reflexo sutil no piso elevado.
    const refl = c.createLinearGradient(0, GY + 2, 0, GY + 22);
    refl.addColorStop(0, rgbaRgb(p.glow, 0.1));
    refl.addColorStop(1, rgbaRgb(p.glow, 0));
    c.fillStyle = refl;
    c.fillRect(x + 8, GY + 2, 38, 20);
  }

  return { cv, leds, fans: [], pipes: [], screens: [], neuralTracks: [] };
}

/** Ato 2 — Corredor Frio Azul/Ciano (racks em perspectiva + tubos de vidro com água azul). */
function buildColdFar(p: ActPalette): FarActBundle {
  const { cv, c } = mk(P_FAR, LH, MT);
  const leds: Led[] = [];
  const pipes: GlassPipe[] = [];
  paintWallBase(c, p);

  for (let i = 0; i < P_FAR / 128; i++) {
    const bx = i * 128;
    paintCeilingLamp(c, bx + 20, 48, p, 0.28);

    // Corredor de racks em perspectiva (3 degraus afunilando para dentro!).
    const cx = bx + 54;
    for (let depth = 0; depth < 3; depth++) {
      const inset = depth * 10;
      const rx = bx + 4 + inset;
      const rw = 28 - depth * 6;
      const ry = 26 + depth * 12;
      const rh = GY - ry - depth * 5;
      const shade = depth === 0 ? p.rack : depth === 1 ? p.backRack : p.rackDark;
      // Racks à esquerda do corredor.
      R(c, rx, ry, rw, rh, shade);
      R(c, rx, ry, rw, 1, rgba(p.edge, 0.65 - depth * 0.18));
      R(c, rx + rw - 2, ry, 2, rh, rgba(p.edge, 0.35 - depth * 0.1));
      // Espelho à direita do corredor.
      const rx2 = cx + 46 - inset - rw;
      R(c, rx2, ry, rw, rh, shade);
      R(c, rx2, ry, rw, 1, rgba(p.edge, 0.65 - depth * 0.18));
      R(c, rx2, ry, 2, rh, rgba(p.edge, 0.35 - depth * 0.1));

      if (depth <= 1) {
        const step = depth === 0 ? 11 : 10;
        for (let y = ry + 7; y < ry + rh - 6; y += step) {
          R(c, rx + 4, y, rw - 8, 6, p.slot);
          R(c, rx2 + 4, y, rw - 8, 6, p.slot);
          if (depth === 0) {
            leds.push({
              x: rx + rw - 7, y: y + 2, kind: ledKind(h2(rx, y, 211)),
              phase: h2(rx, y, 213), rate: 0.5 + h2(rx, y, 215) * 1.4, duty: 0.72,
            });
            leds.push({
              x: rx2 + 5, y: y + 2, kind: ledKind(h2(rx2, y, 217)),
              phase: h2(rx2, y, 219), rate: 0.5 + h2(rx2, y, 221) * 1.4, duty: 0.72,
            });
          }
        }
      }
    }

    // Duto azul de refrigeração horizontal superior (metal + visor).
    R(c, bx, 18, 128, 11, p.duct);
    R(c, bx, 18, 128, 2, rgba(p.edge, 0.7));
    R(c, bx, 27, 128, 2, p.ductDark);

    // Tubo de vidro VERTICAL com água azul correndo ao fundo (entre corredores).
    const vx = bx + 106;
    R(c, vx - 2, 14, 18, GY - 14, '#091f38');
    R(c, vx, 14, 14, GY - 14, '#11416b');
    pipes.push({ x: vx + 1, y: 16, w: 12, h: GY - 18, vertical: true, speed: 24 + (i % 2) * 8, phase: i * 1.3 });
    // Reflexo lateral e anéis metálicos rebitados.
    R(c, vx + 2, 14, 2, GY - 14, 'rgba(180,235,255,0.22)');
    for (let y = 26; y < GY; y += 26) {
      R(c, vx - 3, y, 20, 4, p.duct);
      R(c, vx - 3, y, 20, 1, rgba(p.edge, 0.78));
    }

    // Reflexo azul no piso elevado.
    const refl = c.createLinearGradient(0, GY + 2, 0, GY + 24);
    refl.addColorStop(0, rgbaRgb(p.glow, 0.14));
    refl.addColorStop(1, rgbaRgb(p.glow, 0));
    c.fillStyle = refl;
    c.fillRect(vx - 6, GY + 2, 26, 22);
  }

  // Tubulações de vidro HORIZONTAIS atravessando o corredor com água azul correndo.
  for (const hy of [34, 98]) {
    const hh = hy === 34 ? 9 : 11;
    R(c, 0, hy - 1, P_FAR, hh + 2, '#091f38');
    R(c, 0, hy, P_FAR, hh, '#103c63');
    pipes.push({
      x: 0, y: hy + 1, w: P_FAR, h: hh - 2,
      vertical: false, speed: hy === 34 ? 32 : 22, phase: hy * 0.1,
    });
    R(c, 0, hy + 1, P_FAR, 1, 'rgba(190,238,255,0.26)');
    for (let fx = 24; fx < P_FAR; fx += 64) {
      R(c, fx, hy - 2, 4, hh + 4, p.duct);
      R(c, fx + 1, hy - 2, 1, hh + 4, rgba(p.edge, 0.8));
    }
  }

  return { cv, leds, fans: [], pipes, screens: [], neuralTracks: [] };
}

/** Ato 3 — Fornalha de GPUs (calor intenso atrás das grades + ventoinhas gigantes). */
function buildFurnaceFar(p: ActPalette): FarActBundle {
  const { cv, c } = mk(P_FAR, LH, MT);
  const leds: Led[] = [];
  const fans: FanSpec[] = [];
  paintWallBase(c, p);

  for (let i = 0; i < P_FAR / 128; i++) {
    const bx = i * 128;
    paintCeilingLamp(c, bx + 28, 72, p, 0.22);

    // Fornalha quente atrás da grade gigante circular da ventoinha.
    const fcx = bx + 64;
    const fcy = 72;
    const glow = c.createRadialGradient(fcx, fcy, 6, fcx, fcy, 44);
    glow.addColorStop(0, 'rgba(255,130,52,0.34)');
    glow.addColorStop(0.55, 'rgba(195,58,28,0.2)');
    glow.addColorStop(1, 'rgba(60,18,12,0)');
    c.fillStyle = glow;
    c.fillRect(bx + 18, 22, 92, 102);

    // Duto circular da turbina gigante.
    pdisc(c, fcx, fcy, 33, '#1a0a07');
    pdisc(c, fcx, fcy, 29, '#3d150c');
    pdisc(c, fcx, fcy, 22, '#692512');
    pring(c, fcx, fcy, 33, 4, p.duct);
    pring(c, fcx, fcy, 33, 1, p.edge);

    // Ventoinha gigante animada (desenhada em silhueta por frame em draw()).
    fans.push({
      x: fcx, y: fcy, r: 27, blades: 6,
      speed: (i % 2 === 0 ? 1 : -1) * 1.15, phase: i * 0.9,
      color: '#1b0b08', hubColor: '#36160f', glowRgb: [255, 118, 48],
    });

    // Torres de GPUs quentes nas laterais da turbina.
    for (const tx of [bx + 6, bx + 98]) {
      R(c, tx, 22, 24, GY - 22, p.rack);
      R(c, tx, 22, 24, 2, p.edge);
      R(c, tx, 22, 2, GY - 22, rgba(p.edge, 0.55));
      for (let r = 0; r < 10; r++) {
        const y = 30 + r * 10;
        R(c, tx + 3, y, 18, 7, p.slot);
        // Dissipador de cobre aquecido lá atrás.
        R(c, tx + 5, y + 2, 14, 3, h2(tx, y, 307) > 0.45 ? 'rgba(220,90,38,0.36)' : 'rgba(130,48,26,0.35)');
        leds.push({
          x: tx + 18, y: y + 3, kind: ledKind(h2(tx, y, 311)),
          phase: h2(tx, y, 313), rate: 0.9 + h2(tx, y, 317) * 2.2,
          duty: 0.45 + h2(tx, y, 321) * 0.45,
        });
      }
    }

    // Grades de proteção quentes na parte inferior entre as torres.
    R(c, bx + 30, 108, 68, 26, '#1c0c08');
    const heatBase = c.createLinearGradient(0, 108, 0, 134);
    heatBase.addColorStop(0, 'rgba(255,110,40,0.12)');
    heatBase.addColorStop(1, 'rgba(255,84,28,0.32)');
    c.fillStyle = heatBase;
    c.fillRect(bx + 32, 110, 64, 22);
    for (let gx = bx + 34; gx < bx + 96; gx += 6) {
      R(c, gx, 108, 2, 26, '#26100b');
    }
    R(c, bx + 30, 108, 68, 2, p.edge);

    // Reflexo quente no piso.
    const refl = c.createLinearGradient(0, GY + 2, 0, GY + 26);
    refl.addColorStop(0, 'rgba(255,110,44,0.16)');
    refl.addColorStop(1, 'rgba(255,110,44,0)');
    c.fillStyle = refl;
    c.fillRect(bx + 26, GY + 2, 76, 24);
  }

  return { cv, leds, fans, pipes: [], screens: [], neuralTracks: [] };
}

/** Ato 4 — Cluster de Treinamento AGI (catedral neural + fluxos de dados + telões). */
function buildAgiFar(p: ActPalette): FarActBundle {
  const { cv, c } = mk(P_FAR, LH, MT);
  const leds: Led[] = [];
  const screens: ScreenSpec[] = [];
  const neuralTracks: NeuralTrack[] = [];
  paintWallBase(c, p);

  for (let i = 0; i < P_FAR / 128; i++) {
    const bx = i * 128;

    // Pilares gótico-industriais da catedral neural.
    for (const px of [bx, bx + 114]) {
      R(c, px, -MT, 14, LH, p.rack);
      R(c, px, -MT, 2, LH, rgba(p.edge, 0.72));
      R(c, px + 11, -MT, 3, LH, p.rackDark);
      for (let y = 26; y < GY; y += 22) {
        R(c, px + 4, y, 6, 3, p.slot);
        leds.push({
          x: px + 6, y: y + 1, kind: y % 44 === 0 ? 1 : 0,
          phase: h2(px, y, 409), rate: 0.7 + h2(px, y, 411) * 1.6, duty: 0.78,
        });
      }
    }

    // Arco neural apontado no teto unindo os pilares.
    pline(c, bx + 12, 42, bx + 64, 14, 4, p.ductDark);
    pline(c, bx + 116, 42, bx + 64, 14, 4, p.ductDark);
    pline(c, bx + 12, 42, bx + 64, 14, 1, rgba(p.edge, 0.8));
    pline(c, bx + 116, 42, bx + 64, 14, 1, rgba(p.edge, 0.8));
    paintCeilingLamp(c, bx + 48, 32, p, 0.25);

    // Linhas de fluxo de dados verticais descendo até o telão.
    for (const lx of [bx + 26, bx + 64, bx + 100]) {
      R(c, lx, 16, 1, GY - 16, rgba(p.edge, 0.35));
      neuralTracks.push({
        x: lx, y: 18, len: GY - 22, vertical: true,
        color: lx === bx + 64 ? p.ledC : p.ledB,
        speed: 38 + (i % 2) * 12, phase: lx * 0.04,
      });
    }

    // Telão distante estilizado (alternando gráfico de perda vs. temperatura).
    const sx = bx + 28;
    const sy = 40;
    const sw = 72;
    const sh = 46;
    R(c, sx - 2, sy - 2, sw + 4, sh + 4, p.rackDark);
    R(c, sx - 2, sy - 2, sw + 4, 2, p.edge);
    R(c, sx, sy, sw, sh, '#0d081c');
    // Grade sutil do gráfico.
    for (let gx = sx + 12; gx < sx + sw; gx += 12) R(c, gx, sy + 4, 1, sh - 8, 'rgba(130,90,190,0.18)');
    for (let gy = sy + 10; gy < sy + sh - 4; gy += 10) R(c, sx + 4, gy, sw - 8, 1, 'rgba(130,90,190,0.18)');
    // Eixos.
    R(c, sx + 6, sy + 8, 1, sh - 14, 'rgba(180,140,240,0.42)');
    R(c, sx + 6, sy + sh - 6, sw - 12, 1, 'rgba(180,140,240,0.42)');
    // Cabeçalho abstrato do telão.
    const kind: 'loss' | 'temp' = i % 2 === 0 ? 'loss' : 'temp';
    R(c, sx + 6, sy + 3, 20, 2, kind === 'loss' ? 'rgba(198,120,255,0.58)' : 'rgba(255,148,88,0.62)');
    R(c, sx + sw - 16, sy + 3, 10, 2, kind === 'loss' ? 'rgba(88,228,255,0.55)' : 'rgba(255,94,196,0.55)');
    screens.push({ x: sx, y: sy, w: sw, h: sh, kind, phase: i * 1.1 });

    // Bancada de nós neurais abaixo do telão.
    for (let nx = bx + 24; nx < bx + 104; nx += 16) {
      R(c, nx, 94, 12, GY - 94, p.backRack);
      R(c, nx, 94, 12, 1, rgba(p.edge, 0.55));
      for (let ny = 100; ny < GY - 6; ny += 8) {
        R(c, nx + 2, ny, 8, 4, p.slot);
        leds.push({
          x: nx + 5, y: ny + 1, kind: ledKind(h2(nx, ny, 433)),
          phase: h2(nx, ny, 437), rate: 0.8 + h2(nx, ny, 441) * 1.8, duty: 0.6,
        });
      }
    }

    // Fluxo horizontal de dados entre pilares.
    R(c, bx, 124, 128, 1, rgba(p.ledA, 0.25));
    neuralTracks.push({
      x: bx, y: 124, len: 128, vertical: false,
      color: i % 2 === 0 ? p.ledA : p.ledC, speed: 46, phase: i * 0.7,
    });

    // Reflexo violeta no piso.
    const refl = c.createLinearGradient(0, GY + 2, 0, GY + 24);
    refl.addColorStop(0, rgbaRgb(p.glow, 0.12));
    refl.addColorStop(1, rgbaRgb(p.glow, 0));
    c.fillStyle = refl;
    c.fillRect(bx + 24, GY + 2, 80, 22);
  }

  return { cv, leds, fans: [], pipes: [], screens, neuralTracks };
}

/** Ato 5 — Reservatório Central (paredões curvos de aço e vigias circulares de fundo). */
function buildReservoirFar(p: ActPalette): FarActBundle {
  const { cv, c } = mk(P_FAR, LH, MT);
  const leds: Led[] = [];
  paintWallBase(c, p);

  for (let i = 0; i < P_FAR / 128; i++) {
    const bx = i * 128;
    paintCeilingLamp(c, bx + 42, 44, p, 0.24);

    // Costelas curvas de aço sustentando a abóbada do reservatório.
    R(c, bx, -MT, 10, LH, p.rackDark);
    R(c, bx + 10, -MT, 2, LH, rgba(p.edge, 0.62));
    pline(c, bx + 10, 48, bx + 40, -MT, 6, p.rack);
    pline(c, bx + 118, 48, bx + 88, -MT, 6, p.rack);
    pline(c, bx + 14, 48, bx + 42, -MT, 1, rgba(p.edge, 0.55));
    pline(c, bx + 114, 48, bx + 86, -MT, 1, rgba(p.edge, 0.55));

    // Janelão circular lateral mostrando tanque de água azul iluminada atrás.
    const wx = bx + 64;
    const wy = 78;
    pdisc(c, wx, wy, 28, p.rackDark);
    pdisc(c, wx, wy, 24, '#0c375e');
    pdisc(c, wx, wy, 19, '#125080');
    pring(c, wx, wy, 28, 4, p.duct);
    pring(c, wx, wy, 28, 1, rgba(p.edge, 0.8));
    // Rebites no anel metálico.
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      R(c, wx + Math.cos(a) * 26 - 1, wy + Math.sin(a) * 26 - 1, 2, 2, '#07111f');
    }
    // Luz azul fraca abaixo do janelão.
    leds.push({ x: wx - 2, y: 112, kind: 0, phase: i * 0.5, rate: 0.5, duty: 1 });
    leds.push({ x: wx + 2, y: 112, kind: 1, phase: i * 0.5 + 0.3, rate: 0.5, duty: 1 });

    // Painel metálico baixo.
    R(c, bx + 20, 118, 88, GY - 118, p.backRack);
    R(c, bx + 20, 118, 88, 1, rgba(p.edge, 0.5));
  }

  return { cv, leds, fans: [], pipes: [], screens: [], neuralTracks: [] };
}

// ─── Domo Crio Central ancorado na Arena do Muse (Ato 5) ────────────────────

interface DomeWindow {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
}

const ARENA_WINDOWS: readonly DomeWindow[] = [
  { cx: ARENA_W / 2 - 96, cy: 84, r: 22 },
  { cx: ARENA_W / 2, cy: 76, r: 38 },
  { cx: ARENA_W / 2 + 96, cy: 84, r: 22 },
];

function buildArenaDome(): Cv {
  const { cv, c } = mk(ARENA_W, LH, MT);
  const cx = ARENA_W / 2;
  const p = ACT_PALETTES[4]!;

  // Parede curva simétrica da arena (transição suave nos lados).
  R(c, 16, -MT, ARENA_W - 32, GY + MT, 'rgba(7,19,36,0.92)');
  R(c, 0, -MT, 16, GY + MT, 'rgba(7,19,36,0.45)');
  R(c, ARENA_W - 16, -MT, 16, GY + MT, 'rgba(7,19,36,0.45)');

  // Anel zenital do Domo Crio no topo.
  R(c, cx - 54, -MT, 108, MT + 18, '#0c203a');
  R(c, cx - 44, 14, 88, 6, '#1c426b');
  R(c, cx - 34, 18, 68, 2, 'rgba(110,220,255,0.62)');

  // Nervuras curvas em arco partindo do domo até as laterais.
  for (const side of [-1, 1]) {
    for (const spread of [60, 120, 168]) {
      const x0 = cx + side * (spread * 0.25);
      const y0 = 16;
      const x1 = cx + side * spread;
      const y1 = 128;
      // Curva quadrática pixelada.
      let px = x0;
      let py = y0;
      for (let step = 1; step <= 14; step++) {
        const t = step / 14;
        const qx = x0 + (x1 - x0) * Math.sin(t * Math.PI * 0.5);
        const qy = y0 + (y1 - y0) * t * t * 0.35 + (y1 - y0) * t * 0.65;
        pline(c, px, py, qx, qy, spread === 168 ? 5 : 4, '#132a47');
        pline(c, px - side, py, qx - side, qy, 1, 'rgba(66,138,196,0.52)');
        px = qx;
        py = qy;
      }
    }
  }

  // Janelões circulares mostrando os tanques de água azul iluminada atrás.
  for (const w of ARENA_WINDOWS) {
    pdisc(c, w.cx, w.cy, w.r + 6, '#091729');
    pdisc(c, w.cx, w.cy, w.r + 4, '#19385c');
    pdisc(c, w.cx, w.cy, w.r, '#0c3a66');
    pdisc(c, w.cx, w.cy, w.r - 4, '#11538a');
    // Rebites no anel metálico.
    const count = w.r > 30 ? 12 : 8;
    for (let k = 0; k < count; k++) {
      const a = (k * Math.PI * 2) / count;
      R(c, w.cx + Math.cos(a) * (w.r + 3) - 1, w.cy + Math.sin(a) * (w.r + 3) - 1, 2, 2, '#07111e');
    }
    pring(c, w.cx, w.cy, w.r + 5, 1, 'rgba(92,188,240,0.68)');
  }

  // Parapeito de aço abaixo dos janelões.
  R(c, 16, 120, ARENA_W - 32, GY - 120, p.rackDark);
  R(c, 16, 120, ARENA_W - 32, 2, rgba(p.edge, 0.72));
  for (let x = 28; x < ARENA_W - 28; x += 24) {
    R(c, x, 124, 16, 8, '#0c2038');
    R(c, x + 2, 126, 12, 2, 'rgba(84,196,255,0.28)');
  }

  return cv;
}

/** Água azul iluminada + bolhas + cáusticas nos janelões circulares do Domo Crio. */
function drawArenaWaterAndLights(ctx: Ctx, arenaCx: number, dyFar: number, time: number, alpha: number): void {
  if (alpha <= 0.02) return;
  const originX = arenaCx - ARENA_W / 2;

  ctx.save();
  ctx.globalAlpha = alpha;

  // Iluminação dramática de arena descendo do Domo Crio.
  for (const offset of [-34, 34]) {
    const gx = originX + ARENA_W / 2 + offset;
    const gy = 18 + dyFar;
    const beam = ctx.createLinearGradient(gx, gy, gx + offset * 0.4, gy + 114);
    beam.addColorStop(0, 'rgba(96,214,255,0.12)');
    beam.addColorStop(1, 'rgba(96,214,255,0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(gx - 10, gy);
    ctx.lineTo(gx + 10, gy);
    ctx.lineTo(gx + 40 + offset * 0.4, gy + 114);
    ctx.lineTo(gx - 40 + offset * 0.4, gy + 114);
    ctx.closePath();
    ctx.fill();
  }

  // Conteúdo animado dentro de cada janelão circular.
  for (let wi = 0; wi < ARENA_WINDOWS.length; wi++) {
    const w = ARENA_WINDOWS[wi]!;
    const cx = snap(originX + w.cx);
    const cy = snap(w.cy + dyFar);
    if (cx + w.r < -4 || cx - w.r > VIEW_W + 4) continue;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, w.r - 1, 0, Math.PI * 2);
    ctx.clip();

    // Raios cáusticos suaves ondulando no tanque de água.
    const sway = Math.sin(time * 0.9 + wi * 1.6) * 6;
    ctx.fillStyle = 'rgba(110,224,255,0.18)';
    for (let r = -1; r <= 1; r++) {
      ctx.fillRect(snap(cx + r * 14 + sway - 4), snap(cy - w.r), 7, w.r * 2);
    }

    // Linha d'água iluminada no terço superior.
    const surfY = cy - w.r * 0.42;
    ctx.fillStyle = 'rgba(155,240,255,0.28)';
    for (let x = -w.r; x < w.r; x += 6) {
      const wy = surfY + Math.sin(time * 2.2 + x * 0.12 + wi) * 2;
      ctx.fillRect(snap(cx + x), snap(wy), 5, 2);
    }

    // Bolhas determinísticas subindo.
    const count = w.r > 30 ? 9 : 5;
    ctx.fillStyle = 'rgba(195,245,255,0.48)';
    for (let b = 0; b < count; b++) {
      const bx = cx + (h2(wi, b, 901) * 2 - 1) * (w.r - 6) + Math.sin(time * 1.8 + b) * 2;
      const prog = mod(h2(wi, b, 902) + time * (0.18 + h2(wi, b, 903) * 0.2), 1);
      const by = cy + w.r - prog * (w.r * 2);
      const sz = b % 3 === 0 ? 2 : 1;
      ctx.fillRect(snap(bx), snap(by), sz, sz);
    }
    ctx.restore();

    // Brilho diagonal discreto no vidro do janelão.
    ctx.fillStyle = 'rgba(205,242,255,0.12)';
    ctx.fillRect(snap(cx - w.r * 0.45), snap(cy - w.r * 0.65), 4, 14);
  }
  ctx.restore();
}

// ─── INTERIOR: Plano médio (0.35×) ───────────────────────────────────────────

interface MidActBundle {
  readonly cv: Cv;
  readonly fans: FanSpec[];
  readonly fibers: FiberLine[];
}

function buildMidAct(actIdx: number, p: ActPalette): MidActBundle {
  const { cv, c } = mk(P_MID, LH, MT);
  const fans: FanSpec[] = [];
  const fibers: FiberLine[] = [];

  // Dutos superiores e suportes.
  for (let i = 0; i < P_MID / 128; i++) {
    const x = i * 128;
    R(c, x + 18, -MT, 2, MT, p.ductDark);
    R(c, x + 104, -MT, 2, MT, p.ductDark);
    R(c, x, 0, 124, 14, p.duct);
    R(c, x, 0, 124, 2, rgba(p.edge, 0.62));
    R(c, x, 11, 124, 3, p.ductDark);
    R(c, x + 124, 0, 4, 14, p.ductDark);
    for (let gx = x + 10; gx < x + 46; gx += 9) {
      R(c, gx, 4, 5, 6, rgba(p.slot, 0.85));
    }

    // Ventoinha / turbina de parede acoplada ao duto superior.
    const fx = x + 88;
    const fy = 7;
    pdisc(c, fx, fy, 6, p.slot);
    pring(c, fx, fy, 6, 1, rgba(p.edge, 0.68));
    fans.push({
      x: fx, y: fy, r: 5, blades: 3,
      speed: actIdx === 2 ? 4.2 : 2.1, phase: i * 1.1 + actIdx,
      color: rgba(p.edge, 0.72), hubColor: p.ductDark,
    });
  }

  // Bandeja / duto de fibra superior (com pulsos animados em draw()).
  R(c, 0, 22, P_MID, 2, p.duct);
  R(c, 0, 27, P_MID, 2, p.ductDark);
  for (let x = 0; x < P_MID; x += 14) R(c, x, 22, 2, 7, p.ductDark);
  R(c, 0, 24, P_MID, 1, rgba(p.fiber, 0.25));
  fibers.push({
    y: 24, h: 2, color: p.fiber,
    speed: actIdx === 3 ? 68 : 42, spacing: actIdx === 3 ? 64 : 96,
    phase: actIdx * 17, dir: 1,
  });

  // Passarela industrial discreta a meia altura (baixo contraste p/ não confundir c/ tiles).
  const walkY = 66;
  c.globalAlpha = 0.56;
  R(c, 0, walkY, P_MID, 2, p.rail);
  R(c, 0, walkY + 5, P_MID, 1, p.ductDark);
  for (let x = 0; x < P_MID; x += 16) {
    pline(c, x, walkY + 1, x + 8, walkY + 5, 1, p.ductDark);
    pline(c, x + 8, walkY + 5, x + 16, walkY + 1, 1, p.ductDark);
    // Poste fino do guarda-corpo.
    R(c, x, walkY - 7, 1, 7, p.rail);
  }
  R(c, 0, walkY - 7, P_MID, 1, p.rail);
  c.globalAlpha = 1;

  // Vigas metálicas verticais com treliças (espaçadas p/ manter respiro visual).
  for (const vx of [0, 192]) {
    R(c, vx, 14, 10, GY - 14, rgba(p.rackDark, 0.65));
    R(c, vx, 14, 2, GY - 14, rgba(p.edge, 0.48));
    R(c, vx + 9, 14, 1, GY - 14, rgbaRgb(p.glow, 0.22));
    for (let y = 26; y < GY - 10; y += 20) {
      pline(c, vx + 1, y, vx + 8, y + 10, 1, rgba(p.edge, 0.32));
      pline(c, vx + 8, y, vx + 1, y + 10, 1, rgba(p.edge, 0.32));
    }
    // Turbina de parede lateral nos atos 1, 2 e 3.
    if (actIdx === 1 || actIdx === 2) {
      const tx = vx + 5;
      const ty = 92;
      pdisc(c, tx, ty, 7, p.rackDark);
      pring(c, tx, ty, 7, 1, rgba(p.edge, 0.62));
      fans.push({
        x: tx, y: ty, r: 5, blades: 4,
        speed: actIdx === 2 ? -3.4 : 1.8, phase: vx * 0.03,
        color: rgba(p.edge, 0.68), hubColor: p.ductDark,
      });
    }
  }

  // Detalhes específicos por ato no plano médio.
  if (actIdx === 0) {
    // Placa de terminal discreta pendurada.
    R(c, 266, 29, 2, 11, p.ductDark);
    R(c, 302, 29, 2, 11, p.ductDark);
    R(c, 258, 40, 52, 14, rgba(p.rackDark, 0.88));
    R(c, 258, 40, 52, 1, rgbaRgb(p.glow, 0.42));
    pline(c, 264, 44, 267, 47, 1, rgbaRgb(p.glow, 0.68));
    pline(c, 267, 47, 264, 50, 1, rgbaRgb(p.glow, 0.68));
    R(c, 271, 45, 26, 2, rgbaRgb(p.glow, 0.42));
    R(c, 271, 49, 16, 1, rgbaRgb(p.glow, 0.28));
  } else if (actIdx === 2) {
    // Coifa/exaustão horizontal quente acima da passarela.
    R(c, 92, 34, 68, 8, p.ductDark);
    R(c, 92, 34, 68, 1, rgba(p.edge, 0.55));
    for (let gx = 98; gx < 156; gx += 8) R(c, gx, 37, 4, 3, 'rgba(255,112,48,0.28)');
  } else if (actIdx === 3) {
    // Cabos neon em arco diagonal entre colunas no cluster AGI.
    pline(c, 10, 28, 80, 58, 1, 'rgba(198,104,255,0.26)');
    pline(c, 202, 28, 280, 58, 1, 'rgba(88,228,255,0.24)');
  }

  // Duto de fibra inferior junto ao piso (com pulsos indo no sentido oposto).
  R(c, 0, GY - 7, P_MID, 5, p.ductDark);
  R(c, 0, GY - 7, P_MID, 1, rgba(p.edge, 0.55));
  for (let x = 0; x < P_MID; x += 64) R(c, x, GY - 8, 4, 7, p.duct);
  fibers.push({
    y: GY - 5, h: 1, color: p.ledB,
    speed: actIdx === 3 ? 52 : 30, spacing: 128, phase: actIdx * 31, dir: -1,
  });

  return { cv, fans, fibers };
}

// ─── PRIMEIRO PLANO SUTIL (1.15×, alfa <= 0.35) ─────────────────────────────

function buildForegroundCables(): Cv {
  const { cv, c } = mk(P_FG, 68, 0);
  // Pouquíssimos cabos finos e curtos, só no alto da tela para não atrapalhar a gameplay.
  const defs: readonly (readonly [x: number, len: number, sway: number])[] = [
    [94, 30, 6],
    [248, 22, -5],
    [376, 38, 7],
  ];
  for (const [x, len, sway] of defs) {
    rep(c, P_FG, () => {
      let px = x;
      let py = 0;
      for (let i = 1; i <= 10; i++) {
        const t = i / 10;
        const qx = x + sway * Math.sin(t * Math.PI * 0.72);
        const qy = len * t;
        pline(c, px, py, qx, qy, 1, 'rgba(10,16,28,0.85)');
        px = qx;
        py = qy;
      }
      R(c, px - 1, py, 3, 5, 'rgba(18,26,42,0.9)');
      R(c, px, py + 2, 1, 1, 'rgba(84,228,255,0.65)');
    });
  }
  return cv;
}

function makeParticles(count: number, seed: number, minSpeed: number, maxSpeed: number): ParticleSpec[] {
  const rnd = mulberry32(seed);
  return Array.from({ length: count }, () => ({
    x: rnd() * (VIEW_W + 40),
    y: rnd() * VIEW_H,
    speed: minSpeed + rnd() * (maxSpeed - minSpeed),
    drift: 4 + rnd() * 8,
    size: rnd() > 0.7 ? 2 : 1,
    phase: rnd() * Math.PI * 2,
  }));
}

// ─── helpers de animação em tempo real ───────────────────────────────────────

function drawGlassWater(
  ctx: Ctx,
  pipes: readonly GlassPipe[],
  period: number,
  offset: number,
  dy: number,
  time: number,
  tiled: boolean,
  alpha: number,
): void {
  if (alpha <= 0.02 || pipes.length === 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  for (const p of pipes) {
    const drawAt = (baseX: number): void => {
      const px = snap(baseX);
      const py = snap(p.y + dy);
      if (px + p.w < -4 || px > VIEW_W + 4) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(px, py, p.w, p.h);
      ctx.clip();
      if (p.vertical) {
        ctx.fillStyle = 'rgba(72,194,255,0.34)';
        for (let k = -1; k < Math.ceil(p.h / 18) + 1; k++) {
          const wy = py + mod(k * 18 + time * p.speed + p.phase * 10, p.h + 18) - 9;
          ctx.fillRect(px + 2, snap(wy), p.w - 4, 6);
        }
        ctx.fillStyle = 'rgba(180,240,255,0.52)';
        for (let b = 0; b < 5; b++) {
          const bx = px + 2 + h2(p.x, b, 611) * (p.w - 4);
          const by = py + mod(h2(p.x, b, 612) * p.h - time * (p.speed * 0.7), p.h);
          ctx.fillRect(snap(bx), snap(by), 1, 2);
        }
      } else {
        ctx.fillStyle = 'rgba(64,190,255,0.42)';
        const step = 14;
        for (let k = -1; k < Math.ceil(p.w / step) + 2; k++) {
          const wx = px + mod(k * step + time * p.speed + p.phase * 12, p.w + step) - step;
          ctx.fillRect(snap(wx), py + (p.h > 4 ? 1 : 0), 7, Math.max(1, p.h - 2));
        }
        ctx.fillStyle = 'rgba(195,245,255,0.62)';
        for (let b = 0; b < Math.max(2, Math.floor(p.w / 24)); b++) {
          const bx = px + mod(h2(p.y, b, 621) * p.w + time * p.speed * 1.25, p.w);
          const by = py + Math.floor(h2(p.y, b, 622) * p.h);
          ctx.fillRect(snap(bx), snap(by), 2, 1);
        }
      }
      ctx.restore();
    };
    if (tiled) {
      for (let x = -mod(offset, period); x < VIEW_W; x += period) {
        drawAt(x + p.x);
      }
    } else {
      drawAt(p.x - offset);
    }
  }
  ctx.restore();
}

function drawFans(
  ctx: Ctx,
  fans: readonly FanSpec[],
  period: number,
  offset: number,
  dy: number,
  time: number,
  alpha: number,
): void {
  if (alpha <= 0.02 || fans.length === 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  for (const f of fans) {
    for (let base = -mod(offset, period); base < VIEW_W + f.r; base += period) {
      const fx = snap(base + f.x);
      const fy = snap(f.y + dy);
      if (fx + f.r < -4 || fx - f.r > VIEW_W + 4) continue;
      // Pás girando deterministicamente por time.
      const baseAngle = time * f.speed + f.phase;
      const w = f.r >= 16 ? 5 : 1;
      for (let b = 0; b < f.blades; b++) {
        const a = baseAngle + (b * Math.PI * 2) / f.blades;
        const ex = fx + Math.cos(a) * f.r;
        const ey = fy + Math.sin(a) * f.r;
        pline(ctx, fx, fy, ex, ey, w, f.color);
      }
      // Grade estática na frente das ventoinhas gigantes (profundidade na fornalha!).
      if (f.r >= 16) {
        pdisc(ctx, fx, fy, 5, f.hubColor);
        R(ctx, fx - f.r, fy - 1, f.r * 2, 2, 'rgba(18,8,6,0.72)');
        R(ctx, fx - 1, fy - f.r, 2, f.r * 2, 'rgba(18,8,6,0.72)');
      } else {
        R(ctx, fx - 1, fy - 1, 2, 2, f.hubColor);
      }
    }
  }
  ctx.restore();
}

function drawScreens(
  ctx: Ctx,
  screens: readonly ScreenSpec[],
  offset: number,
  dy: number,
  time: number,
  alpha: number,
): void {
  if (alpha <= 0.02 || screens.length === 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  for (const s of screens) {
    for (let base = -mod(offset, P_FAR); base < VIEW_W; base += P_FAR) {
      const sx = snap(base + s.x);
      const sy = snap(s.y + dy);
      if (sx + s.w < -4 || sx > VIEW_W + 4) continue;
      const gx0 = sx + 8;
      const gw = s.w - 16;
      const gy0 = sy + 9;
      const gh = s.h - 17;
      const steps = 12;
      const col = s.kind === 'loss' ? '#d178ff' : '#ff8c4c';
      const head = s.kind === 'loss' ? '#68ecff' : '#ff6ec7';
      const scanIdx = Math.floor(mod(time * 3.5 + s.phase * 4, steps));
      for (let k = 0; k < steps; k++) {
        const u = k / (steps - 1);
        const ripple = Math.sin(time * 2.4 + k * 0.9 + s.phase) * 1.4;
        const val = s.kind === 'loss'
          ? Math.pow(1 - u, 1.8) * 0.85 + 0.08
          : Math.min(0.95, 0.14 + Math.pow(u, 1.35) * 0.78);
        const px = snap(gx0 + u * gw);
        const py = snap(gy0 + gh - val * gh + ripple);
        ctx.fillStyle = k <= scanIdx ? col : 'rgba(130,90,190,0.3)';
        ctx.fillRect(px, py, 3, 2);
        if (k === scanIdx) {
          ctx.fillStyle = head;
          ctx.fillRect(px - 1, py - 1, 4, 4);
        }
      }
      // Barra vertical de temperatura no canto direito dos telões de Temp.
      if (s.kind === 'temp') {
        const fill = 0.55 + 0.25 * Math.sin(time * 1.7 + s.phase);
        const bh = Math.round(gh * fill);
        ctx.fillStyle = 'rgba(255,96,52,0.58)';
        ctx.fillRect(snap(sx + s.w - 6), snap(gy0 + gh - bh), 2, bh);
      }
    }
  }
  ctx.restore();
}

function drawNeuralFlows(
  ctx: Ctx,
  tracks: readonly NeuralTrack[],
  offset: number,
  dy: number,
  time: number,
  alpha: number,
): void {
  if (alpha <= 0.02 || tracks.length === 0) return;
  ctx.save();
  ctx.globalAlpha = alpha * 0.8;
  for (const tr of tracks) {
    for (let base = -mod(offset, P_FAR); base < VIEW_W; base += P_FAR) {
      const tx = snap(base + tr.x);
      const ty = snap(tr.y + dy);
      if (tr.vertical) {
        if (tx < -4 || tx > VIEW_W + 4) continue;
        const pos = mod(time * tr.speed + tr.phase * 40, tr.len);
        ctx.fillStyle = tr.color;
        ctx.fillRect(tx, snap(ty + pos), 1, 7);
        ctx.globalAlpha = alpha * 0.35;
        ctx.fillRect(tx, snap(ty + mod(pos - 6, tr.len)), 1, 6);
        ctx.globalAlpha = alpha * 0.8;
      } else {
        if (tx + tr.len < -4 || tx > VIEW_W + 4) continue;
        const pos = mod(time * tr.speed + tr.phase * 40, tr.len);
        ctx.fillStyle = tr.color;
        ctx.fillRect(snap(tx + pos), ty, 8, 1);
      }
    }
  }
  ctx.restore();
}

function drawLeds(
  ctx: Ctx,
  leds: readonly Led[],
  pal: ActPalette,
  period: number,
  offset: number,
  dy: number,
  time: number,
  tiled: boolean,
  alpha: number,
): void {
  if (alpha <= 0.02 || leds.length === 0) return;
  const cols = [pal.ledA, pal.ledB, pal.ledC] as const;
  ctx.save();
  for (const led of leds) {
    const cycle = mod(time * led.rate + led.phase, 1);
    const steady = led.duty >= 1;
    if (!steady && cycle >= led.duty) continue;
    const baseAlpha = steady ? 0.52 + 0.3 * Math.sin(time * 2.1 + led.phase * 6.28) : 0.85;
    const a = baseAlpha * alpha;
    const col = cols[led.kind === 3 || led.kind === 4 ? 0 : led.kind] ?? cols[0];
    const renderAt = (sx: number): void => {
      if (sx < -4 || sx > VIEW_W + 4) return;
      const x = snap(sx);
      const y = snap(led.y + dy);
      ctx.globalAlpha = a;
      ctx.fillStyle = col;
      if (led.kind === 3) {
        ctx.fillRect(x, y, 4, 2);
      } else if (led.kind === 4) {
        ctx.fillRect(x, y, 3, 1);
      } else {
        if (led.kind === 0) {
          ctx.globalAlpha = a * 0.18;
          ctx.fillRect(x - 1, y - 1, 4, 4);
          ctx.globalAlpha = a;
        }
        ctx.fillRect(x, y, 2, 2);
      }
    };
    if (tiled) {
      renderAt(mod(led.x - offset, period));
    } else {
      renderAt(led.x - offset);
    }
  }
  ctx.restore();
}

function drawFiberPulses(
  ctx: Ctx,
  fibers: readonly FiberLine[],
  offset: number,
  dy: number,
  time: number,
  alpha: number,
): void {
  if (alpha <= 0.02 || fibers.length === 0) return;
  ctx.save();
  for (const fl of fibers) {
    const y = snap(fl.y + dy);
    const shift = time * fl.speed * fl.dir + fl.phase;
    for (let x = -mod(offset - shift, fl.spacing); x < VIEW_W + 16; x += fl.spacing) {
      const px = snap(x);
      ctx.fillStyle = fl.color;
      ctx.globalAlpha = alpha * 0.78;
      ctx.fillRect(px, y, 6, fl.h);
      ctx.globalAlpha = alpha * 0.34;
      ctx.fillRect(px - fl.dir * 6, y, 6, fl.h);
      ctx.globalAlpha = alpha * 0.15;
      ctx.fillRect(px - fl.dir * 12, y, 6, fl.h);
    }
  }
  ctx.restore();
}

// ─── fábrica pública ─────────────────────────────────────────────────────────

/** Fábrica do parallax da Fase 8 (contrato fixo). */
export function createDatacenterBackground(): Background {
  const extFar = buildExtFar();
  const extMid = buildExtMid();

  const farBundles = ACT_PALETTES.map((p, i) => {
    switch (i) {
      case 0: return buildLobbyFar(p);
      case 1: return buildColdFar(p);
      case 2: return buildFurnaceFar(p);
      case 3: return buildAgiFar(p);
      default: return buildReservoirFar(p);
    }
  });
  const midBundles = ACT_PALETTES.map((p, i) => buildMidAct(i, p));
  const arenaDome = buildArenaDome();
  const cables = buildForegroundCables();

  const heatWisps = makeParticles(20, 8801, 14, 26);
  const coldMist = makeParticles(12, 8802, 5, 11);
  const fgDust = makeParticles(14, 8803, 5, 12);
  const fgEmbers = makeParticles(14, 8804, 16, 30);

  const drawInteriorAct = (
    ctx: Ctx,
    idx: number,
    offFar: number,
    offMid: number,
    dyFar: number,
    dyMid: number,
    time: number,
    alpha: number,
  ): void => {
    const fb = farBundles[idx];
    const mb = midBundles[idx];
    const pal = ACT_PALETTES[idx];
    if (!fb || !mb || !pal || alpha <= 0.01) return;

    // 1. Fundo distante.
    ctx.globalAlpha = alpha;
    drawTiled(ctx, fb.cv, P_FAR, offFar, dyFar - MT);
    ctx.globalAlpha = 1;

    // Animações do fundo distante (água em tubos, ventoinhas gigantes, telões, fluxos neurais, LEDs).
    drawGlassWater(ctx, fb.pipes, P_FAR, offFar, dyFar, time, true, alpha);
    drawFans(ctx, fb.fans, P_FAR, offFar, dyFar, time, alpha);
    drawScreens(ctx, fb.screens, offFar, dyFar, time, alpha);
    drawNeuralFlows(ctx, fb.neuralTracks, offFar, dyFar, time, alpha);
    drawLeds(ctx, fb.leds, pal, P_FAR, offFar, dyFar, time, true, alpha);

    // 2. Plano médio (passarelas, vigas, turbinas, dutos de fibra).
    ctx.globalAlpha = alpha;
    drawTiled(ctx, mb.cv, P_MID, offMid, dyMid - MT);
    ctx.globalAlpha = 1;

    drawFans(ctx, mb.fans, P_MID, offMid, dyMid, time, alpha);
    drawFiberPulses(ctx, mb.fibers, offMid, dyMid, time, alpha);
  };

  return {
    draw(ctx, camX, camY, time) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;

      const act = actAt(camX);
      const extAlpha = exteriorAlphaAt(camX);
      const intAlpha = 1 - extAlpha;
      const up = BASE_CAM_Y - camY;
      const dyFar = snap(up * 0.08);
      const dyMid = snap(up * 0.18);
      const offFar = snap(camX * 0.12);
      const offMid = snap(camX * 0.35);

      // ── Interior (quando visível, sozinho ou no crossfade saindo do pátio) ──
      if (intAlpha > 0.01) {
        const i = Math.min(3, Math.max(0, Math.floor(act)));
        const frac = act >= 4 ? 0 : act - i;

        if (frac < 0.99) {
          drawInteriorAct(ctx, i, offFar, offMid, dyFar, dyMid, time, intAlpha);
        }
        if (frac > 0.01) {
          drawInteriorAct(ctx, i + 1, offFar, offMid, dyFar, dyMid, time, intAlpha * frac);
        }

        // Arena do Muse / Domo Crio ancorado em col 240 (entra no Ato 5).
        const domeAlpha = intAlpha * smoothstep((act - 3.15) / 0.85);
        if (domeAlpha > 0.01) {
          const arenaCx = snap(ARENA_WORLD_CX - camX);
          if (arenaCx + ARENA_W / 2 > -20 && arenaCx - ARENA_W / 2 < VIEW_W + 20) {
            ctx.globalAlpha = domeAlpha;
            ctx.drawImage(arenaDome, snap(arenaCx - ARENA_W / 2), snap(dyFar - MT), ARENA_W, LH);
            ctx.globalAlpha = 1;
            drawArenaWaterAndLights(ctx, arenaCx, dyFar, time, domeAlpha);
          }
        }

        // Névoa térmica subindo (Ato 3 — Fornalha de GPUs).
        const heat = intAlpha * Math.max(0, 1 - Math.abs(act - 2));
        if (heat > 0.02) {
          for (const w of heatWisps) {
            const prog = mod(w.y + time * w.speed, VIEW_H + 16) / (VIEW_H + 16);
            const yy = snap(174 - prog * (VIEW_H + 16));
            const xx = snap(mod(w.x - camX * 0.25, VIEW_W + 60) - 30 + Math.sin(time * 1.4 + w.phase) * 4);
            const a = heat * 0.095 * Math.sin(Math.PI * prog);
            ctx.fillStyle = `rgba(255,126,52,${a.toFixed(3)})`;
            ctx.fillRect(xx - 12, yy, 24, 3);
          }
        }

        // Névoa fria baixa discreta (Ato 2 — Corredor Frio e Ato 5 — Reservatório).
        const cold = intAlpha * Math.max(Math.max(0, 1 - Math.abs(act - 1)), Math.max(0, 1 - Math.abs(act - 4)));
        if (cold > 0.02) {
          for (const w of coldMist) {
            const xx = snap(mod(w.x - camX * 0.2 + time * w.speed, VIEW_W + 80) - 40);
            const yy = snap(114 + mod(w.y, 26) + Math.sin(time * 0.6 + w.phase) * 2);
            ctx.fillStyle = `rgba(128,212,255,${(cold * 0.065).toFixed(3)})`;
            ctx.fillRect(xx - 16, yy, 32, 3);
          }
        }
      }

      // ── Exterior: Sertão árido de Quixadá + adutoras + fachada da Muse (cols 0..17) ──
      if (extAlpha > 0.01) {
        const extFarOx = snap(Math.min(EXT_FAR_W - VIEW_W, camX * 0.12));
        const extMidOx = snap(Math.min(EXT_MID_W - VIEW_W, camX * 0.35));

        ctx.globalAlpha = extAlpha;
        ctx.drawImage(extFar, snap(-extFarOx), snap(dyFar - MT), EXT_FAR_W, LH);
        ctx.drawImage(extMid.cv, snap(-extMidOx), snap(dyMid - MT), EXT_MID_W, LH);
        ctx.globalAlpha = 1;

        // Água azul fluindo nas janelas de vidro das adutoras gigantes rumo à Muse.
        drawGlassWater(ctx, extMid.pipes, EXT_MID_W, extMidOx, dyMid, time, false, extAlpha);
        // LEDs de sucção e do pórtico verde-terminal na fachada.
        drawLeds(ctx, extMid.leds, ACT_PALETTES[0]!, EXT_MID_W, extMidOx, dyMid, time, false, extAlpha);
      }

      ctx.restore();
    },

    drawForeground(ctx, camX, camY, time) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;

      const extAlpha = exteriorAlphaAt(camX);
      const intAlpha = 1 - extAlpha;
      const act = actAt(camX);
      const up = BASE_CAM_Y - camY;

      // Cabos pendurados bem finos e curtos (1.15×), apenas no interior.
      if (intAlpha > 0.02) {
        ctx.globalAlpha = intAlpha * 0.32;
        drawTiled(ctx, cables, P_FG, snap(camX * 1.15), -6 + snap(up * 0.25));
      }

      // Brasas minúsculas subindo no Ato 3 (Fornalha de GPUs).
      const heat = intAlpha * Math.max(0, 1 - Math.abs(act - 2));
      if (heat > 0.02) {
        for (const e of fgEmbers) {
          const prog = mod(e.y + time * e.speed, VIEW_H + 10) / (VIEW_H + 10);
          const yy = snap(VIEW_H + 4 - prog * (VIEW_H + 10));
          const xx = snap(mod(e.x - camX * 1.15, VIEW_W + 40) - 20 + Math.sin(time * 2.1 + e.phase) * 3);
          const a = Math.min(0.35, heat * 0.34 * Math.sin(Math.PI * prog));
          ctx.fillStyle = `rgba(255,168,72,${a.toFixed(3)})`;
          ctx.fillRect(xx, yy, e.size, e.size);
        }
      }

      // Poeira fria azul sutil (Atos 1, 2, 4, 5) — ou poeira seca mínima no exterior.
      const cool = intAlpha * Math.max(0, 1 - heat);
      if (cool > 0.02) {
        for (const d of fgDust) {
          const xx = snap(mod(d.x - camX * 1.15 + time * d.speed, VIEW_W + 40) - 20);
          const yy = snap(mod(d.y + Math.sin(time * 0.7 + d.phase) * d.drift, VIEW_H));
          const a = Math.min(0.28, cool * 0.22 * (0.6 + 0.4 * Math.sin(time * 1.3 + d.phase)));
          ctx.fillStyle = `rgba(140,218,255,${a.toFixed(3)})`;
          ctx.fillRect(xx, yy, d.size, 1);
        }
      } else if (extAlpha > 0.05) {
        for (let i = 0; i < 8; i++) {
          const d = fgDust[i];
          if (!d) break;
          const xx = snap(mod(d.x - camX * 1.15 - time * 14, VIEW_W + 40) - 20);
          const yy = snap(mod(d.y + Math.sin(time * 0.9 + d.phase) * 4, VIEW_H - 20) + 10);
          const a = Math.min(0.22, extAlpha * 0.18);
          ctx.fillStyle = `rgba(232,168,116,${a.toFixed(3)})`;
          ctx.fillRect(xx, yy, d.size, 1);
        }
      }

      ctx.restore();
    },
  };
}
