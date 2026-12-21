// Valida o mapa da Fase 8 (Data Center Infinito). Uso: node scripts/check-level8.mjs [--print]
// Checagens estáticas (legenda, contagens, apoio, paredes de firewall, terminais antes do
// obstáculo que abrem), alcançabilidade por BFS com envelope de pulo conservador
// (degrau ≤2 tiles, vão ≤3 tiles; plataformas-token e firewalls abertos contam como caminho)
// e a regra de calor do GDD (nenhum trecho quente obrigatório superaquece sem resfriamento).
// LEVEL8_FILE=<caminho> permite validar uma cópia modificada.
const { LEVEL8_ROWS: rows, LEVEL8_TEMP_ZONES: zones, LEVEL8_PLATFORM_TARGETS: targets } =
  await import(process.env.LEVEL8_FILE ?? '../src/game/level8.ts');

const errors = [], notes = [];
const err = (m) => errors.push(m);
const H = rows.length, W = rows[0].length;
const at = (x, y) => rows[y]?.[x] ?? '.';
const count = {};
rows.forEach((r, y) => {
  if (r.length !== W) err(`linha ${y}: largura ${r.length} != ${W}`);
  [...r].forEach((c, x) => { (count[c] ??= []).push([x, y]); });
});
const all = (c) => count[c] ?? [];
const n = (c) => all(c).length;
const min = (c, k, label) => { if (n(c) < k) err(`${label}: ${n(c)} < ${k}`); };

const LEGEND = new Set([...'.=#-BTFHR^PKGcwdualtfrnvVijoOksmq']);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  if (!LEGEND.has(at(x, y))) err(`caractere '${at(x, y)}' fora da legenda em ${x},${y}`);
}

// ── 1. Formato e contagens (GDD §3-5) ───────────────────────────────────────
if (H !== 14) err(`altura ${H} != 14`);
if (W !== 240) err(`largura ${W} != 240`);
if (n('P') !== 1) err(`spawn: ${n('P')} != 1`);
if (n('G') !== 1) err(`objetivo (Muse): ${n('G')} != 1`);
if (n('K') !== 3) err(`checkpoints: ${n('K')} != 3`);
if (n('k') !== 3) err(`Chaves de API: ${n('k')} != 3`);
min('c', 4, 'chatbots'); min('w', 4, 'crawlers'); min('d', 4, 'drones de moderação');
if (n('u') !== 3) err(`GPUs: ${n('u')} != 3`);
min('a', 2, 'agentes autônomos'); min('l', 2, 'clones alucinados');
min('t', 3, 'terminais de plataforma'); min('f', 3, 'terminais de firewall');
min('r', 3, 'terminais de rack'); min('n', 1, 'terminal de modo noturno');
min('v', 1, 'ventoinha p/ direita'); min('V', 1, 'ventoinha p/ esquerda');
min('i', 3, 'emissores de fibra (baixo)'); min('j', 1, 'emissor de fibra (direita)');
min('o', 5, 'coolers'); min('O', 3, 'coolers grandes');
min('s', 4, 'placas de prompt injection'); min('q', 4, 'manifestantes do protesto'); min('m', 40, 'tokens/moedas');
min('T', 6, 'blocos de token'); min('B', 5, 'blocos servidor');
min('^', 8, 'dissipadores'); min('H', 12, 'tiles de rack quente'); min('R', 8, 'tiles de rack frio');

