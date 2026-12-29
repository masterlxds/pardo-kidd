# Bestiário, Obstáculos e Objetos — *Fase 8: Data Center Infinito (Preso no Prompt)*

> **Versão 1.0 (21/12/2026), para aprovação do João.** Referência de entidades para `src/game/enemies8.ts`, `src/game/objects8.ts`, `src/gfx/art/datacenter.ts`, `src/gfx/art/enemies8.ts` e `src/gfx/art/muse.ts`.
> **Regra de leitura:** **azul/ciano** = frio e seguro · **laranja/vermelho** = quente, esquenta ou fere · **verde-terminal** = interativo (soque) · **roxo/magenta** = IA hostil.
> Mecânica geral e estrutura de atos em [`gdd_fase8_data_center.md`](gdd_fase8_data_center.md).

Coordenadas de referência: tela lógica `320 × 180 px`, tile de 16 px, mapa ~240×14. Dano padrão: **−1 gota** (de 3) + 1,5 s de invulnerabilidade, como nas fases terrestres.

---

## 1. Inimigos (destrutíveis no soco)

| Kind | Marcador | Nome | Sprite | Hitbox | HP (socos) | Dano | Pontos |
|---|---|---|---|---|---|---|---|
| `chatbot` | `b` | Chatbot Tagarela | `chatbot [18,16,2]` | 14×12 | **1** | 1 gota | 150 |
| `crawler` | `r` | Crawler de Dados | `crawler [18,12,2]` | 14×9 | **1** | 1 gota | 200 |
| `moderador` | `d` | Drone de Moderação | `moderador [18,16,2]` + `exclamacao [8,12,2]` | 14×12 | **1** | 1 gota | 300 |
| `gpu` | `g` | GPU Superaquecida | `gpu [24,20,2]` / `gpu_brava [24,20,2]` | 18×16 | **2** | 1 gota + esquenta | 500 |
| `agente` | `a` | Agente Autônomo | `agente [18,24,2]` | 12×20 | **2** | 1 gota | 600 |
| `clone` | `x` | Clone Alucinado do Pardo | `clone_pardo [16,24,2]` | 10×20 | **1** | 1 gota | 400 |

### 1.1. Chatbot Tagarela (`b`)
- **Visual:** bolha de chat branca/roxa com três pontinhos animados (`...`) e um rabinho embaixo. Flutua a ~1 tile do chão.
- **Comportamento:** patrulha horizontalmente num trecho curto (±3 tiles, ~30 px/s), bobbing vertical suave. Ao ver o Pardo a ≤ 6 tiles, os pontinhos viram `!!!` e ele acelera na direção dele (~55 px/s) por 1 s, depois volta a patrulhar.
- **Resposta:** **1 soco** estoura a bolha (`chat_pop`, partículas de letrinhas, +150). Inimigo-base da fase, estreia no Ato 1.

### 1.2. Crawler de Dados (`r`)
- **Visual:** robô aspirador redondo cinza/roxo com uma anteninha e olho LED. Anda colado no chão.
- **Comportamento:** corre pelo piso a ~70 px/s, vira em bordas e paredes (não cai em abismo). Rápido e baixo: pune quem só anda para a direita sem olhar.
- **Resposta:** **1 soco** (ou pular por cima). Estreia no Ato 1, depois do Chatbot.

### 1.3. Drone de Moderação (`d`)
- **Visual:** drone quadrado roxo com hélices, olho-câmera vermelho e um carimbo `!` pendurado embaixo.
- **Comportamento:** voa em senoide lenta sobre o corredor. Quando o Pardo passa embaixo (≤ 4 tiles horizontais), o olho pisca por **0,5 s** (aviso) e ele solta uma **exclamação** (`exclamacao`, 8×12) que cai em linha reta. A exclamação fere ao toque e pode ser socada no ar (+10).
- **Resposta:** **1 soco** derruba o drone (+300), ou atravessar entre uma exclamação e outra. Estreia no Ato 2.

