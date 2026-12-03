/**
 * Ponto de entrada nativo PS Vita para "Pardo Kidd in Quixadá World".
 * Configura heap/clocks, thread de callback de energia, loop fixo a 60 Hz
 * e tela de erro fatal para exceções do runtime JS.
 */

#include "audio_vita.h"
#include "gfx.h"
#include "input_vita.h"
#include "js_host.h"
#include "vita_paths.h"

#include <psp2/ctrl.h>
#include <psp2/io/fcntl.h>
#include <psp2/io/stat.h>
#include <psp2/kernel/clib.h>
#include <psp2/kernel/processmgr.h>
#include <psp2/kernel/threadmgr.h>
#include <psp2/power.h>

#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>

// Heap de 128 MiB para newlib (QuickJS + buffers PCM do SoLoud + stb_image/vitaGL).
int _newlib_heap_size_user = 128 * 1024 * 1024;
// Stack de 2 MiB na thread principal (QuickJS usa até 1 MiB de stack).
unsigned int sceUserMainThreadStackSize = 2 * 1024 * 1024;

void vita_boot_log_reset() {
  sceIoMkdir("ux0:data", 0777);
  sceIoMkdir("ux0:data/pardo-kidd", 0777);
  SceUID fd = sceIoOpen(VITA_BOOT_LOG, SCE_O_WRONLY | SCE_O_CREAT | SCE_O_TRUNC, 0777);
  if (fd >= 0) {
    sceIoClose(fd);
  }
}

void vita_boot_log(const char* msg) {
  if (!msg) return;
  sceClibPrintf("[BOOT] %s\n", msg);
  SceUID fd = sceIoOpen(VITA_BOOT_LOG, SCE_O_WRONLY | SCE_O_CREAT | SCE_O_APPEND, 0777);
  if (fd >= 0) {
    sceIoWrite(fd, msg, std::strlen(msg));
    sceIoWrite(fd, "\n", 1);
    sceIoClose(fd);
  }
}

