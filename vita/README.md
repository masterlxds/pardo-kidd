# Pardo Kidd in Quixadá World — Port PS Vita

Port nativo para **PlayStation Vita** (`Title ID: PKQW00001`) usando **VitaSDK**, **QuickJS**, **vitaGL + NanoVG** e **SoLoud**. O jogo roda na resolução lógica original (`320×180` a 60 FPS fixos), escalado em **3×** (`960×540`, centralizado verticalmente em `y = 2` na tela de `960×544`).

## Requisitos

- **Node.js 22.15+** e dependências npm instaladas (`npm install` na raiz do repositório).
- **Dependências nativas C/C++** (`quickjs`, `nanovg`, `soloud`, `stb`) baixadas em `vita/third_party/`:
  ```bash
  npm run deps:vita
  ```
- **Toolchain do PS Vita** (escolha uma opção):
  - **Docker** (recomendado em macOS/Linux/Apple Silicon): imagem `vitasdk/vitasdk` executada com `--platform linux/amd64` via `npm run vpk:docker`.
  - **VitaSDK local**: variável de ambiente `VITASDK` configurada e `cmake` / `make` disponíveis no `PATH`.

## Pipeline de Build Completa

Execute os comandos a partir da raiz do repositório:

```bash
npm run bake:vita && npm run build:vita && npm run livearea:vita && npm run check:vita && npm run vpk:docker
```

O que cada etapa faz:

1. `npm run bake:vita` (`scripts/bake-vita-assets.mjs`): pré-assa os sprites (`atlas_*.png` + `atlas.json`) e o áudio (`.wav`/`.ogg` + `audio.json`) em `vita/assets/`.
2. `npm run build:vita` (`vite build --config vite.vita.config.ts`): gera o bundle ES2020 único em `vita/assets/game.js`.
3. `npm run livearea:vita` (`scripts/make-vita-livearea.mjs`): gera os 3 PNGs da LiveArea em RGB 24-bit sem canal alpha (`colorType = 2`, exigido pelo firmware do PS Vita):
   - `vita/sce_sys/icon0.png` (`128×128`)
   - `vita/sce_sys/livearea/contents/bg.png` (`840×500`)
   - `vita/sce_sys/livearea/contents/startup.png` (`280×158`)
4. `npm run check:vita` (`scripts/check-vita-assets.mjs`): valida a integridade dos sprites e áudios pré-assados em `vita/assets/`.
5. `npm run vpk:docker` (`vita/docker-build.sh`): compila o binário ARMv7 (`eboot.bin`) e empacota o instalador final em **`vita/build/pardo-kidd.vpk`**.

Caso use o **VitaSDK local** no lugar do Docker:

```bash
cmake -S vita -B vita/build
cmake --build vita/build -j
```

## Requisito Obrigatório no PS Vita Real (`libshacccg.suprx`)

O backend gráfico utiliza **`vitaGL`**, que depende da biblioteca de sistema **`ur0:data/libshacccg.suprx`** (`SceShaccCg`) para compilar shaders em tempo de execução no PS Vita real.

- Antes de abrir o jogo no console, confirme que o arquivo **`ur0:data/libshacccg.suprx`** existe (abra o VitaShell e verifique `ur0:data/`).
- Se não existir, instale-o extraindo o runtime do PSM (ex.: utilizando o homebrew **ShaRKBR33D** / **SharkF00D**) antes de iniciar o *Pardo Kidd*. Sem esse arquivo, o `vitaGL` não consegue inicializar os shaders e o aplicativo fecha ao abrir.

## Instalação no PS Vita via VitaShell

1. Copie `vita/build/pardo-kidd.vpk` para o cartão de memória do console (por exemplo, `ux0:vpk/pardo-kidd.vpk`) usando o **VitaShell** via USB (`SELECT`) ou FTP.
2. No VitaShell, navegue até `ux0:vpk/pardo-kidd.vpk` e pressione **`×`** duas vezes para confirmar a instalação.
3. Volte para a **LiveArea**, toque na bolha **Pardo Kidd** e pressione **INICIAR**.

## Testes no Emulador Vita3K

1. Baixe e abra o **Vita3K** com o firmware oficial do PS Vita e o módulo de compilação de shaders (`libshacccg` / runtime PSM) devidamente instalados.
2. Acesse **File → Install .vpk** e selecione `vita/build/pardo-kidd.vpk`.
3. Clique duas vezes no ícone do **Pardo Kidd** na lista de aplicativos do Vita3K para iniciar.
4. Caso use teclado no Vita3K, confira o mapeamento configurado em *Controls* correspondente aos botões do Vita listados abaixo.

## Controles no PS Vita

| Bit | Ação (`Action`) | Entrada no PS Vita | Função no jogo |
|---:|---|---|---|
| `0` | `left` | **D-Pad ◀** (`SCE_CTRL_LEFT`) ou analógico esquerdo (`lx < 88`) | Mover / nadar / voar à esquerda |
| `1` | `right` | **D-Pad ▶** (`SCE_CTRL_RIGHT`) ou analógico esquerdo (`lx > 168`) | Mover / nadar / voar à direita |
| `2` | `up` | **D-Pad ▲** (`SCE_CTRL_UP`) ou analógico esquerdo (`ly < 88`) | Olhar / subir / voar acima (Fase 7) / pular no Túnel (Bônus) |
| `3` | `down` | **D-Pad ▼** (`SCE_CTRL_DOWN`) ou analógico esquerdo (`ly > 168`) | Abaixar / descer / voar abaixo (Fase 7) |
| `4` | `jump` | **`×`** (`SCE_CTRL_CROSS`) | Pular / dar braçada (Fase 3) |
| `5` | `boost` | **`R`** (`SCE_CTRL_RTRIGGER`) ou **`○`** (`SCE_CTRL_CIRCLE`) | Impulso de Escape do jetpack (Fase 7) |
| `6` | `punch` | **`□`** (`SCE_CTRL_SQUARE`) | Soco da Caatinga / Soco Espacial |
| `7` | `start` | **`START`** (`SCE_CTRL_START`) | Iniciar / jogar novamente |
| `8` | `confirm` | **`×`**, **`□`** ou **`START`** | Confirmar menus e diálogos |
| `9` | `pause` | **`START`** (`SCE_CTRL_START`) | Pausar / retomar partida |
| `10` | `mute` | **`SELECT`** (`SCE_CTRL_SELECT`) | Ligar / desligar som e música |

- **Tela sensível ao toque (`sceTouch` frontal):** toques na tela de `1920×1088` são convertidos para a área lógica `320×180` (descontando o letterbox de 2 px no topo e na base), permitindo selecionar opções na tela de título e alternar o som no ícone da HUD.

## Diagnóstico e Logs de Erro

Se ocorrer alguma exceção JavaScript em tempo de execução no QuickJS, o host nativo grava a mensagem completa e o *stack trace* em:

```text
ux0:data/pardo-kidd/error.log
```

Também é exibida uma tela de diagnóstico com a fonte bitmap embutida caso o erro seja fatal. Para inspecionar o log no PS Vita, abra o arquivo acima pelo VitaShell (ou na pasta correspondente `ux0/data/pardo-kidd/error.log` do perfil do Vita3K).
