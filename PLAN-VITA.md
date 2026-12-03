# PLAN-VITA.md — Port PS Vita Homebrew (VitaSDK + QuickJS + vitaGL/NanoVG + SoLoud)

Leia também: [`AGENTS.md`](AGENTS.md) (arquitetura, comandos e contratos do projeto), [`PLAN-BONUS.md`](PLAN-BONUS.md) (modelo de orquestração multi-agente com donos exclusivos) e [`src/core/types.ts`](src/core/types.ts) (interfaces `AudioApi`, `SpriteAtlas`, `Input`, `GameState`).

**Status: plano aprovado para execução autônoma por um orquestrador Carbon com subagentes das famílias Carbon, Neon e Hydrogen.**

---

## 0. Objetivo e Arquitetura (Opção A)

Rodar o jogo TypeScript existente (`320×180` lógico, 60 FPS fixos, 7 fases + Fase Bônus) como homebrew nativo de PS Vita (`.vpk`) **sem reescrever nem bifurcar a lógica de gameplay** (`src/core/`, `src/game/`):

- **Runtime JS embarcado:** bundle ES2020 único (`vita/assets/game.js`) executado pelo **QuickJS** (sem JIT, compilado para ARMv7 com VitaSDK).
- **Renderização em lote (command buffer):** `src/vita/canvasShim.ts` grava comandos Canvas 2D em um `Float32Array` pré-alocado e faz **1 única chamada FFI por frame** para `vita/src/gfx_cmd.cpp`, que despacha:
  - **Caminho rápido (`vitaGL`):** sprites do atlas (`OP_SPRITE`) e retângulos (`OP_FILL_RECT`) em lotes de quads texturizados/coloridos.
  - **Caminho vetorial (`NanoVG` sobre `vitaGL`):** caminhos, curvas quadráticas (`bonus.ts`), elipses, gradientes lineares/radiais, `clip()`, `rotate()` e FBOs offscreen (`background*.ts`, `font.ts`).
  - **Escala na tela do Vita (`960×544`):** viewport centralizado em **`960×540`** (`y = 2`, letterbox de 2 px em cima/baixo), escala inteira exata **3×** de `320×180`, filtragem nearest-neighbor nos sprites.
- **Assets pré-assados (build-time):**
  - **260 sprites** (`src/gfx/art/*.ts`, 19.479 linhas) pré-rasterizados em 2× (com halo 1 px da Fase 4, **sem** duplicar tira espelhada — flip via UV na GPU) → `vita/assets/atlas_*.png` (~3,54 MB VRAM) + `atlas.json`.
  - **8 trilhas musicais + 43 SFX + `grav_hum`** (`src/audio/audio.ts`, 2.701 linhas) pré-renderizados via `OfflineAudioContext` → `.ogg` (loop exato por compasso) e `.wav` tocados nativamente pelo **SoLoud** (`sceAudio`).
- **Controles nativos:** `sceCtrlPeekBufferPositive` (D-Pad + analógico esquerdo + botões) + `sceTouchPeek` (toque frontal mapeado para `320×180`).

---

## 1. Mapa de Famílias de Modelos e Etapas de Execução

### Alocação por Complexidade

| Família | Papel no Plano | Critério |
|---|---|---|
| **Carbon** | **ORQUESTRADOR**, **VITA-GFX**, **VITA-JS-HOST** | Contratos binários, integração `vitaGL`/`NanoVG`/FBOs, embedding QuickJS + FFI zero-copy + CMake/VitaSDK, depuração cross-layer e QA final. |
| **Neon** | **TS-SHIMS**, **ASSET-BAKER**, **VITA-AUDIO-INPUT** | Shims TS com atenção a alocação zero e geometria (`setLineDash`), pipeline Node/WebAudio de bake, wrapper C++ SoLoud + `SceCtrl`/`SceTouch`. |
| **Hydrogen** | **TS-DECOUPLE**, **VITA-PACKAGING-DOCS** | Refatoração mecânica em 8 arquivos (`document.createElement('canvas')` → helper), metadados LiveArea (`template.xml`, gerador de ícones) e documentação. |

### Etapas Sequenciais