const SOLID = new Set([...'=#BTFHR']);
const solid = (x, y) => SOLID.has(at(x, y));
// chão-base: linha 11 só piso ou abismo; abismo aberto até a base
for (let x = 0; x < W; x++) {
  if (!'=.'.includes(at(x, 11))) err(`linha 11 em ${x}: '${at(x, 11)}' não é piso/abismo`);
  const col = [11, 12, 13].map((y) => at(x, y)).join('');
  if (col !== '=##' && col !== '...') err(`coluna ${x} malformada nas linhas 11..13 ('${col}')`);
}
// vãos obrigatórios: no máximo 4 tiles, e vão de 4 só com terminal de plataforma antes
const pits = [];
for (let x = 0; x < W;) {
  if (at(x, 11) !== '.') { x++; continue; }
  let x1 = x; while (x1 < W && at(x1, 11) === '.') x1++;
  pits.push([x, x1 - 1]); x = x1;
}
for (const [a, b] of pits) {
  const w = b - a + 1;
  if (w > 4) err(`abismo ${a}-${b}: ${w} tiles > 4`);
  if (w === 4 && !Object.values(targets).includes(a)) err(`abismo de 4 tiles em ${a} sem terminal de plataforma`);
}
notes.push(`abismos: ${pits.map(([a, b]) => `${a}-${b}`).join(', ')}`);

// apoio dos marcadores terrestres e objetivo/checkpoints na linha 10
for (const c of 'PKGc wualfrnvVoOs'.replace(/ /g, '')) {
  for (const [x, y] of all(c)) {
    if (y !== 10) err(`'${c}' em ${x},${y}: marcador terrestre fora da linha 10`);
    if (!solid(x, y + 1)) err(`'${c}' em ${x},${y} sem piso abaixo`);
  }
}
// paredes de firewall: colunas de 4 tiles (linhas 7..10), com terminal 'f' antes de cada uma
const fwCols = [...new Set(all('F').map(([x]) => x))].sort((a, b) => a - b);
for (const x of fwCols) {
  for (let y = 7; y <= 10; y++) if (at(x, y) !== 'F') err(`firewall em ${x}: linha ${y} não é 'F'`);
  if (!all('f').some(([fx]) => fx < x && fx > x - 12)) err(`firewall em ${x} sem terminal 'f' nas 12 colunas anteriores`);
}
notes.push(`firewalls nas colunas ${fwCols.join(', ')}`);
// terminais de plataforma apontam para abismos reais
for (const [tc, pit] of Object.entries(targets)) {
  if (at(Number(tc), 10) !== 't') err(`LEVEL8_PLATFORM_TARGETS[${tc}]: sem terminal 't' na coluna`);
  if (at(pit, 11) !== '.') err(`plataforma-token da coluna ${tc} aponta para ${pit}, que não é abismo`);
}

// ── 2. Alcançabilidade (BFS, envelope conservador) ──────────────────────────
// grade virtual: firewalls abertos + plataformas-token sobre os abismos de 4
const virt = rows.map((r) => [...r]);
for (const [x, y] of all('F')) virt[y][x] = '.';
for (const pit of Object.values(targets)) for (let x = pit; x < pit + 4; x++) virt[10][x] = '-';
const vat = (x, y) => virt[y]?.[x] ?? '.';
const vsolid = (x, y) => '=#BTHR'.includes(vat(x, y));
const standable = (x, y) =>
  x >= 0 && x < W && y >= 1 && y < H - 1 && !vsolid(x, y) && vat(x, y) !== '^' &&
  (vsolid(x, y + 1) || vat(x, y + 1) === '-');