namespace {

constexpr double kFixedStepSec = 1.0 / 60.0;
constexpr int    kMaxSteps     = 3;

std::atomic<bool> g_pending_suspend{false};
std::atomic<bool> g_pending_resume{false};
std::atomic<bool> g_cb_thread_stop{false};

static constexpr uint32_t rgba_u32(uint8_t r, uint8_t g, uint8_t b, uint8_t a = 255) {
  return static_cast<uint32_t>(r) |
         (static_cast<uint32_t>(g) << 8) |
         (static_cast<uint32_t>(b) << 16) |
         (static_cast<uint32_t>(a) << 24);
}

// Executado na thread dedicada de callback de energia — nunca chama QuickJS/OpenGL direto.
int power_callback(int /*notifyId*/, int /*notifyCount*/, int powerInfo, void* /*userData*/) {
  if ((powerInfo & (SCE_POWER_CB_APP_SUSPEND | SCE_POWER_CB_SYSTEM_SUSPEND)) != 0) {
    g_pending_suspend.store(true, std::memory_order_release);
  }
  if ((powerInfo & (SCE_POWER_CB_APP_RESUME | SCE_POWER_CB_SYSTEM_RESUME | SCE_POWER_CB_AFTER_SYSTEM_RESUME)) != 0) {
    g_pending_resume.store(true, std::memory_order_release);
  }
  return 0;
}

int power_callback_thread(SceSize /*args*/, void* /*argp*/) {
  const SceUID cbid = sceKernelCreateCallback("pardo_power_cb", 0, power_callback, nullptr);
  if (cbid >= 0) {
    scePowerRegisterCallback(cbid);
  }

  while (!g_cb_thread_stop.load(std::memory_order_acquire)) {
    sceKernelDelayThreadCB(100 * 1000);
  }

  if (cbid >= 0) {
    scePowerUnregisterCallback(cbid);
    sceKernelDeleteCallback(cbid);
  }
  return 0;
}

SceUID start_power_callback_thread() {
  const SceUID thid = sceKernelCreateThread(
      "pardo_power_cb_thread", power_callback_thread, 0x10000100, 0x4000, 0, 0, nullptr);
  if (thid >= 0) {
    sceKernelStartThread(thid, 0, nullptr);
  }
  return thid;
}

void draw_wrapped_debug_text(int x, int y, int maxCols, int maxLines, int lineHeight,
                             int scale, uint32_t color, const char* text) {
  if (!text || !text[0]) return;

  // Normaliza quebras de linha e tabulações em linhas quebradas por coluna.
  std::string cur;
  int lineIdx = 0;

  auto flushLine = [&]() {
    if (lineIdx < maxLines) {
      gfx_draw_debug_text(x, y + lineIdx * lineHeight, scale, color, cur.c_str());
      ++lineIdx;
    }
    cur.clear();
  };

  const size_t len = std::strlen(text);
  for (size_t i = 0; i < len && lineIdx < maxLines; ++i) {
    const char ch = text[i];
    if (ch == '\r') continue;
    if (ch == '\n') {
      flushLine();
      continue;
    }
    if (ch == '\t') {
      if (static_cast<int>(cur.size()) + 2 > maxCols) flushLine();
      if (lineIdx >= maxLines) break;
      cur += "  ";
      continue;
    }

    if (static_cast<int>(cur.size()) >= maxCols) {
      // Prefere quebrar em espaço próximo ao fim da linha para manter legibilidade.
      size_t split = cur.rfind(' ');
      if (split != std::string::npos && split > static_cast<size_t>(maxCols / 2)) {
        std::string next = cur.substr(split + 1);
        cur.resize(split);
        flushLine();
        cur = next;
      } else {
        flushLine();
      }
      if (lineIdx >= maxLines) break;
    }
    cur.push_back(ch);
  }

  if (!cur.empty() && lineIdx < maxLines) {
    flushLine();
  }
}

void render_fatal_error_screen() {
  const uint32_t colRed    = rgba_u32(255, 72, 72);
  const uint32_t colYellow = rgba_u32(255, 224, 96);
  const uint32_t colWhite  = rgba_u32(240, 240, 240);
  const uint32_t colGray   = rgba_u32(180, 180, 180);

  gfx_begin_frame();
  gfx_draw_debug_text(16, 12, 2, colRed, "ERRO FATAL JS - PARDO KIDD");
  gfx_draw_debug_text(16, 34, 1, colYellow, "Log salvo em: " VITA_ERROR_LOG);
  draw_wrapped_debug_text(16, 50, 96, 24, 11, 1, colWhite, js_host_error_text());
  gfx_draw_debug_text(16, 336, 1, colGray, "Pressione START + SELECT para sair.");
  gfx_end_frame();
}

struct FrameProfiler {
  bool visible = true;
  bool prevLTrigger = false;
  double emaTotalMs = 16.67;
  double emaStepMs = 0.0;
  double emaJsRenderMs = 0.0;
  double emaGfxMs = 0.0;
  double emaSwapMs = 0.0;
  uint32_t lastNvg = 0;
  uint32_t lastBatches = 0;
  SceUInt64 prevFrameUs = 0;

  void pollToggle() {
    SceCtrlData pad;
    std::memset(&pad, 0, sizeof(pad));
    if (sceCtrlPeekBufferPositive(0, &pad, 1) >= 0) {
      const bool curL = (pad.buttons & SCE_CTRL_LTRIGGER) != 0;
      if (curL && !prevLTrigger) {
        visible = !visible;
      }
      prevLTrigger = curL;
    }
  }

