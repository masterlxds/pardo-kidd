/**
 * CONTRATO BINÁRIO E FFI DO PORT PS VITA — fonte da verdade em TypeScript.
 * Espelho exato em C/C++: `vita/src/gfx_protocol.h`.
 *
 * Semântica do Command Buffer (IEEE-754 float32, little-endian):
 *  - Cada comando é serializado como `[opcode, ...payload]` em um `Float32Array` compartilhado.
 *  - `flushGfx(buf, floatCount)` executa imediatamente e pode ser chamado várias vezes por quadro
 *    ou fora de quadro (ex.: inicialização de FBOs de fonte e parallax).
 *  - Todo estado gráfico (matriz de transformação, `globalAlpha`, pintura de preenchimento/traço,
 *    `lineWidth`, caminho atual, pilha `save`/`restore`, região de `clip` e `globalCompositeOperation`)
 *    é mantido **por superfície** (`surfaceId`).
 *  - Superfície `0` (`MAIN_SURFACE_ID`) é vista pelo JS em espaço `640×360` (`SCREEN_CANVAS_W × SCREEN_CANVAS_H`,
 *    pois `game.ts` aplica `ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0)` com `RENDER_SCALE = 2`
 *    sobre `320×180`). O renderizador nativo escala a superfície `0` em `1.5×` → `960×540` centralizado
 *    em `960×544` (`y = 2`, escala inteira final `3×` do mundo lógico).
 *  - Superfícies `> 0` (FBOs offscreen) usam escala `1×` em suas próprias dimensões `(w, h)`.
 *  - Cores são empacotadas em `uint32` little-endian `r | (g << 8) | (b << 16) | (a << 24)` (bytes RGBA)
 *    e gravadas no buffer **via uma view `Uint32Array` que aliasa o mesmo `ArrayBuffer`** (bit-cast puro,
 *    nunca conversão numérica para float). O lado C++ desempacota via `memcpy(&rgba, &buf[i], 4)`.
 *  - `OP.LINEAR_GRAD` e `OP.RADIAL_GRAD` definem a pintura de **preenchimento** ativa até o próximo
 *    `OP.FILL_COLOR` (ou `OP.RESTORE` que restaure um estado anterior).
 *  - `OP.CLIP` intersecciona a região de recorte ativa com a união dos subcaminhos atuais
 *    (mínimo aceito no nativo: bounding box transformada via scissor).
 *  - `OP.SPRITE`: `sx, sy, sw, sh` em texels da página do atlas; `dx, dy, dw, dh` em unidades do espaço
 *    da superfície sob a transformação atual; `flipX` (`0` ou `1`) aplicado via UVs na GPU.
 *  - `OP.DRAW_SURFACE`: blit de FBO offscreen (`surfaceId > 0`) usando `sx, sy, sw, sh` em pixels do FBO
 *    e `dx, dy, dw, dh` sob a transformação atual.
 *  - `OP.FILL_QUAD`: quad de 4 cantos arbitrários `x0, y0 … x3, y3` (ordem de contorno) sob a transformação
 *    atual, preenchido com o `fillStyle` atual; cor sólida vai direto para o batch nativo (sem NanoVG).
 *  - `putPixels(surfaceId, x, y, w, h, rgba)`: grava pixels RGBA diretamente na superfície sem transformação
 *    nem alpha; o shim DEVE chamar `flushGfx` antes de `putPixels`.
 */

import type { Action } from '../core/input';
import type { MusicTrack, SfxName } from '../core/types';

export const OP = {
  SET_SURFACE: 1,
  SAVE: 2,
  RESTORE: 3,
  TRANSLATE: 4,
  SCALE: 5,
  ROTATE: 6,
  SET_TRANSFORM: 7,
  GLOBAL_ALPHA: 8,
  FILL_COLOR: 9,
  STROKE_COLOR: 10,
  LINE_WIDTH: 11,
  FILL_RECT: 12,
  STROKE_RECT: 13,
  CLEAR_RECT: 14,
  SPRITE: 15,
  DRAW_SURFACE: 16,
  BEGIN_PATH: 17,
  CLOSE_PATH: 18,
  MOVE_TO: 19,
  LINE_TO: 20,
  ARC: 21,
  ELLIPSE: 22,
  QUAD_TO: 23,
  RECT: 24,
  FILL: 25,
  STROKE: 26,
  CLIP: 27,
  LINEAR_GRAD: 28,
  RADIAL_GRAD: 29,
  COMPOSITE: 30,
  FILL_QUAD: 31,
} as const;

