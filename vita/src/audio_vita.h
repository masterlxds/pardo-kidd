/**
 * Interface contratual do backend de áudio nativo (SoLoud sobre `sceAudio`).
 * Implementado por `vita/src/audio_vita.cpp` (VITA-AUDIO-INPUT).
 *
 * Convenção de arquivos em `app0:assets/audio/`:
 *  - SFX: `sfx_<nome>.wav`
 *  - Música: `music_<faixa>.wav` (exatamente 1 laço; `getLength()` define o módulo do seek)
 *  - Hum contínuo (Fase 7): `hum_loop.wav`
 */

#pragma once

/** Inicializa o motor SoLoud e pré-carrega os 51 SFX + `hum_loop.wav`. */
bool audio_init();

/** Encerra o motor SoLoud e libera os buffers carregados. */
void audio_shutdown();

/** Dispara um efeito sonoro pelo nome (ver `SFX_NAMES` em `src/vita/protocol.ts`). */
void audio_play_sfx(const char* name);

/**
 * Inicia ou sincroniza a música `track` em loop.
 * Se `atSeconds < 0`: idempotente para a mesma faixa; trocar de faixa reinicia do começo.
 * Se `atSeconds >= 0`: faz seek para `fmod(atSeconds, loopLen)` (usado na Fase 5).
 */
void audio_start_music(const char* track, double atSeconds);

/** Para a música atual. */
void audio_stop_music();

/** Silencia/reativa o áudio globalmente. */
void audio_set_muted(bool muted);

/** Ajusta a intensidade (0..1) do zumbido gravitacional contínuo (`hum_loop.wav`). */
void audio_set_hum(float intensity);

/** Pausa/silencia saída de áudio ao suspender o PS Vita. */
void audio_suspend();

/** Retoma saída de áudio ao retornar de suspensão. */
void audio_resume();
