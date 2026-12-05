/**
 * Shim de `CanvasRenderingContext2D` e `HTMLCanvasElement` para o port PS Vita.
 * Serializa comandos 2D em um `Float32Array` compartilhado (ver `src/vita/protocol.ts`)
 * e envia ao renderizador nativo (vitaGL) via `vitaNative().flushGfx`.
 */

import {
  CMD_BUFFER_INITIAL_FLOATS,
  COMPOSITE,
  MAIN_SURFACE_ID,
  OP,
  SCREEN_CANVAS_H,
  SCREEN_CANVAS_W,
  packRGBA,
  vitaNative,
  type GfxCompositeCode,
} from './protocol';

// ── Command Buffer compartilhado ──────────────────────────────────────────────

let cmdBuf = new Float32Array(CMD_BUFFER_INITIAL_FLOATS);
let cmdU32 = new Uint32Array(cmdBuf.buffer);
let cmdCursor = 0;
let activeSurfaceId = -1;

function ensureCapacity(floatsNeeded: number): void {
  const required = cmdCursor + floatsNeeded;
  if (required <= cmdBuf.length) return;
  let nextLen = cmdBuf.length * 2;
  while (nextLen < required) nextLen *= 2;
  const nextBuf = new Float32Array(nextLen);
  nextBuf.set(cmdBuf.subarray(0, cmdCursor));
  cmdBuf = nextBuf;
  cmdU32 = new Uint32Array(cmdBuf.buffer);
}

function useSurface(surfaceId: number): void {
  if (activeSurfaceId === surfaceId) return;
  ensureCapacity(2);
  cmdBuf[cmdCursor++] = OP.SET_SURFACE;
  cmdBuf[cmdCursor++] = surfaceId;
  activeSurfaceId = surfaceId;
}

/** Envia todos os comandos acumulados ao renderizador nativo e zera o cursor. */
export function flush(): void {
  if (cmdCursor > 0) {
    vitaNative().flushGfx(cmdBuf, cmdCursor);
    cmdCursor = 0;
  }
  activeSurfaceId = -1;
}

// ── Parser de cores CSS com cache ─────────────────────────────────────────────

const NAMED_COLORS: Record<string, number> = {
  transparent: packRGBA(0, 0, 0, 0),
  black: packRGBA(0, 0, 0, 255),
  white: packRGBA(255, 255, 255, 255),
  red: packRGBA(255, 0, 0, 255),
  green: packRGBA(0, 128, 0, 255),
  lime: packRGBA(0, 255, 0, 255),
  blue: packRGBA(0, 0, 255, 255),
  yellow: packRGBA(255, 255, 0, 255),
  cyan: packRGBA(0, 255, 255, 255),
  aqua: packRGBA(0, 255, 255, 255),
  magenta: packRGBA(255, 0, 255, 255),
  fuchsia: packRGBA(255, 0, 255, 255),
  gray: packRGBA(128, 128, 128, 255),
  grey: packRGBA(128, 128, 128, 255),
  silver: packRGBA(192, 192, 192, 255),
  orange: packRGBA(255, 165, 0, 255),
  purple: packRGBA(128, 0, 128, 255),
  pink: packRGBA(255, 192, 203, 255),
  brown: packRGBA(165, 42, 42, 255),
  navy: packRGBA(0, 0, 128, 255),
  teal: packRGBA(0, 128, 128, 255),
  maroon: packRGBA(128, 0, 0, 255),
  olive: packRGBA(128, 128, 0, 255),
};

const colorCache = new Map<string, number>();

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function hexVal(ch: number): number {
  if (ch >= 48 && ch <= 57) return ch - 48;
  if (ch >= 97 && ch <= 102) return ch - 87;
  if (ch >= 65 && ch <= 70) return ch - 55;
  return 0;
}