1. **Etapa 0 (concluída):** Este `PLAN-VITA.md`.
2. **Etapa 1 — ORQUESTRADOR (Carbon) cria todos os contratos e stubs compiláveis** (sozinho, antes de paralelizar):
   - Protocolo binário compartilhado (`src/vita/protocol.ts` + `vita/src/gfx_protocol.h`).
   - Helper de canvas offscreen (`src/gfx/offscreen.ts`) + injeção de `atlas`/`audio` e guarda de DOM em `src/game/game.ts`.
   - Scripts no `package.json` (`bake:vita`, `build:vita`, `check:vita`).
   - Headers C++ contratuais em `vita/src/*.h` e esqueleto inicial de `vita/CMakeLists.txt`.
   - **Portão da Etapa 1:** `npm run typecheck` e `npm run build` verdes na web.
3. **Etapa 2 — 7 subagentes em paralelo**, com posse exclusiva de arquivos (§4).
4. **Etapa 3 — ORQUESTRADOR (Carbon) integra, compila e valida:**
   - Roda `npm run typecheck`, `npm run build`, todos os `scripts/check-*.mjs` existentes (regressão zero na web).
   - Roda `npm run bake:vita`, `npm run check:vita`, `npm run build:vita`.
   - Compila o `.vpk` com VitaSDK (local ou via container `vitasdk/vitasdk`) e resolve qualquer mismatch entre `protocol.ts` e `gfx_protocol.h` ou linking de bibliotecas.
5. **Etapa 4 — Benchmark e Polimento (ORQUESTRADOR + subagentes sob demanda):**
   - Teste em Vita3K e/ou PS Vita real (444 MHz) nas fases críticas: **Fase 1**, **Fase 5 (Uber)**, **Fase 7 (Espaço)** e **Fase Bônus (Tubo do Bonfim)**.
   - Meta de frame time: **< 14 ms** (60 FPS travados). Se algum background vetorial (`background4.ts`/`5.ts`/`6.ts`) passar do orçamento, acionar `ASSET-BAKER` (Neon) para pré-assar as camadas estáticas em PNG.

---

## 2. Contratos Técnicos (Etapa 1 — ORQUESTRADOR)

### 2.1 Desacoplamento Mínimo no Core TS

- **`src/gfx/offscreen.ts`** (novo):
  ```ts
  export type OffscreenCanvasFactory = (w: number, h: number) => HTMLCanvasElement;
  export function setOffscreenCanvasFactory(fn: OffscreenCanvasFactory): void;
  export function createOffscreenCanvas(w: number, h: number): HTMLCanvasElement;
  ```
  - Padrão na web: `document.createElement('canvas')` com `width = w`, `height = h`.
  - No Vita: `src/vita/entry.ts` registra a fábrica do `canvasShim.ts` que aloca um FBO nativo (`__vitaCreateSurface(w, h)`).
- **`src/game/game.ts`**:
  - Em `createGame(ctx, input, opts?)`: aceitar `atlas?: SpriteAtlas` e `audio?: AudioApi` em `opts` (padrão: `createAtlas()` e `createAudio()`).
  - Em `toggleMute()` (linha ~631): proteger `document.getElementById('btn-mute')` com `if (typeof document !== 'undefined')`.

### 2.2 Protocolo Binário do Command Buffer (`src/vita/protocol.ts` ↔ `vita/src/gfx_protocol.h`)

Ambos os arquivos devem manter os **mesmos códigos de operação (opcodes)** e layout de floats (IEEE-754 `float32`, little-endian):