export type GfxOpCode = (typeof OP)[keyof typeof OP];

/** Número de floats de payload que seguem cada opcode no command buffer. */
export const OP_PAYLOAD: Record<GfxOpCode, number> = {
  [OP.SET_SURFACE]: 1,
  [OP.SAVE]: 0,
  [OP.RESTORE]: 0,
  [OP.TRANSLATE]: 2,
  [OP.SCALE]: 2,
  [OP.ROTATE]: 1,
  [OP.SET_TRANSFORM]: 6,
  [OP.GLOBAL_ALPHA]: 1,
  [OP.FILL_COLOR]: 1,
  [OP.STROKE_COLOR]: 1,
  [OP.LINE_WIDTH]: 1,
  [OP.FILL_RECT]: 4,
  [OP.STROKE_RECT]: 4,
  [OP.CLEAR_RECT]: 4,
  [OP.SPRITE]: 10,
  [OP.DRAW_SURFACE]: 9,
  [OP.BEGIN_PATH]: 0,
  [OP.CLOSE_PATH]: 0,
  [OP.MOVE_TO]: 2,
  [OP.LINE_TO]: 2,
  [OP.ARC]: 6,
  [OP.ELLIPSE]: 8,
  [OP.QUAD_TO]: 4,
  [OP.RECT]: 4,
  [OP.FILL]: 0,
  [OP.STROKE]: 0,
  [OP.CLIP]: 0,
  [OP.LINEAR_GRAD]: 6,
  [OP.RADIAL_GRAD]: 8,
  [OP.COMPOSITE]: 1,
  [OP.FILL_QUAD]: 8,
};

/** Modos de composição suportados em `OP.COMPOSITE`. */
export const COMPOSITE = {
  SOURCE_OVER: 0,
  SOURCE_ATOP: 1,
  DESTINATION_OUT: 2,
  LIGHTER: 3,
  COPY: 4,
} as const;

export type GfxCompositeCode = (typeof COMPOSITE)[keyof typeof COMPOSITE];

// ── Dimensões e constantes do buffer ──────────────────────────────────────────

export const LOGICAL_W = 320;
export const LOGICAL_H = 180;
export const SCREEN_CANVAS_W = 640;
export const SCREEN_CANVAS_H = 360;
export const VITA_SCREEN_W = 960;
export const VITA_SCREEN_H = 544;
export const VITA_VIEW_W = 960;
export const VITA_VIEW_H = 540;
export const VITA_VIEW_Y = 2;
export const CMD_BUFFER_INITIAL_FLOATS = 65536;
export const MAIN_SURFACE_ID = 0;

/**
 * Empacota RGBA (0..255 cada) em `uint32` little-endian (`r | g<<8 | b<<16 | a<<24`).
 * Escreva o resultado no command buffer através de uma view `Uint32Array` sobre o mesmo `ArrayBuffer`.
 */
export function packRGBA(r: number, g: number, b: number, a: number): number {
  return ((r & 0xff) | ((g & 0xff) << 8) | ((b & 0xff) << 16) | ((a & 0xff) << 24)) >>> 0;
}

// ── Mapeamento de ações para o bitmask de entrada (§2.4) ──────────────────────

export const ACTION_BIT: Record<Action, number> = {
  left: 0,
  right: 1,
  up: 2,
  down: 3,
  jump: 4,
  boost: 5,
  punch: 6,
  start: 7,
  confirm: 8,
  pause: 9,
  mute: 10,
};

// ── Listas exaustivas de trilhas e efeitos sonoros ────────────────────────────

export const MUSIC_TRACKS = [
  'sertao',
  'amazonia',
  'bahia',
  'rio',
  'uber',
  'sampa',
  'space',
  'bonus',
] as const satisfies readonly MusicTrack[];

export const MUSIC_TRACKS_EXHAUSTIVE: [Exclude<MusicTrack, (typeof MUSIC_TRACKS)[number]>] extends [never]
  ? true
  : false = true;

