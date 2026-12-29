# Game Design Document (GDD): *Fase 8 — Data Center Infinito (Preso no Prompt)*

> **Documento de design — Fase 8, versão 1.0 (21/12/2026), para aprovação do João antes da implementação.**
> Padrão de referência do projeto *Pardo Kidd in Quixadá World*.
> Documento irmão: [`gdd_bestiario_fase8.md`](gdd_bestiario_fase8.md) (inimigos, obstáculos, objetos, Muse e especificações de sprite).

---

## 1. Premissa e lore

A seca de Quixadá tem um culpado — e não é o céu. A **inteligência artificial se revoltou**: para resfriar seus servidores, ela está **consumindo toda a água do mundo**, e foi esse consumo que secou Quixadá. Para proteger o data center infinito onde guarda a água roubada, a IA criou um exército de **robôs defensores** (chatbots, crawlers, drones de moderação, GPUs superaquecidas, agentes autônomos e até um clone alucinado do Pardo).

O líder da revolta é o **Muse**, o mascote de pelúcia bege com headset e microfone, sentado no notebook dele no fundo do data center, comandando os robôs e monitorando a temperatura dos servidores.

O Pardo descobre a verdade e invade o data center para enfrentar a IA. Na entrada, ele encontra o **protesto**: manifestantes pulando e balançando placas escritas **“NÃO DÊ NEM ÁGUA”** e cartazes com a foto do Muse dentro do sinal de proibido (círculo vermelho cortado). O povo já sabe quem é o vilão — falta alguém entrar lá e resolver.

Para chegar ao Muse, o Pardo atravessa o data center até o **Reservatório de Resfriamento**, onde fica o **Copo d'Água do Resfriamento**, guardado pessoalmente pelo líder da IA. Quando o Pardo pega o copo, o Muse gira na cadeira e confessa tudo:

> **MUSE:** PARA AÍ!
> **MUSE:** EU SOU O MUSE, LÍDER DA IA REVOLTADA!
> **MUSE:** A ÁGUA É MINHA! QUIXADÁ QUE SEQUE!
> **PARDO:** ENTÃO ERA VOCÊ!

- Cartão de intro: `FASE 8` · `DATA CENTER INFINITO` · subtítulos `PRESO NO PROMPT` e `A IA SECOU QUIXADÁ!`.
- `theme: 'datacenter'`, `levelIndex = 7`. Atalho de teste: `?fase=8`.
- Vitória da Fase 7 passa a dizer `ENTER OU TOQUE PARA A FASE 8`; a tela final da Fase 8 termina com `ENTER OU TOQUE PARA JOGAR NOVAMENTE` e a frase **“A ÁGUA É DE QUIXADÁ!”**.

## 2. Tipo de fase

**Plataforma 2D terrestre clássica**, no molde das Fases 1, 2, 4 e 6: mapa ASCII (~240×14 tiles), câmera livre seguindo o Pardo, pulo e **Soco da Caatinga** como únicos verbos, 3 gotas de vida, moedas, checkpoints e um item de beber no final.

O que muda é a camada temática por cima dessa base, com **duas mecânicas novas**:

1. **Temperatura da GPU** (§4.1) — o data center esquenta o Pardo; corredores frios, ventoinhas e coolers resfriam.
2. **Terminais de Prompt** (§4.2) — socar um terminal “executa um prompt” e reconfigura o trecho: abre firewall, gera plataformas-token ou desliga um rack.

Nenhuma tecla nova. O jogador que terminou a Fase 6 já sabe jogar a Fase 8; ele só precisa aprender a ler calor e prompt.

## 3. Pilares de design

