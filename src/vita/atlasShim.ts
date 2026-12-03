/**
 * Shim de `SpriteAtlas` para o port PS Vita.
 * Lê os metadados das páginas PNG pré-assadas (`atlas.json`) via `vitaNative().loadAtlasMeta()`
 * e emite comandos `OP.SPRITE` através do `VitaCanvasContext2D`.
 */

import { RENDER_SCALE } from '../core/constants';
import type { SpriteAtlas } from '../core/types';
import type { VitaCanvasContext2D } from './canvasShim';
import { vitaNative, type AtlasMeta, type AtlasSpriteMeta } from './protocol';

export function createVitaAtlas(): SpriteAtlas {
  const meta = JSON.parse(vitaNative().loadAtlasMeta()) as AtlasMeta;
  const sprites = new Map<string, AtlasSpriteMeta>(Object.entries(meta.sprites));
  const D = RENDER_SCALE;

  const get = (name: string): AtlasSpriteMeta => {
    const e = sprites.get(name);
    if (!e) throw new Error(`[atlasShim] sprite desconhecido: ${name}`);
    return e;
  };

  return {
    draw(ctx, name, frame, x, y, flipX) {
      const e = get(name);
      const f = ((Math.floor(frame) % e.frames) + e.frames) % e.frames;
      // Replica exatamente o alinhamento de pixels reais e margem de halo de `src/gfx/atlas.ts:130-131`
      const m = e.pad / D;
      const dx = Math.round(x * D) / D - m;
      const dy = Math.round(y * D) / D - m;
      const dw = e.fw / D;
      const dh = e.fh / D;
      const sx = e.x + f * e.fw;
      const sy = e.y;
      const sw = e.fw;
      const sh = e.fh;
      (ctx as unknown as VitaCanvasContext2D).emitSprite(
        e.page,
        sx,
        sy,
        sw,
        sh,
        dx,
        dy,
        dw,
        dh,
        Boolean(flipX),
      );
    },
    has: (name) => sprites.has(name),
    size(name) {
      const e = get(name);
      return { w: e.w, h: e.h, frames: e.frames };
    },
  };
}