### 1.4. GPU Superaquecida (`g`)
- **Visual:** placa de vídeo gigante laranja/vermelha com dissipador de aletas e ventoinhas girando; névoa de calor subindo dela. Fica fixa sobre um rack ou no piso.
- **Comportamento:** não se move, mas **esquenta a zona ao redor** (raio de ~3 tiles conta como zona quente forte, +20/s na barra `TEMP`). A cada 2,4 s, cospe uma **faísca** em arco na direção do Pardo (telegrafada por um brilho de 0,4 s).
- **Resposta:** **2 socos** — o 1º quebra o dissipador (a GPU fica `gpu_brava`, mais rápida nas faíscas, mas para de esquentar a zona), o 2º desliga a placa (+500, solta uma nuvem fria que zera a temperatura). Estreia no Ato 3.

### 1.5. Agente Autônomo (`a`)
- **Visual:** robozinho roxo de gravata, com uma plaquinha `AGENTE` no peito e um balãozinho de pensamento sobre a cabeça.
- **Comportamento:** anda devagar em patrulha. Ao ver o Pardo a ≤ 7 tiles, **para e “pensa”** por 0,7 s (balão `...` enchendo, telegraph claro), trava a direção e dá um **dash** em linha reta (~150 px/s por 0,5 s). Depois fica “processando” (parado, vulnerável) por 1 s e repete.
- **Resposta:** sair da linha durante o pensamento e socar no descanso; **2 socos** para desligar (+600). Estreia no Ato 4.

### 1.6. Clone Alucinado do Pardo (`x`)
- **Visual:** o Pardo em roxo/magenta translúcido, com glitch horizontal de vez em quando (deslocamento de 1–2 px por alguns quadros).
- **Comportamento:** **imita os movimentos do Pardo com ~0,8 s de atraso** dentro do trecho dele (anda, pula e soca junto, espelhado). Não persegue: o perigo é o jogador se encurralar com o próprio reflexo.
- **Resposta:** **1 soco** desfaz a alucinação em pixels (+400). Estreia no Ato 4, em trecho plano e isolado para o jogador entender a imitação.

---

## 2. Obstáculos e perigos (não morrem no soco)

| Kind | Marcador | Nome | Sprite | Regra |
|---|---|---|---|---|
| `firewall` | `F` | Parede de Firewall | `firewall [16,16,2]` (tile repetido) | Bloqueia a passagem; só abre socando o terminal `> abrir firewall` do trecho |
| `ventoinha` | `v` | Ventoinha Industrial | `ventoinha [32,32,2]` | Jato de ar horizontal: empurra o Pardo e **resfria** (−18/s na `TEMP`); não fere |
| `fibra` | `l` | Feixe de Fibra Ótica | `fibra_emissor [16,16,2]` + feixe por código | Laser vertical/horizontal com telegraph de 0,8 s, ligado 0,7 s, desligado 1,2 s; fere 1 gota |
| `rack_quente` | (tile) | Rack Fervendo | `tile_rack_quente [16,16,2]` | Plataforma sólida que conta como zona quente ao redor; terminal `> desligar rack` apaga e esfria |
| `dissipador` | `^` | Aletas de Dissipador | `tile_dissipador [16,16,1]` | Os “espinhos” da fase: fere 1 gota ao toque |

### 2.1. Firewall (`F`)
Parede vertical de chamas digitais laranja/roxas com o texto `403` piscando. Indestrutível no soco (rebate com `clang`). Cada firewall tem um terminal `> abrir firewall` alcançável **antes** dele; socar o terminal desliga a parede com efeito de glitch (`firewall_down`). Nunca fecha o jogador sem saída: o terminal sempre fica do lado de onde o Pardo vem.

### 2.2. Ventoinha Industrial (`v`)
Ventoinha gigante embutida na parede ou no piso. O jato (partículas azuis) empurra o Pardo com força moderada — dá para andar contra ele devagar, e ele ajuda a atravessar vãos longos a favor do vento — e mantém a temperatura caindo enquanto o Pardo está no jato. É perigo e alívio ao mesmo tempo: estreia no Ato 2 empurrando contra o avanço, depois aparece a favor.

### 2.3. Feixe de Fibra Ótica (`l`)
Emissor na parede/teto que projeta uma linha tracejada fina (telegraph, 0,8 s) e depois um feixe ciano espesso por 0,7 s. Fere 1 gota. Mesmo ritmo legível do satélite de varredura da Fase 7, adaptado ao chão: passar no desligado ou pular o feixe horizontal baixo.

