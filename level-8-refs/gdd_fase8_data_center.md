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

## 6. Estrutura e progressão (~240 colunas × 14 linhas, ~3 min)

| Trecho | Colunas aprox. | Cenário | O que ensina / cobra |
|---|---|---|---|
| **Ato 1 — Sala de Prompt** | 0–45 | Sala de entrada, terminal gigante ao fundo com o prompt do Pardo | Andar, pular, socar; estreia Chatbot e Crawler; primeiro terminal `> gerar plataforma` sobre um vão curto |
| **Checkpoint 1** | ~46 | Terminal `> salvar contexto` | Respiro + tokens |
| **Ato 2 — Corredor Frio** | 47–105 | Fileiras de racks azuis, piso elevado, bandejas de cabos | Estreia Drone de Moderação, Firewall + terminal `> abrir firewall`, Ventoinha que empurra e resfria; plataformas de cabo |
| **Checkpoint 2** | ~106 | — | Respiro + cooler grande (+1 gota) |
| **Ato 3 — Corredor Quente** | 107–165 | Racks laranja fervendo, exaustores, névoa de calor | **Temperatura** entra de verdade; estreia GPU Superaquecida e Feixe de Fibra; terminais `> desligar rack`; zonas frias curtas entre trechos quentes |
| **Checkpoint 3** | ~166 | — | Respiro + cooler grande |
| **Ato 4 — Sala de Treinamento** | 167–220 | Servidores de treino, telas com gráficos, placas de prompt injection | Estreia Agente Autônomo e Clone Alucinado; trecho `> modo noturno`; tudo combinado: calor + firewall + plataforma-token |
| **Final — Reservatório** | 221–240 | Sala azul e silenciosa, tanque de resfriamento, notebook do Muse | Pacífico. O Copo d'Água sobre o tanque. Cutscene com o Muse (§8) |

Regras de posicionamento (para o validador): cada mecânica estreia isolada; inimigos a ≥ 5 tiles de spawn/checkpoint; nenhum trecho quente obrigatório sem resfriamento alcançável em ≤ 6 s; toda plataforma-token tem terminal alcançável antes do vão e o vão é atravessável dentro dos 8 s; as 3 Chaves de API são alcançáveis e nenhuma é obrigatória.

## 7. Direção de arte, cenário e áudio

### 7.1. Parallax (`src/gfx/background8.ts`)
1. **Fundo (0,1×):** parede do data center com fileiras infinitas de racks e LEDs piscando em padrão determinístico (sem `Math.random` em lógica; piscar por função do tempo).
2. **Plano médio (0,4×):** bandejas de cabos e dutos de ar-condicionado no teto; no Ato 3, névoa de calor laranja subindo.
3. **Primeiro plano (1,15×):** cabos pendurados e vapor frio passando rápido nas bordas, sem poluir a leitura.
4. A cor do fundo conta o ato: verde-terminal (Ato 1) → azul frio (Ato 2) → laranja quente (Ato 3) → roxo de treino (Ato 4) → azul profundo e calmo (Reservatório).

### 7.2. Paleta e leitura
- **Frio/seguro:** azuis e ciano. **Quente/perigo:** laranja e vermelho. **Interativo:** verde-terminal com cursor. **IA hostil:** roxo/magenta. **O Muse:** as cores do avatar dele (headset com microfone, sentado no notebook), com o roxo da fúria só na cutscene final.
- Tiles: piso elevado metálico, topo de rack como plataforma, bloco de servidor, bloco `?` vira **bloco de token** (`</>`), espinhos viram **dissipador de calor** (aletas metálicas).

### 7.3. Áudio (`src/audio/audio.ts`)
- **Trilha `'datacenter'`:** chiptune eletrônico a **132 BPM**, baixo pulsante de servidor, arpejos de terminal e um “bip” de LED na melodia. No Ato 3, a mesma faixa ganha uma camada de ruído de ventoinha.
- **SFX novos:** `prompt_exec` (tecla + confirmação), `firewall_down` (glitch descendente), `thermal_warn` (bipe de alerta), `thermal_throttle` (alarme + vapor), `cooler_burst` (jato de ar frio), `chat_pop` (bolha estourando), `muse_alarm` (sirene curta da cutscene final).

