/**
 * Shim de `Input` para o port PS Vita.
 * Lê o bitmask de controles físicos (`pollInput`) e toques frontais (`pollTouch`) no início
 * de cada passo fixo via `poll()`, mantendo bordas `pressed`/`released` até `endStep()`.
 */

import type { Action, Input } from '../core/input';
import { ACTION_BIT, vitaNative } from './protocol';

export interface VitaInput extends Input {
  /** Atualiza estado de botões/toque a partir do host nativo (chamar no início de `__vitaStep`). */
  poll(): void;
}

export function createVitaInput(): VitaInput {
  let curMask = 0;
  let pressedMask = 0;
  let releasedMask = 0;
  let lastTap: { x: number; y: number } | null = null;
  let gestureFired = false;
  const gestureCbs: Array<() => void> = [];

  const fireGesture = (): void => {
    if (gestureFired) return;
    gestureFired = true;
    for (let i = 0; i < gestureCbs.length; i++) {
      try {
        gestureCbs[i]();
      } catch (err) {
        console.error(err);
      }
    }
  };

  return {
    poll() {
      const native = vitaNative();
      const nextMask = native.pollInput() | 0;
      const rising = nextMask & ~curMask;
      const falling = curMask & ~nextMask;
      curMask = nextMask;
      pressedMask |= rising;
      releasedMask |= falling;

      const tap = native.pollTouch();
      const hasTap = tap !== null && tap.length >= 2;
      if (hasTap) {
        lastTap = { x: tap[0], y: tap[1] };
        const confirmBit = 1 << ACTION_BIT.confirm;
        pressedMask |= confirmBit;
        releasedMask |= confirmBit;
      }

      if (rising !== 0 || hasTap) {
        fireGesture();
      }
    },
    down(a: Action): boolean {
      return (curMask & (1 << ACTION_BIT[a])) !== 0;
    },
    pressed(a: Action): boolean {
      return (pressedMask & (1 << ACTION_BIT[a])) !== 0;
    },
    released(a: Action): boolean {
      return (releasedMask & (1 << ACTION_BIT[a])) !== 0;
    },
    endStep() {
      pressedMask = 0;
      releasedMask = 0;
      lastTap = null;
    },
    clear() {
      releasedMask |= curMask;
      curMask = 0;
      lastTap = null;
    },
    onGesture(cb: () => void) {
      gestureCbs.push(cb);
    },
    tapPos() {
      return lastTap;
    },
    get touch() {
      return false;
    },
  };
}
