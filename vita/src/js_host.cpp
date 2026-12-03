/**
 * Host QuickJS para o PS Vita: cria JSRuntime/JSContext, expõe `globalThis.__vita`,
 * avalia o bundle JS do jogo e captura exceções fatais gravando em `VITA_ERROR_LOG`.
 */

#include "js_host.h"

#include "audio_vita.h"
#include "gfx.h"
#include "gfx_atlas.h"
#include "input_vita.h"
#include "vita_paths.h"

#include "quickjs.h"

#include <psp2/io/fcntl.h>
#include <psp2/io/stat.h>
#include <psp2/kernel/clib.h>

#include <cstdint>
#include <cstring>
#include <string>

namespace {

// Limites de memória e pilha do runtime QuickJS (64 MB heap / 1 MB stack).
constexpr size_t kJsMemoryLimitBytes = 64u * 1024u * 1024u;
constexpr size_t kJsStackSizeBytes   = 1u * 1024u * 1024u;

// Nomes dos callbacks globais registrados pelo `src/vita/entry.ts`.
constexpr const char* kGlobalStep      = "__vitaStep";
constexpr const char* kGlobalRender    = "__vitaRender";
constexpr const char* kGlobalOnSuspend = "__vitaOnSuspend";
constexpr const char* kGlobalOnResume  = "__vitaOnResume";

JSRuntime* g_rt = nullptr;
JSContext* g_ctx = nullptr;

JSValue g_fn_step       = JS_UNDEFINED;
JSValue g_fn_render     = JS_UNDEFINED;
JSValue g_fn_on_suspend = JS_UNDEFINED;
JSValue g_fn_on_resume  = JS_UNDEFINED;
JSValue g_touch_arr     = JS_UNDEFINED;

bool g_has_error = false;
std::string g_error_text;

void ensure_dir_exists(const char* dir) {
  if (!dir || !dir[0]) return;
  std::string path(dir);
  while (!path.empty() && path.back() == '/') {
    path.pop_back();
  }
  if (!path.empty()) {
    sceIoMkdir(path.c_str(), 0777);
  }
}

void write_error_log(const std::string& text) {
  ensure_dir_exists("ux0:data");
  ensure_dir_exists(VITA_DATA_DIR);
  SceUID fd = sceIoOpen(VITA_ERROR_LOG, SCE_O_WRONLY | SCE_O_CREAT | SCE_O_TRUNC, 0777);
  if (fd >= 0) {
    sceIoWrite(fd, text.data(), text.size());
    sceIoWrite(fd, "\n", 1);
    sceIoClose(fd);
  }
}

void record_fatal_error(const std::string& msg) {
  g_error_text = msg;
  g_has_error = true;
  sceClibPrintf("[JS FATAL] %s\n", g_error_text.c_str());
  write_error_log(g_error_text);
}

void capture_js_exception(JSContext* ctx, const char* contextTag) {
  JSValue exc = JS_GetException(ctx);
  std::string msg;
  if (contextTag && contextTag[0]) {
    msg += contextTag;
    msg += ": ";
  }

  const char* excStr = JS_ToCString(ctx, exc);
  if (excStr) {
    msg += excStr;
    JS_FreeCString(ctx, excStr);
  } else {
    msg += "<exceção JS sem mensagem>";
  }

  if (JS_IsObject(exc) || JS_IsError(ctx, exc)) {
    JSValue stack = JS_GetPropertyStr(ctx, exc, "stack");
    if (JS_IsException(stack)) {
      JSValue ignored = JS_GetException(ctx);
      JS_FreeValue(ctx, ignored);
    } else if (!JS_IsUndefined(stack) && !JS_IsNull(stack)) {
      const char* stackStr = JS_ToCString(ctx, stack);
      if (stackStr && stackStr[0]) {
        msg += "\n";
        msg += stackStr;
      }
      if (stackStr) JS_FreeCString(ctx, stackStr);
    }
    JS_FreeValue(ctx, stack);
  }

  JS_FreeValue(ctx, exc);
  record_fatal_error(msg);
}

bool drain_pending_jobs(JSContext* ctx) {
  JSRuntime* rt = JS_GetRuntime(ctx);
  JSContext* jobCtx = nullptr;
  while (JS_IsJobPending(rt)) {
    int rc = JS_ExecutePendingJob(rt, &jobCtx);
    if (rc < 0) {
      capture_js_exception(jobCtx ? jobCtx : ctx, "Erro em microtask JS");
      return false;
    }
  }
  return true;
}

void free_cached_values() {
  if (!g_ctx) return;
  JS_FreeValue(g_ctx, g_fn_step);
  JS_FreeValue(g_ctx, g_fn_render);
  JS_FreeValue(g_ctx, g_fn_on_suspend);
  JS_FreeValue(g_ctx, g_fn_on_resume);
  JS_FreeValue(g_ctx, g_touch_arr);
  g_fn_step       = JS_UNDEFINED;
  g_fn_render     = JS_UNDEFINED;
  g_fn_on_suspend = JS_UNDEFINED;
  g_fn_on_resume  = JS_UNDEFINED;
  g_touch_arr     = JS_UNDEFINED;
}

void on_promise_rejection(JSContext* ctx, JSValueConst /*promise*/, JSValueConst reason,
                          bool isHandled, void* /*opaque*/) {
  if (isHandled) return;
  const char* msg = JS_ToCString(ctx, reason);
  sceClibPrintf("[JS] Promise rejeitada sem tratamento: %s\n", msg ? msg : "<desconhecida>");
  if (msg) JS_FreeCString(ctx, msg);
}

// ── Bindings nativos expostos em `globalThis.__vita` ────────────────────────

JSValue vita_flush_gfx(JSContext* ctx, JSValueConst /*this_val*/, int argc, JSValueConst* argv) {
  if (argc < 2) {
    return JS_ThrowTypeError(ctx, "flushGfx requer 2 argumentos (buf, floatCount)");
  }
  if (JS_GetTypedArrayType(argv[0]) != JS_TYPED_ARRAY_FLOAT32) {
    return JS_ThrowTypeError(ctx, "flushGfx espera um Float32Array no 1o argumento");
  }

  int64_t count64 = 0;
  if (JS_ToInt64(ctx, &count64, argv[1]) != 0) {
    return JS_EXCEPTION;
  }
  if (count64 < 0 || count64 > 0x3fffffffLL) {
    return JS_ThrowRangeError(ctx, "floatCount inválido em flushGfx");
  }
  uint32_t floatCount = static_cast<uint32_t>(count64);
  if (floatCount == 0) {
    return JS_UNDEFINED;
  }

  size_t byteOffset = 0;
  size_t viewByteLen = 0;
  size_t bytesPerElem = 0;
  JSValue abufVal = JS_GetTypedArrayBuffer(ctx, argv[0], &byteOffset, &viewByteLen, &bytesPerElem);
  if (JS_IsException(abufVal)) {
    return JS_EXCEPTION;
  }

  size_t bufByteLen = 0;
  uint8_t* raw = JS_GetArrayBuffer(ctx, &bufByteLen, abufVal);
  if (!raw) {
    JS_FreeValue(ctx, abufVal);
    return JS_EXCEPTION;
  }

  const size_t neededBytes = static_cast<size_t>(floatCount) * sizeof(float);
  if (neededBytes > viewByteLen || byteOffset > bufByteLen || neededBytes > (bufByteLen - byteOffset)) {
    JS_FreeValue(ctx, abufVal);
    return JS_ThrowRangeError(ctx, "floatCount excede os limites do Float32Array");
  }
  if ((byteOffset & 3u) != 0) {
    JS_FreeValue(ctx, abufVal);
    return JS_ThrowTypeError(ctx, "Float32Array desalinhado em flushGfx");
  }

  const float* ptr = reinterpret_cast<const float*>(raw + byteOffset);
  gfx_flush(ptr, floatCount);
  JS_FreeValue(ctx, abufVal);
  return JS_UNDEFINED;
}

JSValue vita_create_surface(JSContext* ctx, JSValueConst /*this_val*/, int argc, JSValueConst* argv) {
  if (argc < 2) {
    return JS_ThrowTypeError(ctx, "createSurface requer 2 argumentos (w, h)");
  }
  int32_t w = 0;
  int32_t h = 0;
  if (JS_ToInt32(ctx, &w, argv[0]) != 0 || JS_ToInt32(ctx, &h, argv[1]) != 0) {
    return JS_EXCEPTION;
  }
  const int id = gfx_create_surface(w, h);
  return JS_NewInt32(ctx, id);
}

JSValue vita_put_pixels(JSContext* ctx, JSValueConst /*this_val*/, int argc, JSValueConst* argv) {
  if (argc < 6) {
    return JS_ThrowTypeError(ctx, "putPixels requer 6 argumentos (surfaceId, x, y, w, h, rgba)");
  }
  int32_t surfaceId = 0;
  int32_t x = 0;
  int32_t y = 0;
  int32_t w = 0;
  int32_t h = 0;
  if (JS_ToInt32(ctx, &surfaceId, argv[0]) != 0 ||
      JS_ToInt32(ctx, &x, argv[1]) != 0 ||
      JS_ToInt32(ctx, &y, argv[2]) != 0 ||
      JS_ToInt32(ctx, &w, argv[3]) != 0 ||
      JS_ToInt32(ctx, &h, argv[4]) != 0) {
    return JS_EXCEPTION;
  }
  if (w < 0 || h < 0) {
    return JS_ThrowRangeError(ctx, "Dimensões inválidas em putPixels");
  }

  const int taType = JS_GetTypedArrayType(argv[5]);
  if (taType != JS_TYPED_ARRAY_UINT8 && taType != JS_TYPED_ARRAY_UINT8C) {
    return JS_ThrowTypeError(ctx, "putPixels espera Uint8Array ou Uint8ClampedArray");
  }

  size_t byteOffset = 0;
  size_t viewByteLen = 0;
  size_t bytesPerElem = 0;
  JSValue abufVal = JS_GetTypedArrayBuffer(ctx, argv[5], &byteOffset, &viewByteLen, &bytesPerElem);
  if (JS_IsException(abufVal)) {
    return JS_EXCEPTION;
  }

  size_t bufByteLen = 0;
  uint8_t* raw = JS_GetArrayBuffer(ctx, &bufByteLen, abufVal);
  if (!raw) {
    JS_FreeValue(ctx, abufVal);
    return JS_EXCEPTION;
  }

  const uint64_t needed64 = static_cast<uint64_t>(w) * static_cast<uint64_t>(h) * 4ULL;
  if (needed64 > viewByteLen || byteOffset > bufByteLen || needed64 > (bufByteLen - byteOffset)) {
    JS_FreeValue(ctx, abufVal);
    return JS_ThrowRangeError(ctx, "Buffer RGBA menor que w * h * 4 em putPixels");
  }

  if (w > 0 && h > 0) {
    gfx_put_pixels(surfaceId, x, y, w, h, raw + byteOffset);
  }
  JS_FreeValue(ctx, abufVal);
  return JS_UNDEFINED;
}

JSValue vita_load_atlas_meta(JSContext* ctx, JSValueConst /*this_val*/, int /*argc*/, JSValueConst* /*argv*/) {
  std::string json;
  if (!gfx_atlas_load(VITA_ASSET_DIR "atlas.json", &json)) {
    return JS_ThrowInternalError(ctx, "Falha ao carregar metadados do atlas: %satlas.json", VITA_ASSET_DIR);
  }
  return JS_NewStringLen(ctx, json.data(), json.size());
}

JSValue vita_poll_input(JSContext* ctx, JSValueConst /*this_val*/, int /*argc*/, JSValueConst* /*argv*/) {
  return JS_NewUint32(ctx, input_poll());
}

JSValue vita_poll_touch(JSContext* ctx, JSValueConst /*this_val*/, int /*argc*/, JSValueConst* /*argv*/) {
  float xy[2] = {0.0f, 0.0f};
  if (!input_poll_touch(xy)) {
    return JS_NULL;
  }

  if (JS_IsUndefined(g_touch_arr)) {
    JSValue lenArg = JS_NewInt32(ctx, 2);
    g_touch_arr = JS_NewTypedArray(ctx, 1, &lenArg, JS_TYPED_ARRAY_FLOAT32);
    if (JS_IsException(g_touch_arr)) {
      g_touch_arr = JS_UNDEFINED;
      return JS_EXCEPTION;
    }
  }

  size_t byteOffset = 0;
  size_t viewByteLen = 0;
  size_t bytesPerElem = 0;
  JSValue abufVal = JS_GetTypedArrayBuffer(ctx, g_touch_arr, &byteOffset, &viewByteLen, &bytesPerElem);
  if (!JS_IsException(abufVal)) {
    size_t bufByteLen = 0;
    uint8_t* raw = JS_GetArrayBuffer(ctx, &bufByteLen, abufVal);
    if (raw && viewByteLen >= sizeof(xy) && byteOffset <= bufByteLen && sizeof(xy) <= (bufByteLen - byteOffset)) {
      memcpy(raw + byteOffset, xy, sizeof(xy));
      JS_FreeValue(ctx, abufVal);
      return JS_DupValue(ctx, g_touch_arr);
    }
    JS_FreeValue(ctx, abufVal);
  } else {
    JSValue ignored = JS_GetException(ctx);
    JS_FreeValue(ctx, ignored);
  }

  // Caso o buffer cacheado tenha sido destacado pelo JS, recria o Float32Array(2).
  JS_FreeValue(ctx, g_touch_arr);
  JSValue lenArg = JS_NewInt32(ctx, 2);
  g_touch_arr = JS_NewTypedArray(ctx, 1, &lenArg, JS_TYPED_ARRAY_FLOAT32);
  if (JS_IsException(g_touch_arr)) {
    g_touch_arr = JS_UNDEFINED;
    return JS_EXCEPTION;
  }
  JS_SetPropertyUint32(ctx, g_touch_arr, 0, JS_NewFloat64(ctx, xy[0]));
  JS_SetPropertyUint32(ctx, g_touch_arr, 1, JS_NewFloat64(ctx, xy[1]));
  return JS_DupValue(ctx, g_touch_arr);
}

JSValue vita_audio_play_sfx(JSContext* ctx, JSValueConst /*this_val*/, int argc, JSValueConst* argv) {
  if (argc < 1) return JS_UNDEFINED;
  const char* name = JS_ToCString(ctx, argv[0]);
  if (!name) return JS_EXCEPTION;
  audio_play_sfx(name);
  JS_FreeCString(ctx, name);
  return JS_UNDEFINED;
}

JSValue vita_audio_start_music(JSContext* ctx, JSValueConst /*this_val*/, int argc, JSValueConst* argv) {
  if (argc < 2) {
    return JS_ThrowTypeError(ctx, "audioStartMusic requer 2 argumentos (track, atSeconds)");
  }
  const char* track = JS_ToCString(ctx, argv[0]);
  if (!track) return JS_EXCEPTION;
  double atSeconds = -1.0;
  if (JS_ToFloat64(ctx, &atSeconds, argv[1]) != 0) {
    JS_FreeCString(ctx, track);
    return JS_EXCEPTION;
  }
  audio_start_music(track, atSeconds);
  JS_FreeCString(ctx, track);
  return JS_UNDEFINED;
}

JSValue vita_audio_stop_music(JSContext* /*ctx*/, JSValueConst /*this_val*/, int /*argc*/, JSValueConst* /*argv*/) {
  audio_stop_music();
  return JS_UNDEFINED;
}

JSValue vita_audio_set_muted(JSContext* ctx, JSValueConst /*this_val*/, int argc, JSValueConst* argv) {
  const int muted = (argc > 0) ? JS_ToBool(ctx, argv[0]) : 0;
  if (muted < 0) return JS_EXCEPTION;
  audio_set_muted(muted != 0);
  return JS_UNDEFINED;
}

JSValue vita_audio_set_hum(JSContext* ctx, JSValueConst /*this_val*/, int argc, JSValueConst* argv) {
  double intensity = 0.0;
  if (argc > 0 && JS_ToFloat64(ctx, &intensity, argv[0]) != 0) {
    return JS_EXCEPTION;
  }
  audio_set_hum(static_cast<float>(intensity));
  return JS_UNDEFINED;
}

JSValue vita_log(JSContext* ctx, JSValueConst /*this_val*/, int argc, JSValueConst* argv) {
  if (argc < 1) {
    sceClibPrintf("[JS]\n");
    return JS_UNDEFINED;
  }
  const char* msg = JS_ToCString(ctx, argv[0]);
  if (!msg) return JS_EXCEPTION;
  sceClibPrintf("[JS] %s\n", msg);
  JS_FreeCString(ctx, msg);
  return JS_UNDEFINED;
}

JSValue vita_console_print(JSContext* ctx, JSValueConst /*this_val*/, int argc, JSValueConst* argv) {
  std::string line;
  for (int i = 0; i < argc; ++i) {
    if (i > 0) line += ' ';
    const char* s = JS_ToCString(ctx, argv[i]);
    if (!s) return JS_EXCEPTION;
    line += s;
    JS_FreeCString(ctx, s);
  }
  sceClibPrintf("[JS] %s\n", line.c_str());
  return JS_UNDEFINED;
}

bool read_file_bytes(const char* path, std::string* out) {
  SceUID fd = sceIoOpen(path, SCE_O_RDONLY, 0);
  if (fd < 0) {
    return false;
  }

  SceIoStat st;
  std::memset(&st, 0, sizeof(st));
  out->clear();

  if (sceIoGetstatByFd(fd, &st) >= 0 && st.st_size > 0) {
    out->resize(static_cast<size_t>(st.st_size));
    size_t total = 0;
    while (total < out->size()) {
      SceSSize n = sceIoRead(fd, &(*out)[total], out->size() - total);
      if (n < 0) {
        sceIoClose(fd);
        return false;
      }
      if (n == 0) break;
      total += static_cast<size_t>(n);
    }
    out->resize(total);
  } else {
    char chunk[16384];
    while (true) {
      SceSSize n = sceIoRead(fd, chunk, sizeof(chunk));
      if (n < 0) {
        sceIoClose(fd);
        return false;
      }
      if (n == 0) break;
      out->append(chunk, static_cast<size_t>(n));
    }
  }

  sceIoClose(fd);
  return true;
}

void register_method(JSContext* ctx, JSValue obj, const char* name, JSCFunction* fn, int argc) {
  JS_SetPropertyStr(ctx, obj, name, JS_NewCFunction(ctx, fn, name, argc));
}

}  // namespace