export const SFX_NAMES = [
  // Fase 1
  'jump',
  'punch',
  'hit',
  'break',
  'coin',
  'water',
  'hurt',
  'die',
  'crumble',
  'land',
  'start',
  'win',
  'gameover',
  'checkpoint',
  'squawk',
  'boing',
  // Fase 2
  'splash',
  'roar',
  'hiss',
  'chomp',
  'deliver',
  // Fase 3
  'swim',
  'air',
  'countdown',
  'drown',
  'stun',
  'zap',
  'ribbon',
  'fanfare',
  'lick',
  'oneup',
  // Fase 4
  'bark',
  'shoot',
  // Fase 5
  'rev',
  'horn',
  // Fase 6
  'squeak',
  'crate',
  'sip',
  'beep',
  'throw',
  // Fase Bônus
  'bomb',
  'emerald',
  // Fase 7
  'jet_burst',
  'grav_warn',
  'grav_hum',
  'grav_kill',
  'meteor_break',
  'laser_charge',
  'laser_fire',
  'ufo_zap',
  'clang',
] as const satisfies readonly SfxName[];

export const SFX_NAMES_EXHAUSTIVE: [Exclude<SfxName, (typeof SFX_NAMES)[number]>] extends [never]
  ? true
  : false = true;

// ── Convenção de arquivos de áudio pré-assados (WAV PCM 16-bit) ───────────────

export function sfxAudioPath(name: SfxName): string {
  return `audio/sfx_${name}.wav`;
}

/** Cada arquivo de música contém exatamente 1 laço; o nativo usa `getLength()` como duração do loop. */
export function musicAudioPath(track: MusicTrack): string {
  return `audio/music_${track}.wav`;
}

export const HUM_AUDIO_PATH = 'audio/hum_loop.wav';

// ── Metadados serializados em `vita/assets/atlas.json` e `audio.json` ─────────

export interface AtlasSpriteMeta {
  page: number;
  x: number;
  y: number;
  /** Largura de 1 quadro em texels (já inclui 2*pad do halo). Quadro `f` fica em `x + f * fw`. */
  fw: number;
  /** Altura de 1 quadro em texels (já inclui 2*pad do halo). */
  fh: number;
  frames: number;
  /** Margem de halo em texels (0 ou 1). */
  pad: number;
  /** Largura lógica do sprite (sem halo, antes do `RENDER_SCALE`). */
  w: number;
  /** Altura lógica do sprite (sem halo, antes do `RENDER_SCALE`). */
  h: number;
}

export interface AtlasMeta {
  version: 1;
  scale: 2;
  pages: { file: string; w: number; h: number }[];
  sprites: Record<string, AtlasSpriteMeta>;
}

export interface AudioMeta {
  version: 1;
  sampleRate: number;
  music: Record<MusicTrack, { file: string; loopSeconds: number }>;
  sfx: Record<SfxName, { file: string; seconds: number }>;
  hum: { file: string; seconds: number };
}

// ── Bindings nativos expostos pelo host QuickJS em `globalThis.__vita` ────────

export interface VitaNative {
  flushGfx(buf: Float32Array, floatCount: number): void;
  createSurface(w: number, h: number): number;
  putPixels(
    surfaceId: number,
    x: number,
    y: number,
    w: number,
    h: number,
    rgba: Uint8Array | Uint8ClampedArray,
  ): void;
  loadAtlasMeta(): string;
  pollInput(): number;
  pollTouch(): Float32Array | null;
  audioPlaySfx(name: string): void;
  audioStartMusic(track: string, atSeconds: number): void;
  audioStopMusic(): void;
  audioSetMuted(muted: boolean): void;
  audioSetHum(intensity: number): void;
  log(msg: string): void;
}

/** Nomes das funções globais registradas pelo `entry.ts` e invocadas pelo host C++. */
export const VITA_GLOBAL_STEP = '__vitaStep';
export const VITA_GLOBAL_RENDER = '__vitaRender';
export const VITA_GLOBAL_ON_SUSPEND = '__vitaOnSuspend';
export const VITA_GLOBAL_ON_RESUME = '__vitaOnResume';

/** Obtém a ponte nativa `globalThis.__vita` (sem poluir `declare global`). */
export function vitaNative(): VitaNative {
  const host = (globalThis as { __vita?: VitaNative }).__vita;
  if (!host) throw new Error('Bridge nativa __vita indisponível');
  return host;
}