function parseColor(css: string): number {
  const cached = colorCache.get(css);
  if (cached !== undefined) return cached;

  const s = css.trim().toLowerCase();
  let rgba: number;

  const named = NAMED_COLORS[s];
  if (named !== undefined) {
    rgba = named;
  } else if (s.charCodeAt(0) === 35 /* '#' */) {
    if (s.length === 4) {
      // #rgb
      const r = hexVal(s.charCodeAt(1)) * 17;
      const g = hexVal(s.charCodeAt(2)) * 17;
      const b = hexVal(s.charCodeAt(3)) * 17;
      rgba = packRGBA(r, g, b, 255);
    } else if (s.length === 5) {
      // #rgba
      const r = hexVal(s.charCodeAt(1)) * 17;
      const g = hexVal(s.charCodeAt(2)) * 17;
      const b = hexVal(s.charCodeAt(3)) * 17;
      const a = hexVal(s.charCodeAt(4)) * 17;
      rgba = packRGBA(r, g, b, a);
    } else if (s.length === 7) {
      // #rrggbb
      const r = (hexVal(s.charCodeAt(1)) << 4) | hexVal(s.charCodeAt(2));
      const g = (hexVal(s.charCodeAt(3)) << 4) | hexVal(s.charCodeAt(4));
      const b = (hexVal(s.charCodeAt(5)) << 4) | hexVal(s.charCodeAt(6));
      rgba = packRGBA(r, g, b, 255);
    } else if (s.length === 9) {
      // #rrggbbaa
      const r = (hexVal(s.charCodeAt(1)) << 4) | hexVal(s.charCodeAt(2));
      const g = (hexVal(s.charCodeAt(3)) << 4) | hexVal(s.charCodeAt(4));
      const b = (hexVal(s.charCodeAt(5)) << 4) | hexVal(s.charCodeAt(6));
      const a = (hexVal(s.charCodeAt(7)) << 4) | hexVal(s.charCodeAt(8));
      rgba = packRGBA(r, g, b, a);
    } else {
      rgba = packRGBA(0, 0, 0, 255);
    }
  } else if (s.startsWith('rgb')) {
    const start = s.indexOf('(');
    const end = s.indexOf(')', start + 1);
    if (start >= 0 && end > start) {
      const parts = s
        .slice(start + 1, end)
        .replace('/', ',')
        .split(/[,\s]+/)
        .filter((p) => p.length > 0);
      const r = clampByte(Number(parts[0] ?? 0));
      const g = clampByte(Number(parts[1] ?? 0));
      const b = clampByte(Number(parts[2] ?? 0));
      const a = parts.length >= 4 ? Math.round(clamp01(Number(parts[3])) * 255) : 255;
      rgba = packRGBA(r, g, b, a);
    } else {
      rgba = packRGBA(0, 0, 0, 255);
    }
  } else {
    rgba = packRGBA(0, 0, 0, 255);
  }

  colorCache.set(css, rgba);
  return rgba;
}

// ── Gradientes ────────────────────────────────────────────────────────────────

interface GradientStop {
  offset: number;
  rgba: number;
}

class VitaCanvasGradient implements CanvasGradient {
  readonly kind: 'linear' | 'radial';
  readonly x0: number;
  readonly y0: number;
  readonly r0: number;
  readonly x1: number;
  readonly y1: number;
  readonly r1: number;
  private stops: GradientStop[] = [];
  private sorted = true;

  constructor(
    kind: 'linear' | 'radial',
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ) {
    this.kind = kind;
    this.x0 = x0;
    this.y0 = y0;
    this.r0 = r0;
    this.x1 = x1;
    this.y1 = y1;
    this.r1 = r1;
  }

  addColorStop(offset: number, color: string): void {
    this.stops.push({ offset: clamp01(offset), rgba: parseColor(color) });
    this.sorted = false;
  }

  getStops(): readonly GradientStop[] {
    if (!this.sorted) {
      this.stops.sort((a, b) => a.offset - b.offset);
      this.sorted = true;
    }
    return this.stops;
  }
}

// ── Fonte bitmap 5×7 embutida para `fillText` / `measureText` ─────────────────

const FONT_GLYPHS: Record<string, readonly string[]> = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.###.'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'],
  ',': ['.....', '.....', '.....', '.....', '.##..', '..#..', '.#...'],
  ':': ['.....', '.##..', '.##..', '.....', '.##..', '.##..', '.....'],
  '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
  '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
  '-': ['.....', '.....', '.....', '.###.', '.....', '.....', '.....'],
  '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'],
  '/': ['....#', '....#', '...#.', '..#..', '.#...', '#....', '#....'],
  "'": ['..#..', '..#..', '.#...', '.....', '.....', '.....', '.....'],
  '"': ['.#.#.', '.#.#.', '.....', '.....', '.....', '.....', '.....'],
  '(': ['...#.', '..#..', '.#...', '.#...', '.#...', '..#..', '...#.'],
  ')': ['.#...', '..#..', '...#.', '...#.', '...#.', '..#..', '.#...'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};

const FONT_ACCENTS: Record<string, readonly [string, string | null, boolean]> = {
  'Á': ['A', '...#.', false],
  'À': ['A', '.#...', false],
  'Â': ['A', '..#..', false],
  'Ã': ['A', '.#.#.', false],
  'É': ['E', '...#.', false],
  'Ê': ['E', '..#..', false],
  'Í': ['I', '...#.', false],
  'Ó': ['O', '...#.', false],
  'Ô': ['O', '..#..', false],
  'Õ': ['O', '.#.#.', false],
  'Ú': ['U', '...#.', false],
  'Ç': ['C', null, true],
};

function parseFontPx(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  return m ? Math.max(1, Number(m[1])) : 10;
}

// ── Rastreamento de subcaminhos (para `setLineDash` 100% no shim) ─────────────

interface PathPoint {
  x: number;
  y: number;
}

interface Subpath {
  pts: PathPoint[];
  closed: boolean;
}

function normalizeSweep(startAngle: number, endAngle: number, ccw: boolean): number {
  const TAU = Math.PI * 2;
  let sweep = endAngle - startAngle;
  if (!ccw) {
    if (sweep >= TAU) return TAU;
    if (sweep < 0) sweep = ((sweep % TAU) + TAU) % TAU;
    return sweep;
  }
  if (sweep <= -TAU) return -TAU;
  if (sweep > 0) sweep = ((sweep % TAU) - TAU) % TAU;
  return sweep;
}

