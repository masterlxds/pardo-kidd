# HANDOFF-VITA.md — Briefing de Continuidade do Port PS Vita

Este documento resume o estado exato da execução do port PS Vita homebrew de **"Pardo Kidd in Quixadá World"** (`PLAN-VITA.md`, Opção A: QuickJS + command buffer `vitaGL`/`NanoVG` + SoLoud + assets pré-assados) para que outro modelo/agente possa continuar exatamente de onde paramos, sem refazer a Etapa 1.

---

## 1. Objetivo e Regras Inegociáveis

- Executar `PLAN-VITA.md` (Etapas 1 → 3) respeitando `AGENTS.md`:
  - Todo texto, comentário de código e documentação deve estar em **português (pt-BR)**.
  - **Nunca** quebrar o build web nem qualquer validador existente (`npm run typecheck`, `npm run build`, `npm run check:art`, `scripts/check-level.mjs` … `check-level7.mjs`, `scripts/check-bonus.mjs`).
  - **Não** modificar lógica de gameplay em `src/game/` (a única alteração permitida já foi feita na Etapa 1: injeção de dependência de `atlas`/`audio` e guarda `typeof document !== 'undefined'` em `src/game/game.ts`).

---

## 2. Etapa 1 — CONCLUÍDA E VERIFICADA (Não Refazer)

O portão da Etapa 1 passou (`npm run typecheck` e `npm run build` com 0 erros).

### Ambiente verificado
- **Node.js:** `v26.13.1` (suporta importar `.ts` direto nos scripts `.mjs`).
- **Playwright:** `playwright-core` instalado em `devDependencies` (`package.json` / `package-lock.json`). Testado com `chromium.launch({ headless: true })` → **OK** (`Chromium 159.0.8154.6` usando cache local `~/Library/Caches/ms-playwright/`).
- **VitaSDK nativo:** **não** instalado no host (`vitasdk`, `arm-vita-eabi-gcc` e `$VITASDK` ausentes).
- **Docker:** `29.9.3` rodando em Apple Silicon (`arm64`). A imagem **`vitasdk/vitasdk:latest`** já foi baixada localmente (arquitetura `linux/amd64` — sempre usar `--platform linux/amd64`).
- **Dependências nativas (`vita/third_party/`):** baixadas por `sh vita/fetch-deps.sh` com SHAs registrados em `vita/third_party/VERSIONS.txt`:
  - `quickjs` (`quickjs-ng/quickjs`, tag `v0.10.1`, commit `3c9afc99`)
  - `nanovg` (`memononen/nanovg`, commit `ce3bf745`)
  - `soloud` (`jarikomppa/soloud`, commit `e82fd32c`, inclui backend `vita_homebrew`)
  - `stb` (`nothings/stb`, commit `6b5799ba`)

### Arquivos criados/editados na Etapa 1
- `src/gfx/offscreen.ts` — `OffscreenCanvasFactory`, `setOffscreenCanvasFactory`, `createOffscreenCanvas`.
- `src/game/game.ts` — `GameOptions` aceita `atlas?: SpriteAtlas` e `audio?: AudioApi`; construtor usa `opts.atlas ?? createAtlas()` e `opts.audio ?? createAudio()`; `toggleMute()` protege `document.getElementById('btn-mute')` com `if (typeof document !== 'undefined')`.
- `src/vita/protocol.ts` — contrato binário TS completo (30 opcodes, `OP_PAYLOAD`, `COMPOSITE`, constantes de tela, `packRGBA`, `ACTION_BIT`, `MUSIC_TRACKS` [8], `SFX_NAMES` [51] com checagem exaustiva em compile-time, convenção de caminhos WAV, `AtlasMeta`, `AudioMeta`, `VitaNative`, `vitaNative()` sem `declare global`, constantes dos nomes globais `__vitaStep`/`__vitaRender`/`__vitaOnSuspend`/`__vitaOnResume`).
- `src/vita/stubs/atlasStub.ts` e `src/vita/stubs/audioStub.ts` — stubs para tree-shaking via alias no bundle Vita.
- `vite.vita.config.ts` — build IIFE ES2020 de `src/vita/entry.ts` → `vita/assets/game.js` (`minify: false`, `import.meta.env.DEV: false`, aliases de `gfx/atlas` e `audio/audio` para os stubs).
- `vita/src/gfx_protocol.h` — espelho exato C/C++ de `src/vita/protocol.ts`.
- Headers contratuais C++ em `vita/src/`:
  - `vita_paths.h` (`VITA_TITLE_ID = "PKQW00001"`, `VITA_ASSET_DIR = "app0:assets/"`, `VITA_DATA_DIR`, `VITA_ERROR_LOG`)
  - `gfx.h`
  - `gfx_atlas.h`
  - `audio_vita.h`
  - `input_vita.h`
  - `js_host.h`
