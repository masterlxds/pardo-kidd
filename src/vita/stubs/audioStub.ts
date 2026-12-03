/**
 * Stub de build-time para o bundle PS Vita: remove `src/audio/audio.ts` (Web Audio)
 * via tree-shaking/alias em `vite.vita.config.ts`.
 * No Vita, `createGame` sempre recebe o `audioShim` por injeção de dependência.
 */

import type { AudioApi } from '../../core/types';

export function createAudio(): AudioApi {
  throw new Error('áudio web indisponível no Vita');
}
