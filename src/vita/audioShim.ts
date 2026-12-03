/**
 * Shim de `AudioApi` para o port PS Vita.
 * Delega SFX, música em loop, mudo e zumbido gravitacional para a ponte nativa (`SDL2_mixer`).
 */

import type { AudioApi, MusicTrack, SfxName } from '../core/types';
import { vitaNative } from './protocol';

export function createVitaAudio(): AudioApi {
  let muted = false;

  return {
    unlock() {
      // No PS Vita o subsistema de áudio nativo já está inicializado no boot.
    },
    play(name: SfxName) {
      vitaNative().audioPlaySfx(name);
    },
    startMusic(track: MusicTrack = 'sertao', atSeconds?: number) {
      vitaNative().audioStartMusic(track, atSeconds ?? -1);
    },
    stopMusic() {
      vitaNative().audioStopMusic();
    },
    setMuted(m: boolean) {
      muted = Boolean(m);
      vitaNative().audioSetMuted(muted);
    },
    get muted() {
      return muted;
    },
    setHum(intensity: number) {
      vitaNative().audioSetHum(intensity);
    },
  };
}
