/**
 * Backend de entrada nativo PS Vita (`sceCtrl` + `sceTouch`).
 * Implementa o contrato definido em `vita/src/input_vita.h`.
 */

#include "input_vita.h"

#include <psp2/ctrl.h>
#include <psp2/touch.h>

#include <cstring>

namespace {

inline float clampf(float v, float lo, float hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

}  // namespace

void input_init() {
    sceCtrlSetSamplingMode(SCE_CTRL_MODE_ANALOG);
    sceTouchSetSamplingState(SCE_TOUCH_PORT_FRONT, SCE_TOUCH_SAMPLING_STATE_START);
}

uint32_t input_poll() {
    SceCtrlData pad;
    std::memset(&pad, 0, sizeof(pad));

    if (sceCtrlPeekBufferPositive(0, &pad, 1) < 0) {
        return 0u;
    }

    const uint32_t b = pad.buttons;
    uint32_t mask = 0u;

    // Direcionais (D-Pad + analógico esquerdo com zona morta centrada em 128).
    if ((b & SCE_CTRL_LEFT) || pad.lx < 88) {
        mask |= (1u << INPUT_BIT_LEFT);
    }
    if ((b & SCE_CTRL_RIGHT) || pad.lx > 168) {
        mask |= (1u << INPUT_BIT_RIGHT);
    }
    if ((b & SCE_CTRL_UP) || pad.ly < 88) {
        mask |= (1u << INPUT_BIT_UP);
    }
    if ((b & SCE_CTRL_DOWN) || pad.ly > 168) {
        mask |= (1u << INPUT_BIT_DOWN);
    }

    // Ações de jogo e menu.
    if (b & SCE_CTRL_CROSS) {
        mask |= (1u << INPUT_BIT_JUMP);
    }
    if (b & (SCE_CTRL_RTRIGGER | SCE_CTRL_CIRCLE)) {
        mask |= (1u << INPUT_BIT_BOOST);
    }
    if (b & SCE_CTRL_SQUARE) {
        mask |= (1u << INPUT_BIT_PUNCH);
    }
    if (b & SCE_CTRL_START) {
        mask |= (1u << INPUT_BIT_START);
        mask |= (1u << INPUT_BIT_PAUSE);
    }
    if (b & (SCE_CTRL_CROSS | SCE_CTRL_SQUARE | SCE_CTRL_START)) {
        mask |= (1u << INPUT_BIT_CONFIRM);
    }
    if (b & SCE_CTRL_SELECT) {
        mask |= (1u << INPUT_BIT_MUTE);
    }

    return mask;
}

bool input_poll_touch(float* xy) {
    if (!xy) {
        return false;
    }

    SceTouchData touch;
    std::memset(&touch, 0, sizeof(touch));

    const int ret = sceTouchPeek(SCE_TOUCH_PORT_FRONT, &touch, 1);
    if (ret < 0 || touch.reportNum == 0) {
        return false;
    }

    // O painel frontal reporta 0..1919 × 0..1087 (2× a tela 960×544).
    // Desconta o letterbox vertical de 2 px (4 unidades no espaço 1088) para mapear em 320×180.
    const float rawX = static_cast<float>(touch.report[0].x);
    const float rawY = static_cast<float>(touch.report[0].y);

    xy[0] = clampf(rawX * (320.0f / 1920.0f), 0.0f, 320.0f);
    xy[1] = clampf((rawY - 4.0f) * (180.0f / 1080.0f), 0.0f, 180.0f);
    return true;
}
