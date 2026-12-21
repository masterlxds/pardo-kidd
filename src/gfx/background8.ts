import type { Background } from '../core/types';
import { VIEW_H, VIEW_W } from '../core/constants';

/*
 * Parallax da Fase 8 — "Data Center Infinito (Preso no Prompt)".
 *
 * 100% Canvas 2D procedural, sem assets. As camadas estruturais são pré-renderizadas
 * uma única vez em canvases offscreen na escala S = 2 — uma versão por ato (5 paletas) —
 * e a cada quadro só há drawImage (com crossfade entre atos vizinhos), os LEDs piscando
 * em padrão determinístico (função de posição/tempo, sem Math.random por frame) e
 * névoa/vapor sutis.
 *
 * Camadas:
 *  - Fundo (0,10×): parede do data center com duas fileiras infinitas de racks,
 *    telas de terminal, luzes de teto e piso elevado com reflexo.
 *  - Plano médio (0,40×): dutos de ar-condicionado, bandejas de cabos coloridos,
 *    pilares de contenção, placa de terminal e tubo junto ao piso.
 *  - Primeiro plano (1,15×): cabos pendurados com plugues e vapor frio rente ao chão.
 *
 * A cor conta o ato pela coluna da câmera (tile = 16 px): verde-terminal (Ato 1,
 * colunas 0–45) → azul frio (Ato 2, 47–105) → laranja quente (Ato 3, 107–165, com
 * névoa de calor subindo) → roxo de treino (Ato 4, 167–220) → azul profundo e calmo
 * (Reservatório, 221–240). As transições ocupam ~12 colunas, sem corte brusco.
 *
 * Regra de leitura: tudo aqui é mais escuro e dessaturado que o plano jogável.
 */

const S = 2;
/** Margem superior (lógica) dos canvases de camada, para absorver o deslocamento vertical da câmera. */
const MT = 30;
const LH = 240;
const TILE = 16;
/** camY de referência (mapa de 14 linhas: 224 - 180 = 44 no fundo; meio-termo para o parallax vertical). */
const BASE_CAM_Y = 32;
/** Linha do piso (coordenadas de tela com camY = BASE_CAM_Y) para o cenário distante. */
const GY = 162;

const P_FAR = 512;
const P_MID = 384;
const P_FG = 420;

type Rnd = () => number;
type Ctx = CanvasRenderingContext2D;
type Cv = HTMLCanvasElement;
type Rgb = readonly [number, number, number];

// ─── paletas por ato ─────────────────────────────────────────────────────────

interface ActPalette {
  readonly wallTop: string;
  readonly wallBot: string;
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
}

/** Ato 1 verde-terminal · Ato 2 azul frio · Ato 3 laranja quente · Ato 4 roxo · Final azul profundo. */
const ACT_PALETTES: readonly ActPalette[] = [
  {
    wallTop: '#061410', wallBot: '#0a2018', rack: '#10281e', rackDark: '#081a12',
    edge: '#1e4a34', slot: '#0c1f16', duct: '#16382a', ductDark: '#0a2016',
    glow: [64, 255, 170], ledA: '#39ff88', ledB: '#b6ff5e', ledC: '#ffb84d',
  },
  {
    wallTop: '#060d1c', wallBot: '#0a1830', rack: '#12233f', rackDark: '#0a1628',
    edge: '#244a7a', slot: '#0d1c33', duct: '#1a3358', ductDark: '#0d1c33',
    glow: [80, 200, 255], ledA: '#35c8ff', ledB: '#7dffce', ledC: '#ffd166',
  },
  {
    wallTop: '#1c0d06', wallBot: '#2e1608', rack: '#332015', rackDark: '#201209',
    edge: '#7a3d1a', slot: '#281709', duct: '#452a16', ductDark: '#2a180b',
    glow: [255, 140, 50], ledA: '#ffb347', ledB: '#ff6b35', ledC: '#ffe08a',
  },
  {
    wallTop: '#12081f', wallBot: '#1d0f33', rack: '#241540', rackDark: '#160d2a',
    edge: '#4b2a7a', slot: '#1b1133', duct: '#2f1d52', ductDark: '#1a1033',
    glow: [190, 110, 255], ledA: '#c77dff', ledB: '#ff6ec7', ledC: '#6ee7ff',
  },
  {
    wallTop: '#040a18', wallBot: '#071426', rack: '#0d1e38', rackDark: '#071426',
    edge: '#1d3f66', slot: '#0a1830', duct: '#142c4c', ductDark: '#0a1a30',
    glow: [90, 180, 255], ledA: '#5ec8ff', ledB: '#9fffe0', ledC: '#cfe8ff',
  },
];

