/**
 * Interface contratual de entrada nativa PS Vita (`sceCtrl` + `sceTouch`).
 * Implementado por `vita/src/input_vita.cpp` (VITA-AUDIO-INPUT).
 */

#pragma once

#include <stdint.h>

/** Bits correspondentes a `ACTION_BIT` em `src/vita/protocol.ts` (§2.4 de PLAN-VITA.md). */
#define INPUT_BIT_LEFT    0
#define INPUT_BIT_RIGHT   1
#define INPUT_BIT_UP      2
#define INPUT_BIT_DOWN    3
#define INPUT_BIT_JUMP    4
#define INPUT_BIT_BOOST   5
#define INPUT_BIT_PUNCH   6
#define INPUT_BIT_START   7
#define INPUT_BIT_CONFIRM 8
#define INPUT_BIT_PAUSE   9
#define INPUT_BIT_MUTE    10

/** Configura amostragem analógica do controle e toque frontal. */
void input_init();

/** Retorna bitmask com os 11 bits `INPUT_BIT_*` ativos no quadro atual. */
uint32_t input_poll();

/**
 * Lê o toque frontal e converte de `1920×1088` para coordenadas lógicas `320×180`
 * (descontando o letterbox vertical de 2 px na tela `960×544`).
 * Retorna `true` se há toque ativo (preenchendo `xy[0]`, `xy[1]`), ou `false` caso contrário.
 */
bool input_poll_touch(float* xy);