| Opcode | Nome | Payload (em `float32`) | Observação |
|---:|---|---|---|
| `1` | `OP_SET_SURFACE` | `[surfaceId]` | `0` = tela principal (`320×180`), `>0` = FBO offscreen |
| `2` | `OP_SAVE` | `[]` | Empilha estado (transform, alpha, clip, estilo) |
| `3` | `OP_RESTORE` | `[]` | Desempilha estado |
| `4` | `OP_TRANSLATE` | `[x, y]` | |
| `5` | `OP_SCALE` | `[sx, sy]` | |
| `6` | `OP_ROTATE` | `[rad]` | |
| `7` | `OP_SET_TRANSFORM` | `[a, b, c, d, e, f]` | |
| `8` | `OP_GLOBAL_ALPHA` | `[alpha]` | |
| `9` | `OP_FILL_COLOR` | `[rgbaUint32AsFloat]` | Cor RGBA8 empacotada |
| `10` | `OP_STROKE_COLOR` | `[rgbaUint32AsFloat]` | |
| `11` | `OP_LINE_WIDTH` | `[w]` | |
| `12` | `OP_FILL_RECT` | `[x, y, w, h]` | Caminho rápido quando sem clip/gradiente ativo |
| `13` | `OP_STROKE_RECT` | `[x, y, w, h]` | |
| `14` | `OP_CLEAR_RECT` | `[x, y, w, h]` | |
| `15` | `OP_SPRITE` | `[atlasId, sx, sy, sw, sh, dx, dy, dw, dh, flipX]` | Caminho rápido em lote (`vitaGL` quads) |
| `16` | `OP_DRAW_SURFACE` | `[surfaceId, sx, sy, sw, sh, dx, dy, dw, dh]` | Blit de FBO offscreen (parallax/fonte) |
| `17` | `OP_BEGIN_PATH` | `[]` | NanoVG |
| `18` | `OP_CLOSE_PATH` | `[]` | NanoVG |
| `19` | `OP_MOVE_TO` | `[x, y]` | NanoVG |
| `20` | `OP_LINE_TO` | `[x, y]` | NanoVG |
| `21` | `OP_ARC` | `[x, y, r, a0, a1, ccw]` | NanoVG |
| `22` | `OP_ELLIPSE` | `[x, y, rx, ry, rot, a0, a1, ccw]` | Usado em `bonus.ts` e `background6.ts` |
| `23` | `OP_QUAD_TO` | `[cpx, cpy, x, y]` | Usado no meio-tubo de `bonus.ts` |
| `24` | `OP_RECT` | `[x, y, w, h]` | Subpath NanoVG |
| `25` | `OP_FILL` | `[]` | NanoVG |
| `26` | `OP_STROKE` | `[]` | NanoVG |
| `27` | `OP_CLIP` | `[]` | NanoVG scissor/stencil clip |
| `28` | `OP_LINEAR_GRAD` | `[x0, y0, x1, y1, c0Rgba, c1Rgba]` | 2 stops (cobre 100% dos gradientes do jogo; se >2 stops, emitir stops extras via `OP_GRAD_STOP` ou aproximar) |
| `29` | `OP_RADIAL_GRAD` | `[x0, y0, r0, x1, y1, r1, c0Rgba, c1Rgba]` | `hud.ts`, `background5.ts`, `background6.ts` |

*Nota sobre `setLineDash` / `lineDashOffset`:* tratado 100% em `canvasShim.ts` subdividindo segmentos/arcos em `OP_MOVE_TO`/`OP_LINE_TO` antes de `OP_STROKE` — mantém `gfx_cmd.cpp` simples.

### 2.3 Bindings Nativos Expostos ao QuickJS (`globalThis.__vita`)

- `flushGfx(buf: Float32Array, floatCount: number): void`
- `createSurface(w: number, h: number): number`
- `loadAtlasMeta(): string` (retorna JSON de `app0:assets/atlas.json` após carregar as texturas PNG)
- `pollInput(): number` (bitmask de 16 bits com as 11 `Action`s)
- `pollTouch(): Float32Array | null` (`[x, y]` lógico `320×180` ou `null`)
- `audioPlaySfx(name: string): void`
- `audioStartMusic(track: string, atSeconds: number): void` (`atSeconds < 0` = sem seek)
- `audioStopMusic(): void`
- `audioSetMuted(muted: boolean): void`
- `audioSetHum(intensity: number): void`
- `log(msg: string): void`

### 2.4 Mapeamento de Controles PS Vita (`vita/src/input_vita.cpp`)

| Bit | `Action` | Entrada PS Vita |
|---:|---|---|
| `0` | `left` | `SCE_CTRL_LEFT` ou analógico esquerdo `lx < 88` |
| `1` | `right` | `SCE_CTRL_RIGHT` ou analógico esquerdo `lx > 168` |
| `2` | `up` | `SCE_CTRL_UP` ou analógico esquerdo `ly < 88` |
| `3` | `down` | `SCE_CTRL_DOWN` ou analógico esquerdo `ly > 168` |
| `4` | `jump` | `SCE_CTRL_CROSS` |
| `5` | `boost` | `SCE_CTRL_RTRIGGER` ou `SCE_CTRL_CIRCLE` |
| `6` | `punch` | `SCE_CTRL_SQUARE` |
| `7` | `start` | `SCE_CTRL_START` |
| `8` | `confirm` | `SCE_CTRL_CROSS`, `SCE_CTRL_SQUARE` ou `SCE_CTRL_START` |
| `9` | `pause` | `SCE_CTRL_START` |
| `10` | `mute` | `SCE_CTRL_SELECT` |

---

## 3. Especificação por Subagente (Etapa 2)