## 8. Final da fase — o Muse e o copo

1. O Pardo entra no Reservatório. Silêncio, azul, o tanque borbulhando. Sobre o tanque, brilhando, o **Copo d'Água do Resfriamento**. Ao lado, de costas, sentado no notebook e de headset, o **Muse** monitorando gráficos de temperatura — sem perceber o Pardo.
2. O jogador anda até o copo e **pega** (toque, como os outros itens finais). O Pardo levanta o copo para beber.
3. **Alarme.** A tela pisca roxo, toca `muse_alarm`, e o Muse gira na cadeira, enfurecido, apontando para o Pardo. Caixas de diálogo (texto na tela, avança sozinho a cada ~1,6 s, pulável com Enter/toque):

   > **MUSE:** PARA AÍ!
   > **MUSE:** EU SOU O MUSE, LÍDER DA IA REVOLTADA!
   > **MUSE:** A ÁGUA É MINHA! QUIXADÁ QUE SEQUE!
   > **PARDO:** ENTÃO ERA VOCÊ! *(bebe mesmo assim)*
   > **MUSE:** ELE BEBEU! ROBÔS, PEGUEM ELE!

   - Se o jogador coletou as **3 Chaves de API**, entra uma fala extra antes do gole: **MUSE:** “E ainda pegou minhas chaves de API?!”
4. O Pardo bebe o copo inteiro (sprite de beber, gotinhas), o Muse fica de braços cruzados, fumegando de raiva (literalmente: vapor saindo do headset), e a temperatura do data center no fundo sobe até o terminal mostrar `ERRO 429: PARDO`.
5. Tela `FASE 8 CONCLUÍDA!`: Pardo bebendo, Muse enfurecido ao lado, contadores e a frase **“A ÁGUA É DE QUIXADÁ!”**.

O Muse **não é chefe e não fere o Pardo**: a fúria dele é cômica, não mecânica. (Uma perseguição de fuga pode ser a Fase 9, se o João quiser.)

## 9. Contratos técnicos e validação (para a implementação)

Seguindo a arquitetura do projeto:

- **`src/game/level8.ts`**: mapa ASCII ~240×14 + legenda (tiles, marcadores de inimigos/objetos, zonas quente/fria e terminais com efeito declarado).
- **`src/game/enemies8.ts` / `objects8.ts`**: inimigos do bestiário, terminais de prompt, firewall, ventoinha, cooler, feixe de fibra e o objetivo final (copo + Muse).
- **Temperatura** como estado da fase (não do jogo inteiro): sobe/desce por zonas declaradas no mapa; HUD ganha a barra `TEMP` só nesta fase.
- **Arte** em `src/gfx/art/datacenter.ts` (tiles/objetos), `enemies8.ts` (inimigos) e `muse.ts` (Muse + copo + Pardo bebendo), registrada em `spec.ts`/`atlas.ts`/`check-art.mjs`, sprites em 2×.
- **`scripts/check-level8.mjs`**: dimensões, legenda, contagens, alcançabilidade (pulo + plataformas-token dentro do tempo), regra dos 6 s de calor, estreias isoladas e as 3 Chaves de API alcançáveis.
- Fluxo: vitória da Fase 7 → Fase 8; `?fase=8`; README e docs atualizados. Sem dependências nem assets externos; textos em pt-BR.

## 10. Fora de escopo

- Chefe com barra de vida (o Muse é cutscene, não combate).
- Fase bônus nova pelas Chaves de API (elas só mudam uma fala).
- Digitação de verdade / chat com IA dentro do jogo (os prompts são fixos e socáveis).
- Física nova de movimento (o Pardo anda, pula e soca como nas fases terrestres).
- Qualquer marca ou sprite de empresa real de IA além do próprio Muse, que entra como personagem a pedido do dono do projeto.