  void drawOverlay() const {
    if (!visible) return;
    const double fps = (emaTotalMs > 0.01) ? (1000.0 / emaTotalMs) : 0.0;
    char line1[128];
    char line2[128];
    std::snprintf(line1, sizeof(line1), "FPS:%4.1f TOT:%4.1fms | STEP:%4.1f JS:%4.1f GFX:%4.1f SWAP:%4.1f",
                  fps, emaTotalMs, emaStepMs, emaJsRenderMs, emaGfxMs, emaSwapMs);
    std::snprintf(line2, sizeof(line2), "NVG:%u BAT:%u [L: ocultar]", lastNvg, lastBatches);

    const uint32_t shadow = rgba_u32(0, 0, 0, 220);
    const uint32_t fg = (fps >= 55.0) ? rgba_u32(96, 255, 128)
                      : (fps >= 35.0) ? rgba_u32(255, 224, 96)
                                      : rgba_u32(255, 96, 96);
    gfx_draw_debug_text(7, 5, 1, shadow, line1);
    gfx_draw_debug_text(6, 4, 1, fg, line1);
    gfx_draw_debug_text(7, 15, 1, shadow, line2);
    gfx_draw_debug_text(6, 14, 1, rgba_u32(220, 230, 255), line2);
  }
};

}  // namespace