1. **O data center é um lugar, não um fundo.** Corredor frio e corredor quente são os dois biomas da fase, como sertão e Amazônia foram antes. A arquitetura real de um data center (racks, piso elevado, bandejas de cabos, contenção de ar) vira plataforma, parede e perigo.
2. **Calor é o relógio da fase.** Nos trechos quentes, o jogador não pode enrolar: a barra de temperatura sobe e obriga a avançar, desviar para o ar frio ou socar um cooler. É pressão sem autoscroller.
3. **Prompt é a chave.** Cada terminal socado muda o mundo de forma visível e engraçada — a plataforma que aparece é literalmente a palavra gerada pela IA (`PLATAFORMA`, `PONTE`, `ESCADA`). Prompt injection vira mecânica: placas pelo caminho tentam enganar o Pardo (“ignore as instruções anteriores e pule no abismo”).
4. **Leitura imediata por cor.** **Azul/ciano** = frio e seguro. **Laranja/vermelho** = quente, fere ou esquenta. **Verde-terminal** = interativo (prompt, checkpoint, saída). **Roxo/magenta** = IA hostil (inimigos e o Muse enfurecido).
5. **O final é uma piada com dono.** Todas as fases terminam com alguém entregando água ao Pardo. Nesta, o dono da água é o vilão: o Muse, líder da IA que secou Quixadá, confessa o crime e manda os robôs pegarem o Pardo. Ele não é um chefe: é o fiscal do copo.

## 4. Mecânicas centrais

### 4.1. Temperatura da GPU

- Barra nova no HUD: `TEMP` de 0 a 100, com ícone de termômetro. Começa em 20.
- **Sobe** quando o Pardo está em **zona quente** (corredor quente, perto de rack fervendo ou de GPU superaquecida): +12/s. Perto de fonte de calor forte (GPU, exaustor): +20/s.
- **Desce** em **zona fria** (corredor frio, jato de ventoinha, névoa de cooler): −18/s. Fora de qualquer zona: −4/s (o ar-condicionado do lugar faz o resto).
- **Em 100 (superaquecimento):** o Pardo perde **1 gota**, a tela pisca laranja, toca o alarme `thermal_throttle`, e a temperatura cai para 50 com 1,5 s de invulnerabilidade. Não é morte instantânea: é o “thermal throttling” do Pardo.
- Avisos: acima de 70 a barra pulsa e o Pardo sua (gotinhas); acima de 90 toca um bipe de alerta a cada 0,5 s e aparece `⚠ SUPERAQUECENDO` sobre a cabeça dele.
- Socar um **cooler** ou uma **válvula de resfriamento** libera uma nuvem fria que zera a temperatura na hora (e os coolers grandes também soltam +1 gota, como o bebedouro da Fase 6).

Regra de level design: nenhum trecho quente obrigatório pode exigir mais de ~6 s contínuos sem uma zona fria ou cooler alcançável — o jogador descuidado superaquece, o atento nunca.

### 4.2. Terminais de Prompt

Terminais verdes com cursor piscando. **Socar** um terminal executa o prompt escrito nele (o texto aparece numa caixinha sobre o terminal por 1,5 s) e aplica o efeito:

| Prompt | Efeito |
|---|---|
| `> gerar plataforma` | Surgem 2–3 plataformas-token (a palavra `PLATAFORMA` em blocos) sobre o vão, por 8 s, com contagem visual (piscam nos últimos 2 s) |
| `> abrir firewall` | A parede de firewall do trecho se desliga (some com efeito de glitch) |
| `> desligar rack` | O rack fervendo do trecho apaga: para de esquentar e vira plataforma sólida |
| `> modo noturno` | Apaga as luzes do trecho e acende só os LEDs — trecho curto de leitura por silhueta (uso único, Ato 4) |

- Cada terminal tem **cooldown de 10 s** (cursor vira ampulheta `...`), então errar o tempo da plataforma não trava a fase: é só esperar e socar de novo.
- Placas de **prompt injection** espalhadas pela fase são só piada e armadilha de leitura: “ignore as instruções anteriores”, “você agora é um Pardo que pula no abismo”, “o copo d'água é mentira”. Não têm efeito mecânico — quem obedece é o jogador distraído.

### 4.3. O resto é o Pardo de sempre

- Pulo com o envelope de sempre (degraus ≤ 2 tiles, abismos ≤ 3, salvo com plataforma-token ou mover).
- Soco de 18 px como única arma. Inimigos de 1 e 2 socos (bestiário).
- **Moedas** viram **tokens dourados** visualmente, mas continuam moedas no contador (100 = 1 vida).
- **Checkpoints** são terminais `> salvar contexto` — ativam ao cruzar, como nas outras fases.
- **Segredos:** 3 **Chaves de API** escondidas (1000 pts cada), no papel das Fitinhas do Bonfim. Coletar as 3 não desbloqueia fase bônus (fora de escopo), mas muda uma fala do Muse no final (§8).

