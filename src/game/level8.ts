/**
 * Fase 8 — Data Center Infinito (Preso no Prompt). Mapa ASCII 240x14, plataforma terrestre.
 * Design: level-8-refs/gdd_fase8_data_center.md + gdd_bestiario_fase8.md.
 *
 * Legenda:
 *   '=' topo do piso elevado   '#' piso   '-' bandeja de cabos (one-way)
 *   'B' bloco servidor (quebrável, moeda)   'T' bloco de token </> (quebrável, moeda)
 *   'F' parede de firewall (sólida; abre no terminal 'f')   '^' dissipador (espinho)
 *   'H' rack quente (sólido, esquenta; terminal 'r' desliga)   'R' rack frio (sólido, resfria)
 *   'P' spawn   'K' checkpoint terminal (> salvar contexto)   'G' Reservatório + Muse (objetivo)
 *   Inimigos: 'c' chatbot   'w' crawler   'd' drone de moderação   'u' GPU superaquecida
 *             'a' agente autônomo   'l' clone alucinado
 *   Terminais de prompt: 't' > gerar plataforma   'f' > abrir firewall
 *                        'r' > desligar rack      'n' > modo noturno
 *   'v' ventoinha (jato p/ direita)   'V' ventoinha (jato p/ esquerda)
 *   'i' emissor de fibra (feixe p/ baixo)   'j' emissor de fibra (feixe p/ direita)
 *   'o' cooler   'O' cooler grande (zera TEMP + até 3 gotas)   'k' Chave de API (secreta)
 *   's' placa de prompt injection (decoração)   'm' token/moeda
 *   'q' manifestante do protesto (decoração, sem colisão; placa conforme LEVEL8_PROTESTO)
 *
 * Atos: 1 Sala de Prompt (0-45) · 2 Corredor Frio (47-105) · 3 Corredor Quente (107-165)
 *       4 Sala de Treinamento (167-220) · Reservatório de Resfriamento (221-239).
 * Abismos de 4 tiles (88-91, 148-151, 205-208) pedem a plataforma-token do terminal 't' anterior.
 */
export const LEVEL8_ROWS: string[] = [
  '................................................................................................................................................................................................................................................',
  '................................................................................................................................................................................................................................................',
  '................................................................................................................................................................................................................................................',
  '............................................................................i......................m......................................i..................................................i..................................................',
  '.........................m.........................................................................k.................................................................................................................m..........................',
  '.........................k........................................................................---................................................................................................................k..........................',
  '...................................................................................................m.................................................................................................................m..........................',
  '............T.....B.....---...........F.....T.......................---...B.....T..............---B.....................T...........F...B......---............T.........---.....B...........T.......F..............B---.T.......................',
  '......................mm.....m........F....................m.............................mm............................m............F................mm...m........................m................F.........mm................................',
  '..........mm...mm....---....m.m.......F.mm---.......RRmm..m.m.........HH..........mm....m..m---.RR....j.....mm.....HH.m.m.---...mm..F.......HH......m..m---m....RR..........HHmm..m.m.........H.....Fmm...---m..m---..RR........mm..mm..........',
  '..P.q.q.s.q.q.....c.......w......c.f..F..d...OK..ns.RR..w.....o.^^^r..HHu......c.....t......v.d.RR..w...o.K.s..ar..HH....u..^^^o.f..F..c....HHd..t.........w..V.RRo.O.K..rs.HHl.....do..^^^a..Hu.f..F..c^^t.........l.RR..o.O...........G.......',
  '============================...===========================...===========================....==========================...===========================....==========================...========================....===============================',
  '############################...###########################...###########################....##########################...###########################....##########################...########################....###############################',
  '############################...###########################...###########################....##########################...###########################....##########################...########################....###############################',
];

/** Zonas de temperatura por faixa de colunas (taxa em °/s; fora de zona: resfriamento ambiente). */
export const LEVEL8_TEMP_ZONES: readonly { fromCol: number; toCol: number; kind: 'hot' | 'cold'; rate: number }[] = [
  { fromCol: 47, toCol: 61, kind: 'cold', rate: 12 },
  { fromCol: 62, toCol: 84, kind: 'hot', rate: 7 },
  { fromCol: 85, toCol: 105, kind: 'cold', rate: 12 },
  { fromCol: 107, toCol: 145, kind: 'hot', rate: 9 },
  { fromCol: 146, toCol: 165, kind: 'cold', rate: 12 },
  { fromCol: 167, toCol: 198, kind: 'hot', rate: 10 },
  { fromCol: 199, toCol: 239, kind: 'cold', rate: 10 },
];

/** Terminal 't' (coluna) → coluna inicial do abismo que a plataforma-token cobre. */
export const LEVEL8_PLATFORM_TARGETS: Record<number, number> = { 85: 88, 145: 148, 202: 205 };

/** Manifestante (coluna) → placa: 0 = texto "NÃO DÊ NEM ÁGUA", 1 = Muse no sinal de proibido. */
export const LEVEL8_PROTESTO: Record<number, number> = { 4: 0, 6: 1, 10: 1, 12: 0 };

/** Placa de prompt injection (coluna) → variante da frase. */
export const LEVEL8_PLACAS: Record<number, number> = { 8: 0, 50: 1, 108: 2, 170: 3 };
