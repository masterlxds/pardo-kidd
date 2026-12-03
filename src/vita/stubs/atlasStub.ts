/**
 * Stub de build-time para o bundle PS Vita: remove `src/gfx/atlas.ts` e toda a arte
 * (`src/gfx/art/*`) via tree-shaking/alias em `vite.vita.config.ts`.
 * No Vita, `createGame` sempre recebe o `atlasShim` por injeção de dependência.
 */

import type { SpriteAtlas } from '../../core/types';

export function createAtlas(): SpriteAtlas {
  throw new Error('atlas web indisponível no Vita');
}