// ── Mapeamento de `globalCompositeOperation` ──────────────────────────────────

function mapComposite(op: string): GfxCompositeCode {
  switch (op) {
    case 'source-atop':
      return COMPOSITE.SOURCE_ATOP;
    case 'destination-out':
      return COMPOSITE.DESTINATION_OUT;
    case 'lighter':
      return COMPOSITE.LIGHTER;
    case 'copy':
      return COMPOSITE.COPY;
    default:
      return COMPOSITE.SOURCE_OVER;
  }
}

// ── Estado por superfície e contexto 2D ───────────────────────────────────────

type PaintStyle = string | VitaCanvasGradient;

interface SurfaceState {
  fillStyle: PaintStyle;
  strokeStyle: PaintStyle;
  globalAlpha: number;
  lineWidth: number;
  lineDash: number[];
  lineDashOffset: number;
  globalCompositeOperation: GlobalCompositeOperation;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  imageSmoothingEnabled: boolean;
}

function defaultState(): SurfaceState {
  return {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    lineDash: [],
    lineDashOffset: 0,
    globalCompositeOperation: 'source-over',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    lineCap: 'butt',
    lineJoin: 'miter',
    imageSmoothingEnabled: true,
  };
}

function cloneState(s: SurfaceState): SurfaceState {
  return {
    fillStyle: s.fillStyle,
    strokeStyle: s.strokeStyle,
    globalAlpha: s.globalAlpha,
    lineWidth: s.lineWidth,
    lineDash: s.lineDash.slice(),
    lineDashOffset: s.lineDashOffset,
    globalCompositeOperation: s.globalCompositeOperation,
    font: s.font,
    textAlign: s.textAlign,
    textBaseline: s.textBaseline,
    lineCap: s.lineCap,
    lineJoin: s.lineJoin,
    imageSmoothingEnabled: s.imageSmoothingEnabled,
  };
}

export interface VitaCanvasElement {
  readonly __surfaceId: number;
  width: number;
  height: number;
  getContext(type: '2d'): VitaCanvasContext2D | null;
}

export class VitaCanvasContext2D {
  readonly surfaceId: number;
  readonly canvas: VitaCanvasElement;

  private state: SurfaceState = defaultState();
  private stack: SurfaceState[] = [];
  private subpaths: Subpath[] = [];
  private curSub: Subpath | null = null;

  constructor(surfaceId: number, canvas: VitaCanvasElement) {
    this.surfaceId = surfaceId;
    this.canvas = canvas;
  }

  // ── Emissão de comandos no buffer compartilhado ────────────────────────────

  private emit0(op: number): void {
    useSurface(this.surfaceId);
    ensureCapacity(1);
    cmdBuf[cmdCursor++] = op;
  }

  private emit1(op: number, a: number): void {
    useSurface(this.surfaceId);
    ensureCapacity(2);
    cmdBuf[cmdCursor++] = op;
    cmdBuf[cmdCursor++] = a;
  }

  private emit1Color(op: number, rgba: number): void {
    useSurface(this.surfaceId);
    ensureCapacity(2);
    cmdBuf[cmdCursor++] = op;
    cmdU32[cmdCursor++] = rgba >>> 0;
  }

  private emit2(op: number, a: number, b: number): void {
    useSurface(this.surfaceId);
    ensureCapacity(3);
    cmdBuf[cmdCursor++] = op;
    cmdBuf[cmdCursor++] = a;
    cmdBuf[cmdCursor++] = b;
  }

  private emit4(op: number, a: number, b: number, c: number, d: number): void {
    useSurface(this.surfaceId);
    ensureCapacity(5);
    cmdBuf[cmdCursor++] = op;
    cmdBuf[cmdCursor++] = a;
    cmdBuf[cmdCursor++] = b;
    cmdBuf[cmdCursor++] = c;
    cmdBuf[cmdCursor++] = d;
  }

  private emitLinearGrad(x0: number, y0: number, x1: number, y1: number, c0: number, c1: number): void {
    useSurface(this.surfaceId);
    ensureCapacity(7);
    cmdBuf[cmdCursor++] = OP.LINEAR_GRAD;
    cmdBuf[cmdCursor++] = x0;
    cmdBuf[cmdCursor++] = y0;
    cmdBuf[cmdCursor++] = x1;
    cmdBuf[cmdCursor++] = y1;
    cmdU32[cmdCursor++] = c0 >>> 0;
    cmdU32[cmdCursor++] = c1 >>> 0;
  }

  private emitRadialGrad(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
    c0: number,
    c1: number,
  ): void {
    useSurface(this.surfaceId);
    ensureCapacity(9);
    cmdBuf[cmdCursor++] = OP.RADIAL_GRAD;
    cmdBuf[cmdCursor++] = x0;
    cmdBuf[cmdCursor++] = y0;
    cmdBuf[cmdCursor++] = r0;
    cmdBuf[cmdCursor++] = x1;
    cmdBuf[cmdCursor++] = y1;
    cmdBuf[cmdCursor++] = r1;
    cmdU32[cmdCursor++] = c0 >>> 0;
    cmdU32[cmdCursor++] = c1 >>> 0;
  }

