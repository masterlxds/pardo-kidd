/**
 * Backend de áudio nativo PS Vita baseado em SoLoud (`VITA_HOMEBREW` / `sceAudio`).
 * Implementa o contrato definido em `vita/src/audio_vita.h`.
 */

#include "audio_vita.h"
#include "vita_paths.h"

#include "soloud.h"
#include "soloud_wav.h"
#include "soloud_wavstream.h"

#include <cmath>
#include <cstdio>
#include <memory>
#include <string>
#include <unordered_map>

namespace {

/**
 * Lista exaustiva dos 51 efeitos sonoros definidos em `SFX_NAMES` (`src/vita/protocol.ts`).
 * Cada entrada corresponde ao arquivo `app0:assets/audio/sfx_<nome>.wav`.
 */
constexpr const char* kSfxNames[] = {
    // Fase 1
    "jump",
    "punch",
    "hit",
    "break",
    "coin",
    "water",
    "hurt",
    "die",
    "crumble",
    "land",
    "start",
    "win",
    "gameover",
    "checkpoint",
    "squawk",
    "boing",
    // Fase 2
    "splash",
    "roar",
    "hiss",
    "chomp",
    "deliver",
    // Fase 3
    "swim",
    "air",
    "countdown",
    "drown",
    "stun",
    "zap",
    "ribbon",
    "fanfare",
    "lick",
    "oneup",
    // Fase 4
    "bark",
    "shoot",
    // Fase 5
    "rev",
    "horn",
    // Fase 6
    "squeak",
    "crate",
    "sip",
    "beep",
    "throw",
    // Fase Bônus
    "bomb",
    "emerald",
    // Fase 7
    "jet_burst",
    "grav_warn",
    "grav_hum",
    "grav_kill",
    "meteor_break",
    "laser_charge",
    "laser_fire",
    "ufo_zap",
    "clang",
};

static_assert(sizeof(kSfxNames) / sizeof(kSfxNames[0]) == 51,
              "kSfxNames deve espelhar exatamente os 51 SFX_NAMES de protocol.ts");

SoLoud::Soloud g_soloud;
bool g_initialized = false;
bool g_muted = false;
bool g_suspended = false;

std::unordered_map<std::string, std::unique_ptr<SoLoud::Wav>> g_sfxMap;

std::unique_ptr<SoLoud::Wav> g_humWav;
SoLoud::handle g_humHandle = 0;

std::unique_ptr<SoLoud::WavStream> g_musicStream;
SoLoud::handle g_musicHandle = 0;
std::string g_musicTrack;

void apply_global_volume() {
    if (!g_initialized) {
        return;
    }
    g_soloud.setGlobalVolume((g_muted || g_suspended) ? 0.0f : 1.0f);
}

}  // namespace

bool audio_init() {
    if (g_initialized) {
        return true;
    }

    // O backend `soloud_vita_homebrew.cpp` exige 44100 Hz, 2 canais e buffer múltiplo de 64 amostras.
    const SoLoud::result res = g_soloud.init(
        SoLoud::Soloud::CLIP_ROUNDOFF,
        SoLoud::Soloud::VITA_HOMEBREW,
        44100,
        1024,
        2);

    if (res != SoLoud::SO_NO_ERROR) {
        std::fprintf(stderr, "[audio_vita] Falha ao inicializar SoLoud (erro=%u: %s)\n",
                     res, g_soloud.getErrorString(res));
        return false;
    }

    g_initialized = true;
    apply_global_volume();

    // Pré-carrega os 51 SFX em memória para disparo sem latência de I/O.
    g_sfxMap.clear();
    g_sfxMap.reserve(sizeof(kSfxNames) / sizeof(kSfxNames[0]));

    for (const char* name : kSfxNames) {
        std::string path = std::string(VITA_ASSET_DIR) + "audio/sfx_" + name + ".wav";
        auto wav = std::make_unique<SoLoud::Wav>();
        const SoLoud::result loadRes = wav->load(path.c_str());
        if (loadRes != SoLoud::SO_NO_ERROR) {
            std::fprintf(stderr, "[audio_vita] Aviso: falha ao carregar SFX '%s' (%s): %s\n",
                         name, path.c_str(), g_soloud.getErrorString(loadRes));
            continue;
        }
        g_sfxMap.emplace(name, std::move(wav));
    }

    // Pré-carrega o loop contínuo de zumbido gravitacional da Fase 7.
    {
        std::string humPath = std::string(VITA_ASSET_DIR) + "audio/hum_loop.wav";
        auto hum = std::make_unique<SoLoud::Wav>();
        const SoLoud::result loadRes = hum->load(humPath.c_str());
        if (loadRes != SoLoud::SO_NO_ERROR) {
            std::fprintf(stderr, "[audio_vita] Aviso: falha ao carregar '%s': %s\n",
                         humPath.c_str(), g_soloud.getErrorString(loadRes));
            g_humWav.reset();
        } else {
            hum->setLooping(true);
            g_humWav = std::move(hum);
        }
    }

    return true;
}