/** Coluna do centro da câmera → ato fracionário (0..4); platôs nos atos, rampas de ~12 colunas. */
const ACT_KEYS: readonly (readonly [col: number, act: number])[] = [
  [0, 0], [40, 0], [52, 1], [100, 1], [112, 2],
  [160, 2], [172, 3], [214, 3], [226, 4], [260, 4],
];

function actAt(camX: number): number {
  const col = (camX + VIEW_W / 2) / TILE;
  for (let i = 0; i < ACT_KEYS.length - 1; i++) {
    const a = ACT_KEYS[i];
    const b = ACT_KEYS[i + 1];
    if (!a || !b) break;
    if (col <= b[0]) {
      const t = (col - a[0]) / Math.max(1, b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * Math.min(1, Math.max(0, t));
    }
  }
  return 4;
}

// ─── utilidades ──────────────────────────────────────────────────────────────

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

const snap = (v: number): number => Math.round(v * S) / S;

function rgbOf(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, a: number): string {
  const [r, g, b] = rgbOf(hex);
  return `rgba(${r},${g},${b},${a})`;
}

function rgbaRgb(rgb: Rgb, a: number): string {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
}

/** Mistura duas cores hex (para os LEDs durante o crossfade entre atos). */
function mixHex(a: string, b: string, t: number): string {
  const ca = rgbOf(a);
  const cb = rgbOf(b);
  const m = (i: 0 | 1 | 2): number => Math.round(ca[i] + (cb[i] - ca[i]) * t);
  return `rgb(${m(0)},${m(1)},${m(2)})`;
}

/** Canvas offscreen em escala S; `margin` é o deslocamento vertical lógico aplicado ao desenho. */
function mk(w: number, h: number, margin: number): { cv: Cv; c: Ctx } {
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * S);
  cv.height = Math.round(h * S);
  const c = cv.getContext('2d');
  if (!c) throw new Error('Canvas 2D indisponível para o cenário do data center');
  c.scale(S, S);
  c.translate(0, margin);
  return { cv, c };
}

function R(c: Ctx, x: number, y: number, w: number, h: number, col: string): void {
  c.fillStyle = col;
  c.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
}

/** Linha "pixelada" feita de quadradinhos. */
function pline(c: Ctx, x0: number, y0: number, x1: number, y1: number, w: number, col: string): void {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
  c.fillStyle = col;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    c.fillRect(Math.round(x0 + (x1 - x0) * t - w / 2), Math.round(y0 + (y1 - y0) * t - w / 2), w, w);
  }
}

/** Executa `fn` na posição normal e deslocada de -period (formas que cruzam a emenda do tile). */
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
    ctx.drawImage(img, x, y, w, h);
  }
}

// ─── LEDs (posições fixas; piscar é função determinística do tempo) ──────────

interface Led {
  readonly x: number;
  readonly y: number;
  /** 0/1/2 = cores ledA/ledB/ledC; 3 = cursor de terminal (bloco 4×2) */
  readonly kind: 0 | 1 | 2 | 3;
  readonly phase: number;
  readonly rate: number;
  /** fração do ciclo acesa; >= 1 = sempre aceso (com respiro suave) */
  readonly duty: number;
}

function ledKind(v: number): 0 | 1 | 2 {
  return v < 0.68 ? 0 : v < 0.86 ? 1 : 2;
}

// ─── 1. Fundo: parede + fileiras de racks (parallax 0,10) ────────────────────