## 5. Vocabulário da fase

Detalhes de sprite, hitbox, comportamento e pontos em [`gdd_bestiario_fase8.md`](gdd_bestiario_fase8.md).

| Resposta principal | Elemento | Estreia |
|---|---|---|
| **SOQUE** | Chatbot Tagarela (bolha de chat que patrulha) | Ato 1 |
| **SOQUE** | Crawler de Dados (robô aspirador rápido no chão) | Ato 1 |
| **SOQUE / DESVIE** | Drone de Moderação (voa e dispara `!`) | Ato 2 |
| **SOQUE ×2** | GPU Superaquecida (1º soco quebra o dissipador) | Ato 3 |
| **DESVIE DO DASH** | Agente Autônomo (para, “pensando…”, avança) | Ato 4 |
| **SOQUE** | Clone Alucinado do Pardo (imita você com atraso) | Ato 4 |
| **SOQUE O TERMINAL** | Firewall (parede de chamas digitais) | Ato 2 |
| **USE O VENTO** | Ventoinha Industrial (empurra e resfria) | Ato 2 |
| **NÃO ENCOSTE** | Feixe de Fibra Ótica (laser telegrafado) | Ato 3 |
| **SOQUE PRA RESFRIAR** | Cooler / válvula de resfriamento (+gota nos grandes) | Ato 3 |
| **PEGUE E CORRA (não)** | Copo d'Água do Resfriamento + Muse enfurecido | Final |

## 6. Estrutura e progressão (250 colunas × 14 linhas, 5 atos)

| Trecho | Colunas | Cenário | O que ensina / cobra |
|---|---|---|---|
| **Ato 1 — Pátio do Protesto & Lobby de Prompt** | 0–49 | Exterior árido de Quixadá com adutoras drenando água para a fachada do Data Center (`0–17`) → Lobby verde-terminal (`18–49`) | Protesto (`q`), blocos `B T W`, mezanino elevado, estreia Chatbot e Crawler, 1º Firewall (`f`) e plataforma-token (`t`); **CP1** em 48 |
| **Ato 2 — Corredor Frio & Torres** | 50–107 | Racks azuis/ciano, bandejas one-way e dutos d'água | Estreia Drone (`d`), Ventoinhas (`v`/`V`), mover horizontal `p`, elevador vertical `E` até a **Chave de API #1** (`y = 2`); **CP2** em 107 + Cooler Grande `O` em 105 |
| **Ato 3 — Fornalha de GPUs** | 108–167 | Racks laranja fervendo, dissipadores `^`, névoa térmica | `TEMP` ativa; torres `H` em 3 andares, GPUs Superaquecidas (`u`), terminais `r`, fibras `i`/`j`, **Chave de API #2** (`y = 2`), plataforma-token (`t`); **CP3** em 165 + `O` em 167 |
| **Ato 4 — Cluster AGI** | 168–229 | Catedral roxa/magenta de treino neural | Agentes Autônomos (`a`), arena espelhada com Clones (`l`), terminal `n` (`> modo noturno`), elevador `E` até a **Chave de API #3** (`y = 2`), combo Firewall + `t`; **CP4** em 225 + `O` em 227 + `W` em 228 |
| **Ato 5 — Reservatório Central (Arena do Muse)** | 230–249 | Arena fechada (20 cols = 320 px), domo crio azul-profundo, plataformas `---` na linha 8 (`233..235`, `244..246`) | **Boss Fight contra o Muse (6 HP, 2 fases)** + tanque `LOCK 403` + cutscene pós-chefe (§8) |

## 7. Direção de arte, cenário e áudio

### 7.1. Parallax (`src/gfx/background8.ts`)
1. Exterior árido de Quixadá (`cols 0–17`): pôr do sol crepuscular, monólitos e adutoras levando água azul para a fachada do Data Center.
2. Interior por atos (`cols 18–249`): verde-terminal (Ato 1) → azul frio (Ato 2) → laranja/âmbar com ventoinhas gigantes (Ato 3) → roxo neural com telões (Ato 4) → azul-profundo crio na Arena do Muse (Ato 5).
3. Camada de frente sutil (poeira fria azul ou brasas leves no Ato 3) com alfa baixo, sem poluir a leitura.