bool js_host_init() {
  js_host_shutdown();

  g_has_error = false;
  g_error_text.clear();

  g_rt = JS_NewRuntime();
  if (!g_rt) {
    record_fatal_error("Falha ao criar JSRuntime (QuickJS)");
    return false;
  }

  JS_SetMemoryLimit(g_rt, kJsMemoryLimitBytes);
  JS_SetMaxStackSize(g_rt, kJsStackSizeBytes);
  JS_UpdateStackTop(g_rt);
  JS_SetHostPromiseRejectionTracker(g_rt, on_promise_rejection, nullptr);

  g_ctx = JS_NewContext(g_rt);
  if (!g_ctx) {
    record_fatal_error("Falha ao criar JSContext (QuickJS)");
    JS_FreeRuntime(g_rt);
    g_rt = nullptr;
    return false;
  }

  // Pré-aloca o Float32Array(2) reutilizado por `pollTouch()` para evitar lixo de GC.
  JSValue lenArg = JS_NewInt32(g_ctx, 2);
  g_touch_arr = JS_NewTypedArray(g_ctx, 1, &lenArg, JS_TYPED_ARRAY_FLOAT32);
  if (JS_IsException(g_touch_arr)) {
    capture_js_exception(g_ctx, "Erro ao inicializar Float32Array de toque");
    g_touch_arr = JS_UNDEFINED;
    js_host_shutdown();
    return false;
  }

  JSValue global = JS_GetGlobalObject(g_ctx);
  JSValue vita = JS_NewObject(g_ctx);

  register_method(g_ctx, vita, "flushGfx",        vita_flush_gfx,        2);
  register_method(g_ctx, vita, "createSurface",   vita_create_surface,   2);
  register_method(g_ctx, vita, "putPixels",       vita_put_pixels,       6);
  register_method(g_ctx, vita, "loadAtlasMeta",   vita_load_atlas_meta,  0);
  register_method(g_ctx, vita, "pollInput",       vita_poll_input,       0);
  register_method(g_ctx, vita, "pollTouch",       vita_poll_touch,       0);
  register_method(g_ctx, vita, "audioPlaySfx",    vita_audio_play_sfx,   1);
  register_method(g_ctx, vita, "audioStartMusic", vita_audio_start_music,2);
  register_method(g_ctx, vita, "audioStopMusic",  vita_audio_stop_music, 0);
  register_method(g_ctx, vita, "audioSetMuted",   vita_audio_set_muted,  1);
  register_method(g_ctx, vita, "audioSetHum",     vita_audio_set_hum,    1);
  register_method(g_ctx, vita, "log",             vita_log,              1);

  JS_SetPropertyStr(g_ctx, global, "__vita", vita);

  // Expõe `console.{log,warn,error,info,debug}` básico sobre `sceClibPrintf`.
  JSValue consoleObj = JS_NewObject(g_ctx);
  register_method(g_ctx, consoleObj, "log",   vita_console_print, 1);
  register_method(g_ctx, consoleObj, "warn",  vita_console_print, 1);
  register_method(g_ctx, consoleObj, "error", vita_console_print, 1);
  register_method(g_ctx, consoleObj, "info",  vita_console_print, 1);
  register_method(g_ctx, consoleObj, "debug", vita_console_print, 1);
  JS_SetPropertyStr(g_ctx, global, "console", consoleObj);

  JS_FreeValue(g_ctx, global);
  return true;
}