function buildFar(p: ActPalette, leds?: Led[]): Cv {
  const { cv, c } = mk(P_FAR, LH, MT);

  // Parede e teto.
  const wall = c.createLinearGradient(0, -MT, 0, GY);
  wall.addColorStop(0, p.wallTop);
  wall.addColorStop(1, p.wallBot);
  c.fillStyle = wall;
  c.fillRect(0, -MT, P_FAR, GY + MT);
  R(c, 0, -MT, P_FAR, MT + 14, p.rackDark);
  for (let x = 0; x < P_FAR; x += 32) R(c, x, 14, 1, GY - 14, rgba(p.edge, 0.16));
  R(c, 0, 22, P_FAR, 1, rgba(p.edge, 0.22));
  // Luminárias do teto.
  for (let i = 0; i < P_FAR / 64; i++) {
    const x = i * 64 + 12;
    R(c, x, 15, 40, 2, rgbaRgb(p.glow, 0.32));
    const cone = c.createLinearGradient(0, 17, 0, 74);
    cone.addColorStop(0, rgbaRgb(p.glow, 0.07));
    cone.addColorStop(1, rgbaRgb(p.glow, 0));
    c.fillStyle = cone;
    c.fillRect(x - 4, 17, 48, 57);
  }

  // Fileira de trás: racks menores e mais escuros, deslocados meia baia.
  for (let i = -1; i < P_FAR / 64 + 1; i++) {
    const x = i * 64 + 36;
    rep(c, P_FAR, () => {
      R(c, x, 46, 52, GY - 46, p.rackDark);
      R(c, x, 46, 52, 1, rgba(p.edge, 0.45));
      for (let r = 0; r < 9; r++) {
        const y = 54 + r * 12;
        R(c, x + 5, y, 42, 8, rgba(p.slot, 0.85));
        for (let k = 0; k < 3; k++) {
          if (h2(i * 9 + r, k, 41) < 0.7) R(c, x + 8 + k * 8, y + 3, 5, 1, rgba(p.edge, 0.4));
        }
      }
    });
  }

  // Fileira da frente do fundo: racks altos com slots, telas e LEDs.
  for (let i = 0; i < P_FAR / 64; i++) {
    const x = i * 64 + 4;
    const terminal = i % 4 === 2;
    // Cabos descendo do teto até o topo do rack.
    R(c, x + 12, 14, 2, 16, p.rackDark);
    R(c, x + 42, 14, 2, 16, p.rackDark);
    R(c, x, 30, 56, GY - 30, p.rack);
    R(c, x, 30, 56, 2, p.edge);
    R(c, x, 30, 2, GY - 30, rgba(p.edge, 0.8));
    R(c, x + 53, 30, 3, GY - 30, p.rackDark);
    R(c, x, GY - 5, 56, 5, p.rackDark);

    for (let r = 0; r < 11; r++) {
      const y = 39 + r * 11;
      if (terminal && r >= 3 && r <= 5) {
        if (r === 3) {
          // Tela de terminal com linhas de texto e cursor piscando.
          R(c, x + 6, y, 44, 30, p.slot);
          R(c, x + 6, y, 44, 30, rgbaRgb(p.glow, 0.13));
          R(c, x + 6, y, 44, 1, rgba(p.edge, 0.9));
          for (let ln = 0; ln < 4; ln++) {
            const w = 12 + Math.floor(h2(i, ln, 97) * 24);
            R(c, x + 10, y + 5 + ln * 5, w, 2, rgbaRgb(p.glow, 0.42));
          }
          if (leds) {
            leds.push({ x: x + 10, y: y + 25, kind: 3, phase: h2(i, 7, 13), rate: 1.1, duty: 0.55 });
          }
        }
        continue;
      }
      R(c, x + 5, y, 46, 8, p.slot);
      R(c, x + 5, y, 46, 1, rgba(p.edge, 0.35));
      for (let k = 0; k < 3; k++) {
        if (h2(i * 11 + r, k, 53) < 0.75) R(c, x + 8 + k * 7, y + 3, 4, 1, rgba(p.edge, 0.55));
      }
      if (h2(i, r, 71) < 0.4) R(c, x + 30, y + 2, 7, 3, rgba(p.edge, 0.4));
      if (leds) {
        for (const lx of [x + 43, x + 47]) {
          const v = h2(lx, y, 29);
          leds.push({
            x: lx,
            y: y + 3,
            kind: ledKind(v),
            phase: h2(lx, y, 31),
            rate: 0.4 + h2(lx, y, 37) * 1.8,
            duty: v < 0.3 ? 1 : 0.35 + h2(lx, y, 43) * 0.4,
          });
        }
      }
    }
  }

  // Piso elevado com reflexo dos racks.
  R(c, 0, GY, P_FAR, LH - MT - GY, p.wallTop);
  R(c, 0, GY, P_FAR, 1, rgbaRgb(p.glow, 0.3));
  for (const fy of [GY + 9, GY + 21, GY + 37]) R(c, 0, fy, P_FAR, 1, rgba(p.edge, 0.22));
  for (let x = 0; x < P_FAR; x += 32) R(c, x, GY, 1, LH - MT - GY, rgba(p.edge, 0.13));
  for (let i = 0; i < P_FAR / 64; i++) {
    const x = i * 64 + 12;
    const refl = c.createLinearGradient(0, GY + 2, 0, GY + 24);
    refl.addColorStop(0, rgbaRgb(p.glow, 0.1));
    refl.addColorStop(1, rgbaRgb(p.glow, 0));
    c.fillStyle = refl;
    c.fillRect(x, GY + 2, 40, 22);
  }
  return cv;
}

