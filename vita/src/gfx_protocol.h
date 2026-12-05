/**
 * CONTRATO BINÁRIO DO COMMAND BUFFER (C/C++) — espelho exato de `src/vita/protocol.ts`.
 *
 * Semântica do Command Buffer (IEEE-754 float32, little-endian):
 *  - Cada comando é serializado como `[opcode, ...payload]` em um array de `float`.
 *  - `gfx_flush(buf, floatCount)` executa imediatamente e pode ser chamado várias vezes por quadro
 *    ou fora de quadro (ex.: inicialização de FBOs de fonte e parallax).
 *  - Todo estado gráfico (matriz de transformação, `globalAlpha`, pintura de preenchimento/traço,
 *    `lineWidth`, caminho atual, pilha `save`/`restore`, região de `clip` e `globalCompositeOperation`)
 *    é mantido **por superfície** (`surfaceId`).
 *  - Superfície `0` (`GFX_MAIN_SURFACE_ID`) é vista pelo JS em espaço `640×360`
 *    (`GFX_SCREEN_CANVAS_W × GFX_SCREEN_CANVAS_H`, pois `game.ts` aplica `setTransform(2,0,0,2,0,0)`
 *    sobre `320×180`). O renderizador nativo escala a superfície `0` em `1.5×` → `960×540` centralizado
 *    em `960×544` (`y = 2`, escala inteira final `3×` do mundo lógico).
 *  - Superfícies `> 0` (FBOs offscreen) usam escala `1×` em suas próprias dimensões `(w, h)`.
 *  - Cores são empacotadas em `uint32_t` little-endian `r | (g << 8) | (b << 16) | (a << 24)` (bytes RGBA)
 *    e gravadas no buffer por bit-cast (view `Uint32Array` sobre o mesmo `ArrayBuffer`).
 *    Desempacote sempre com `gfx_float_to_u32()` (`memcpy`), nunca cast numérico.
 *  - `OP_LINEAR_GRAD` e `OP_RADIAL_GRAD` definem a pintura de **preenchimento** ativa até o próximo
 *    `OP_FILL_COLOR` (ou `OP_RESTORE` que restaure um estado anterior).
 *  - `OP_CLIP` intersecciona a região de recorte ativa com a união dos subcaminhos atuais
 *    (mínimo aceito: bounding box transformada via scissor).
 *  - `OP_SPRITE`: `sx, sy, sw, sh` em texels da página do atlas; `dx, dy, dw, dh` em unidades sob a
 *    transformação atual; `flipX` (`0` ou `1`) aplicado via UVs na GPU.
 *  - `OP_DRAW_SURFACE`: blit de FBO offscreen (`surfaceId > 0`) com `sx, sy, sw, sh` em pixels do FBO
 *    e `dx, dy, dw, dh` sob a transformação atual.
 */

#pragma once

#include <stdint.h>
#include <string.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum GfxOp {
  OP_SET_SURFACE   = 1,
  OP_SAVE          = 2,
  OP_RESTORE       = 3,
  OP_TRANSLATE     = 4,
  OP_SCALE         = 5,
  OP_ROTATE        = 6,
  OP_SET_TRANSFORM = 7,
  OP_GLOBAL_ALPHA  = 8,
  OP_FILL_COLOR    = 9,
  OP_STROKE_COLOR  = 10,
  OP_LINE_WIDTH    = 11,
  OP_FILL_RECT     = 12,
  OP_STROKE_RECT   = 13,
  OP_CLEAR_RECT    = 14,
  OP_SPRITE        = 15,
  OP_DRAW_SURFACE  = 16,
  OP_BEGIN_PATH    = 17,
  OP_CLOSE_PATH    = 18,
  OP_MOVE_TO       = 19,
  OP_LINE_TO       = 20,
  OP_ARC           = 21,
  OP_ELLIPSE       = 22,
  OP_QUAD_TO       = 23,
  OP_RECT          = 24,
  OP_FILL          = 25,
  OP_STROKE        = 26,
  OP_CLIP          = 27,
  OP_LINEAR_GRAD   = 28,
  OP_RADIAL_GRAD   = 29,
  OP_COMPOSITE     = 30,
  OP_FILL_QUAD     = 31,
  OP_MAX_VALID     = 31
} GfxOp;