function bfs(sx, sy) {
  const seen = new Set([`${sx},${sy}`]);
  const q = [[sx, sy]];
  while (q.length) {
    const [x, y] = q.pop();
    const push = (nx, ny) => {
      const k = `${nx},${ny}`;
      if (standable(nx, ny) && !seen.has(k)) { seen.add(k); q.push([nx, ny]); }
    };
    for (const dx of [-1, 1]) {
      push(x + dx, y);
      // queda: primeira posição de apoio abaixo na coluna vizinha
      for (let ny = y + 1; ny < H - 1; ny++) if (standable(x + dx, ny)) { push(x + dx, ny); break; }
    }
    // pulo: sobe até 2, vão de até 3 tiles (pouso 4 colunas adiante, só no mesmo nível)
    for (let dx = -4; dx <= 4; dx++) for (let dy = -2; dy <= 0; dy++) {
      if (dx === 0 && dy === 0) continue;
      if (Math.abs(dx) === 4 && dy !== 0) continue;
      if (Math.abs(dx) === 3 && dy < -1) continue;
      push(x + dx, y + dy);
    }
  }
  return seen;
}
const [px, py] = all('P')[0];
const reach = bfs(px, py);
const reached = (x, y) => reach.has(`${x},${y}`) || reach.has(`${x - 1},${y}`) || reach.has(`${x + 1},${y}`);
for (const c of 'KGtfrn oO'.replace(/ /g, '')) {
  for (const [x, y] of all(c)) if (!reached(x, y)) err(`'${c}' em ${x},${y} inalcançável`);
}
// chaves: posição de apoio a até 2 tiles abaixo/ao lado (pulo coleta)
for (const [x, y] of all('k')) {
  let ok = false;
  for (let dy = 0; dy <= 3 && !ok; dy++) for (let dx = -1; dx <= 1; dx++) if (reach.has(`${x + dx},${y + dy}`)) ok = true;
  if (!ok) err(`Chave de API em ${x},${y} inalcançável`);
}
// moedas tocáveis e blocos socáveis a partir de algum apoio alcançado
let coinsOk = 0;
for (const [x, y] of all('m')) {
  let ok = false;
  for (let dy = -1; dy <= 3 && !ok; dy++) for (let dx = -2; dx <= 2; dx++) if (reach.has(`${x + dx},${y + dy}`)) ok = true;
  if (ok) coinsOk++; else err(`moeda em ${x},${y} intocável`);
}
for (const c of 'BT') for (const [x, y] of all(c)) {
  let ok = false;
  for (let dy = 1; dy <= 4 && !ok; dy++) for (let dx = -1; dx <= 1; dx++) if (reach.has(`${x + dx},${y + dy}`)) ok = true;
  if (!ok) err(`bloco '${c}' em ${x},${y} insocável`);
}
notes.push(`moedas tocáveis: ${coinsOk}/${n('m')}; apoios alcançados: ${reach.size}`);

// ── 3. Regra de calor (GDD §2) ──────────────────────────────────────────────
// Travessia a 95px/s a partir de 20°: zonas aplicam a taxa, cooler zera, checkpoint volta a 20.
const coolerCols = new Set([...all('o'), ...all('O')].map(([x]) => x));
const cpCols = new Set(all('K').map(([x]) => x));
let temp = 20, peak = 20;
for (let x = 0; x < W; x++) {
  if (coolerCols.has(x)) temp = 0;
  if (cpCols.has(x)) temp = Math.min(temp, 20);
  let rate = -4;
  for (const z of zones) if (x >= z.fromCol && x <= z.toCol) rate = z.kind === 'hot' ? z.rate : -z.rate;
  temp = Math.max(0, temp + rate * (16 / 95));
  peak = Math.max(peak, temp);
  if (temp >= 95) err(`calor: temperatura ${temp.toFixed(0)} na coluna ${x} sem resfriamento alcançável`);
}
notes.push(`pico de temperatura na travessia ideal: ${peak.toFixed(0)}° (limite 100)`);
// toda zona quente tem cooler ou zona fria a no máximo ~6s de corrida do fim dela
for (const z of zones.filter((z) => z.kind === 'hot')) {
  const secs = ((z.toCol - z.fromCol + 1) * 16) / 95;
  if (secs > 6.5 && ![...coolerCols].some((c) => c >= z.fromCol && c <= z.toCol)) {
    err(`zona quente ${z.fromCol}-${z.toCol}: ${secs.toFixed(1)}s sem cooler dentro`);
  }
}

if (process.argv.includes('--print')) console.log(rows.join('\n'));
for (const m of notes) console.log(`  · ${m}`);
if (errors.length) {
  console.error(`\n✗ check-level8: ${errors.length} erro(s)`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('✓ check-level8: mapa válido (240x14, alcançabilidade e regra de calor ok)');