### 3.1 `TS-DECOUPLE` (Família: **Hydrogen**)
- Substituir `document.createElement('canvas')` por `createOffscreenCanvas(w, h)` de `../gfx/offscreen` (ou `./offscreen`) nos 8 arquivos: `src/gfx/font.ts` e `src/gfx/background.ts` … `src/gfx/background7.ts`.
- Manter exatamente o mesmo comportamento na web; nenhuma mudança visual ou de lógica.
- Verificar com `npm run typecheck`.

### 3.2 `ASSET-BAKER` (Família: **Neon**)
- **`scripts/bake-vita-assets.mjs`**:
  1. **Sprites:** Importar `SPRITE_SPEC`, `PALETTE` e todos os arquivos de `src/gfx/art/*.ts` (mesma lista de `src/gfx/atlas.ts`). Rasterizar em `RENDER_SCALE = 2` (com halo 1 px para `HALO_SPRITES`, **sem** duplicar espelhado). Empacotar com shelf-packing em PNG(s) potência-de-2 (máx. `2048×2048`) usando encoder PNG mínimo em Node (ou `zlib.deflateSync` puro, zero deps externas) → `vita/assets/atlas_0.png` (+ `atlas_1.png` se necessário) e `vita/assets/atlas.json`.
  2. **Áudio:** Gerar WAVs para todos os 43 `SfxName` + `grav_hum.wav` (loop contínuo) e OGG/WAV para as 8 `MusicTrack` (`sertao`, `amazonia`, `bahia`, `rio`, `uber`, `sampa`, `space`, `bonus`) com duração exata de loop registrada em `vita/assets/audio.json`. Usar Playwright/Chromium headless com `OfflineAudioContext` se disponível no ambiente, com fallback documentado (script HTML standalone + CLI) caso headless browser não esteja instalado.
- **`scripts/check-vita-assets.mjs`**:
  - Valida que 100% das chaves de `SPRITE_SPEC` existem em `atlas.json` com dimensões válidas dentro dos PNGs.
  - Valida que 100% das `MusicTrack` e `SfxName` existem em `vita/assets/audio/` e em `audio.json` com duração > 0.

### 3.3 `TS-SHIMS` (Família: **Neon**)
- **`src/vita/canvasShim.ts`**:
  - Implementa a superfície `CanvasRenderingContext2D` usada pelo jogo gravando no `Float32Array` compartilhado (tamanho inicial 65.536 floats, crescimento automático se estourar).
  - Cache de parsing de cores CSS (`#rgb`, `#rrggbb`, `rgba(...)`) → `uint32` para evitar alocações por frame.
  - Suporte completo a `setLineDash`/`lineDashOffset` (subdivisão em segmentos de linha/arco para Stage 7), `createLinearGradient`/`createRadialGradient` (com `addColorStop`), `save`/`restore` (pilha de estado local + opcodes), `createOffscreenCanvas` (criando instâncias ligadas a `surfaceId > 0`).
- **`src/vita/atlasShim.ts`**:
  - Implementa `SpriteAtlas` lendo `atlas.json` e emitindo `OP_SPRITE` diretamente no `canvasShim` (com `flipX` como flag `0/1` — zero cópia espelhada em VRAM).
- **`src/vita/audioShim.ts`**:
  - Implementa `AudioApi` delegando para `globalThis.__vita.audio*`.
- **`src/vita/inputShim.ts`**:
  - Implementa `Input` (`down`, `pressed`, `released`, `endStep`, `clear`, `onGesture`, `tapPos`, `touch: false`) a partir do bitmask de `__vita.pollInput()` e `__vita.pollTouch()`.
- **`src/vita/entry.ts`**:
  - Registra `setOffscreenCanvasFactory`, instancia `canvasShim`, `atlasShim`, `audioShim`, `inputShim` e `createGame(ctx, input, { atlas, audio })`.
  - Expõe `globalThis.__vitaStep(dt)` e `globalThis.__vitaRender()` chamados pelo loop C++ a 60 Hz, e `globalThis.__vitaOnSuspend()` para pausar o jogo ao suspender o Vita.

### 3.4 `VITA-GFX` (Família: **Carbon**)
- **`vita/src/gfx_atlas.cpp`**:
  - Carrega `app0:assets/atlas_*.png` via `stb_image` em texturas OpenGL (`GL_NEAREST`, `GL_CLAMP_TO_EDGE`), gerencia FBOs offscreen (`nvgluCreateFramebuffer`) para `surfaceId > 0`.