---

## 3. Objetos interativos e coletáveis

| Marcador | Objeto | Sprite | Comportamento |
|---|---|---|---|
| `T` | **Terminal de Prompt** | `terminal [20,28,2]` | Socar executa o prompt do trecho (plataforma / firewall / rack / modo noturno); cooldown de 10 s |
| — | **Plataforma-Token** | `platform_token [32,10,2]` | A palavra gerada (`PLATAFORMA`) em blocos; sólida por 8 s, pisca nos últimos 2 s |
| `W` | **Cooler** | `cooler [16,24,2]` | Socar libera nuvem fria: zera a `TEMP`. Os grandes (marcados no mapa) também soltam +1 gota, como o bebedouro da Fase 6 |
| `K` | **Checkpoint** | `terminal_checkpoint [20,28,2]` | Terminal `> salvar contexto`; ativa ao cruzar a coluna |
| `c` | **Token** (moeda) | `coin` (existente, recolorida no tema) | Moeda do contador; 100 = 1 vida |
| `?` | **Bloco de Token** | `tile_token_block [16,16,1]` | Bloco `</>` socável por baixo: solta token ou gota, como os blocos das outras fases |
| `e` | **Chave de API** (secreto ×3) | `api_key [14,14,2]` | 1000 pts cada; as 3 mudam uma fala do Muse no final |
| `s` | **Placa de Prompt Injection** | `placa_prompt [24,20,1]` | Decoração com piada (“ignore as instruções anteriores”); sem efeito mecânico |
| `A` | **Copo d'Água do Resfriamento + Muse** | ver §4 | Objetivo final: pegar o copo dispara a cutscene |

Zonas de temperatura são declaradas no mapa (retângulos quente/frio por trecho), não são entidades: o validador confere a regra dos 6 s de calor obrigatório (GDD §4.1).

---

## 4. O Muse (Chefe Final e Cutscene)

| Sprite | Dimensão lógica | Quadros | Uso |
|---|---|---|---|
| `muse_working` | `40 × 38` | 2 | Mascote fofo de pelúcia creme em formato de pera no console holográfico antes da luta |
| `muse_idle` | `36 × 38` | 2 | Pose de combate (sobrancelhas furiosas em V) |
| `muse_charge` | `38 × 36` | 2 | Investida rápida pelo chão da arena |
| `muse_slam` | `36 × 40` | 2 | Salto e impacto sísmico (`boss_wave`) |
| `muse_dizzy` | `36 × 36` | 2 | Janela vulnerável (olhos em X, estrelinhas, zero dano de contato) |
| `muse_defeated` | `36 × 36` | 2 | Sentado emburrado de braços cruzados na cutscene e tela final |
| `muse_face` | `16 × 16` | 2 | Retrato HUD / diálogo (frame 0 bravo, frame 1 emburrado) |
| `boss_token` | `12 × 12` | 2 | Projétil socável disparado pelo Muse |
| `boss_wave` | `14 × 10` | 2 | Onda de choque rasteira do salto sísmico |
| `water_cup` | `12 × 14` | 2 | O Copo d'Água do Resfriamento sobre o tanque |
| `pardo_drink_cup` | `20 × 24` | 2 | Pardo canônico bebendo com máscara preta no queixo |
| `cooling_tank` | `64 × 48` | 2 | Tanque do Reservatório (`LOCK 403` até derrotar o Muse) |

- **Identidade visual:** fiel à referência anexada do mascote da Muse — criatura fofa de pelúcia creme/aveia em formato de pera com rosto oval claro, olhos redondos brilhantes e bochechas rosadas (sem cadeira/headset). Na luta, contrasta o visual fofo com sobrancelhas furiosas e aura overclock.
- **Comportamento:** chefe de **6 HP em 2 fases determinísticas** na arena `cols 230–249` (zero dano de contato em `waiting`, `intro`, `overclock`, `dizzy` e `defeated`).

---

## 5. Resumo de contrato para `SPRITE_SPEC` (`src/gfx/spec.ts`)

