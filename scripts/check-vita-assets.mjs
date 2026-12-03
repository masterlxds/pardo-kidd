/**
 * Valida todos os artefatos pré-assados do port PS Vita:
 *  - `vita/assets/atlas.json` + `vita/assets/atlas_*.png` (IHDR + 260/260 sprites de SPRITE_SPEC)
 *  - `vita/assets/audio.json` + `vita/assets/audio/*.wav` (8 músicas + 51 SFX + hum_loop.wav)
 *  - `vita/assets/game.js` (se existir): tamanho < 1.5 MB, sem globals DOM/WebAudio sem guarda
 *    `typeof` e sem strings proibidas.
 *
 * Uso: node scripts/check-vita-assets.mjs
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RENDER_SCALE } from '../src/core/constants.ts';
import { SPRITE_SPEC } from '../src/gfx/spec.ts';
import {
  HUM_AUDIO_PATH,
  MUSIC_TRACKS,
  SFX_NAMES,
  musicAudioPath,
  sfxAudioPath,
} from '../src/vita/protocol.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const ASSETS_DIR = join(ROOT, 'vita', 'assets');

const MAX_ATLAS_DIM = 2048;
const EXPECTED_SAMPLE_RATE = 44100;
const MAX_GAME_JS_BYTES = 1.5 * 1024 * 1024;

const errors = [];

function fail(msg) {
  errors.push(msg);
}

function isPow2(n) {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

function readPngIhdr(filePath) {
  const buf = readFileSync(filePath);
  if (buf.length < 33) {
    fail(`${filePath}: arquivo PNG truncado (${buf.length} bytes)`);
    return null;
  }
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < sig.length; i++) {
    if (buf[i] !== sig[i]) {
      fail(`${filePath}: assinatura PNG inválida`);
      return null;
    }
  }
  const chunkType = buf.toString('ascii', 12, 16);
  if (chunkType !== 'IHDR') {
    fail(`${filePath}: primeiro chunk é '${chunkType}', esperado 'IHDR'`);
    return null;
  }
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  return { w, h, bitDepth, colorType, bytes: buf.length };
}

function readWavHeader(filePath) {
  const buf = readFileSync(filePath);
  if (buf.length < 44) {
    fail(`${filePath}: WAV truncado (${buf.length} bytes)`);
    return null;
  }
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    fail(`${filePath}: cabeçalho RIFF/WAVE inválido`);
    return null;
  }

  let offset = 12;
  let fmt = null;
  let dataSize = null;

  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      if (body + 16 > buf.length) {
        fail(`${filePath}: chunk fmt truncado`);
        return null;
      }
      fmt = {
        audioFormat: buf.readUInt16LE(body),
        numChannels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        byteRate: buf.readUInt32LE(body + 8),
        blockAlign: buf.readUInt16LE(body + 12),
        bitsPerSample: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      dataSize = size;
      if (body + size > buf.length) {
        fail(`${filePath}: chunk data excede tamanho do arquivo (${body + size} > ${buf.length})`);
      }
      break;
    }
    offset = body + size + (size & 1);
  }

  if (!fmt) {
    fail(`${filePath}: chunk 'fmt ' ausente`);
    return null;
  }
  if (dataSize === null) {
    fail(`${filePath}: chunk 'data' ausente`);
    return null;
  }
  if (fmt.audioFormat !== 1) fail(`${filePath}: audioFormat=${fmt.audioFormat}, esperado 1 (PCM)`);
  if (fmt.numChannels !== 1) fail(`${filePath}: numChannels=${fmt.numChannels}, esperado 1 (mono)`);
  if (fmt.sampleRate !== EXPECTED_SAMPLE_RATE) {
    fail(`${filePath}: sampleRate=${fmt.sampleRate}, esperado ${EXPECTED_SAMPLE_RATE}`);
  }
  if (fmt.bitsPerSample !== 16) fail(`${filePath}: bitsPerSample=${fmt.bitsPerSample}, esperado 16`);
  if (fmt.blockAlign !== 2) fail(`${filePath}: blockAlign=${fmt.blockAlign}, esperado 2`);
  if (fmt.byteRate !== EXPECTED_SAMPLE_RATE * 2) {
    fail(`${filePath}: byteRate=${fmt.byteRate}, esperado ${EXPECTED_SAMPLE_RATE * 2}`);
  }

  const samples = dataSize / 2;
  const seconds = samples / fmt.sampleRate;
  return { ...fmt, dataSize, samples, seconds, bytes: buf.length };
}

// ── 1. Validação do Atlas ────────────────────────────────────────────────────

function checkAtlas() {
  const atlasJsonPath = join(ASSETS_DIR, 'atlas.json');
  if (!existsSync(atlasJsonPath)) {
    fail('vita/assets/atlas.json não encontrado');
    return;
  }

  const atlas = JSON.parse(readFileSync(atlasJsonPath, 'utf8'));
  if (atlas.version !== 1) fail(`atlas.json: version=${atlas.version}, esperado 1`);
  if (atlas.scale !== RENDER_SCALE) fail(`atlas.json: scale=${atlas.scale}, esperado ${RENDER_SCALE}`);
  if (!Array.isArray(atlas.pages) || atlas.pages.length === 0) {
    fail('atlas.json: pages deve ser um array não-vazio');
    return;
  }

  const pageDims = [];
  let totalPngBytes = 0;

  for (let i = 0; i < atlas.pages.length; i++) {
    const p = atlas.pages[i];
    const pngPath = join(ASSETS_DIR, p.file);
    if (!existsSync(pngPath)) {
      fail(`atlas.json: página ${i} aponta para arquivo inexistente '${p.file}'`);
      pageDims.push(null);
      continue;
    }
    const ihdr = readPngIhdr(pngPath);
    if (!ihdr) {
      pageDims.push(null);
      continue;
    }
    totalPngBytes += ihdr.bytes;
    if (ihdr.w !== p.w || ihdr.h !== p.h) {
      fail(`${p.file}: IHDR ${ihdr.w}×${ihdr.h} difere de atlas.json (${p.w}×${p.h})`);
    }
    if (!isPow2(ihdr.w) || !isPow2(ihdr.h)) {
      fail(`${p.file}: dimensões ${ihdr.w}×${ihdr.h} não são potência de 2`);
    }
    if (ihdr.w > MAX_ATLAS_DIM || ihdr.h > MAX_ATLAS_DIM) {
      fail(`${p.file}: dimensões ${ihdr.w}×${ihdr.h} excedem ${MAX_ATLAS_DIM}`);
    }
    if (ihdr.bitDepth !== 8 || ihdr.colorType !== 6) {
      fail(`${p.file}: formato PNG inesperado (bitDepth=${ihdr.bitDepth}, colorType=${ihdr.colorType})`);
    }
    pageDims.push({ w: ihdr.w, h: ihdr.h, file: p.file });
  }

  const specKeys = Object.keys(SPRITE_SPEC);
  const atlasKeys = Object.keys(atlas.sprites ?? {});
  let okCount = 0;

  for (const name of atlasKeys) {
    if (!(name in SPRITE_SPEC)) fail(`atlas.json: sprite desconhecido '${name}'`);
  }

  for (const name of specKeys) {
    const s = atlas.sprites?.[name];
    if (!s) {
      fail(`atlas.json: sprite ausente '${name}'`);
      continue;
    }
    const [w, h, frames] = SPRITE_SPEC[name];
    let ok = true;
    if (s.w !== w || s.h !== h || s.frames !== frames) {
      fail(`atlas.json[${name}]: spec (${s.w}×${s.h}×${s.frames}) difere de SPRITE_SPEC (${w}×${h}×${frames})`);
      ok = false;
    }
    if (s.pad !== 0 && s.pad !== 1) {
      fail(`atlas.json[${name}]: pad=${s.pad} inválido`);
      ok = false;
    }
    const expectedFw = w * RENDER_SCALE + s.pad * 2;
    const expectedFh = h * RENDER_SCALE + s.pad * 2;
    if (s.fw !== expectedFw || s.fh !== expectedFh) {
      fail(`atlas.json[${name}]: fw×fh (${s.fw}×${s.fh}) esperado (${expectedFw}×${expectedFh})`);
      ok = false;
    }
    const dim = pageDims[s.page];
    if (!dim) {
      fail(`atlas.json[${name}]: página inválida (${s.page})`);
      ok = false;
    } else {
      const stripW = s.fw * s.frames;
      if (s.x < 0 || s.y < 0 || s.x + stripW > dim.w || s.y + s.fh > dim.h) {
        fail(
          `atlas.json[${name}]: retângulo (${s.x}, ${s.y}, ${stripW}, ${s.fh}) fora de ${dim.file} (${dim.w}×${dim.h})`,
        );
        ok = false;
      }
    }
    if (ok) okCount++;
  }

  console.log(
    `[check:atlas] ${okCount}/${specKeys.length} sprites válidos em ${atlas.pages.length} página(s): ` +
      atlas.pages.map((p) => `${p.file} (${p.w}×${p.h})`).join(', ') +
      ` — ${(totalPngBytes / 1024).toFixed(1)} KB`,
  );
}

// ── 2. Validação do Áudio ────────────────────────────────────────────────────

function checkAudio() {
  const audioJsonPath = join(ASSETS_DIR, 'audio.json');
  if (!existsSync(audioJsonPath)) {
    fail('vita/assets/audio.json não encontrado');
    return;
  }

  const audio = JSON.parse(readFileSync(audioJsonPath, 'utf8'));
  if (audio.version !== 1) fail(`audio.json: version=${audio.version}, esperado 1`);
  if (audio.sampleRate !== EXPECTED_SAMPLE_RATE) {
    fail(`audio.json: sampleRate=${audio.sampleRate}, esperado ${EXPECTED_SAMPLE_RATE}`);
  }

  let musicOk = 0;
  let musicBytes = 0;
  for (const track of MUSIC_TRACKS) {
    const entry = audio.music?.[track];
    const expectedFile = musicAudioPath(track);
    if (!entry) {
      fail(`audio.json: trilha ausente '${track}'`);
      continue;
    }
    if (entry.file !== expectedFile) {
      fail(`audio.json: music['${track}'].file='${entry.file}', esperado '${expectedFile}'`);
    }
    const wavPath = join(ASSETS_DIR, entry.file);
    if (!existsSync(wavPath)) {
      fail(`arquivo de música ausente: ${entry.file}`);
      continue;
    }
    const wav = readWavHeader(wavPath);
    if (!wav) continue;
    musicBytes += wav.bytes;
    if (!(wav.seconds > 0)) {
      fail(`${entry.file}: duração inválida (${wav.seconds}s)`);
      continue;
    }
    if (Math.abs(wav.seconds - entry.loopSeconds) > 0.002) {
      fail(`${entry.file}: duração WAV (${wav.seconds.toFixed(4)}s) difere de audio.json (${entry.loopSeconds}s)`);
      continue;
    }
    musicOk++;
  }

  let sfxOk = 0;
  let sfxBytes = 0;
  for (const name of SFX_NAMES) {
    const entry = audio.sfx?.[name];
    const expectedFile = sfxAudioPath(name);
    if (!entry) {
      fail(`audio.json: SFX ausente '${name}'`);
      continue;
    }
    if (entry.file !== expectedFile) {
      fail(`audio.json: sfx['${name}'].file='${entry.file}', esperado '${expectedFile}'`);
    }
    const wavPath = join(ASSETS_DIR, entry.file);
    if (!existsSync(wavPath)) {
      fail(`arquivo SFX ausente: ${entry.file}`);
      continue;
    }
    const wav = readWavHeader(wavPath);
    if (!wav) continue;
    sfxBytes += wav.bytes;
    if (!(wav.seconds > 0)) {
      fail(`${entry.file}: duração inválida (${wav.seconds}s)`);
      continue;
    }
    if (Math.abs(wav.seconds - entry.seconds) > 0.002) {
      fail(`${entry.file}: duração WAV (${wav.seconds.toFixed(4)}s) difere de audio.json (${entry.seconds}s)`);
      continue;
    }
    sfxOk++;
  }

  let humOk = false;
  let humBytes = 0;
  const hum = audio.hum;
  if (!hum) {
    fail('audio.json: entrada hum ausente');
  } else {
    if (hum.file !== HUM_AUDIO_PATH) {
      fail(`audio.json: hum.file='${hum.file}', esperado '${HUM_AUDIO_PATH}'`);
    }
    const humPath = join(ASSETS_DIR, hum.file);
    if (!existsSync(humPath)) {
      fail(`arquivo de hum ausente: ${hum.file}`);
    } else {
      const wav = readWavHeader(humPath);
      if (wav) {
        humBytes = wav.bytes;
        if (!(wav.seconds > 0)) {
          fail(`${hum.file}: duração inválida (${wav.seconds}s)`);
        } else if (Math.abs(wav.seconds - hum.seconds) > 0.002) {
          fail(`${hum.file}: duração WAV (${wav.seconds.toFixed(4)}s) difere de audio.json (${hum.seconds}s)`);
        } else {
          humOk = true;
        }
      }
    }
  }

  console.log(
    `[check:audio] ${musicOk}/${MUSIC_TRACKS.length} trilhas (${(musicBytes / 1024 / 1024).toFixed(2)} MB), ` +
      `${sfxOk}/${SFX_NAMES.length} SFX (${(sfxBytes / 1024 / 1024).toFixed(2)} MB), ` +
      `hum ${humOk ? 'OK' : 'FALHOU'} (${(humBytes / 1024).toFixed(1)} KB)`,
  );
}

// ── 3. Validação de `vita/assets/game.js` (quando presente) ──────────────────

function checkGameBundle() {
  const gameJsPath = join(ASSETS_DIR, 'game.js');
  if (!existsSync(gameJsPath)) {
    console.log('[check:game.js] ausente (ainda não gerado — pulando)');
    return;
  }

  const size = statSync(gameJsPath).size;
  if (size >= MAX_GAME_JS_BYTES) {
    fail(`vita/assets/game.js excede 1.5 MB (${(size / 1024 / 1024).toFixed(2)} MB)`);
  }

  const code = readFileSync(gameJsPath, 'utf8');

  const forbiddenStrings = ['[atlas] sprite sem arte', 'PARDO_SWIM', 'webkitAudioContext'];
  for (const s of forbiddenStrings) {
    if (code.includes(s)) {
      fail(`vita/assets/game.js contém string proibida: ${JSON.stringify(s)}`);
    }
  }

  // Remove comentários de bloco e de linha antes de procurar referências soltas a globais de DOM/WebAudio
  const codeNoComments = code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, '');
  const globalRe = /(?<![.\w$])(document|window|AudioContext)(?![\w$:])/g;
  let match;
  let unguarded = 0;
  while ((match = globalRe.exec(codeNoComments)) !== null) {
    const idx = match.index;
    const before = codeNoComments.slice(Math.max(0, idx - 300), idx);
    if (!/\btypeof\b/.test(before)) {
      unguarded++;
      if (unguarded <= 10) {
        const snippet = codeNoComments.slice(Math.max(0, idx - 40), Math.min(codeNoComments.length, idx + 40)).replace(/\s+/g, ' ');
        fail(`vita/assets/game.js: '${match[1]}' sem guarda typeof nos 300 chars anteriores → …${snippet}…`);
      }
    }
  }
  if (unguarded > 10) {
    fail(`vita/assets/game.js: mais ${unguarded - 10} ocorrência(s) sem guarda typeof`);
  }

  console.log(`[check:game.js] ${(size / 1024).toFixed(1)} KB — ${unguarded} ocorrência(s) sem guarda`);
}

// ── 4. Validação da LiveArea (`vita/sce_sys/*.png`) ─────────────────────────

function checkLiveArea() {
  const expected = [
    { rel: 'vita/sce_sys/icon0.png', w: 128, h: 128 },
    { rel: 'vita/sce_sys/livearea/contents/bg.png', w: 840, h: 500 },
    { rel: 'vita/sce_sys/livearea/contents/startup.png', w: 280, h: 158 },
  ];
  let ok = 0;
  for (const item of expected) {
    const abs = join(ROOT, item.rel);
    if (!existsSync(abs)) {
      fail(`${item.rel}: arquivo ausente (rode npm run livearea:vita)`);
      continue;
    }
    const ihdr = readPngIhdr(abs);
    if (!ihdr) continue;
    let valid = true;
    if (ihdr.w !== item.w || ihdr.h !== item.h) {
      fail(`${item.rel}: dimensões ${ihdr.w}×${ihdr.h}, esperado ${item.w}×${item.h}`);
      valid = false;
    }
    if (ihdr.bitDepth !== 8 || ihdr.colorType !== 3) {
      fail(
        `${item.rel}: formato PNG incompatível com PS Vita (bitDepth=${ihdr.bitDepth}, colorType=${ihdr.colorType}; esperado 8-bit indexed colorType=3 — evita erro 0x8010113D)`,
      );
      valid = false;
    }
    const buf = readFileSync(abs);
    if (!buf.includes(Buffer.from('PLTE', 'ascii'))) {
      fail(`${item.rel}: chunk PLTE ausente`);
      valid = false;
    }
    if (valid) ok++;
  }
  console.log(`[check:livearea] ${ok}/${expected.length} PNGs válidos (8-bit indexed)`);
}

// ── Execução principal ───────────────────────────────────────────────────────

checkAtlas();
checkAudio();
checkGameBundle();
checkLiveArea();

if (errors.length > 0) {
  console.error(`\n[check:vita] FALHOU com ${errors.length} erro(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log('[check:vita] TUDO OK');