- `vita/CMakeLists.txt` — esqueleto inicial (será completado por `VITA-JS-HOST`).
- `vita/fetch-deps.sh` — script idempotente de clone das 4 dependências nativas.
- `package.json` — scripts `bake:vita`, `check:vita`, `build:vita`, `livearea:vita`, `deps:vita`, `vpk:docker`.
- `.gitignore` — acrescentadas entradas `vita/third_party/`, `vita/build/`, `vita/assets/`, `*.vpk`.

---

## 3. Decisões de Contrato Já Tomadas (NÃO Refazer)

Durante a auditoria do código-fonte real, o protocolo de `PLAN-VITA.md` §2 recebeu extensões já refletidas em `src/vita/protocol.ts` e `vita/src/gfx_protocol.h`:

1. **Espaço da superfície 0 (`MAIN_SURFACE_ID = 0`):** `game.ts:1149` aplica `ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0)` (`RENDER_SCALE = 2`). Portanto, a superfície 0 vista pelo JS tem dimensões **`640×360`** (`SCREEN_CANVAS_W × SCREEN_CANVAS_H`), e o renderizador nativo escala em **`1.5×`** para o viewport **`960×540`** em `y = 2` (totalizando a escala inteira `3×` do mundo lógico `320×180`). Superfícies `> 0` (FBOs) operam em `1×`.
2. **Opcode extra `OP.COMPOSITE = 30`:** suporta `SOURCE_OVER (0)`, `SOURCE_ATOP (1)` (usado em `background6.ts:582`), `DESTINATION_OUT (2)`, `LIGHTER (3)` e `COPY (4)`.
3. **Binding extra `putPixels(surfaceId, x, y, w, h, rgba)`:** atende os 10 usos de `putImageData`/`createImageData` em `background2.ts`–`background7.ts`. Sem transform/alpha; o `canvasShim` **deve** chamar `flushGfx` antes de `putPixels`.
4. **Empacotamento de cor:** `uint32` little-endian `r | (g << 8) | (b << 16) | (a << 24)` gravado no buffer via **`Uint32Array` aliasando o mesmo `ArrayBuffer`** (bit-cast puro, nunca cast numérico para float). No C++, desempacotado via `gfx_float_to_u32()` (`memcpy`).
5. **Estado por superfície:** transform, `globalAlpha`, cores/gradientes, `lineWidth`, path, pilha `save`/`restore`, `clip` e `composite` são mantidos por `surfaceId`.
6. **Áudio em WAV PCM 16-bit mono 44100 Hz (OGG descartado):**
   - **51 SFX** (e não 43 como constava no rascunho de `PLAN-VITA.md`; a fonte da verdade é `SFX_NAMES` em `src/vita/protocol.ts` / `SfxName` em `src/core/types.ts`) → `audio/sfx_<nome>.wav`.
   - **8 trilhas** (`MUSIC_TRACKS`) → `audio/music_<faixa>.wav`, contendo **exatamente 1 laço** (o bake renderiza 2 laços e salva apenas o 2º para loop sem emenda; o nativo usa `getLength()` do `SoLoud::WavStream` como módulo do seek).
   - **Hum contínuo (Fase 7):** `audio/hum_loop.wav`.