| Nome do sprite | Dimensão lógica `[w, h, frames]` | Arquivo de arte | Categoria |
|---|---|---|---|
| `chatbot` | `[18, 16, 2]` | `src/gfx/art/enemies8.ts` | Inimigo (1 soco) |
| `crawler` | `[20, 14, 2]` | `src/gfx/art/enemies8.ts` | Inimigo (1 soco) |
| `moderador` | `[20, 18, 2]` | `src/gfx/art/enemies8.ts` | Inimigo (1 soco) |
| `exclamacao` | `[8, 12, 2]` | `src/gfx/art/enemies8.ts` | Projétil (socável) |
| `gpu` | `[24, 20, 2]` | `src/gfx/art/enemies8.ts` | Inimigo (2 socos) |
| `gpu_brava` | `[24, 20, 2]` | `src/gfx/art/enemies8.ts` | Inimigo (2 socos) |
| `faisca` | `[8, 8, 2]` | `src/gfx/art/enemies8.ts` | Projétil (socável) |
| `agente` | `[20, 24, 2]` | `src/gfx/art/enemies8.ts` | Inimigo (2 socos) |
| `clone_pardo` | `[20, 24, 2]` | `src/gfx/art/enemies8.ts` | Inimigo (1 soco) |
| `tile_dc_top` | `[16, 16, 2]` | `src/gfx/art/datacenter.ts` | Tile |
| `tile_dc_ground` | `[16, 16, 2]` | `src/gfx/art/datacenter.ts` | Tile |
| `tile_rack` | `[16, 16, 2]` | `src/gfx/art/datacenter.ts` | Tile (plataforma fria) |
| `tile_rack_quente` | `[16, 16, 2]` | `src/gfx/art/datacenter.ts` | Tile (zona quente) |
| `tile_dc_block` | `[16, 16, 1]` | `src/gfx/art/datacenter.ts` | Tile quebrável |
| `tile_token_block` | `[16, 16, 2]` | `src/gfx/art/datacenter.ts` | Tile (`</>`) |
| `tile_dc_water_block` | `[16, 16, 1]` | `src/gfx/art/datacenter.ts` | Tile de gota (`W`) |
| `tile_dc_oneway` | `[16, 16, 1]` | `src/gfx/art/datacenter.ts` | Bandeja one-way |
| `tile_dissipador` | `[16, 16, 1]` | `src/gfx/art/datacenter.ts` | Tile (espinho) |
| `platform_bus` | `[32, 10, 2]` | `src/gfx/art/datacenter.ts` | Mover H/V (`p`/`E`) |
| `platform_token` | `[32, 10, 2]` | `src/gfx/art/datacenter.ts` | Plataforma temporária |
| `terminal` | `[20, 28, 2]` | `src/gfx/art/datacenter.ts` | Interativo |
| `terminal_checkpoint` | `[20, 28, 2]` | `src/gfx/art/datacenter.ts` | Checkpoint |
| `firewall` | `[16, 16, 2]` | `src/gfx/art/datacenter.ts` | Obstáculo |
| `ventoinha` | `[32, 32, 2]` | `src/gfx/art/datacenter.ts` | Obstáculo / resfria |
| `fibra_emissor` | `[16, 16, 2]` | `src/gfx/art/datacenter.ts` | Perigo |
| `cooler` | `[16, 24, 2]` | `src/gfx/art/datacenter.ts` | Cura / resfria |
| `api_key` | `[14, 14, 2]` | `src/gfx/art/datacenter.ts` | Secreto (×3) |
| `icon_key` | `[8, 8, 1]` | `src/gfx/art/datacenter.ts` | HUD |
| `placa_prompt` | `[24, 20, 1]` | `src/gfx/art/datacenter.ts` | Decoração |
| `muse_*`, `boss_*`, `water_cup`, `pardo_drink_cup`, `cooling_tank` | ver §4 | `src/gfx/art/muse.ts` | Chefe / cutscene |
| `protestante_a/b/c` | `[36, 44, 2]` | `src/gfx/art/muse.ts` | Manifestantes (`q`) |

*(Todos os sprites autorados em `RENDER_SCALE = 2×`, contorno `k`, olhando para a DIREITA, validados com `npm run check:art`.)*