bool js_host_load(const char* path) {
  if (!g_ctx || !path) {
    record_fatal_error("js_host_load chamado antes de js_host_init");
    return false;
  }

  std::string source;
  if (!read_file_bytes(path, &source)) {
    record_fatal_error(std::string("Não foi possível ler o bundle JS: ") + path);
    return false;
  }

  JS_UpdateStackTop(g_rt);

  JSValue res = JS_Eval(g_ctx, source.c_str(), source.size(), path, JS_EVAL_TYPE_GLOBAL);
  if (JS_IsException(res)) {
    capture_js_exception(g_ctx, "Erro ao inicializar game.js");
    return false;
  }
  JS_FreeValue(g_ctx, res);

  if (!drain_pending_jobs(g_ctx)) {
    return false;
  }

  // Libera eventuais referências antigas e faz cache dos hooks globais.
  JS_FreeValue(g_ctx, g_fn_step);
  JS_FreeValue(g_ctx, g_fn_render);
  JS_FreeValue(g_ctx, g_fn_on_suspend);
  JS_FreeValue(g_ctx, g_fn_on_resume);

  JSValue global = JS_GetGlobalObject(g_ctx);
  g_fn_step       = JS_GetPropertyStr(g_ctx, global, kGlobalStep);
  g_fn_render     = JS_GetPropertyStr(g_ctx, global, kGlobalRender);
  g_fn_on_suspend = JS_GetPropertyStr(g_ctx, global, kGlobalOnSuspend);
  g_fn_on_resume  = JS_GetPropertyStr(g_ctx, global, kGlobalOnResume);
  JS_FreeValue(g_ctx, global);

  if (!JS_IsFunction(g_ctx, g_fn_step) || !JS_IsFunction(g_ctx, g_fn_render)) {
    record_fatal_error("Callbacks globais __vitaStep / __vitaRender ausentes após carregar game.js");
    return false;
  }

  return true;
}

