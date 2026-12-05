import type { ControlHints } from '../core/types';

/**
 * Dicas de controle exibidas na UI, por plataforma.
 * O jogo usa `WEB_HINTS` por padrão; `src/vita/entry.ts` injeta `VITA_HINTS` via `GameOptions.controlHints`.
 */

/** Navegador: teclado (setas, Enter, Esc, P) + toque. */
export const WEB_HINTS: ControlHints = {
  titleStart: 'SETAS ESCOLHEM   ENTER OU TOQUE INICIA',
  levelSelect: 'SETAS ESCOLHEM  ENTER/TOQUE JOGA  ESC VOLTA',
  pauseResume: 'P, ESC OU TOQUE PARA CONTINUAR',
  pauseLevelSelect: 'SETA BAIXO OU TOQUE ACIMA',
  gameOverRetry: 'ENTER OU TOQUE PARA TENTAR DE NOVO',
  winBonus: '3/3 FITINHAS! ENTER OU TOQUE',
  winReplay: 'ENTER OU TOQUE PARA JOGAR NOVAMENTE',
  nextPhase: 'ENTER OU TOQUE PARA A FASE',
};

/**
 * PS Vita, conforme `vita/src/input_vita.cpp`: D-pad/analógico = direções, ✕ = pulo + confirmar,
 * □ = soco + confirmar, ○/R = impulso, START = pausa + confirmar, SELECT = mudo.
 * Glifos ✕ ○ □ △ ◀ ▶ ▲ ▼ definidos em `gfx/font.ts`.
 * Na seleção de fases o START volta ao título (a pausa é tratada antes da confirmação em `game.ts`).
 */
export const VITA_HINTS: ControlHints = {
  titleStart: '◀▶ ESCOLHEM   ✕ OU START INICIA',
  levelSelect: '▲▼◀▶ ESCOLHEM   ✕ JOGA   START VOLTA',
  pauseResume: 'START OU ✕ PARA CONTINUAR',
  pauseLevelSelect: '▼ OU TOQUE ACIMA',
  gameOverRetry: '✕ OU START PARA TENTAR DE NOVO',
  winBonus: '3/3 FITINHAS! APERTE ✕',
  winReplay: 'APERTE ✕ PARA JOGAR NOVAMENTE',
  nextPhase: 'APERTE ✕ PARA A FASE',
};