// ─── 2. Plano médio: dutos, bandejas de cabos, pilares (parallax 0,40) ───────

function buildMid(p: ActPalette): Cv {
  const { cv, c } = mk(P_MID, LH, MT);

  // Dutos de ar-condicionado no teto, com grelhas e ventoinhas.
  for (let i = 0; i < P_MID / 128; i++) {
    const x = i * 128;
    R(c, x + 16, -MT, 2, MT, p.ductDark);
    R(c, x + 96, -MT, 2, MT, p.ductDark);
    R(c, x, 0, 124, 20, p.duct);
    R(c, x, 0, 124, 2, rgba(p.edge, 0.7));
    R(c, x, 17, 124, 3, p.ductDark);
    R(c, x + 124, 0, 4, 20, p.ductDark);
    for (let gx = x + 10; gx < x + 52; gx += 10) R(c, gx, 6, 5, 8, rgba(p.slot, 0.9));
    // Ventoinha circular na lateral do duto.
    const fx = x + 88;
    const fy = 10;
    c.strokeStyle = rgba(p.edge, 0.75);
    c.lineWidth = 1;
    c.beginPath();
    c.arc(fx, fy, 7, 0, Math.PI * 2);
    c.stroke();
    for (let b = 0; b < 3; b++) {
      const a = (b * Math.PI * 2) / 3 + 0.5;
      pline(c, fx, fy, fx + Math.cos(a) * 6, fy + Math.sin(a) * 6, 1, rgba(p.edge, 0.6));
    }
    R(c, fx - 1, fy - 1, 2, 2, p.ductDark);
  }

  // Bandeja principal de cabos coloridos.
  for (let x = 24; x < P_MID; x += 96) R(c, x, 20, 2, 14, p.ductDark);
  R(c, 0, 34, P_MID, 2, p.duct);
  R(c, 0, 41, P_MID, 2, p.ductDark);
  for (let x = 0; x < P_MID; x += 12) R(c, x, 34, 2, 9, p.ductDark);
  R(c, 0, 36, P_MID, 1, rgba(p.ledA, 0.4));
  R(c, 0, 38, P_MID, 1, rgba(p.ledB, 0.32));
  R(c, 0, 40, P_MID, 1, rgbaRgb(p.glow, 0.28));

  // Bandeja secundária, mais fina e apagada.
  c.globalAlpha = 0.72;
  R(c, 0, 54, P_MID, 2, p.ductDark);
  R(c, 0, 59, P_MID, 1, p.ductDark);
  for (let x = 6; x < P_MID; x += 16) R(c, x, 54, 2, 6, p.ductDark);
  R(c, 0, 56, P_MID, 1, rgba(p.ledC, 0.3));
  c.globalAlpha = 1;

  // Placa de terminal pendurada na bandeja (prompt ">" e linhas de texto).
  R(c, 266, 43, 2, 15, p.ductDark);
  R(c, 302, 43, 2, 15, p.ductDark);
  R(c, 258, 58, 52, 16, rgba(p.rackDark, 0.92));
  R(c, 258, 58, 52, 1, rgbaRgb(p.glow, 0.45));
  pline(c, 264, 63, 268, 66, 1, rgbaRgb(p.glow, 0.75));
  pline(c, 268, 66, 264, 69, 1, rgbaRgb(p.glow, 0.75));
  R(c, 272, 63, 26, 2, rgbaRgb(p.glow, 0.5));
  R(c, 272, 68, 17, 2, rgbaRgb(p.glow, 0.35));

  // Pilares de contenção de corredor (translúcidos, atrás do plano jogável).
  for (const x of [0, 192]) {
    R(c, x, 22, 12, GY - 22, rgba(p.rackDark, 0.62));
    R(c, x + 11, 22, 1, GY - 22, rgbaRgb(p.glow, 0.26));
    R(c, x, 22, 2, GY - 22, rgba(p.edge, 0.5));
    for (let y = 34; y < GY - 12; y += 24) R(c, x + 5, y, 2, 2, rgba(p.edge, 0.7));
    R(c, x, GY - 8, 12, 8, rgba(p.ductDark, 0.8));
  }

  // Tubo de resfriamento junto ao piso.
  R(c, 0, GY - 8, P_MID, 5, p.ductDark);
  R(c, 0, GY - 8, P_MID, 1, rgba(p.edge, 0.65));
  for (let x = 0; x < P_MID; x += 64) R(c, x, GY - 9, 4, 7, p.duct);

  return cv;
}