bool js_host_step(double dt) {
  if (!g_ctx || g_has_error) return false;
  if (!JS_IsFunction(g_ctx, g_fn_step)) return false;

  JSValue arg = JS_NewFloat64(g_ctx, dt);
  JSValue ret = JS_Call(g_ctx, g_fn_step, JS_UNDEFINED, 1, &arg);
  if (JS_IsException(ret)) {
    capture_js_exception(g_ctx, kGlobalStep);
    return false;
  }
  JS_FreeValue(g_ctx, ret);
  return drain_pending_jobs(g_ctx);
}

bool js_host_render() {
  if (!g_ctx || g_has_error) return false;
  if (!JS_IsFunction(g_ctx, g_fn_render)) return false;

  JSValue ret = JS_Call(g_ctx, g_fn_render, JS_UNDEFINED, 0, nullptr);
  if (JS_IsException(ret)) {
    capture_js_exception(g_ctx, kGlobalRender);
    return false;
  }
  JS_FreeValue(g_ctx, ret);
  return drain_pending_jobs(g_ctx);
}

void js_host_on_suspend() {
  if (!g_ctx || g_has_error) return;
  if (!JS_IsFunction(g_ctx, g_fn_on_suspend)) return;

  JSValue ret = JS_Call(g_ctx, g_fn_on_suspend, JS_UNDEFINED, 0, nullptr);
  if (JS_IsException(ret)) {
    capture_js_exception(g_ctx, kGlobalOnSuspend);
    return;
  }
  JS_FreeValue(g_ctx, ret);
  drain_pending_jobs(g_ctx);
}

void js_host_on_resume() {
  if (!g_ctx || g_has_error) return;
  if (!JS_IsFunction(g_ctx, g_fn_on_resume)) return;

  JSValue ret = JS_Call(g_ctx, g_fn_on_resume, JS_UNDEFINED, 0, nullptr);
  if (JS_IsException(ret)) {
    capture_js_exception(g_ctx, kGlobalOnResume);
    return;
  }
  JS_FreeValue(g_ctx, ret);
  drain_pending_jobs(g_ctx);
}

void js_host_shutdown() {
  free_cached_values();
  if (g_ctx) {
    JS_FreeContext(g_ctx);
    g_ctx = nullptr;
  }
  if (g_rt) {
    JS_FreeRuntime(g_rt);
    g_rt = nullptr;
  }
}

bool js_host_has_error() {
  return g_has_error;
}

const char* js_host_error_text() {
  return g_error_text.c_str();
}