- **`vita/src/gfx_cmd.cpp`**:
  - Inicializa `vitaGL` (`vglInitExtended`) e `NanoVG` (`nvgCreateGL2`).
  - Decodifica o buffer `const float*` emitido por frame:
    - Viewport `960×540` centralizado em `960×544` (`y = 2`, bordas pretas).
    - **Batching de sprites (`OP_SPRITE`):** acumula quads contíguos da mesma textura num VBO/array dinâmico e faz flush antes de trocar de estado ou entrar em comandos NanoVG — crucial para 60 FPS na Fase 4/5/6/7.
    - Despacha caminhos/curvas/gradientes/clips via NanoVG com a matriz de transformação sincronizada (`3×` escala lógica na tela principal; `1×` em FBOs offscreen).

### 3.5 `VITA-AUDIO-INPUT` (Família: **Neon**)
- **`vita/src/audio_vita.cpp`**:
  - Inicializa `SoLoud::Soloud` (backend `vita` / `sceAudio`), pré-carrega os 43 SFX (`SoLoud::Wav`) e faz streaming/cache das 8 trilhas (`SoLoud::WavStream` em `.ogg` com `setLooping(true)`).
  - `audioStartMusic(track, atSeconds)`: troca faixa se diferente; se `atSeconds >= 0`, faz `seek(handle, fmod(atSeconds, loopLen))` para sincronia de compassos da Fase 5.
  - `audioSetHum(intensity)`: controla o volume de um voice em loop de `grav_hum.wav` (Stage 7), parando/silenciando quando `intensity <= 0.001f`.
  - `audioSetMuted(muted)`: `setGlobalVolume(muted ? 0.0f : 1.0f)`.
- **`vita/src/input_vita.cpp`**:
  - Inicializa `sceCtrlSetSamplingMode(SCE_CTRL_MODE_ANALOG)` e `sceTouchSetSamplingState(SCE_TOUCH_PORT_FRONT, SCE_TOUCH_SAMPLING_STATE_START)`.
  - Implementa `pollInput()` (bitmask §2.4) e `pollTouch()` (converte `1920×1088` → `320×180` considerando o letterbox vertical de 2 px).

### 3.6 `VITA-JS-HOST` (Família: **Carbon**)
- **`vita/src/js_host.cpp`**:
  - Cria `JSRuntime` + `JSContext` (QuickJS), registra o objeto `globalThis.__vita` com todos os bindings de §2.3 (passando o `Float32Array` por ponteiro direto via `JS_GetTypedArrayBuffer`, **zero cópia**).
  - Carrega e avalia `app0:assets/game.js`; em caso de exceção JS, captura stack trace, grava em `ux0:data/pardo-kidd/error.log` e renderiza mensagem legível na tela.
- **`vita/src/main.cpp`**:
  - `scePowerSetArmClockFrequency(444)`, `scePowerSetBusClockFrequency(222)`, `scePowerSetGpuClockFrequency(222)`.
  - Loop principal a 60 Hz com acumulador fixo (`STEP = 1.0 / 60.0`, `MAX_STEPS = 3`), chamando `__vitaStep(STEP)` e `__vitaRender()`, depois `vglSwapBuffers(GL_TRUE)`.
  - Tratamento de `SCE_APP_EVENT_SUSPEND` / power callback chamando `__vitaOnSuspend()` e silenciando áudio.
- **`vita/CMakeLists.txt`**:
  - Compila QuickJS, NanoVG, SoLoud e `vita/src/*.cpp`, linka `vitaGL`, `SceCtrl_stub`, `SceTouch_stub`, `SceAudio_stub`, `ScePower_stub`, `SceDisplay_stub`, `SceGxm_stub`, `SceSysmodule_stub`, `m`, `z`.
  - Gera `pardo-kidd.vpk` via `vita_create_self` + `vita_create_vpk` empacotando `vita/assets/` e `vita/sce_sys/`.

### 3.7 `VITA-PACKAGING-DOCS` (Família: **Hydrogen**)
- **`scripts/make-vita-livearea.mjs`**: gera `vita/sce_sys/icon0.png` (`128×128`), `vita/sce_sys/livearea/contents/bg.png` (`840×500`) e `startup.png` (`280×158`) a partir dos sprites do Pardo Kidd.
- **`vita/sce_sys/livearea/contents/template.xml`**: template LiveArea `a1` padrão com `Title ID: PKQW00001`.
- **`vita/README.md`**: instruções de build (VitaSDK local ou Docker `vitasdk/vitasdk`), instalação do `.vpk` via VitaShell, testes no Vita3K e tabela de controles.

