/**
 * Interface contratual do host QuickJS (runtime JS embarcado + bindings `globalThis.__vita`).
 * Implementado por `vita/src/js_host.cpp` (VITA-JS-HOST).
 */

#pragma once

/** Cria `JSRuntime`, `JSContext` e registra o objeto nativo `globalThis.__vita`. */
bool js_host_init();

/** Carrega e avalia o bundle JS (`app0:assets/game.js`). */
bool js_host_load(const char* path);

/** Invoca `globalThis.__vitaStep(dt)`. Retorna `false` em caso de exceção JS. */
bool js_host_step(double dt);

/** Invoca `globalThis.__vitaRender()`. Retorna `false` em caso de exceção JS. */
bool js_host_render();

/** Invoca `globalThis.__vitaOnSuspend()` (pausa o jogo quando o Vita suspende). */
void js_host_on_suspend();

/** Invoca `globalThis.__vitaOnResume()` (retomada após suspensão). */
void js_host_on_resume();

/** Destrói o contexto e o runtime QuickJS. */
void js_host_shutdown();

/** Retorna `true` se ocorreu erro fatal JS (mensagem gravada em `VITA_ERROR_LOG`). */
bool js_host_has_error();

/** Texto formatado (mensagem + stack trace) do último erro fatal JS. */
const char* js_host_error_text();
