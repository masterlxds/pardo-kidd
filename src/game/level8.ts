/**
 * Fase 8 — Data Center Infinito (Preso no Prompt). Mapa ASCII vertical 250×14.
 * Rework completo em 5 atos com elevação real, plataformas móveis (p/E),
 * blocos d'água (W), 3 Chaves de API em rotas altas e Arena do Chefe Muse (cols 230..249).
 *
 * Legenda:
 *   '=' topo do piso elevado   '#' piso/subpiso   '-' bandeja de cabos (one-way)
 *   'B' bloco servidor (quebrável)   'T' bloco de token </> (moeda)   'W' bloco de água (gota)
 *   'F' parede de firewall (sólida; abre no terminal 'f')   '^' dissipador (espinho)
 *   'H' rack quente (esquenta; terminal 'r' desliga)   'R' rack frio (resfria/parede)
 *   'P' spawn   'K' checkpoint terminal (> salvar contexto)   'G' Arena do Muse + Tanque (objetivo)
 *   Inimigos: 'c' chatbot   'w' crawler   'd' drone de moderação   'u' GPU superaquecida
 *             'a' agente autônomo   'l' clone alucinado
 *   Movers: 'p' barramento horizontal   'E' elevador vertical (parâmetros em LEVEL8_MOVERS)
 *   Terminais de prompt: 't' > gerar plataforma   'f' > abrir firewall
 *                        'r' > desligar rack      'n' > modo noturno
 *   'v' ventoinha (direita)   'V' ventoinha (esquerda)
 *   'i' emissor de fibra (baixo)   'j' emissor de fibra (direita)
 *   'o' cooler   'O' cooler grande (zera TEMP + até 3 gotas)   'k' Chave de API (secreta ×3)
 *   's' placa de prompt injection (decoração)   'm' token/moeda   'q' manifestante do protesto
 *
 * Atos:
 *   1 Pátio do Protesto (0–17) & Lobby de Prompt (18–49)
 *   2 Corredor Frio & Torres de Servidores (50–107)
 *   3 Fornalha de GPUs / Corredor Quente (108–167)
 *   4 Cluster de Treinamento AGI (168–229)
 *   5 Reservatório Central — Arena do Chefe Muse (230–249, 20 cols = 320 px)
 */
export const LEVEL8_ROWS: string[] = [
  '......................................................................................................................................................................................................................................R..................R',
  '......................................................................................................................................................................................................................................R..................R',
  '.....................................................................................mmm.k.m...............................i...............mkm...................i.........................................m.kim......................R..................R',
  '....................................................................................--------..............................................------..........................................................-------.....................R..................R',
  '..................................................................................E......................................................-------.......................................................E..............................R..................R',
  '........................mmmmm.T...........................mmm......................................................mmm...............j--........................................TB....................................................R..................R',
  '........................-----.............................---..................................mmm................-----................u..............................................................................................R..................R',
  '..........BTW...................mm....F.................RR.........BTB...mmm...W..............------.F...............................HHHH........W.............................mmmm.......mmmmmlm.....................F.............W....................R',
  '..........mmm.............w....----.mmF...mmmm...m......RR....mm.....................mm..............F.........---..u..---......w....HHHH..............mmmm...u.----..........------.....---------....................F..mmmm............---........---..R',
  '.......................=======........F...............RRRR..............p...........----....RR.......F.............HHH.........HHH.--HHHH....................HHH......................................................F......----........................R',
  '..P..q...q...q..q..s.c.#######.....f..F.t.......K..sc.RRRR.dv....w............o.d.........o.RR.f..V..F.c.O.K....sr.HHH.^^....o.HHHr..HHHH..^^..o...d.t......rHHH..^^.K.O....s.c..a........l.......o..n.....d...a.ocf..Ft......^^.K.O............G........R',
  '=======================#######==..========....================..=======......================================..====================..==================....===============..===========================..================....============================R',
  '################################..########....################..#######......################################..####################..##################....###############..###########################..################....############################R',
  '################################..########....################..#######......################################..####################..##################....###############..###########################..################....############################R',
];

/** Plataformas móveis ("col,linha" → range em tiles e velocidade em px/s). */
export const LEVEL8_MOVERS: Record<string, { range: number; speed: number }> = {
  '72,9': { range: 3, speed: 34 },
  '82,4': { range: 5, speed: 32 },
  '199,4': { range: 5, speed: 34 },
};

/** Zonas de temperatura por faixa de colunas (taxa em °/s; fora de zona: resfriamento ambiente). */
export const LEVEL8_TEMP_ZONES: readonly { fromCol: number; toCol: number; kind: 'hot' | 'cold'; rate: number }[] = [
  { fromCol: 50, toCol: 87, kind: 'cold', rate: 12 },
  { fromCol: 88, toCol: 98, kind: 'hot', rate: 8 },
  { fromCol: 99, toCol: 108, kind: 'cold', rate: 12 },
  { fromCol: 109, toCol: 126, kind: 'hot', rate: 9 },
  { fromCol: 127, toCol: 142, kind: 'hot', rate: 8 },
  { fromCol: 143, toCol: 154, kind: 'cold', rate: 14 },
  { fromCol: 155, toCol: 164, kind: 'hot', rate: 9 },
  { fromCol: 165, toCol: 175, kind: 'cold', rate: 12 },
  { fromCol: 176, toCol: 193, kind: 'hot', rate: 8 },
  { fromCol: 194, toCol: 249, kind: 'cold', rate: 12 },
];

/** Terminal 't' (coluna) → coluna inicial do abismo de 4 tiles que a plataforma-token cobre. */
export const LEVEL8_PLATFORM_TARGETS: Record<number, number> = { 40: 42, 149: 151, 215: 217 };

/** Manifestante (coluna) → placa: 0 = "NÃO DÊ ÁGUA", 1 = Muse proibido, 2 = "ÁGUA É DO". */
export const LEVEL8_PROTESTO: Record<number, number> = { 5: 0, 9: 1, 13: 2, 16: 0 };

/** Placa de prompt injection (coluna) → variante da frase. */
export const LEVEL8_PLACAS: Record<number, number> = { 19: 0, 51: 1, 112: 2, 172: 3 };
