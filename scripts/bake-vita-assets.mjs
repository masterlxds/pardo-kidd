/**
 * Gera os artefatos pré-assados para o port PS Vita:
 *  - Atlas de sprites RGBA8 (PNG potência-de-2, máx. 2048×2048) + `vita/assets/atlas.json`
 *  - Trilhas musicais (8), efeitos sonoros (51) e hum gravitacional em WAV PCM 16-bit mono 44100 Hz
 *    + `vita/assets/audio.json`, renderizados via Web Audio (OfflineAudioContext) no Chromium headless.
 *
 * Uso: node scripts/bake-vita-assets.mjs
 */

import { deflateSync, crc32 } from 'node:zlib';
import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';
import { chromium } from 'playwright-core';

import { RENDER_SCALE } from '../src/core/constants.ts';
import { SPRITE_SPEC } from '../src/gfx/spec.ts';
import { PALETTE } from '../src/gfx/palette.ts';
import {
  HUM_AUDIO_PATH,
  MUSIC_TRACKS,
  SFX_NAMES,
  musicAudioPath,
  sfxAudioPath,
} from '../src/vita/protocol.ts';

import { PARDO } from '../src/gfx/art/pardo.ts';
import { ENEMIES } from '../src/gfx/art/enemies.ts';
import { WORLD } from '../src/gfx/art/world.ts';
import { DECOR } from '../src/gfx/art/decor.ts';
import { ENEMIES2 } from '../src/gfx/art/enemies2.ts';
import { AMAZON } from '../src/gfx/art/amazon.ts';
import { PARDO_SWIM } from '../src/gfx/art/pardoSwim.ts';
import { JANDIRA } from '../src/gfx/art/jandira.ts';
import { SEA } from '../src/gfx/art/sea.ts';
import { BAHIA } from '../src/gfx/art/bahia.ts';
import { AMARO } from '../src/gfx/art/amaro.ts';
import { ENEMIES4 } from '../src/gfx/art/enemies4.ts';
import { RIO } from '../src/gfx/art/rio.ts';
import { MAIA } from '../src/gfx/art/maia.ts';
import { ENEMIES6 } from '../src/gfx/art/enemies6.ts';
import { SAMPA } from '../src/gfx/art/sampa.ts';
import { BONUS_ART } from '../src/gfx/art/bonus.ts';
import { UBER } from '../src/gfx/art/uber.ts';
import { ENEMIES5 } from '../src/gfx/art/enemies5.ts';
import { PARDO_SPACE } from '../src/gfx/art/pardoSpace.ts';
import { SPACE_ART } from '../src/gfx/art/space.ts';
import { ENEMIES7 } from '../src/gfx/art/enemies7.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const ASSETS_DIR = join(ROOT, 'vita', 'assets');
const AUDIO_DIR = join(ASSETS_DIR, 'audio');

const MAX_ATLAS_DIM = 2048;
const ATLAS_MARGIN = 1;
const HALO_COLOR = '#fff7d6';
const HALO_SPRITES = new Set([...Object.keys(ENEMIES4), 'platform_scaffold', 'platform_zinc']);

const SAMPLE_RATE = 44100;

/**
 * Duração exata de 1 laço por faixa (stepDur * loopSteps), espelhando `TRACKS` em `src/audio/audio.ts`.
 */
const TRACK_TIMING = {
  sertao: { stepDur: 60 / 120 / 4, loopSteps: 16 * 8 },
  amazonia: { stepDur: 60 / 120 / 4, loopSteps: 16 * 16 },
  bahia: { stepDur: 60 / 104 / 4, loopSteps: 16 * 16 },
  rio: { stepDur: 60 / 124 / 4, loopSteps: 16 * 16 },
  uber: { stepDur: 60 / 150 / 4, loopSteps: 16 * 16 },
  sampa: { stepDur: 60 / 90 / 4, loopSteps: 16 * 16 },
  bonus: { stepDur: 60 / 136 / 4, loopSteps: 16 * 16 },
  space: { stepDur: 60 / 120 / 4, loopSteps: 16 * 16 },
};

