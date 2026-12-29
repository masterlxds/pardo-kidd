// Valida o mapa e a Boss Fight da Fase 8 (Data Center Infinito, 250x14).
// Uso: node scripts/check-level8.mjs [--print]
// LEVEL8_FILE=<caminho> permite validar uma cópia modificada.
import { validarGotas } from './lib/drops.mjs';

const {
  LEVEL8_ROWS: rows,
  LEVEL8_MOVERS: movers,
  LEVEL8_TEMP_ZONES: zones,
  LEVEL8_PLATFORM_TARGETS: targets,
} = await import(process.env.LEVEL8_FILE ?? '../src/game/level8.ts');

const errors = [];
const notes = [];
const err = (m) => errors.push(m);

const H = rows.length;
const W = rows[0]?.length ?? 0;
const at = (x, y) => rows[y]?.[x] ?? '.';
const count = {};
rows.forEach((r, y) => {
  if (r.length !== W) err(`linha ${y}: largura ${r.length} != ${W}`);
  [...r].forEach((c, x) => {
    (count[c] ??= []).push([x, y]);
  });
});
const all = (c) => count[c] ?? [];
const n = (c) => all(c).length;
const min = (c, k, label) => {
  if (n(c) < k) err(`${label}: ${n(c)} < ${k}`);
};

// ── 1. Dimensões e Legenda ──────────────────────────────────────────────────
const LEGEND = new Set([...'.=#-BTWFHR^PKGcwdualtfrnvVijoOksmqpE']);
if (H !== 14) err(`altura ${H} != 14`);
if (W !== 250) err(`largura ${W} != 250`);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (!LEGEND.has(at(x, y))) err(`caractere '${at(x, y)}' fora da legenda em ${x},${y}`);
  }
}

// ── 2. Contagens e Movers ───────────────────────────────────────────────────
if (n('P') !== 1) err(`spawn 'P': ${n('P')} != 1`);
if (n('G') !== 1) err(`objetivo 'G' (Muse): ${n('G')} != 1`);
if (n('K') !== 4) err(`checkpoints 'K': ${n('K')} != 4`);
if (n('k') !== 3) err(`Chaves de API 'k': ${n('k')} != 3`);
if (n('O') !== 3) err(`coolers grandes 'O': ${n('O')} != 3`);
if (n('u') !== 3) err(`GPUs 'u': ${n('u')} != 3`);

min('p', 1, 'barramentos horizontais (p)');
min('E', 2, 'elevadores verticais (E)');
min('W', 3, 'blocos de água (W)');
min('m', 40, 'tokens/moedas (m)');
min('q', 4, 'manifestantes (q)');
min('s', 4, 'placas de prompt injection (s)');

min('c', 4, 'chatbots (c)');
min('w', 2, 'crawlers (w)');
min('d', 3, 'drones de moderação (d)');
min('a', 2, 'agentes autônomos (a)');
min('l', 2, 'clones alucinados (l)');
min('t', 3, 'terminais de plataforma (t)');
min('f', 3, 'terminais de firewall (f)');
min('r', 3, 'terminais de rack (r)');
min('n', 1, 'terminal de modo noturno (n)');
min('v', 1, 'ventoinha p/ direita (v)');
min('V', 1, 'ventoinha p/ esquerda (V)');
min('i', 3, 'emissores de fibra baixo (i)');
min('j', 1, 'emissor de fibra direita (j)');
min('o', 5, 'coolers comuns (o)');
min('T', 4, 'blocos de token (T)');
min('B', 4, 'blocos servidor (B)');
min('^', 6, 'dissipadores (^)');
min('H', 12, 'tiles de rack quente (H)');
min('R', 8, 'tiles de rack frio (R)');

for (const [x, y] of [...all('p'), ...all('E')]) {
  const mv = movers[`${x},${y}`];
  if (!mv || !(mv.range > 0) || !(mv.speed > 0)) err(`mover '${at(x, y)}' em ${x},${y} sem parâmetros válidos em LEVEL8_MOVERS`);
}
for (const key of Object.keys(movers)) {
  const [mx, my] = key.split(',').map(Number);
  if (!'pE'.includes(at(mx, my))) err(`LEVEL8_MOVERS['${key}'] sem marcador 'p' ou 'E' nessa célula`);
}

// ── 3. Verticalidade real e apoio de marcadores ─────────────────────────────
const SOLID = new Set([...'=#BTFHR']);
const SUPPORT = new Set([...'=#BTHR-']);
const solid = (x, y) => SOLID.has(at(x, y));
const hasSupport = (x, y) => SUPPORT.has(at(x, y));