7. **Aproximações documentadas no shim/nativo:**
   - `fillText` (4 usos estáticos em `background6.ts`): rasterizado no `canvasShim` como `OP.FILL_RECT` com fonte bitmap 5×7 embutida (respeitando `ctx.font` px e `ctx.textAlign`).
   - `OP.CLIP`: interseção pela bounding box transformada via scissor (uniões multi-retângulo como em `enemies5.ts` ficam aproximadas pela bbox, salvo se o nativo usar stencil).
   - Gradientes com `> 2` stops: em `fillRect` com gradiente linear, subdividir em faixas de 2 stops no shim; nos demais casos aproximar com 1º e último stop.
   - `setLineDash` / `lineDashOffset`: subdividido 100% no `canvasShim` antes de emitir `OP_MOVE_TO`/`OP_LINE_TO` + `OP_STROKE`.
8. **Tree-shaking:** garantido pelos aliases em `vite.vita.config.ts` apontando `gfx/atlas` e `audio/audio` para `src/vita/stubs/*Stub.ts`.

---

## 4. Etapa 2 e Etapa 3 — CONCLUÍDAS E VERIFICADAS

Todos os 7 papéis da Etapa 2 e toda a integração/build da Etapa 3 foram concluídos e validados:

| Papel | Família / Modelo | Arquivos Exclusivos | Estado Atual |
|---|---|---|---|
| **TS-DECOUPLE** | Hydrogen (`flash`) | `src/gfx/font.ts`, `src/gfx/background.ts` … `background7.ts` | **Concluído e verificado** (0 referências a `document.` nos 8 arquivos). |
| **ASSET-BAKER** | Neon (`inherit`) | `scripts/bake-vita-assets.mjs`, `scripts/check-vita-assets.mjs` | **Concluído e verificado** (`260/260` sprites em `atlas_0.png` 1024×2048 [159,5 KB], `8/8` trilhas [20,56 MB], `51/51` SFX [1,99 MB], `hum_loop.wav` [4,00 s, 344,6 KB]). |
| **TS-SHIMS** | Neon (`inherit`) | `src/vita/entry.ts`, `canvasShim.ts`, `atlasShim.ts`, `audioShim.ts`, `inputShim.ts` | **Concluído e verificado** (`game.js` = `634,8 KB`, 0 referências sem guarda a `document`/`window`/`AudioContext`, tree-shaking validado). |
| **VITA-GFX** | Carbon (`pro`) | `vita/src/gfx_cmd.cpp`, `vita/src/gfx_atlas.cpp` | **Concluído e verificado** (batch GLSL ES2 + NanoVG GLES2 com isolamento de estado, FBOs offscreen com orientação Y corrigida, todos os 30 opcodes + fonte 5×7 de diagnóstico). |
| **VITA-AUDIO-INPUT** | Neon (`inherit`) | `vita/src/audio_vita.cpp`, `vita/src/input_vita.cpp` | **Concluído e verificado** (SoLoud `vita_homebrew` 44100 Hz / 1024 / estéreo, 51 SFX + 8 músicas com seek circular + `hum_loop.wav`, `sceCtrl` analógico/digital + `sceTouch` mapeado para `320×180`). |
| **VITA-JS-HOST** | Carbon (`pro`) | `vita/src/main.cpp`, `vita/src/js_host.cpp`, `vita/CMakeLists.txt`, `vita/docker-build.sh` | **Concluído e verificado** (QuickJS-ng 64 MB, `_newlib_heap_size_user = 128 MB`, 12 bindings zero-copy, callback de energia em thread dedicada, empacotamento VPK completo). |
| **VITA-PACKAGING-DOCS** | Hydrogen (`flash`) | `scripts/make-vita-livearea.mjs`, `vita/sce_sys/livearea/contents/template.xml`, `vita/README.md` | **Concluído e verificado** (`icon0.png` 128×128, `bg.png` 840×500, `startup.png` 280×158 em RGB 8-bit `colorType=2` sem alpha). |

### Verificações executadas na Etapa 3
- **Ajustes de integração realizados pelo orquestrador:**
  - `vite.vita.config.ts`: corrigidos os regexes de alias (`/(?:^|.*\/)gfx\/atlas$/` e `/(?:^|.*\/)audio\/audio$/`) para substituir o especificador relativo completo pelos stubs.
  - `src/gfx/offscreen.ts`: adicionada guarda `if (typeof document === 'undefined')` na fábrica padrão.
  - `scripts/check-vita-assets.mjs`: remoção de comentários JS antes da auditoria de referências globais sem guarda em `game.js`.