// ── Utilitários de imagem PNG (Node puro) ────────────────────────────────────

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0, 0);
  return Buffer.concat([len, td, crc]);
}

function encodePngRgba(w, h, rgba) {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const rowOff = y * (stride + 1);
    raw[rowOff] = 0; // filtro None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, rowOff + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth = 8
  ihdr[9] = 6; // color type = RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── 1. Rasterização e shelf-packing do atlas de sprites ──────────────────────

function rasterizeAllSprites() {
  const art = {
    ...PARDO,
    ...ENEMIES,
    ...WORLD,
    ...DECOR,
    ...ENEMIES2,
    ...AMAZON,
    ...PARDO_SWIM,
    ...JANDIRA,
    ...SEA,
    ...BAHIA,
    ...AMARO,
    ...ENEMIES4,
    ...RIO,
    ...MAIA,
    ...ENEMIES6,
    ...SAMPA,
    ...BONUS_ART,
    ...UBER,
    ...ENEMIES5,
    ...PARDO_SPACE,
    ...SPACE_ART,
    ...ENEMIES7,
  };

  const D = RENDER_SCALE;
  const rgb = new Map();
  for (const [ch, hex] of Object.entries(PALETTE)) rgb.set(ch, hexToRgb(hex));
  const [hr, hg, hb] = hexToRgb(HALO_COLOR);

  const items = [];
  let missingCount = 0;

  for (const [name, [w, h, frames]] of Object.entries(SPRITE_SPEC)) {
    const W = w * D;
    const H = h * D;
    const pad = HALO_SPRITES.has(name) ? 1 : 0;
    const fw = W + pad * 2;
    const fh = H + pad * 2;
    const sw = fw * frames;
    const px = new Uint8Array(sw * fh * 4);
    const data = art[name];
    if (!data) missingCount++;

    for (let f = 0; f < frames; f++) {
      const rows = data?.[f] ?? data?.[0];
      const k = rows && rows.length === H ? 1 : D;
      for (let y = 0; y < H; y++) {
        const row = rows?.[Math.floor(y / k)] ?? '';
        for (let x = 0; x < W; x++) {
          const i = ((y + pad) * sw + f * fw + pad + x) * 4;
          if (!rows) {
            const on = ((x >> 3) + (y >> 3)) % 2 === 0;
            px[i] = on ? 255 : 60;
            px[i + 1] = 0;
            px[i + 2] = on ? 255 : 60;
            px[i + 3] = 255;
            continue;
          }
          const c = rgb.get(row[Math.floor(x / k)] ?? '.');
          if (!c) continue;
          px[i] = c[0];
          px[i + 1] = c[1];
          px[i + 2] = c[2];
          px[i + 3] = 255;
        }
      }
    }

    if (pad) {
      const solid = new Uint8Array(sw * fh);
      for (let i = 0; i < solid.length; i++) solid[i] = px[i * 4 + 3] ? 1 : 0;
      for (let y = 0; y < fh; y++) {
        for (let x = 0; x < sw; x++) {
          const i = y * sw + x;
          const fx = x % fw;
          if (solid[i]) continue;
          if (
            (fx > 0 && solid[i - 1]) ||
            (fx < fw - 1 && solid[i + 1]) ||
            (y > 0 && solid[i - sw]) ||
            (y < fh - 1 && solid[i + sw])
          ) {
            px[i * 4] = hr;
            px[i * 4 + 1] = hg;
            px[i * 4 + 2] = hb;
            px[i * 4 + 3] = 255;
          }
        }
      }
    }

    items.push({ name, w, h, frames, pad, fw, fh, sw, px });
  }

  return { items, missingCount };
}

function packShelves(sortedItems, maxW) {
  const pages = [];
  const makePage = () => ({
    usedW: ATLAS_MARGIN,
    usedH: ATLAS_MARGIN,
    cx: ATLAS_MARGIN,
    cy: ATLAS_MARGIN,
    rowH: 0,
    placements: [],
  });

  let page = makePage();
  pages.push(page);

  for (const item of sortedItems) {
    if (item.sw + ATLAS_MARGIN * 2 > maxW || item.fh + ATLAS_MARGIN * 2 > MAX_ATLAS_DIM) {
      return null;
    }

    if (page.cx + item.sw + ATLAS_MARGIN > maxW) {
      page.cy += page.rowH + ATLAS_MARGIN;
      page.cx = ATLAS_MARGIN;
      page.rowH = 0;
    }

    if (page.cy + item.fh + ATLAS_MARGIN > MAX_ATLAS_DIM) {
      page = makePage();
      pages.push(page);
    }

    const x = page.cx;
    const y = page.cy;
    page.placements.push({ item, x, y });
    page.cx += item.sw + ATLAS_MARGIN;
    if (item.fh > page.rowH) page.rowH = item.fh;
    if (page.cx > page.usedW) page.usedW = page.cx;
    if (page.cy + page.rowH + ATLAS_MARGIN > page.usedH) {
      page.usedH = page.cy + page.rowH + ATLAS_MARGIN;
    }
  }

  let totalArea = 0;
  const sizedPages = pages.map((p) => {
    const w = Math.min(MAX_ATLAS_DIM, nextPow2(Math.max(1, p.usedW)));
    const h = Math.min(MAX_ATLAS_DIM, nextPow2(Math.max(1, p.usedH)));
    totalArea += w * h;
    return { w, h, placements: p.placements };
  });

  return { pages: sizedPages, totalArea };
}

function bakeAtlas() {
  const { items, missingCount } = rasterizeAllSprites();
  const sorted = [...items].sort((a, b) => b.fh - a.fh || b.sw - a.sw || a.name.localeCompare(b.name));

  let best = null;
  for (const candidateW of [512, 1024, 2048]) {
    const layout = packShelves(sorted, candidateW);
    if (!layout) continue;
    if (
      !best ||
      layout.pages.length < best.pages.length ||
      (layout.pages.length === best.pages.length && layout.totalArea < best.totalArea)
    ) {
      best = layout;
    }
  }
  if (!best) throw new Error('Falha ao empacotar sprites dentro de páginas 2048×2048');

  // Remove apenas páginas antigas `atlas_*.png` (preserva game.js e outros arquivos)
  for (const entry of readdirSync(ASSETS_DIR)) {
    if (/^atlas_\d+\.png$/.test(entry)) {
      unlinkSync(join(ASSETS_DIR, entry));
    }
  }

  const pagesMeta = [];
  const spritesMeta = {};
  let totalPngBytes = 0;

  best.pages.forEach((page, pageIdx) => {
    const rgba = new Uint8Array(page.w * page.h * 4);
    for (const { item, x, y } of page.placements) {
      for (let row = 0; row < item.fh; row++) {
        const srcOff = row * item.sw * 4;
        const dstOff = ((y + row) * page.w + x) * 4;
        rgba.set(item.px.subarray(srcOff, srcOff + item.sw * 4), dstOff);
      }
      spritesMeta[item.name] = {
        page: pageIdx,
        x,
        y,
        fw: item.fw,
        fh: item.fh,
        frames: item.frames,
        pad: item.pad,
        w: item.w,
        h: item.h,
      };
    }

    const file = `atlas_${pageIdx}.png`;
    const pngBuf = encodePngRgba(page.w, page.h, rgba);
    writeFileSync(join(ASSETS_DIR, file), pngBuf);
    totalPngBytes += pngBuf.length;
    pagesMeta.push({ file, w: page.w, h: page.h });
  });

  // Mantém chaves ordenadas na mesma ordem de SPRITE_SPEC para leitura limpa
  const orderedSprites = {};
  for (const name of Object.keys(SPRITE_SPEC)) {
    orderedSprites[name] = spritesMeta[name];
  }

  const atlasMeta = {
    version: 1,
    scale: RENDER_SCALE,
    pages: pagesMeta,
    sprites: orderedSprites,
  };
  writeFileSync(join(ASSETS_DIR, 'atlas.json'), JSON.stringify(atlasMeta, null, 2) + '\n');

  console.log(
    `[atlas] ${items.length} sprites (${missingCount} sem arte) em ${pagesMeta.length} página(s): ` +
      pagesMeta.map((p) => `${p.file} (${p.w}×${p.h})`).join(', ') +
      ` — ${(totalPngBytes / 1024).toFixed(1)} KB PNG`,
  );
  return atlasMeta;
}

// ── 2. Renderização de áudio via OfflineAudioContext no Chromium headless ────

function encodeWavPcm16Mono(pcmBuffer, sampleRate) {
  const dataBytes = pcmBuffer.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // subchunk1 size (PCM)
  header.writeUInt16LE(1, 20); // PCM linear
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byteRate
  header.writeUInt16LE(2, 32); // blockAlign
  header.writeUInt16LE(16, 34); // bitsPerSample
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataBytes, 40);
  return Buffer.concat([header, pcmBuffer]);
}