const TERRESTRIAL = 'PKGcwdualtfrnvVoOsq';
const markerRows = new Set();
for (const c of TERRESTRIAL) {
  for (const [x, y] of all(c)) {
    markerRows.add(y);
    if (solid(x, y)) err(`marcador '${c}' em ${x},${y} dentro de tile sólido`);
    if (!hasSupport(x, y + 1)) err(`marcador terrestre '${c}' em ${x},${y} sem apoio sólido (=#BTHR) ou one-way (-) em y+1`);
  }
}
if (markerRows.size < 4) {
  err(`verticalidade insuficiente: marcadores terrestres ocupam ${markerRows.size} linha(s) distintas (< 4): ${[...markerRows].sort((a, b) => a - b).join(',')}`);
}

const platSupportRows = new Set();
let hasHighSupport = false;
for (let y = 1; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (hasSupport(x, y) && !solid(x, y - 1)) {
      platSupportRows.add(y);
      if (y <= 7) hasHighSupport = true;
    }
  }
}
if (!hasHighSupport) err('verticalidade: nenhum apoio sólido/one-way em y <= 7');
for (const [x, y] of all('k')) {
  if (y > 3) err(`Chave de API 'k' em ${x},${y}: deve estar em y <= 3`);
}
notes.push(`verticalidade: marcadores em linhas [${[...markerRows].sort((a, b) => a - b).join(',')}], apoios em [${[...platSupportRows].sort((a, b) => a - b).join(',')}]`);

// ── 4. Chão-base, abismos na linha 11, terminais e firewalls ────────────────
for (let x = 0; x < W - 1; x++) {
  if (!'=#.'.includes(at(x, 11))) err(`linha 11 em ${x}: '${at(x, 11)}' não é piso/subpiso/abismo`);
  const col = [11, 12, 13].map((y) => at(x, y)).join('');
  if (col !== '=##' && col !== '###' && col !== '...') {
    err(`coluna ${x} malformada nas linhas 11..13 ('${col}')`);
  }
}

function pitCoveredByMover(a, b) {
  for (const [x, y] of all('p')) {
    const mv = movers[`${x},${y}`];
    if (!mv) continue;
    const x0 = x;
    const x1 = x + mv.range + 1;
    if (x0 <= a + 2 && x1 >= b - 1) return true;
  }
  for (const [x, y] of all('E')) {
    const mv = movers[`${x},${y}`];
    if (!mv) continue;
    if (y + mv.range >= 8 && x <= a + 2 && x + 1 >= b - 1) return true;
  }
  return false;
}

const pits = [];
for (let x = 0; x < W; ) {
  if (at(x, 11) !== '.') { x++; continue; }
  let x1 = x;
  while (x1 < W && at(x1, 11) === '.') x1++;
  pits.push([x, x1 - 1]);
  x = x1;
}

for (const [a, b] of pits) {
  const w = b - a + 1;
  if (w <= 3) continue;
  const hasTokenTarget =
    w === 4 &&
    Object.entries(targets).some(
      ([tc, pit]) => pit === a && Number(tc) < a && all('t').some(([tx]) => tx === Number(tc)),
    );
  if (hasTokenTarget) continue;
  if (pitCoveredByMover(a, b)) continue;
  err(`abismo ${a}-${b} (${w} tiles) sem terminal 't' (para vão de 4) nem mover p/E cobrindo o vão`);
}
notes.push(`abismos: ${pits.map(([a, b]) => `${a}-${b}`).join(', ')}`);

for (const [tc, pit] of Object.entries(targets)) {
  const tCol = Number(tc);
  if (!all('t').some(([tx]) => tx === tCol)) err(`LEVEL8_PLATFORM_TARGETS[${tc}]: sem terminal 't' na coluna ${tc}`);
  if (tCol >= pit) err(`LEVEL8_PLATFORM_TARGETS[${tc}]: terminal 't' (${tCol}) deve estar antes do abismo (${pit})`);
  for (let x = pit; x < pit + 4; x++) {
    if (at(x, 11) !== '.') err(`plataforma-token da coluna ${tc} aponta para ${pit}, mas ${x},11 não é abismo`);
  }
}

const fwCols = [...new Set(all('F').map(([x]) => x))].sort((a, b) => a - b);
const openableFwCols = new Set();
for (const x of fwCols) {
  for (let y = 7; y <= 10; y++) {
    if (at(x, y) !== 'F') err(`firewall em ${x}: linha ${y} não é 'F'`);
  }
  const hasTerminal = all('f').some(([fx, fy]) => fx < x && Math.hypot(x - fx, 10 - fy) <= 10);
  if (!hasTerminal) err(`firewall em ${x} sem terminal 'f' anterior dentro do alcance (≤ 10 tiles)`);
  else openableFwCols.add(x);
}
notes.push(`firewalls nas colunas: ${fwCols.join(', ')}`);

