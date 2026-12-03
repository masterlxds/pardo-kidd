/**
 * Interface contratual do backend gráfico nativo (vitaGL + NanoVG + command buffer).
 * Implementado por `vita/src/gfx_cmd.cpp` (VITA-GFX).
 */

#pragma once

#include <stdint.h>

/** Inicializa vitaGL, NanoVG, shaders/VBOs de lote e estado da tela principal. */
bool gfx_init();

/** Libera recursos gráficos, FBOs e contexto NanoVG/vitaGL. */
void gfx_shutdown();

/** Prepara o framebuffer principal (960×544, limpa letterbox, configura viewport 960×540 em y=2). */
void gfx_begin_frame();

/** Finaliza o quadro atual, esvazia lotes pendentes e faz swap de buffers (`vglSwapBuffers`). */
void gfx_end_frame();

/** Decodifica e executa `floatCount` floats do command buffer (ver `gfx_protocol.h`). */
void gfx_flush(const float* buf, uint32_t floatCount);

/** Cria uma superfície offscreen (FBO) de dimensões `w × h` e retorna `surfaceId > 0` (ou <= 0 em erro). */
int gfx_create_surface(int w, int h);

/** Grava pixels RGBA8 (sem transformação/alpha) em uma superfície (`id == 0` ou FBO `id > 0`). */
void gfx_put_pixels(int id, int x, int y, int w, int h, const uint8_t* rgba);

/** Desenha texto de diagnóstico usando fonte bitmap 5×7 embutida (tela de erro fatal JS). */
void gfx_draw_debug_text(int x, int y, int scale, uint32_t rgba, const char* text);

/** Zera contadores de profiling do quadro atual. */
void gfx_reset_frame_stats();

/** Microssegundos gastos dentro de `gfx_flush()` no quadro atual. */
uint64_t gfx_frame_flush_us();

/** Quantidade de passes NanoVG abertos no quadro atual. */
uint32_t gfx_frame_nvg_passes();

/** Quantidade de flushes de lote de quads vitaGL no quadro atual. */
uint32_t gfx_frame_batch_flushes();