  private syncFillGradient(grad: VitaCanvasGradient): void {
    const stops = grad.getStops();
    const c0 = stops.length > 0 ? stops[0].rgba : packRGBA(0, 0, 0, 0);
    const c1 = stops.length > 0 ? stops[stops.length - 1].rgba : c0;
    if (grad.kind === 'linear') {
      this.emitLinearGrad(grad.x0, grad.y0, grad.x1, grad.y1, c0, c1);
    } else {
      this.emitRadialGrad(grad.x0, grad.y0, grad.r0, grad.x1, grad.y1, grad.r1, c0, c1);
    }
  }

  /** Método interno usado por `atlasShim` para emitir `OP.SPRITE`. */
  emitSprite(
    page: number,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    flipX: boolean,
  ): void {
    useSurface(this.surfaceId);
    ensureCapacity(11);
    cmdBuf[cmdCursor++] = OP.SPRITE;
    cmdBuf[cmdCursor++] = page;
    cmdBuf[cmdCursor++] = sx;
    cmdBuf[cmdCursor++] = sy;
    cmdBuf[cmdCursor++] = sw;
    cmdBuf[cmdCursor++] = sh;
    cmdBuf[cmdCursor++] = dx;
    cmdBuf[cmdCursor++] = dy;
    cmdBuf[cmdCursor++] = dw;
    cmdBuf[cmdCursor++] = dh;
    cmdBuf[cmdCursor++] = flipX ? 1 : 0;
  }

  // ── Propriedades de estado ─────────────────────────────────────────────────

  get fillStyle(): PaintStyle {
    return this.state.fillStyle;
  }

  set fillStyle(val: PaintStyle) {
    this.state.fillStyle = val;
    if (typeof val === 'string') {
      this.emit1Color(OP.FILL_COLOR, parseColor(val));
    } else if (val instanceof VitaCanvasGradient) {
      this.syncFillGradient(val);
    }
  }

  get strokeStyle(): PaintStyle {
    return this.state.strokeStyle;
  }

  set strokeStyle(val: PaintStyle) {
    this.state.strokeStyle = val;
    if (typeof val === 'string') {
      this.emit1Color(OP.STROKE_COLOR, parseColor(val));
    } else if (val instanceof VitaCanvasGradient) {
      const stops = val.getStops();
      const c0 = stops.length > 0 ? stops[0].rgba : packRGBA(0, 0, 0, 255);
      this.emit1Color(OP.STROKE_COLOR, c0);
    }
  }

  get globalAlpha(): number {
    return this.state.globalAlpha;
  }

  set globalAlpha(val: number) {
    if (!Number.isFinite(val) || val < 0 || val > 1) return;
    this.state.globalAlpha = val;
    this.emit1(OP.GLOBAL_ALPHA, val);
  }

  get lineWidth(): number {
    return this.state.lineWidth;
  }

  set lineWidth(val: number) {
    if (!Number.isFinite(val) || val <= 0) return;
    this.state.lineWidth = val;
    this.emit1(OP.LINE_WIDTH, val);
  }

  get lineDashOffset(): number {
    return this.state.lineDashOffset;
  }

  set lineDashOffset(val: number) {
    if (Number.isFinite(val)) this.state.lineDashOffset = val;
  }

  get globalCompositeOperation(): GlobalCompositeOperation {
    return this.state.globalCompositeOperation;
  }

  set globalCompositeOperation(val: GlobalCompositeOperation) {
    this.state.globalCompositeOperation = val;
    this.emit1(OP.COMPOSITE, mapComposite(val));
  }

  get font(): string {
    return this.state.font;
  }

  set font(val: string) {
    this.state.font = val;
  }

  get textAlign(): CanvasTextAlign {
    return this.state.textAlign;
  }

  set textAlign(val: CanvasTextAlign) {
    this.state.textAlign = val;
  }

  get textBaseline(): CanvasTextBaseline {
    return this.state.textBaseline;
  }

  set textBaseline(val: CanvasTextBaseline) {
    this.state.textBaseline = val;
  }

  get lineCap(): CanvasLineCap {
    return this.state.lineCap;
  }

  set lineCap(val: CanvasLineCap) {
    this.state.lineCap = val;
  }

  get lineJoin(): CanvasLineJoin {
    return this.state.lineJoin;
  }

  set lineJoin(val: CanvasLineJoin) {
    this.state.lineJoin = val;
  }

  get imageSmoothingEnabled(): boolean {
    return this.state.imageSmoothingEnabled;
  }

  set imageSmoothingEnabled(val: boolean) {
    this.state.imageSmoothingEnabled = Boolean(val);
  }

  // ── Pilha de estado e transformações ───────────────────────────────────────

  save(): void {
    this.stack.push(cloneState(this.state));
    this.emit0(OP.SAVE);
  }