// ─── 3. Primeiro plano: cabos pendurados (parallax 1,15) ─────────────────────

function buildForegroundCables(): Cv {
  const { cv, c } = mk(P_FG, 110, 0);
  const defs: readonly (readonly [x: number, len: number, sway: number])[] = [
    [70, 56, 10],
    [150, 34, -7],
    [212, 82, 12],
    [352, 46, -9],
  ];
  for (const [x, len, sway] of defs) {
    rep(c, P_FG, () => {
      let px = x;
      let py = 0;
      for (let i = 1; i <= 14; i++) {
        const t = i / 14;
        const qx = x + sway * Math.sin(t * Math.PI * 0.72);
        const qy = len * t;
        pline(c, px, py, qx, qy, 2, '#0a0e18');
        pline(c, px - 1, py, qx - 1, qy, 1, 'rgba(120,160,200,0.3)');
        px = qx;
        py = qy;
      }
      // Plugue na ponta, com pontinho de LED.
      R(c, px - 3, py, 7, 10, '#111827');
      R(c, px - 3, py, 7, 2, '#232c42');
      R(c, px - 1, py + 10, 3, 3, '#0a0e18');
      R(c, px + 1, py + 4, 2, 2, 'rgba(80,255,200,0.65)');
    });
  }
  return cv;
}

// ─── névoa de calor / vapor frio (partículas determinísticas) ────────────────

interface Wisp {
  readonly x: number;
  readonly y: number;
  readonly speed: number;
  readonly r: number;
  readonly phase: number;
}

function makeWisps(n: number, seed: number): Wisp[] {
  const rnd = mulberry32(seed);
  return Array.from({ length: n }, () => ({
    x: rnd() * (VIEW_W + 80),
    y: rnd() * 190,
    speed: 13 + rnd() * 18,
    r: 8 + rnd() * 14,
    phase: rnd() * Math.PI * 2,
  }));
}