void audio_shutdown() {
    if (!g_initialized) {
        return;
    }

    // Encerra as vozes e a thread de áudio antes de liberar os buffers dos AudioSources.
    g_soloud.stopAll();
    g_soloud.deinit();

    g_musicHandle = 0;
    g_humHandle = 0;
    g_musicTrack.clear();
    g_musicStream.reset();
    g_humWav.reset();
    g_sfxMap.clear();

    g_initialized = false;
    g_suspended = false;
}

void audio_play_sfx(const char* name) {
    if (!g_initialized || !name || name[0] == '\0') {
        return;
    }

    const auto it = g_sfxMap.find(name);
    if (it == g_sfxMap.end() || !it->second) {
        return;
    }

    g_soloud.play(*it->second);
}

void audio_start_music(const char* track, double atSeconds) {
    if (!g_initialized || !track || track[0] == '\0') {
        return;
    }

    const bool sameTrack =
        (g_musicTrack == track) &&
        (g_musicHandle != 0) &&
        g_soloud.isValidVoiceHandle(g_musicHandle);

    if (sameTrack && atSeconds < 0.0) {
        return;
    }

    if (!sameTrack) {
        if (g_musicHandle != 0) {
            g_soloud.stop(g_musicHandle);
            g_musicHandle = 0;
        }
        g_musicStream.reset();
        g_musicTrack.clear();

        std::string path = std::string(VITA_ASSET_DIR) + "audio/music_" + track + ".wav";
        auto stream = std::make_unique<SoLoud::WavStream>();
        const SoLoud::result loadRes = stream->load(path.c_str());
        if (loadRes != SoLoud::SO_NO_ERROR) {
            std::fprintf(stderr, "[audio_vita] Aviso: falha ao carregar música '%s' (%s): %s\n",
                         track, path.c_str(), g_soloud.getErrorString(loadRes));
            return;
        }

        stream->setLooping(true);
        g_musicStream = std::move(stream);
        g_musicHandle = g_soloud.play(*g_musicStream);
        g_musicTrack = track;

        if (g_suspended && g_musicHandle != 0) {
            g_soloud.setPause(g_musicHandle, true);
        }
    }

    if (atSeconds >= 0.0 && g_musicStream && g_musicHandle != 0) {
        const double len = g_musicStream->getLength();
        if (len > 0.0) {
            double pos = std::fmod(atSeconds, len);
            if (pos < 0.0) {
                pos += len;
            }
            g_soloud.seek(g_musicHandle, pos);
        }
    }
}

void audio_stop_music() {
    if (!g_initialized) {
        return;
    }

    if (g_musicHandle != 0) {
        g_soloud.stop(g_musicHandle);
        g_musicHandle = 0;
    }
    g_musicTrack.clear();
    g_musicStream.reset();

    audio_set_hum(0.0f);
}

void audio_set_muted(bool muted) {
    g_muted = muted;
    apply_global_volume();
}

void audio_set_hum(float intensity) {
    if (!g_initialized || !g_humWav) {
        return;
    }

    // Clamp para [0, 1] tratando também possíveis valores NaN.
    if (!(intensity > 0.0f)) {
        intensity = 0.0f;
    } else if (intensity > 1.0f) {
        intensity = 1.0f;
    }

    if (intensity <= 0.001f) {
        if (g_humHandle != 0) {
            g_soloud.stop(g_humHandle);
            g_humHandle = 0;
        }
        return;
    }

    const float volume = intensity * 0.6f;
    if (g_humHandle == 0 || !g_soloud.isValidVoiceHandle(g_humHandle)) {
        g_humHandle = g_soloud.play(*g_humWav, volume);
        if (g_suspended && g_humHandle != 0) {
            g_soloud.setPause(g_humHandle, true);
        }
    } else {
        g_soloud.setVolume(g_humHandle, volume);
    }
}

void audio_suspend() {
    g_suspended = true;
    if (!g_initialized) {
        return;
    }

    g_soloud.setPauseAll(true);
    apply_global_volume();
}

void audio_resume() {
    g_suspended = false;
    if (!g_initialized) {
        return;
    }

    g_soloud.setPauseAll(false);
    apply_global_volume();
}