async function bundleAudioIife() {
  const result = await viteBuild({
    configFile: false,
    logLevel: 'silent',
    root: ROOT,
    build: {
      write: false,
      minify: false,
      sourcemap: false,
      lib: {
        entry: join(ROOT, 'src', 'audio', 'audio.ts'),
        name: '__PardoAudio',
        formats: ['iife'],
        fileName: () => 'audio.iife.js',
      },
    },
  });

  const outputs = Array.isArray(result) ? result : [result];
  for (const out of outputs) {
    if ('output' in out) {
      for (const chunk of out.output) {
        if (chunk.type === 'chunk') return chunk.code;
      }
    }
  }
  throw new Error('Vite não retornou o bundle IIFE de src/audio/audio.ts');
}

function findCachedChromiumExecutable() {
  const cacheDir = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  if (!existsSync(cacheDir)) return null;

  const dirs = readdirSync(cacheDir)
    .filter((d) => d.startsWith('chromium'))
    .sort()
    .reverse();

  const relCandidates = [
    'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
    'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium',
    'chrome-headless-shell-mac-arm64/chrome-headless-shell',
    'chrome-headless-shell-mac-x64/chrome-headless-shell',
    'chrome-linux/chrome',
  ];

  for (const dir of dirs) {
    for (const rel of relCandidates) {
      const full = join(cacheDir, dir, rel);
      if (existsSync(full)) return full;
    }
  }
  return null;
}