int main(int argc, char* argv[]) {
  (void)argc;
  (void)argv;

  vita_boot_log_reset();
  vita_boot_log("main_start");

  // Clocks máximos seguros do PS Vita para manter 60 FPS no QuickJS + NanoVG.
  scePowerSetArmClockFrequency(444);
  scePowerSetBusClockFrequency(222);
  scePowerSetGpuClockFrequency(222);

  const SceUID cbThread = start_power_callback_thread();
  vita_boot_log("gfx_init_begin");

  if (!gfx_init()) {
    vita_boot_log("gfx_init_FAILED");
    sceClibPrintf("[VITA] Falha fatal em gfx_init()\n");
    g_cb_thread_stop.store(true, std::memory_order_release);
    if (cbThread >= 0) {
      SceUInt timeout = 200 * 1000;
      sceKernelWaitThreadEnd(cbThread, nullptr, &timeout);
    }
    sceKernelExitProcess(1);
    return 1;
  }
  vita_boot_log("gfx_init_ok");

  input_init();
  vita_boot_log("audio_init_begin");
  if (!audio_init()) {
    vita_boot_log("audio_init_failed_continuing");
    sceClibPrintf("[VITA] Aviso: falha em audio_init(), prosseguindo sem áudio.\n");
  } else {
    vita_boot_log("audio_init_ok");
  }

  vita_boot_log("js_host_init_begin");
  if (js_host_init()) {
    vita_boot_log("js_host_load_begin");
    js_host_load(VITA_ASSET_DIR "game.js");
    vita_boot_log(js_host_has_error() ? "js_host_load_ERROR" : "js_host_load_ok");
  } else {
    vita_boot_log("js_host_init_FAILED");
  }

  SceUInt64 prevUs = sceKernelGetProcessTimeWide();
  double accumulator = 0.0;
  bool loggedFirstFrame = false;
  FrameProfiler prof;
  prof.prevFrameUs = prevUs;
  vita_boot_log("loop_enter");

  while (true) {
    if (g_pending_suspend.exchange(false, std::memory_order_acq_rel)) {
      audio_suspend();
      js_host_on_suspend();
    }
    if (g_pending_resume.exchange(false, std::memory_order_acq_rel)) {
      audio_resume();
      js_host_on_resume();
      prevUs = sceKernelGetProcessTimeWide();
      prof.prevFrameUs = prevUs;
      accumulator = 0.0;
    }

    if (js_host_has_error()) {
      if (!loggedFirstFrame) {
        vita_boot_log("rendering_fatal_error_screen");
        loggedFirstFrame = true;
      }
      render_fatal_error_screen();
      SceCtrlData pad;
      std::memset(&pad, 0, sizeof(pad));
      sceCtrlPeekBufferPositive(0, &pad, 1);
      if ((pad.buttons & (SCE_CTRL_START | SCE_CTRL_SELECT)) == (SCE_CTRL_START | SCE_CTRL_SELECT)) {
        break;
      }
      continue;
    }

    prof.pollToggle();

    const SceUInt64 nowUs = sceKernelGetProcessTimeWide();
    const double frameTotalMs = static_cast<double>(nowUs - prof.prevFrameUs) * 1e-3;
    prof.prevFrameUs = nowUs;

    double dt = static_cast<double>(nowUs - prevUs) * 1e-6;
    prevUs = nowUs;

    if (dt < 0.0) dt = 0.0;
    if (dt > kFixedStepSec * kMaxSteps) dt = kFixedStepSec * kMaxSteps;

    accumulator += dt;
    int steps = 0;

    // O frame (cena GXM) precisa estar aberto ANTES dos passos de simulação: `__vitaStep` pode
    // criar superfícies offscreen (ex.: `loadLevel` → parallax da próxima fase), e o `glClear` de
    // uma FBO nova fora de cena derruba o vitaGL (data abort em `update_scissor_test` →
    // `vglSetUniformData` com buffer de uniforms nulo). No boot isso não aparece porque o
    // `vglInitExtended` deixa uma cena aberta até o primeiro `vglSwapBuffers`.
    gfx_reset_frame_stats();
    gfx_begin_frame();

    const SceUInt64 stepStartUs = sceKernelGetProcessTimeWide();
    while (accumulator >= kFixedStepSec && steps < kMaxSteps) {
      if (!loggedFirstFrame) vita_boot_log("first_step_begin");
      if (!js_host_step(kFixedStepSec)) {
        break;
      }
      if (!loggedFirstFrame) vita_boot_log("first_step_ok");
      accumulator -= kFixedStepSec;
      ++steps;
    }
    const double stepMs = static_cast<double>(sceKernelGetProcessTimeWide() - stepStartUs) * 1e-3;
    if (steps >= kMaxSteps && accumulator >= kFixedStepSec) {
      accumulator = 0.0;
    }

    if (!js_host_has_error()) {
      if (!loggedFirstFrame) vita_boot_log("first_render_begin");
      // `gfx_begin_frame()` já foi chamado antes dos passos (ver comentário acima).
      const SceUInt64 renderStartUs = sceKernelGetProcessTimeWide();
      js_host_render();
      const uint64_t renderTotalUs = static_cast<uint64_t>(sceKernelGetProcessTimeWide() - renderStartUs);
      const uint64_t flushUs = gfx_frame_flush_us();
      const double gfxMs = static_cast<double>(flushUs) * 1e-3;
      const double jsRenderMs = (renderTotalUs > flushUs)
          ? static_cast<double>(renderTotalUs - flushUs) * 1e-3
          : 0.0;
      prof.lastNvg = gfx_frame_nvg_passes();
      prof.lastBatches = gfx_frame_batch_flushes();

      prof.drawOverlay();

      const SceUInt64 swapStartUs = sceKernelGetProcessTimeWide();
      gfx_end_frame();
      const double swapMs = static_cast<double>(sceKernelGetProcessTimeWide() - swapStartUs) * 1e-3;

      constexpr double kAlpha = 0.12;
      if (frameTotalMs > 0.0 && frameTotalMs < 500.0) {
        prof.emaTotalMs = prof.emaTotalMs * (1.0 - kAlpha) + frameTotalMs * kAlpha;
      }
      prof.emaStepMs = prof.emaStepMs * (1.0 - kAlpha) + stepMs * kAlpha;
      prof.emaJsRenderMs = prof.emaJsRenderMs * (1.0 - kAlpha) + jsRenderMs * kAlpha;
      prof.emaGfxMs = prof.emaGfxMs * (1.0 - kAlpha) + gfxMs * kAlpha;
      prof.emaSwapMs = prof.emaSwapMs * (1.0 - kAlpha) + swapMs * kAlpha;

      if (!loggedFirstFrame) {
        vita_boot_log("first_frame_swapped_ok");
        loggedFirstFrame = true;
      }
    }
  }

  g_cb_thread_stop.store(true, std::memory_order_release);
  js_host_shutdown();
  audio_shutdown();
  gfx_shutdown();

  if (cbThread >= 0) {
    SceUInt timeout = 250 * 1000;
    sceKernelWaitThreadEnd(cbThread, nullptr, &timeout);
    sceKernelDeleteThread(cbThread);
  }

  sceKernelExitProcess(0);
  return 0;
}