  restore(): void {
    const prev = this.stack.pop();
    if (prev) this.state = prev;
    this.emit0(OP.RESTORE);
  }

  translate(x: number, y: number): void {
    this.emit2(OP.TRANSLATE, x, y);
  }

  scale(sx: number, sy: number): void {
    this.emit2(OP.SCALE, sx, sy);
  }

  rotate(rad: number): void {
    this.emit1(OP.ROTATE, rad);
  }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    useSurface(this.surfaceId);
    ensureCapacity(7);
    cmdBuf[cmdCursor++] = OP.SET_TRANSFORM;
    cmdBuf[cmdCursor++] = a;
    cmdBuf[cmdCursor++] = b;
    cmdBuf[cmdCursor++] = c;
    cmdBuf[cmdCursor++] = d;
    cmdBuf[cmdCursor++] = e;
    cmdBuf[cmdCursor++] = f;
  }

  resetTransform(): void {
    this.setTransform(1, 0, 0, 1, 0, 0);
  }

  // ── Gradientes ─────────────────────────────────────────────────────────────

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient {
    return new VitaCanvasGradient('linear', x0, y0, 0, x1, y1, 0);
  }

  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ): CanvasGradient {
    return new VitaCanvasGradient('radial', x0, y0, r0, x1, y1, r1);
  }

  // ── Retângulos ─────────────────────────────────────────────────────────────

  /**
   * Extensão do port (não existe no Canvas 2D do navegador): preenche o quad de 4 cantos em ordem
   * de contorno com o `fillStyle` atual, sem passar pelo path. Com cor sólida o nativo desenha
   * direto no batch de quads, sem o preenchimento por stencil do NanoVG. Quem usa detecta o método
   * (`'fillQuad' in ctx`) e mantém o `beginPath`/`fill` como caminho no navegador.
   */
  fillQuad(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
  ): void {
    const fs = this.state.fillStyle;
    if (fs instanceof VitaCanvasGradient) {
      this.syncFillGradient(fs);
    }
    useSurface(this.surfaceId);
    ensureCapacity(9);
    cmdBuf[cmdCursor++] = OP.FILL_QUAD;
    cmdBuf[cmdCursor++] = x0;
    cmdBuf[cmdCursor++] = y0;
    cmdBuf[cmdCursor++] = x1;
    cmdBuf[cmdCursor++] = y1;
    cmdBuf[cmdCursor++] = x2;
    cmdBuf[cmdCursor++] = y2;
    cmdBuf[cmdCursor++] = x3;
    cmdBuf[cmdCursor++] = y3;
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    const fs = this.state.fillStyle;
    if (fs instanceof VitaCanvasGradient) {
      const stops = fs.getStops();
      if (fs.kind === 'linear' && stops.length > 2) {
        const dx = fs.x1 - fs.x0;
        const dy = fs.y1 - fs.y0;
        const rx = w >= 0 ? x : x + w;
        const rw = Math.abs(w);
        const ry = h >= 0 ? y : y + h;
        const rh = Math.abs(h);

        // Subdivide em faixas de 2 stops quando alinhado ao eixo Y ou X
        if (Math.abs(dx) < 1e-4 && Math.abs(dy) >= 1e-4) {
          this.fillRectLinearBands(rx, ry, rw, rh, fs.x0, fs.y0, fs.x1, fs.y1, stops, true);
          return;
        }
        if (Math.abs(dy) < 1e-4 && Math.abs(dx) >= 1e-4) {
          this.fillRectLinearBands(rx, ry, rw, rh, fs.x0, fs.y0, fs.x1, fs.y1, stops, false);
          return;
        }
      }
      this.syncFillGradient(fs);
    }
    this.emit4(OP.FILL_RECT, x, y, w, h);
  }

  private fillRectLinearBands(
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    stops: readonly GradientStop[],
    vertical: boolean,
  ): void {
    const p0 = vertical ? y0 : x0;
    const p1 = vertical ? y1 : x1;
    const span = p1 - p0;
    const rMin = vertical ? ry : rx;
    const rMax = vertical ? ry + rh : rx + rw;

    const emitBand = (a: number, b: number, c0: number, c1: number): void => {
      const lo = Math.max(rMin, Math.min(a, b));
      const hi = Math.min(rMax, Math.max(a, b));
      if (hi <= lo) return;
      if (vertical) {
        this.emitLinearGrad(x0, a, x1, b, c0, c1);
        this.emit4(OP.FILL_RECT, rx, lo, rw, hi - lo);
      } else {
        this.emitLinearGrad(a, y0, b, y1, c0, c1);
        this.emit4(OP.FILL_RECT, lo, ry, hi - lo, rh);
      }
    };

    const firstPos = p0 + span * stops[0].offset;
    const lastPos = p0 + span * stops[stops.length - 1].offset;

    // Extensão sólida antes do primeiro stop (caso offset > 0)
    if (span > 0 && firstPos > rMin) {
      emitBand(rMin, firstPos, stops[0].rgba, stops[0].rgba);
    } else if (span < 0 && firstPos < rMax) {
      emitBand(firstPos, rMax, stops[0].rgba, stops[0].rgba);
    }

    // Faixas adjacentes de 2 stops
    for (let i = 0; i < stops.length - 1; i++) {
      const a = p0 + span * stops[i].offset;
      const b = p0 + span * stops[i + 1].offset;
      emitBand(a, b, stops[i].rgba, stops[i + 1].rgba);
    }

    // Extensão sólida após o último stop (caso offset < 1)
    if (span > 0 && lastPos < rMax) {
      emitBand(lastPos, rMax, stops[stops.length - 1].rgba, stops[stops.length - 1].rgba);
    } else if (span < 0 && lastPos > rMin) {
      emitBand(rMin, lastPos, stops[stops.length - 1].rgba, stops[stops.length - 1].rgba);
    }

    // Restaura gradiente completo no estado nativo
    this.emitLinearGrad(x0, y0, x1, y1, stops[0].rgba, stops[stops.length - 1].rgba);
  }

  strokeRect(x: number, y: number, w: number, h: number): void {
    this.emit4(OP.STROKE_RECT, x, y, w, h);
  }

  clearRect(x: number, y: number, w: number, h: number): void {
    this.emit4(OP.CLEAR_RECT, x, y, w, h);
  }

  // ── Caminhos e `setLineDash` ───────────────────────────────────────────────

  setLineDash(segments: number[]): void {
    const clean: number[] = [];
    for (let i = 0; i < segments.length; i++) {
      const v = Number(segments[i]);
      if (!Number.isFinite(v) || v < 0) return;
      clean.push(v);
    }
    this.state.lineDash = clean;
  }

  getLineDash(): number[] {
    return this.state.lineDash.slice();
  }

  beginPath(): void {
    this.subpaths = [];
    this.curSub = null;
    this.emit0(OP.BEGIN_PATH);
  }

  closePath(): void {
    if (this.curSub) this.curSub.closed = true;
    this.emit0(OP.CLOSE_PATH);
  }

  moveTo(x: number, y: number): void {
    this.curSub = { pts: [{ x, y }], closed: false };
    this.subpaths.push(this.curSub);
    this.emit2(OP.MOVE_TO, x, y);
  }

  lineTo(x: number, y: number): void {
    if (!this.curSub) {
      this.curSub = { pts: [{ x, y }], closed: false };
      this.subpaths.push(this.curSub);
    } else {
      this.curSub.pts.push({ x, y });
    }
    this.emit2(OP.LINE_TO, x, y);
  }

  arc(
    x: number,
    y: number,
    r: number,
    startAngle: number,
    endAngle: number,
    counterclockwise = false,
  ): void {
    const sweep = normalizeSweep(startAngle, endAngle, counterclockwise);
    const steps = Math.min(96, Math.max(8, Math.ceil(Math.abs(sweep) * Math.max(r, 4) * 0.5)));
    for (let i = 0; i <= steps; i++) {
      const a = startAngle + (sweep * i) / steps;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0 && !this.curSub) {
        this.curSub = { pts: [{ x: px, y: py }], closed: false };
        this.subpaths.push(this.curSub);
      } else {
        this.curSub!.pts.push({ x: px, y: py });
      }
    }

    useSurface(this.surfaceId);
    ensureCapacity(7);
    cmdBuf[cmdCursor++] = OP.ARC;
    cmdBuf[cmdCursor++] = x;
    cmdBuf[cmdCursor++] = y;
    cmdBuf[cmdCursor++] = r;
    cmdBuf[cmdCursor++] = startAngle;
    cmdBuf[cmdCursor++] = endAngle;
    cmdBuf[cmdCursor++] = counterclockwise ? 1 : 0;
  }

  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
    counterclockwise = false,
  ): void {
    const sweep = normalizeSweep(startAngle, endAngle, counterclockwise);
    const steps = Math.min(96, Math.max(8, Math.ceil(Math.abs(sweep) * Math.max(rx, ry, 4) * 0.5)));
    const cosR = Math.cos(rotation);
    const sinR = Math.sin(rotation);
    for (let i = 0; i <= steps; i++) {
      const a = startAngle + (sweep * i) / steps;
      const lx = Math.cos(a) * rx;
      const ly = Math.sin(a) * ry;
      const px = x + lx * cosR - ly * sinR;
      const py = y + lx * sinR + ly * cosR;
      if (i === 0 && !this.curSub) {
        this.curSub = { pts: [{ x: px, y: py }], closed: false };
        this.subpaths.push(this.curSub);
      } else {
        this.curSub!.pts.push({ x: px, y: py });
      }
    }

    useSurface(this.surfaceId);
    ensureCapacity(9);
    cmdBuf[cmdCursor++] = OP.ELLIPSE;
    cmdBuf[cmdCursor++] = x;
    cmdBuf[cmdCursor++] = y;
    cmdBuf[cmdCursor++] = rx;
    cmdBuf[cmdCursor++] = ry;
    cmdBuf[cmdCursor++] = rotation;
    cmdBuf[cmdCursor++] = startAngle;
    cmdBuf[cmdCursor++] = endAngle;
    cmdBuf[cmdCursor++] = counterclockwise ? 1 : 0;
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    if (!this.curSub) {
      this.curSub = { pts: [{ x: cpx, y: cpy }], closed: false };
      this.subpaths.push(this.curSub);
    }
    const p0 = this.curSub.pts[this.curSub.pts.length - 1];
    const steps = 8;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const px = mt * mt * p0.x + 2 * mt * t * cpx + t * t * x;
      const py = mt * mt * p0.y + 2 * mt * t * cpy + t * t * y;
      this.curSub.pts.push({ x: px, y: py });
    }
    this.emit4(OP.QUAD_TO, cpx, cpy, x, y);
  }

  rect(x: number, y: number, w: number, h: number): void {
    const sub: Subpath = {
      pts: [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
      closed: true,
    };
    this.subpaths.push(sub);
    this.curSub = sub;
    this.emit4(OP.RECT, x, y, w, h);
  }

  fill(): void {
    const fs = this.state.fillStyle;
    if (fs instanceof VitaCanvasGradient) {
      this.syncFillGradient(fs);
    }
    this.emit0(OP.FILL);
  }

  stroke(): void {
    const dash = this.state.lineDash;
    if (dash.length === 0 || this.subpaths.length === 0) {
      this.emit0(OP.STROKE);
      return;
    }

    // Spec HTML5: se o padrão tiver número ímpar de elementos, duplica-o
    const pattern = dash.length % 2 === 1 ? dash.concat(dash) : dash;
    let period = 0;
    for (let i = 0; i < pattern.length; i++) period += pattern[i];
    if (period <= 1e-6) {
      this.emit0(OP.STROKE);
      return;
    }

    // Substitui o caminho contínuo no nativo pelos segmentos tracejados
    this.emit0(OP.BEGIN_PATH);
    const startOffset = ((this.state.lineDashOffset % period) + period) % period;

    for (let s = 0; s < this.subpaths.length; s++) {
      const sub = this.subpaths[s];
      const pts = sub.pts;
      if (pts.length < 2) continue;

      // Posiciona no início do padrão respeitando `lineDashOffset`
      let patIdx = 0;
      let rem = startOffset;
      while (rem >= pattern[patIdx]) {
        rem -= pattern[patIdx];
        patIdx = (patIdx + 1) % pattern.length;
      }
      let patRem = pattern[patIdx] - rem;
      let drawing = patIdx % 2 === 0;

      const segCount = sub.closed ? pts.length : pts.length - 1;
      for (let i = 0; i < segCount; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const segLen = Math.hypot(dx, dy);
        if (segLen <= 1e-6) continue;

        let dist = 0;
        while (dist < segLen - 1e-6) {
          const step = Math.min(patRem, segLen - dist);
          const t0 = dist / segLen;
          const t1 = (dist + step) / segLen;
          if (drawing && step > 1e-6) {
            this.emit2(OP.MOVE_TO, a.x + dx * t0, a.y + dy * t0);
            this.emit2(OP.LINE_TO, a.x + dx * t1, a.y + dy * t1);
          }
          dist += step;
          patRem -= step;
          if (patRem <= 1e-6) {
            patIdx = (patIdx + 1) % pattern.length;
            patRem = pattern[patIdx];
            drawing = patIdx % 2 === 0;
          }
        }
      }
    }

    this.emit0(OP.STROKE);
  }

  clip(): void {
    this.emit0(OP.CLIP);
  }

  // ── Pixels diretos (`ImageData`) ───────────────────────────────────────────

  createImageData(wOrImg: number | ImageData, h?: number): ImageData {
    const width = typeof wOrImg === 'number' ? Math.max(1, Math.floor(wOrImg)) : wOrImg.width;
    const height = typeof wOrImg === 'number' ? Math.max(1, Math.floor(h ?? 1)) : wOrImg.height;
    return {
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4),
      colorSpace: 'srgb',
    };
  }

  putImageData(img: ImageData, dx: number, dy: number): void {
    // Obrigatório: descarrega qualquer comando pendente antes de gravar pixels na superfície
    flush();
    vitaNative().putPixels(
      this.surfaceId,
      Math.round(dx),
      Math.round(dy),
      img.width,
      img.height,
      img.data,
    );
  }

  // ── Blit de superfícies offscreen (`drawImage`) ────────────────────────────

  drawImage(
    image: VitaCanvasElement | HTMLCanvasElement,
    a: number,
    b: number,
    c?: number,
    d?: number,
    e?: number,
    f?: number,
    g?: number,
    h?: number,
  ): void {
    const src = image as VitaCanvasElement;
    const srcId = src.__surfaceId;
    if (typeof srcId !== 'number') return;

    let sx: number;
    let sy: number;
    let sw: number;
    let sh: number;
    let dx: number;
    let dy: number;
    let dw: number;
    let dh: number;

    if (g !== undefined && h !== undefined && e !== undefined && f !== undefined && c !== undefined && d !== undefined) {
      // 9 argumentos: (img, sx, sy, sw, sh, dx, dy, dw, dh)
      sx = a;
      sy = b;
      sw = c;
      sh = d;
      dx = e;
      dy = f;
      dw = g;
      dh = h;
    } else if (c !== undefined && d !== undefined) {
      // 5 argumentos: (img, dx, dy, dw, dh)
      sx = 0;
      sy = 0;
      sw = src.width;
      sh = src.height;
      dx = a;
      dy = b;
      dw = c;
      dh = d;
    } else {
      // 3 argumentos: (img, dx, dy)
      sx = 0;
      sy = 0;
      sw = src.width;
      sh = src.height;
      dx = a;
      dy = b;
      dw = sw;
      dh = sh;
    }

    useSurface(this.surfaceId);
    ensureCapacity(10);
    cmdBuf[cmdCursor++] = OP.DRAW_SURFACE;
    cmdBuf[cmdCursor++] = srcId;
    cmdBuf[cmdCursor++] = sx;
    cmdBuf[cmdCursor++] = sy;
    cmdBuf[cmdCursor++] = sw;
    cmdBuf[cmdCursor++] = sh;
    cmdBuf[cmdCursor++] = dx;
    cmdBuf[cmdCursor++] = dy;
    cmdBuf[cmdCursor++] = dw;
    cmdBuf[cmdCursor++] = dh;
  }

  // ── Texto bitmap 5×7 (`fillText` / `measureText`) ──────────────────────────

  measureText(text: string): TextMetrics {
    const fontPx = parseFontPx(this.state.font);
    const scale = fontPx / 8;
    const len = text.length;
    const width = len > 0 ? (len * 6 - 1) * scale : 0;
    return { width } as TextMetrics;
  }

  fillText(text: string, x: number, y: number): void {
    if (!text) return;
    const fs = this.state.fillStyle;
    if (fs instanceof VitaCanvasGradient) {
      this.syncFillGradient(fs);
    }

    const upper = text.toUpperCase();
    const fontPx = parseFontPx(this.state.font);
    const scale = fontPx / 8;
    const totalW = (upper.length * 6 - 1) * scale;

    let startX = x;
    if (this.state.textAlign === 'center') {
      startX = x - totalW * 0.5;
    } else if (this.state.textAlign === 'right' || this.state.textAlign === 'end') {
      startX = x - totalW;
    }

    let topY = y - 7 * scale;
    if (this.state.textBaseline === 'top' || this.state.textBaseline === 'hanging') {
      topY = y;
    } else if (this.state.textBaseline === 'middle') {
      topY = y - 3.5 * scale;
    }

    for (let i = 0; i < upper.length; i++) {
      const ch = upper[i];
      const acc = FONT_ACCENTS[ch];
      const base = acc ? acc[0] : ch;
      const glyph = FONT_GLYPHS[base] ?? FONT_GLYPHS[' '];
      const cx = startX + i * 6 * scale;

      if (acc && acc[1]) {
        const mark = acc[1];
        for (let col = 0; col < 5; col++) {
          if (mark[col] === '#') {
            this.emit4(OP.FILL_RECT, cx + col * scale, topY - scale, scale, scale);
          }
        }
      }

      for (let row = 0; row < 7; row++) {
        const line = glyph[row];
        for (let col = 0; col < 5; col++) {
          if (line[col] === '#') {
            this.emit4(OP.FILL_RECT, cx + col * scale, topY + row * scale, scale, scale);
          }
        }
      }

      if (acc && acc[2]) {
        // Cedilha abaixo do C
        this.emit4(OP.FILL_RECT, cx + 2 * scale, topY + 7 * scale, scale, scale);
      }
    }
  }
}