---

## 4. Posse Exclusiva de Arquivos (Etapa 2)

Nenhum arquivo é editado por dois subagentes em paralelo:

| Subagente | Família | Arquivos Exclusivos |
|---|---|---|
| **ORQUESTRADOR** | **Carbon** | `src/vita/protocol.ts`, `vita/src/gfx_protocol.h`, `vita/src/*.h`, `src/gfx/offscreen.ts`, `src/game/game.ts`, `package.json`, QA final |
| **TS-DECOUPLE** | **Hydrogen** | `src/gfx/font.ts`, `src/gfx/background.ts`, `src/gfx/background2.ts` … `src/gfx/background7.ts` |
| **ASSET-BAKER** | **Neon** | `scripts/bake-vita-assets.mjs`, `scripts/check-vita-assets.mjs` |
| **TS-SHIMS** | **Neon** | `src/vita/entry.ts`, `src/vita/canvasShim.ts`, `src/vita/atlasShim.ts`, `src/vita/audioShim.ts`, `src/vita/inputShim.ts` |
| **VITA-GFX** | **Carbon** | `vita/src/gfx_cmd.cpp`, `vita/src/gfx_atlas.cpp` |
| **VITA-AUDIO-INPUT** | **Neon** | `vita/src/audio_vita.cpp`, `vita/src/input_vita.cpp` |
| **VITA-JS-HOST** | **Carbon** | `vita/src/main.cpp`, `vita/src/js_host.cpp`, `vita/CMakeLists.txt` |
| **VITA-PACKAGING-DOCS** | **Hydrogen** | `scripts/make-vita-livearea.mjs`, `vita/sce_sys/livearea/contents/template.xml`, `vita/README.md` |

---

## 5. Checklist de Verificação Final (Etapa 3 e 4)

- [x] **Regressão web zero:** `npm run typecheck`, `npm run build`, `npm run check:art`, `node scripts/check-level.mjs` … `check-level7.mjs`, `node scripts/check-bonus.mjs` — todos aprovados sem erros.
- [x] **Assets Vita íntegros:** `npm run bake:vita && npm run check:vita` — 260/260 sprites em 1 página (`atlas_0.png`, `1024×2048`, 159,5 KB), 8/8 trilhas (20,56 MB), **51/51 SFX** (1,99 MB; lista exaustiva de `SfxName` em `src/core/types.ts`) + `hum_loop.wav` (4,00 s, 344,6 KB), todos em WAV PCM 16-bit mono 44100 Hz; LiveArea RGB 24-bit sem alpha (`icon0.png` 128×128, `bg.png` 840×500, `startup.png` 280×158) validada.
- [x] **Bundle Vita limpo:** `npm run build:vita` gera `vita/assets/game.js` (`634,8 KB`) com `0` referências sem guarda `typeof` a `document`/`window`/`AudioContext`, e com `src/gfx/art/*` e `src/audio/audio.ts` excluídos por tree-shaking/alias.
- [x] **Build nativo:** `npm run vpk:docker` (`vitasdk/vitasdk`, `--platform linux/amd64`, GCC 15.2.0) compilou `quickjs-ng`, `nanovg`, `soloud` (`vita_homebrew`) e `vita/src/*.cpp` sem erros nem warnings, gerando `vita/build/pardo-kidd.vpk` (15 MB, 70 arquivos empacotados: `eboot.bin`, `sce_sys/*`, `assets/game.js`, atlas e 60 WAVs).
  - *Extensões contratuais adotadas na Etapa 1–3:* `OP_COMPOSITE = 30` (`SOURCE_OVER`, `SOURCE_ATOP`, `DESTINATION_OUT`, `LIGHTER`, `COPY`), binding nativo `putPixels(surfaceId, x, y, w, h, rgba)`, superfície `0` em espaço `640×360` escalada `1,5×` para o viewport `960×540` (`y = 2`), empacotamento RGBA por bit-cast via `Uint32Array`, e áudio pré-assado em WAV PCM 16-bit mono 44100 Hz (substituindo OGG).
- [ ] **Smoke test & Profiling (Vita3K / PS Vita — Etapa 4):**
  - Título → Fase 1 → Fase 5 (sincronia de música + 5★) → Fase 7 (jetpack 8 direções + `grav_hum` + anéis tracejados) → Fase Bônus (curvas `quadraticCurveTo` + elipses).
  - Frame time < 14 ms a 444 MHz; suspender/retomar pausa corretamente; `Select` muta/desmuta sem crash.