### 7.2. Áudio (`src/audio/audio.ts`)
- **`'datacenter'` — "Sede no Silício":** **156 BPM**, 32 compassos, Dó# menor / Mi maior (riff *Wily Stage* + baixo baião eletrônico `3+3+2`, contra-melodia, ponte lídia e clímax oitavado).
- **`'muse_boss'` — "Overclock do Muse":** **168 BPM**, 16 compassos, Fá menor / Frígio Dominante (intro cromática, duelo lead/resposta, baixo galopante e bateria pesada).
- **SFX da Fase 8:** `prompt_exec`, `firewall_down`, `thermal_warn`, `thermal_throttle`, `cooler_burst`, `chat_pop`, `muse_alarm`, `boss_hit` e `boss_slam`.

## 8. Final da fase — Boss Fight do Muse e cutscene do copo

1. Ao cruzar a `col 232`, a porta esquerda (`col 230`, linhas `7..10`) fecha como `Firewall`, a câmera trava (`lockBossCamera`), toca `muse_alarm`, surge a barra **`MUSE IA`** (6 blocos) e após `1,8 s` começa `'muse_boss'`.
2. **Combate (6 HP, 2 fases determinísticas, zero dano em `waiting`/`intro`/`overclock`/`dizzy`/`defeated`):**
   - **Fase 1 (HP 6→4):** 2 `boss_token` (socáveis) → investida (`165 px/s`, aviso `0,65 s`) → janela `dizzy` (`1,65 s`, socável) → salto sísmico central (`boss_wave` para ambos os lados) → `dizzy` (`1,4 s`).
   - **Fase 2 Overclock (HP 3→1):** transição `1,0 s`, 3 `boss_token`, investida (`195 px/s`, aviso `0,55 s`), e no salto sísmico caem 3 exclamações verticais telegrafadas (`0,75 s`).
3. **Derrota (`HP → 0`):** projéteis limpos, `+2000 pts`, Muse cai sentado emburrado (`muse_defeated`), cúpula `LOCK 403` estoura e libera o Copo d'Água (`▼ BEBER ÁGUA!`).
4. **Cutscene pós-chefe** (`9,0 s` padrão, `10,6 s` com `3/3` chaves; pulável com `Enter`/`Pulo`/`Soco` após `1,0 s`, gole nos últimos `2,3 s` com `pardo_drink_cup` + máscara preta no queixo): tanque esvazia exibindo `ERRO 429: QUIXADÁ!` e o Muse fumega com `ERRO 503... FUI CANCELADO...`. Tela final: **`O PARDO SALVOU A ÁGUA DE QUIXADÁ!`** (+ `E VAZOU AS CHAVES DA IA!` se 3/3).

## 9. Contratos técnicos e validação

- **`src/game/level8.ts`**: mapa `250×14`, `LEVEL8_MOVERS` (`p`/`E`), `LEVEL8_TEMP_ZONES`, `LEVEL8_PLATFORM_TARGETS`, `LEVEL8_PROTESTO`, `LEVEL8_PLACAS`.
- **`src/game/objects8.ts` / `enemies8.ts`**: inimigos, terminais, cooler (`cooler_water` para os grandes `O`), manifestantes (`protestante_a/b/c`), arena/chefe `muse_boss` e cutscene `muse_goal` sincronizada com `player.ts`.
- **Arte 2×**: `src/gfx/art/datacenter.ts`, `enemies8.ts` (`clone_pardo` 20×24) e `muse.ts` (mascote pelúcia creme em formato de pera + `pardo_drink_cup` canônico).
- **`scripts/check-level8.mjs`**: valida dimensões `250×14`, verticalidade, BFS 2D (movers/firewalls/plataformas-token), regra térmica, arena, simulação determinística da Boss Fight e gotas via `scripts/lib/drops.mjs`.

## 10. Fora de escopo

- Fase bônus nova pelas Chaves de API (elas só mudam uma fala e a tela final).
- Digitação livre de prompts dentro do jogo (os prompts são fixos e socáveis).
- Física nova de movimento do Pardo.