/** Número de floats de payload para cada opcode (indexado diretamente pelo valor do opcode). */
static const uint8_t GFX_OP_PAYLOAD[OP_MAX_VALID + 1] = {
  0,  /* 0: inválido */
  1,  /* 1: OP_SET_SURFACE [surfaceId] */
  0,  /* 2: OP_SAVE */
  0,  /* 3: OP_RESTORE */
  2,  /* 4: OP_TRANSLATE [x, y] */
  2,  /* 5: OP_SCALE [sx, sy] */
  1,  /* 6: OP_ROTATE [rad] */
  6,  /* 7: OP_SET_TRANSFORM [a, b, c, d, e, f] */
  1,  /* 8: OP_GLOBAL_ALPHA [alpha] */
  1,  /* 9: OP_FILL_COLOR [rgbaBits] */
  1,  /* 10: OP_STROKE_COLOR [rgbaBits] */
  1,  /* 11: OP_LINE_WIDTH [w] */
  4,  /* 12: OP_FILL_RECT [x, y, w, h] */
  4,  /* 13: OP_STROKE_RECT [x, y, w, h] */
  4,  /* 14: OP_CLEAR_RECT [x, y, w, h] */
  10, /* 15: OP_SPRITE [atlasId, sx, sy, sw, sh, dx, dy, dw, dh, flipX] */
  9,  /* 16: OP_DRAW_SURFACE [surfaceId, sx, sy, sw, sh, dx, dy, dw, dh] */
  0,  /* 17: OP_BEGIN_PATH */
  0,  /* 18: OP_CLOSE_PATH */
  2,  /* 19: OP_MOVE_TO [x, y] */
  2,  /* 20: OP_LINE_TO [x, y] */
  6,  /* 21: OP_ARC [x, y, r, a0, a1, ccw] */
  8,  /* 22: OP_ELLIPSE [x, y, rx, ry, rot, a0, a1, ccw] */
  4,  /* 23: OP_QUAD_TO [cpx, cpy, x, y] */
  4,  /* 24: OP_RECT [x, y, w, h] */
  0,  /* 25: OP_FILL */
  0,  /* 26: OP_STROKE */
  0,  /* 27: OP_CLIP */
  6,  /* 28: OP_LINEAR_GRAD [x0, y0, x1, y1, c0Bits, c1Bits] */
  8,  /* 29: OP_RADIAL_GRAD [x0, y0, r0, x1, y1, r1, c0Bits, c1Bits] */
  1,  /* 30: OP_COMPOSITE [mode] */
  8   /* 31: OP_FILL_QUAD [x0, y0, x1, y1, x2, y2, x3, y3] */
};

typedef enum GfxComposite {
  GFX_COMP_SOURCE_OVER     = 0,
  GFX_COMP_SOURCE_ATOP     = 1,
  GFX_COMP_DESTINATION_OUT = 2,
  GFX_COMP_LIGHTER         = 3,
  GFX_COMP_COPY            = 4
} GfxComposite;

#define GFX_LOGICAL_W             320
#define GFX_LOGICAL_H             180
#define GFX_SCREEN_CANVAS_W       640
#define GFX_SCREEN_CANVAS_H       360
#define GFX_VITA_SCREEN_W         960
#define GFX_VITA_SCREEN_H         544
#define GFX_VITA_VIEW_W           960
#define GFX_VITA_VIEW_H           540
#define GFX_VITA_VIEW_Y           2
#define GFX_CMD_INITIAL_FLOATS    65536
#define GFX_MAIN_SURFACE_ID       0

/** Reinterpreta os 32 bits IEEE-754 de um float como uint32_t RGBA empacotado. */
static inline uint32_t gfx_float_to_u32(float f) {
  uint32_t u = 0;
  memcpy(&u, &f, sizeof(uint32_t));
  return u;
}

static inline uint8_t gfx_rgba_r(uint32_t c) { return (uint8_t)(c & 0xffu); }
static inline uint8_t gfx_rgba_g(uint32_t c) { return (uint8_t)((c >> 8) & 0xffu); }
static inline uint8_t gfx_rgba_b(uint32_t c) { return (uint8_t)((c >> 16) & 0xffu); }
static inline uint8_t gfx_rgba_a(uint32_t c) { return (uint8_t)((c >> 24) & 0xffu); }

#ifdef __cplusplus
}
#endif