async function launchChromium() {
  try {
    return await chromium.launch({ headless: true });
  } catch (err) {
    const fallback = findCachedChromiumExecutable();
    if (!fallback) throw err;
    console.log(`[audio] fallback Chromium: ${fallback}`);
    return await chromium.launch({ headless: true, executablePath: fallback });
  }
}

async function bakeAudio() {
  const iifeCode = await bundleAudioIife();
  const browser = await launchChromium();

  try {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: iifeCode });

    // Instala utilitários de renderização síncrona com OfflineAudioContext dentro do browser
    await page.evaluate(() => {
      const NativeOffline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const origSetInterval = window.setInterval.bind(window);
      const origClearInterval = window.clearInterval.bind(window);

      function floatToPcm16Base64(samples) {
        const len = samples.length;
        const int16 = new Int16Array(len);
        for (let i = 0; i < len; i++) {
          let s = samples[i];
          if (s > 1) s = 1;
          else if (s < -1) s = -1;
          int16[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
        }
        const bytes = new Uint8Array(int16.buffer);
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(binary);
      }

      function withFakeAudioSync(totalSamples, sampleRate, run) {
        let fakeTime = 0;
        let lastCtx = null;
        let nextTimerId = 1;
        const timers = new Map();

        function FakeAudioContext() {
          const ctx = new NativeOffline(1, totalSamples, sampleRate);
          Object.defineProperty(ctx, 'currentTime', {
            get() {
              return fakeTime;
            },
            configurable: true,
          });
          Object.defineProperty(ctx, 'state', {
            get() {
              return 'running';
            },
            configurable: true,
          });
          ctx.resume = () => Promise.resolve();
          ctx.suspend = () => Promise.resolve();
          lastCtx = ctx;
          return ctx;
        }

        const prevAC = window.AudioContext;
        const prevWebkitAC = window.webkitAudioContext;
        window.AudioContext = FakeAudioContext;
        window.webkitAudioContext = FakeAudioContext;
        window.setInterval = (fn) => {
          const id = nextTimerId++;
          timers.set(id, fn);
          return id;
        };
        window.clearInterval = (id) => {
          timers.delete(id);
        };

        const controller = {
          advanceTo(endSeconds, stepSeconds = 0.025) {
            while (fakeTime < endSeconds) {
              fakeTime += stepSeconds;
              for (const fn of Array.from(timers.values())) {
                fn();
              }
            }
          },
          getContext() {
            return lastCtx;
          },
        };

        try {
          return run(controller);
        } finally {
          timers.clear();
          window.AudioContext = prevAC;
          window.webkitAudioContext = prevWebkitAC;
          window.setInterval = origSetInterval;
          window.clearInterval = origClearInterval;
        }
      }

      window.__bakeMusicBatch = async (jobs, sampleRate) => {
        // Agenda todos os contextos de forma síncrona e renderiza em paralelo nas threads Web Audio
        const scheduled = jobs.map(({ track, loopDur }) => {
          const totalDur = 2 * loopDur + 0.25;
          const totalSamples = Math.ceil(totalDur * sampleRate);
          const ctx = withFakeAudioSync(totalSamples, sampleRate, (ctrl) => {
            const audio = window.__PardoAudio.createAudio();
            audio.unlock();
            audio.startMusic(track, 0);
            ctrl.advanceTo(totalDur, 0.025);
            return ctrl.getContext();
          });
          return {
            track,
            ctx,
            startSample: Math.round((0.05 + loopDur) * sampleRate),
            loopSamples: Math.round(loopDur * sampleRate),
          };
        });

        return await Promise.all(
          scheduled.map(async ({ track, ctx, startSample, loopSamples }) => {
            const rendered = await ctx.startRendering();
            const ch = rendered.getChannelData(0);
            const slice = ch.subarray(startSample, startSample + loopSamples);
            return {
              track,
              base64: floatToPcm16Base64(slice),
              sampleCount: slice.length,
            };
          }),
        );
      };

      window.__bakeSfxBatch = async (names, sampleRate) => {
        const totalSamples = Math.round(5.0 * sampleRate);
        const startSample = Math.round(0.01 * sampleRate);
        const tailSamples = Math.round(0.02 * sampleRate);
        const minSamples = Math.round(0.05 * sampleRate);

        const scheduled = names.map((name) => {
          const ctx = withFakeAudioSync(totalSamples, sampleRate, (ctrl) => {
            const audio = window.__PardoAudio.createAudio();
            audio.unlock();
            audio.play(name);
            return ctrl.getContext();
          });
          return { name, ctx };
        });

        return await Promise.all(
          scheduled.map(async ({ name, ctx }) => {
            const rendered = await ctx.startRendering();
            const ch = rendered.getChannelData(0);
            let lastActive = startSample;
            for (let i = ch.length - 1; i >= startSample; i--) {
              if (Math.abs(ch[i]) >= 1e-4) {
                lastActive = i;
                break;
              }
            }
            const endSample = Math.min(
              ch.length,
              Math.max(startSample + minSamples, lastActive + 1 + tailSamples),
            );
            const slice = ch.subarray(startSample, endSample);
            return {
              name,
              base64: floatToPcm16Base64(slice),
              sampleCount: slice.length,
            };
          }),
        );
      };

      window.__bakeHum = async (sampleRate) => {
        const skipSamples = Math.round(0.5 * sampleRate);
        const loopSamples = Math.round(4.0 * sampleRate); // 176400 amostras = 190 ciclos de 47.5 Hz
        const fadeSamples = 128; // micro-crossfade (~2.9 ms) para zero clique
        const totalSamples = skipSamples + loopSamples + fadeSamples + 1024;
        const ctx = withFakeAudioSync(totalSamples, sampleRate, (ctrl) => {
          const audio = window.__PardoAudio.createAudio();
          audio.unlock();
          audio.setHum(1);
          return ctrl.getContext();
        });
        const rendered = await ctx.startRendering();
        const ch = rendered.getChannelData(0);
        const out = new Float32Array(loopSamples);
        out.set(ch.subarray(skipSamples, skipSamples + loopSamples));
        for (let i = 0; i < fadeSamples; i++) {
          const t = i / fadeSamples;
          out[i] = out[i] * t + ch[skipSamples + loopSamples + i] * (1 - t);
        }
        return {
          base64: floatToPcm16Base64(out),
          sampleCount: out.length,
        };
      };
    });

    const audioMeta = {
      version: 1,
      sampleRate: SAMPLE_RATE,
      music: {},
      sfx: {},
      hum: { file: HUM_AUDIO_PATH, seconds: 0 },
    };

    let musicBytes = 0;
    let sfxBytes = 0;

    // 1) 8 trilhas musicais (em lotes paralelos de 4)
    const musicJobs = MUSIC_TRACKS.map((track) => {
      const timing = TRACK_TIMING[track];
      if (!timing) throw new Error(`Timing ausente para trilha: ${track}`);
      return { track, loopDur: timing.stepDur * timing.loopSteps };
    });
    for (let i = 0; i < musicJobs.length; i += 4) {
      const batch = musicJobs.slice(i, i + 4);
      const results = await page.evaluate(
        ([jobs, sr]) => window.__bakeMusicBatch(jobs, sr),
        [batch, SAMPLE_RATE],
      );
      for (const { track, base64, sampleCount } of results) {
        const rel = musicAudioPath(track);
        const wav = encodeWavPcm16Mono(Buffer.from(base64, 'base64'), SAMPLE_RATE);
        writeFileSync(join(ASSETS_DIR, rel), wav);
        musicBytes += wav.length;
        const loopSeconds = Number((sampleCount / SAMPLE_RATE).toFixed(6));
        audioMeta.music[track] = { file: rel, loopSeconds };
        console.log(`[audio] ${rel} (${loopSeconds.toFixed(2)}s, ${(wav.length / 1024).toFixed(0)} KB)`);
      }
    }

    // 2) 51 SFX (em lotes paralelos de 8)
    for (let i = 0; i < SFX_NAMES.length; i += 8) {
      const batch = SFX_NAMES.slice(i, i + 8);
      const results = await page.evaluate(
        ([names, sr]) => window.__bakeSfxBatch(names, sr),
        [batch, SAMPLE_RATE],
      );
      for (const { name, base64, sampleCount } of results) {
        const rel = sfxAudioPath(name);
        const wav = encodeWavPcm16Mono(Buffer.from(base64, 'base64'), SAMPLE_RATE);
        writeFileSync(join(ASSETS_DIR, rel), wav);
        sfxBytes += wav.length;
        audioMeta.sfx[name] = {
          file: rel,
          seconds: Number((sampleCount / SAMPLE_RATE).toFixed(6)),
        };
      }
    }

    // 3) Hum contínuo
    const humRes = await page.evaluate((sr) => window.__bakeHum(sr), SAMPLE_RATE);
    const humWav = encodeWavPcm16Mono(Buffer.from(humRes.base64, 'base64'), SAMPLE_RATE);
    writeFileSync(join(ASSETS_DIR, HUM_AUDIO_PATH), humWav);
    audioMeta.hum = {
      file: HUM_AUDIO_PATH,
      seconds: Number((humRes.sampleCount / SAMPLE_RATE).toFixed(6)),
    };

    writeFileSync(join(ASSETS_DIR, 'audio.json'), JSON.stringify(audioMeta, null, 2) + '\n');

    console.log(
      `[audio] ${MUSIC_TRACKS.length} trilhas (${(musicBytes / 1024 / 1024).toFixed(2)} MB), ` +
        `${SFX_NAMES.length} SFX (${(sfxBytes / 1024 / 1024).toFixed(2)} MB), ` +
        `hum (${(humWav.length / 1024).toFixed(1)} KB, ${audioMeta.hum.seconds}s)`,
    );
    return audioMeta;
  } finally {
    await browser.close();
  }
}

// ── Execução principal ───────────────────────────────────────────────────────

async function main() {
  const t0 = Date.now();
  mkdirSync(AUDIO_DIR, { recursive: true });
  bakeAtlas();
  await bakeAudio();
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`[bake:vita] concluído em ${elapsed}s`);
}

main().catch((err) => {
  console.error('[bake:vita] ERRO:', err);
  process.exit(1);
});