/** Fábrica do parallax da Fase 8 (contrato fixo). */
export function createDatacenterBackground(): Background {
  const leds: Led[] = [];
  const far = ACT_PALETTES.map((p, i) => buildFar(p, i === 0 ? leds : undefined));
  const mid = ACT_PALETTES.map((p) => buildMid(p));
  const cables = buildForegroundCables();
  const heatWisps = makeWisps(26, 8801);
  const mistWisps = makeWisps(16, 8802);
  const vaporWisps = makeWisps(10, 8803);

  return {
    draw(ctx, camX, camY, time) {
      const act = actAt(camX);
      const i = Math.min(3, Math.max(0, Math.floor(act)));
      const frac = act >= 4 ? 0 : act - i;
      const up = BASE_CAM_Y - camY;
      const dyFar = snap(up * 0.08);
      const dyMid = snap(up * 0.18);
      const offFar = snap(camX * 0.1);

      // Fundo de racks, com crossfade entre atos vizinhos.
      const farA = far[i];
      const farB = far[i + 1];
      if (farA) drawTiled(ctx, farA, P_FAR, offFar, dyFar - MT);
      if (frac > 0.01 && farB) {
        ctx.globalAlpha = frac;
        drawTiled(ctx, farB, P_FAR, offFar, dyFar - MT);
        ctx.globalAlpha = 1;
      }

      // LEDs piscando (padrão determinístico por posição e tempo).
      const palA = ACT_PALETTES[i] ?? ACT_PALETTES[0];
      const palB = ACT_PALETTES[i + 1] ?? palA;
      if (palA && palB) {
        const ledCols = [
          mixHex(palA.ledA, palB.ledA, frac),
          mixHex(palA.ledB, palB.ledB, frac),
          mixHex(palA.ledC, palB.ledC, frac),
        ] as const;
        for (const led of leds) {
          const sx = mod(led.x - offFar, P_FAR);
          if (sx > VIEW_W + 2) continue;
          const cycle = mod(time * led.rate + led.phase, 1);
          const steady = led.duty >= 1;
          if (!steady && cycle >= led.duty) continue;
          const alpha = steady ? 0.62 + 0.3 * Math.sin(time * 2.1 + led.phase * 6.28) : 0.92;
          const x = snap(sx);
          const y = snap(led.y + dyFar);
          ctx.globalAlpha = alpha;
          ctx.fillStyle = ledCols[led.kind === 3 ? 0 : led.kind] ?? ledCols[0];
          if (led.kind === 3) {
            ctx.fillRect(x, y, 4, 2);
          } else {
            if (led.kind === 0) {
              ctx.globalAlpha = alpha * 0.16;
              ctx.fillRect(x - 1, y - 1, 4, 4);
              ctx.globalAlpha = alpha;
            }
            ctx.fillRect(x, y, 2, 2);
          }
        }
        ctx.globalAlpha = 1;
      }

      // Plano médio: dutos e bandejas de cabos.
      const offMid = snap(camX * 0.4);
      const midA = mid[i];
      const midB = mid[i + 1];
      if (midA) drawTiled(ctx, midA, P_MID, offMid, dyMid - MT);
      if (frac > 0.01 && midB) {
        ctx.globalAlpha = frac;
        drawTiled(ctx, midB, P_MID, offMid, dyMid - MT);
        ctx.globalAlpha = 1;
      }

      // Névoa de calor subindo no Ato 3.
      const heat = Math.max(0, 1 - Math.abs(act - 2));
      if (heat > 0.02) {
        for (const w of heatWisps) {
          const prog = mod(w.y + time * w.speed, 190) / 190;
          const yy = 176 - prog * 190;
          const xx = mod(w.x - camX * 0.4, VIEW_W + 80) - 40 + Math.sin(time * 1.7 + w.phase) * 4;
          ctx.fillStyle = `rgba(255,140,60,${(heat * 0.1 * Math.sin(Math.PI * prog)).toFixed(3)})`;
          ctx.beginPath();
          ctx.ellipse(xx, yy, w.r, 3, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Vapor frio rente ao piso nos corredores frios e no Reservatório.
      const cold = Math.max(Math.max(0, 1 - Math.abs(act - 1)), Math.max(0, 1 - Math.abs(act - 4)));
      if (cold > 0.02) {
        for (const w of mistWisps) {
          const xx = mod(w.x - camX * 0.25 + time * 6, VIEW_W + 80) - 40;
          const yy = 140 + mod(w.y, 40) + Math.sin(time * 0.5 + w.phase) * 2;
          ctx.fillStyle = `rgba(170,220,255,${(cold * 0.055).toFixed(3)})`;
          ctx.beginPath();
          ctx.ellipse(xx, yy, w.r + 12, 5, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    },

    drawForeground(ctx, camX, camY, time) {
      const up = BASE_CAM_Y - camY;

      // Cabos pendurados passando rápido, só no alto da tela.
      drawTiled(ctx, cables, P_FG, snap(camX * 1.15), -10 + snap(up * 0.35));

      // Vapor frio atravessando rente ao chão, bem sutil.
      for (const w of vaporWisps) {
        const xx = mod(w.x - camX * 1.15 + time * 10, VIEW_W + 90) - 45;
        const yy = 152 + mod(w.y, 26) + Math.sin(time * 0.8 + w.phase) * 2;
        const alpha = 0.04 + 0.02 * (0.5 + 0.5 * Math.sin(time * 0.9 + w.phase));
        ctx.fillStyle = `rgba(190,225,255,${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(xx, yy, w.r + 8, 5, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Vinheta inferior discreta para assentar o primeiro plano.
      const vg = ctx.createLinearGradient(0, VIEW_H - 26, 0, VIEW_H);
      vg.addColorStop(0, 'rgba(2,4,10,0)');
      vg.addColorStop(1, 'rgba(2,4,10,0.22)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, VIEW_H - 26, VIEW_W, 26);
    },
  };
}