// ── Fábricas de canvases (principal e offscreen) ──────────────────────────────

function makeVitaCanvas(surfaceId: number, w: number, h: number): VitaCanvasElement {
  let ctx: VitaCanvasContext2D | null = null;
  const cv: VitaCanvasElement = {
    __surfaceId: surfaceId,
    width: w,
    height: h,
    getContext(type: '2d') {
      if (type !== '2d') return null;
      if (!ctx) ctx = new VitaCanvasContext2D(surfaceId, cv);
      return ctx;
    },
  };
  return cv;
}

/** Cria o canvas principal (`surfaceId = 0`, 640×360). */
export function createVitaMainCanvas(): HTMLCanvasElement {
  return makeVitaCanvas(MAIN_SURFACE_ID, SCREEN_CANVAS_W, SCREEN_CANVAS_H) as unknown as HTMLCanvasElement;
}

/** Cria um canvas offscreen alocado como FBO nativo (`surfaceId > 0`). */
export function createVitaOffscreenCanvas(w: number, h: number): HTMLCanvasElement {
  const width = Math.max(1, Math.round(w));
  const height = Math.max(1, Math.round(h));
  const surfaceId = vitaNative().createSurface(width, height);
  return makeVitaCanvas(surfaceId, width, height) as unknown as HTMLCanvasElement;
}