- **Reconciliação de contratos TS ↔ C++:** 30 opcodes e `GFX_OP_PAYLOAD` 100% idênticos, 12 bindings `__vita` + 4 globais `__vita*` presentes em `js_host.cpp`, 51 `SFX_NAMES` em `audio_vita.cpp`, 30 opcodes tratados em `gfx_cmd.cpp`, zero alterações em lógica de gameplay de `src/game/`.
- **Regressão web completa (100% verde):** `npm run typecheck`, `npm run build`, `npm run check:art`, `scripts/check-level.mjs` até `check-level7.mjs` e `scripts/check-bonus.mjs`.
- **Pipeline Vita (100% verde):** `npm run bake:vita`, `npm run build:vita`, `npm run livearea:vita`, `npm run check:vita` (`[check:vita] TUDO OK`).
- **Build nativo `.vpk` via Docker (`npm run vpk:docker`):** **0 erros, 0 warnings**, gerado **`vita/build/pardo-kidd.vpk`** (**15 MB**, 70 arquivos empacotados: `eboot.bin` [1,25 MB], `sce_sys/param.sfo`, `sce_sys/icon0.png`, `sce_sys/livearea/contents/{bg.png,startup.png,template.xml}`, `assets/game.js`, `assets/atlas.json`, `assets/atlas_0.png`, `assets/audio.json` e 60 arquivos WAV em `assets/audio/`).

---

## 5. Próxima Etapa — Etapa 4 (Smoke Test e Profiling em Hardware / Vita3K)

O `.vpk` está pronto em `vita/build/pardo-kidd.vpk` (Title ID `PKQW00001`). Para concluir a Etapa 4:

1. Instalar `vita/build/pardo-kidd.vpk` no **Vita3K** ou em um **PS Vita real** via VitaShell (garantindo que **`ur0:data/libshacccg.suprx`** esteja instalado no console para o compilador de shaders runtime do `vitaGL`).
2. Testar o fluxo completo: Título → Fase 1 → Fase 5 (autoscroller Uber + sincronia de música/compassos + 5★) → Fase 7 (jetpack 8 direções + `grav_hum` + anéis tracejados) → Fase Bônus (meio-tubo com `quadraticCurveTo` + elipses).
3. Validar suspensão/retomada (pausa automática + silenciamento de áudio) e `Select` (mute/unmute).
4. Medir frame time a 444 MHz (meta `< 14 ms`). Se algum background vetorial (`background4.ts`–`background6.ts`) exceder o orçamento, pré-assar suas camadas estáticas em PNG via `scripts/bake-vita-assets.mjs`.
5. Em caso de exceção JS em runtime, inspecionar `ux0:data/pardo-kidd/error.log`.

---

## 6. Riscos e Limitações Conhecidas

- **Runtime shader compiler no PS Vita real:** `vitaGL` exige **`ur0:data/libshacccg.suprx`** instalado no console para compilar os shaders GLSL ES2 (NanoVG + batch de quads) via `SceShaccCg`.
- **Clip por união de retângulos (`enemies5.ts`):** `OP_CLIP` em `gfx_cmd.cpp` usa interseção pela bounding box transformada via `glScissor`/`nvgScissor`, aproximando uniões multi-retângulo pela bbox.
- **Gradientes com `> 2` stops:** `canvasShim.ts` subdivide gradientes lineares multi-stop em faixas adjacentes de 2 stops em `fillRect`; nos demais caminhos/gradientes radiais, aproxima pelo 1º e último stop.
- **Regenerar `.vpk` após alterar código/assets:** rodar `npm run bake:vita && npm run build:vita && npm run livearea:vita && npm run check:vita && npm run vpk:docker` (as libs `vitaGL`, `vitashark`, `mathneon` e `SceShaccCgExt` já vêm pré-instaladas na imagem local `vitasdk/vitasdk`).