// ── 5. Arena do Chefe (cols 230..249) ────────────────────────────────────────
for (let x = 230; x <= 248; x++) {
  if (at(x, 11) !== '=') err(`Arena do Chefe: esperado '=' na linha 11, col ${x} (achado '${at(x, 11)}')`);
}
for (let y = 0; y < 14; y++) {
  if (at(249, y) !== 'R') err(`Arena do Chefe: esperado parede 'R' em 249,${y} (achado '${at(249, y)}')`);
}
for (let y = 0; y <= 6; y++) {
  if (at(230, y) !== 'R') err(`Arena do Chefe: esperado 'R' na porta 230,${y} (achado '${at(230, y)}')`);
}
for (let y = 7; y <= 10; y++) {
  if (at(230, y) !== '.') err(`Arena do Chefe: esperado '.' aberto na porta 230,${y} (achado '${at(230, y)}')`);
}
for (const x of [233, 234, 235, 244, 245, 246]) {
  if (at(x, 8) !== '-') err(`Arena do Chefe: esperado plataforma '-' em ${x},8 (achado '${at(x, 8)}')`);
}
if (at(240, 10) !== 'G') err(`Arena do Chefe: esperado objetivo 'G' em 240,10 (achado '${at(240, 10)}')`);

// ── 6. Alcançabilidade BFS 2D ───────────────────────────────────────────────
const virt = rows.map((r) => [...r]);
for (const [x, y] of all('F')) {
  if (openableFwCols.has(x)) virt[y][x] = '.';
}
for (const pit of Object.values(targets)) {
  for (let x = pit; x < pit + 4; x++) {
    if (!'=#BTHR'.includes(virt[10][x])) virt[10][x] = '-';
  }
}
for (const [x, y] of all('p')) {
  const mv = movers[`${x},${y}`];
  if (!mv) continue;
  for (let cx = x; cx <= x + mv.range + 1 && cx < W; cx++) {
    if (!'=#BTHR'.includes(virt[y][cx])) virt[y][cx] = '-';
  }
}
for (const [x, y] of all('E')) {
  const mv = movers[`${x},${y}`];
  if (!mv) continue;
  for (let cy = y; cy <= y + mv.range && cy < H - 1; cy++) {
    for (let cx = x; cx <= x + 1 && cx < W; cx++) {
      if (!'=#BTHR'.includes(virt[cy][cx])) virt[cy][cx] = '-';
    }
  }
}

const vat = (x, y) => virt[y]?.[x] ?? '.';
const vsolid = (x, y) => '=#BTFHR'.includes(vat(x, y));
const standable = (x, y) =>
  x >= 0 &&
  x < W &&
  y >= 1 &&
  y < H - 1 &&
  !vsolid(x, y) &&
  vat(x, y) !== '^' &&
  (vsolid(x, y + 1) || vat(x, y + 1) === '-');

function bfs(sx, sy) {
  const seen = new Set([`${sx},${sy}`]);
  const q = [[sx, sy]];
  while (q.length) {
    const [x, y] = q.pop();
    const push = (nx, ny) => {
      const k = `${nx},${ny}`;
      if (standable(nx, ny) && !seen.has(k)) {
        seen.add(k);
        q.push([nx, ny]);
      }
    };
    for (const dx of [-1, 1]) {
      push(x + dx, y);
      for (let ny = y + 1; ny < H - 1; ny++) {
        if (standable(x + dx, ny)) {
          push(x + dx, ny);
          break;
        }
      }
    }
    // Pulo conservador: até 3 tiles na vertical (|dx|<=1 com teto livre), até 4 colunas na horizontal
    for (let dx = -4; dx <= 4; dx++) {
      for (let dy = -3; dy <= 0; dy++) {
        if (dx === 0 && dy === 0) continue;
        if (dy === -3 && Math.abs(dx) > 1) continue;
        if (dy === -3 && (vsolid(x, y - 1) || vsolid(x, y - 2) || vsolid(x + dx, y - 1) || vsolid(x + dx, y - 2))) continue;
        if (Math.abs(dx) === 4 && dy !== 0) continue;
        if (Math.abs(dx) === 3 && dy < -1) continue;
        push(x + dx, y + dy);
      }
    }
  }
  return seen;
}

