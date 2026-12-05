/**
 * Entry point do bundle PS Vita (`vita/assets/game.js`, executado pelo QuickJS).
 * Configura `console`, fábrica de canvases offscreen, shims de vídeo/atlas/áudio/entrada
 * e registra os callbacks globais invocados pelo loop nativo C++.
 */

import { setOffscreenCanvasFactory } from '../gfx/offscreen';
import { VITA_HINTS } from '../game/controlHints';
import { createGame } from '../game/game';
import { createVitaAtlas } from './atlasShim';
import { createVitaAudio } from './audioShim';
import { createVitaMainCanvas, createVitaOffscreenCanvas, flush } from './canvasShim';
import { createVitaInput } from './inputShim';
import {
  VITA_GLOBAL_ON_RESUME,
  VITA_GLOBAL_ON_SUSPEND,
  VITA_GLOBAL_RENDER,
  VITA_GLOBAL_STEP,
  vitaNative,
} from './protocol';

// ── Polyfill leve de `console` → `vitaNative().log` ───────────────────────────

function formatArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return arg.stack ? `${arg.message}\n${arg.stack}` : arg.message;
  if (typeof arg === 'object' && arg !== null) {
    try {
      return JSON.stringify(arg);
    } catch {
      return String(arg);
    }
  }
  return String(arg);
}

function logWithPrefix(prefix: string, args: unknown[]): void {
  const line = args.map(formatArg).join(' ');
  vitaNative().log(prefix ? `${prefix} ${line}` : line);
}

const g = globalThis as Record<string, unknown>;
g.console = {
  log: (...args: unknown[]) => logWithPrefix('', args),
  info: (...args: unknown[]) => logWithPrefix('[INFO]', args),
  warn: (...args: unknown[]) => logWithPrefix('[WARN]', args),
  error: (...args: unknown[]) => logWithPrefix('[ERROR]', args),
};

// ── Inicialização dos shims e do jogo ─────────────────────────────────────────

setOffscreenCanvasFactory(createVitaOffscreenCanvas);

const mainCanvas = createVitaMainCanvas();
const ctx = mainCanvas.getContext('2d');
if (!ctx) throw new Error('[entry] falha ao obter contexto 2D principal');

const atlas = createVitaAtlas();
const audio = createVitaAudio();
const input = createVitaInput();
const game = createGame(ctx, input, { atlas, audio, controlHints: VITA_HINTS });

// NÃO descarregar aqui os comandos de inicialização (pintura das FBOs de parallax da Fase 1): este
// código roda dentro de `js_host_load`, antes de qualquer `gfx_begin_frame()`, e as FBOs pintadas
// nesse ponto saíam vazias (cenário preto). Eles ficam no buffer e seguem no 1º `__vitaRender`,
// já dentro de um frame aberto pelo loop nativo.

// ── Registro dos hooks globais chamados pelo host C++ ─────────────────────────

g[VITA_GLOBAL_STEP] = (dt: number): void => {
  input.poll();
  // `game.update(dt)` já chama `input.endStep()` ao final do passo
  game.update(dt);
};

g[VITA_GLOBAL_RENDER] = (): void => {
  game.render();
  flush();
};

g[VITA_GLOBAL_ON_SUSPEND] = (): void => {
  game.onHidden();
};

g[VITA_GLOBAL_ON_RESUME] = (): void => {
  input.clear();
};