if (all('P').length) {
  const [px, py] = all('P')[0];
  const reach = bfs(px, py);
  const reached = (x, y) => reach.has(`${x},${y}`) || reach.has(`${x - 1},${y}`) || reach.has(`${x + 1},${y}`);

  for (const c of 'KGtfrnoO') {
    for (const [x, y] of all(c)) {
      if (!reached(x, y)) err(`'${c}' em ${x},${y} inalcançável a partir de P`);
    }
  }
  for (const [x, y] of all('k')) {
    let ok = false;
    for (let dy = 0; dy <= 3 && !ok; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (reach.has(`${x + dx},${y + dy}`)) ok = true;
      }
    }
    if (!ok) err(`Chave de API 'k' em ${x},${y} inalcançável`);
  }
  let coinsOk = 0;
  for (const [x, y] of all('m')) {
    let ok = false;
    for (let dy = -1; dy <= 3 && !ok; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (reach.has(`${x + dx},${y + dy}`)) ok = true;
      }
    }
    if (ok) coinsOk++;
    else err(`moeda 'm' em ${x},${y} intocável`);
  }
  for (const c of 'BTW') {
    for (const [x, y] of all(c)) {
      let ok = false;
      for (let dy = 1; dy <= 3 && !ok; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (reach.has(`${x + dx},${y + dy}`)) ok = true;
        }
      }
      if (!ok) err(`bloco '${c}' em ${x},${y} insocável`);
    }
  }
  notes.push(`moedas tocáveis: ${coinsOk}/${n('m')}; apoios alcançados: ${reach.size}`);
}

// ── 7. Regra térmica ────────────────────────────────────────────────────────
const coolerCols = new Set([...all('o'), ...all('O')].map(([x]) => x));
const cpCols = new Set(all('K').map(([x]) => x));
let temp = 20;
let peak = 20;
for (let x = 0; x < W; x++) {
  if (coolerCols.has(x)) temp = 0;
  if (cpCols.has(x)) temp = Math.min(temp, 20);
  let rate = -4;
  for (const z of zones) {
    if (x >= z.fromCol && x <= z.toCol) rate = z.kind === 'hot' ? z.rate : -z.rate;
  }
  temp = Math.max(0, temp + rate * (16 / 95));
  peak = Math.max(peak, temp);
  if (temp >= 95) err(`regra térmica: temperatura ${temp.toFixed(1)}° >= 95° na coluna ${x}`);
}
notes.push(`pico térmico na travessia a 95px/s: ${peak.toFixed(1)}° (< 95°)`);

// ── 8. Simulação determinística da Boss Fight ───────────────────────────────
const { createLevel8 } = await import('../src/game/level.ts');
const { Tile } = await import('../src/core/types.ts');

function runBossFightSimulation() {
  const lv = createLevel8();
  const pending = [];
  let hurtCalls = 0;
  let winCalled = false;
  let dizzyWindow = false;
  let slamLandTimer = -1;

  const state = {
    scene: 'playing',
    sceneTime: 0,
    score: 0,
    lives: 3,
    coins: 0,
    hydration: 3,
    maxHydration: 3,
    elapsed: 0,
    timeBonus: 0,
    muted: false,
    levelIndex: 7,
    air: 5,
    maxAir: 5,
    ribbons: 0,
    ribbonsTotal: 0,
    temperature: 20,
    apiKeys: 0,
    apiKeysTotal: 3,
    darkTime: 0,
    bossActive: false,
    bossHp: 0,
    bossMaxHp: 0,
    bossDefeated: false,
    difficulty: 'normal',
    bonus: { active: false, coins: 0, target: 20, stage: 1, cleared: false, endedByCheckpoint: false },
    rideHits: 0,
    gravDeaths: 0,
    levelSelectUnlocked: false,
    levelSelectCursor: 0,
  };

  const world = {
    level: lv,
    entities: lv.createEntities(),
    camera: { x: 230 * 16, y: 0 },
    state,
    time: 0,
    audio: {
      play(name) {
        if (name === 'boss_slam') slamLandTimer = 0;
      },
      startMusic() {},
      stopMusic() {},
      setMuted() {},
      unlock() {},
      muted: false,
    },
    player: {
      x: 233 * 16,
      y: 10 * 16 - 20,
      w: 10,
      h: 20,
      vx: 0,
      vy: 0,
      facing: 1,
      state: 'idle',
      onGround: true,
      invuln: 0,
      dead: false,
      hurt() { hurtCalls++; },
      kill() {},
      heal() { return 0; },
      refillAir() {},
      shove() {},
    },
    spawn(e) { pending.push(e); },
    fx(kind) {
      if (kind === 'dust') dizzyWindow = true;
    },
    shake() {},
    addScore() {},
    addCoin() {},
    addRibbon() {},
    addApiKey() {},
    lockBossCamera() {},
    win() {
      winCalled = true;
      state.scene = 'winning';
    },
  };

  const dt = 1 / 60;
  const step = () => {
    world.time += dt;
    if (slamLandTimer >= 0) {
      slamLandTimer += dt;
      if (slamLandTimer >= 0.46) {
        dizzyWindow = true;
        slamLandTimer = -1;
      }
    }
    for (const e of world.entities) {
      if (!e.dead) e.update(dt, world);
    }
    if (pending.length) {
      world.entities.push(...pending.splice(0));
    }
    for (let i = world.entities.length - 1; i >= 0; i--) {
      if (world.entities[i].dead) world.entities.splice(i, 1);
    }
  };

  // Passo 1: muse_goal instancia muse_boss; Passo 2: boss detecta Pardo em col 233
  step();
  step();

  const boss = world.entities.find((e) => e.kind === 'muse_boss');
  const goal = world.entities.find((e) => e.kind === 'muse_goal');
  if (!boss || !goal) {
    err('boss fight: muse_boss ou muse_goal não instanciados');
    return;
  }

  for (let ty = 7; ty <= 10; ty++) {
    if (lv.tileAt(230, ty) !== Tile.Firewall) {
      err(`boss fight: porta em 230,${ty} não fechou para Tile.Firewall`);
    }
  }
  if (!state.bossActive) err('boss fight: bossActive !== true após entrar na arena');
  if (state.bossHp !== 6) err(`boss fight: bossHp inicial ${state.bossHp} !== 6`);

  let punchesLanded = 0;
  let sawOverclock = false;
  let invulnChecked = false;
  const maxFrames = 60 * 60; // até 60s simulados

  for (let f = 0; f < maxFrames && !state.bossDefeated; f++) {
    step();

    if (state.bossHp === 3 && !sawOverclock) {
      sawOverclock = true;
      const before = hurtCalls;
      boss.onTouchPlayer?.(world);
      if (hurtCalls !== before) err('boss fight: onTouchPlayer causou dano durante transição de Overclock');
    }

    if (dizzyWindow) {
      const before = hurtCalls;
      boss.onTouchPlayer?.(world);
      if (hurtCalls !== before) err(`boss fight: onTouchPlayer causou dano em 'dizzy' (soco ${punchesLanded + 1})`);

      if (boss.onPunch?.(world, 1)) {
        punchesLanded++;
        dizzyWindow = false;
        if (!invulnChecked) {
          invulnChecked = true;
          if (boss.onPunch?.(world, 1)) {
            err('boss fight: soco consecutivo imediato deveria ser bloqueado por invuln/transição');
          }
        }
      }
    }
  }

  // Um passo extra para limpar entidades marcadas como dead
  step();

  if (punchesLanded !== 6) err(`boss fight: ${punchesLanded} socos conectados != 6`);
  if (!sawOverclock) err('boss fight: transição Fase 1 -> Fase 2 Overclock (HP=3) não observada');
  if (!state.bossDefeated) err('boss fight: bossDefeated !== true após 6 socos');
  if (state.bossActive) err('boss fight: bossActive continua true após derrota');
  if (state.bossHp !== 0) err(`boss fight: bossHp ${state.bossHp} !== 0 após derrota`);

  const leftoverProjectiles = world.entities.filter((e) => e.kind === 'boss_token' || e.kind === 'boss_wave');
  if (leftoverProjectiles.length) {
    err(`boss fight: ${leftoverProjectiles.length} projétil(is) boss_token/boss_wave não removidos após derrota`);
  }

  goal.onTouchPlayer?.(world);
  if (!winCalled || state.scene !== 'winning') {
    err('boss fight: tocar muse_goal após derrota não acionou world.win()');
  }
  notes.push(`boss fight ok: ${punchesLanded}/6 socos, 0 dano em dizzy/overclock, win() acionado`);
}

runBossFightSimulation();

if (process.argv.includes('--print')) console.log(rows.join('\n'));
for (const m of notes) console.log(`  · ${m}`);
if (errors.length) {
  console.error(`\n✗ check-level8: ${errors.length} erro(s)`);
  for (const e of errors) console.error(`  - ${e}`);
}

// ── 9. Gotas d'água ─────────────────────────────────────────────────────────
await validarGotas('createLevel8', 'fase8');

if (errors.length) process.exit(1);
console.log('✓ check-level8: mapa 250x14, verticalidade, BFS, regra térmica, boss fight e gotas ok');
