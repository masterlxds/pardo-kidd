import type { Entity, Rect, World } from '../core/types';
import { TILE } from '../core/constants';
import { moveBody } from '../core/physics';
import { drawText } from '../gfx/font';

/**
 * Inimigos da Fase 8 — Data Center Infinito (gdd_bestiario_fase8.md §1).
 * `footY` é a superfície de referência (topo do piso/rack onde o marcador está):
 * terrestres nascem com os pés em `footY`; chatbot e moderador pairam acima dele.
 */
export type DatacenterEnemyKind = 'chatbot' | 'crawler' | 'moderador' | 'gpu' | 'agente' | 'clone';

type Dir = 1 | -1;

const GRAV = 900;
const MAX_FALL = 360;
const PROJ_GRAV = 520;

interface SpriteRef {
  name: string;
  frame: number;
  flip: boolean;
  /** deslocamento visual em px (glitch do clone) */
  dx?: number;
  alpha?: number;
}

/**
 * Resultado de soco:
 * - 'kill': derrota (arremesso ou estouro, conforme o inimigo)
 * - 'stun': soco conecta sem pontuar (1º soco de gpu/agente)
 * - 'bounce': soco rebatido (retorna false em onPunch)
 */
type PunchOutcome = 'kill' | 'stun' | 'bounce';

interface EnemyAi {
  update(e: Entity, dt: number, world: World): void;
  sprite(): SpriteRef;
  onHit?(e: Entity, dir: Dir, world: World): PunchOutcome;
  /** chamado na morte, antes dos pontos (fx/sfx/efeitos específicos) */
  onDeath?(e: Entity, world: World): void;
  harmless?(): boolean;
  drawExtra?(ctx: CanvasRenderingContext2D, e: Entity, world: World): void;
}

interface Thrown {
  rot: number;
  spin: number;
  dir: Dir;
}

const cx = (r: Rect): number => r.x + r.w / 2;
const feetY = (r: Rect): number => r.y + r.h;

/** Fase determinística [0..1) a partir da posição para dessincronizar ciclos. */
function phase01(x: number, y: number): number {
  const v = Math.sin(x * 0.0713 + y * 0.0539) * 43758.5453;
  return v - Math.floor(v);
}

/** Empurra levemente em X no 1º frame caso uma hitbox mais larga que 16px nasça encostada em parede. */
function unstuckSpawnX(e: Entity, world: World): void {
  const r0 = Math.floor(e.y / TILE);
  const r1 = Math.floor((e.y + e.h - 0.001) / TILE);
  const txL = Math.floor(e.x / TILE);
  const txR = Math.floor((e.x + e.w - 0.001) / TILE);
  if (txL >= txR) return;
  let solidL = false;
  let solidR = false;
  for (let ty = r0; ty <= r1; ty++) {
    if (world.level.isSolid(txL, ty)) solidL = true;
    if (world.level.isSolid(txR, ty)) solidR = true;
  }
  if (solidL && !solidR) e.x = (txL + 1) * TILE;
  else if (solidR && !solidL) e.x = txR * TILE - e.w;
}

/** Há chão seguro (sólido ou one-way) à frente-abaixo e sem perigo (`isHazard`) à frente? */
function safeGroundAhead(e: Entity, dir: Dir, world: World): boolean {
  const ax = dir > 0 ? e.x + e.w + 1 : e.x - 1;
  const tx = Math.floor(ax / TILE);
  const tyBelow = Math.floor((e.y + e.h + 1) / TILE);
  if (!world.level.isSolid(tx, tyBelow) && !world.level.isOneWay(tx, tyBelow)) return false;
  if (world.level.isHazard(tx, tyBelow)) return false;
  const r0 = Math.floor(e.y / TILE);
  const r1 = Math.floor((e.y + e.h - 0.001) / TILE);
  for (let ty = r0; ty <= r1; ty++) {
    if (world.level.isHazard(tx, ty)) return false;
  }
  return true;
}

function fall(e: Entity, dt: number, world: World) {
  e.vy = Math.min(e.vy + GRAV * dt, MAX_FALL);
  return moveBody(e, world.level, dt);
}

function guardDead(e: Entity, world: World): void {
  if (e.y > world.level.heightPx + 60) e.dead = true;
}

const playing = (world: World): boolean => !world.player.dead && world.state.scene === 'playing';

/**
 * Monta a entidade de um inimigo do data center.
 * death 'throw' arremessa girando (molde da Fase 6); 'pop' estoura no lugar (chatbot/clone/gpu).
 */
function buildDatacenterEnemy(
  kind: DatacenterEnemyKind,
  x: number,
  y: number,
  w: number,
  h: number,
  points: number,
  death: 'throw' | 'pop',
  makeAi: (e: Entity) => EnemyAi,
): Entity {
  let thrown: Thrown | null = null;
  let ai!: EnemyAi;

  const e: Entity = {
    kind,
    dead: false,
    x,
    y,
    w,
    h,
    vx: 0,
    vy: 0,
    update(dt, world) {
      if (thrown) {
        e.vy = Math.min(e.vy + GRAV * dt, 520);
        e.x += e.vx * dt;
        e.y += e.vy * dt;
        thrown.rot += thrown.spin * dt;
        if (e.y > world.level.heightPx + 60) e.dead = true;
        return;
      }
      ai.update(e, dt, world);
    },
    draw(ctx, world) {
      const s = ai.sprite();
      const size = world.sprites.size(s.name);
      const sx = e.x + e.w / 2 - size.w / 2 + (s.dx ?? 0);
      const sy = e.y + e.h - size.h;
      ctx.save();
      if (s.alpha !== undefined) ctx.globalAlpha = s.alpha;
      if (thrown) {
        ctx.translate(Math.round(e.x + e.w / 2), Math.round(e.y + e.h / 2));
        ctx.rotate(thrown.rot);
        world.sprites.draw(ctx, s.name, s.frame, -size.w / 2, -size.h / 2, thrown.dir < 0);
      } else {
        world.sprites.draw(ctx, s.name, s.frame, sx, sy, s.flip);
      }
      ctx.restore();
      if (!thrown) ai.drawExtra?.(ctx, e, world);
    },
    onPunch(world, dir) {
      if (thrown || e.dead) return false;
      if (ai.onHit) {
        const res = ai.onHit(e, dir, world);
        if (res === 'bounce') return false;
        if (res === 'stun') return true;
      }
      ai.onDeath?.(e, world);
      world.addScore(points, cx(e), e.y);
      if (death === 'pop') {
        e.dead = true;
      } else {
        thrown = { rot: 0, spin: dir * 12, dir };
        e.vx = dir * 150;
        e.vy = -210;
      }
      return true;
    },
    onTouchPlayer(world) {
      if (thrown || e.dead || world.player.dead || ai.harmless?.()) return;
      world.player.hurt(world, cx(e), 1);
    },
  };

  ai = makeAi(e);
  return e;
}

// ── Projéteis socáveis (+10 pts) ─────────────────────────────────────────────────────

/** Exclamação do moderador: cai em linha reta, fere 1 gota, some no chão. */
function createExclamacao(spawnCx: number, spawnTop: number): Entity {
  let t = 0;
  const d: Entity = {
    kind: 'exclamacao',
    dead: false,
    x: spawnCx - 4,
    y: spawnTop,
    w: 8,
    h: 12,
    vx: 0,
    vy: 30,
    update(dt, world) {
      t += dt;
      d.vy = Math.min(d.vy + 700 * dt, 280);
      const c = moveBody(d, world.level, dt);
      if (c.bottom || c.top || c.left || c.right) {
        world.fx('debris', cx(d), feetY(d));
        d.dead = true;
      } else if (d.y > world.level.heightPx + 60) {
        d.dead = true;
      }
    },
    draw(ctx, world) {
      world.sprites.draw(ctx, 'exclamacao', Math.floor(t / 0.12) % 2, d.x, d.y);
    },
    onPunch(world) {
      if (d.dead) return false;
      d.dead = true;
      world.fx('debris', cx(d), d.y + d.h / 2);
      world.addScore(10, cx(d), d.y);
      return true;
    },
    onTouchPlayer(world) {
      if (d.dead || world.player.dead) return;
      d.dead = true;
      world.player.hurt(world, cx(d), 1);
    },
  };
  return d;
}

/** Faísca da GPU: arco com gravidade, fere 1 gota, some ao bater em sólido. */
function createFaisca(spawnCx: number, spawnCy: number, vx: number, vy: number): Entity {
  let t = 0;
  let trail = 0;
  const d: Entity = {
    kind: 'faisca',
    dead: false,
    x: spawnCx - 4,
    y: spawnCy - 4,
    w: 8,
    h: 8,
    vx,
    vy,
    update(dt, world) {
      t += dt;
      trail -= dt;
      if (trail <= 0) {
        trail = 0.09;
        world.fx('sparkle', cx(d), d.y + d.h / 2);
      }
      d.vy = Math.min(d.vy + PROJ_GRAV * dt, MAX_FALL);
      const c = moveBody(d, world.level, dt);
      if (c.bottom || c.top || c.left || c.right) {
        world.fx('sparkle', cx(d), d.y + d.h / 2);
        d.dead = true;
      } else if (d.y > world.level.heightPx + 60 || d.x < -24 || d.x > world.level.widthPx + 24) {
        d.dead = true;
      }
    },
    draw(ctx, world) {
      world.sprites.draw(ctx, 'faisca', Math.floor(t / 0.08) % 2, d.x, d.y, d.vx < 0);
    },
    onPunch(world) {
      if (d.dead) return false;
      d.dead = true;
      world.fx('sparkle', cx(d), d.y + d.h / 2);
      world.addScore(10, cx(d), d.y);
      return true;
    },
    onTouchPlayer(world) {
      if (d.dead || world.player.dead) return;
      d.dead = true;
      world.player.hurt(world, cx(d), 1);
    },
  };
  return d;
}

// ── 1. Chatbot Tagarela: flutua ~1 tile do chão, patrulha ±3 tiles, acelera ao ver o Pardo ──
function chatbotAi(e: Entity, homeCx: number, footY: number): EnemyAi {
  const LEASH = 3 * TILE;
  const RUSH_LEASH = 5 * TILE;
  const baseY = footY - 25; // hitbox 12 de altura: base ~13px acima do piso (centro ~1 tile), socável em pé
  let dir: Dir = phase01(homeCx, footY) < 0.5 ? -1 : 1;
  let t = phase01(homeCx, footY) * 10;
  let rushT = 0;
  let rushCd = 0;

  return {
    update(_e, dt, world) {
      t += dt;
      rushCd = Math.max(0, rushCd - dt);
      const p = world.player;
      const dx = cx(p) - cx(e);

      if (rushT > 0) {
        rushT -= dt;
      } else if (playing(world) && rushCd <= 0 && Math.abs(dx) <= 6 * TILE && Math.abs(feetY(p) - footY) <= 3 * TILE) {
        rushT = 1;
        rushCd = 2.2; // 1s de arrancada + respiro patrulhando antes de acelerar de novo
        dir = dx >= 0 ? 1 : -1;
      }

      const rushing = rushT > 0;
      if (!rushing) {
        if (cx(e) - homeCx > LEASH) dir = -1;
        else if (homeCx - cx(e) > LEASH) dir = 1;
      }
      const speed = rushing ? 55 : 30;
      let nx = e.x + dir * speed * dt;
      // não atravessa parede nem foge do território na arrancada
      const aheadX = dir > 0 ? nx + e.w : nx;
      const wallTx = Math.floor(aheadX / TILE);
      const wallTy = Math.floor((e.y + e.h / 2) / TILE);
      if (world.level.isSolid(wallTx, wallTy)) {
        dir = (dir * -1) as Dir;
        rushT = 0;
        nx = e.x;
      } else if (rushing && Math.abs(nx + e.w / 2 - homeCx) > RUSH_LEASH) {
        nx = homeCx + dir * RUSH_LEASH - e.w / 2;
        rushT = 0;
      }
      e.x = nx;
      e.vx = dir * speed;
      e.y = baseY + Math.sin(t * 3.2) * 3;
      e.vy = 0;
    },
    sprite() {
      const rate = rushT > 0 ? 0.08 : 0.18;
      return { name: 'chatbot', frame: Math.floor(t / rate) % 2, flip: dir < 0 };
    },
    onDeath(_e, world) {
      world.audio.play('chat_pop');
      world.fx('sparkle', cx(e), e.y + e.h / 2);
      world.fx('debris', cx(e), e.y + e.h / 2);
    },
  };
}

// ── 2. Crawler de Dados: corre no chão a 70 px/s, vira em bordas/paredes, território ±6 tiles ──
function crawlerAi(e: Entity, homeCx: number): EnemyAi {
  const LEASH = 6 * TILE;
  let dir: Dir = phase01(homeCx, e.y) < 0.5 ? -1 : 1;
  let t = 0;
  let spawned = false;
  return {
    update(_e, dt, world) {
      if (!spawned) {
        spawned = true;
        unstuckSpawnX(e, world);
      }
      t += dt;
      if (cx(e) - homeCx > LEASH) dir = -1;
      else if (homeCx - cx(e) > LEASH) dir = 1;
      e.vx = dir * 70;
      const c = fall(e, dt, world);
      if (c.left || c.right) dir = c.left ? 1 : -1;
      else if (c.bottom && !safeGroundAhead(e, dir, world)) dir = (dir * -1) as Dir;
      guardDead(e, world);
    },
    sprite() {
      return { name: 'crawler', frame: Math.floor(t / 0.09) % 2, flip: dir < 0 };
    },
  };
}

// ── 3. Drone de Moderação: senoide lenta ±4 tiles, pisca 0,5s e solta exclamação ──────
function moderadorAi(e: Entity, homeCx: number, footY: number): EnemyAi {
  const LEASH = 4 * TILE;
  const baseY = footY - 36 - e.h; // base do drone ~36px acima do piso, senoide de ±10px
  let dir: Dir = phase01(homeCx, footY) < 0.5 ? -1 : 1;
  let t = phase01(homeCx, footY) * 2.4;
  let warnT = 0;
  let cooldown = 0.4 + phase01(homeCx, footY) * 0.8;

  return {
    update(_e, dt, world) {
      t += dt;
      cooldown = Math.max(0, cooldown - dt);
      const p = world.player;
      const dx = cx(p) - cx(e);

      if (warnT > 0) {
        // paira no lugar piscando (telegraph) e solta a exclamação
        warnT -= dt;
        e.vx = 0;
        if (warnT <= 0) {
          world.spawn(createExclamacao(cx(e), feetY(e) + 1));
          cooldown = 1.1; // +0,5s do próximo aviso = ~1,6s entre quedas
        }
      } else {
        if (cx(e) - homeCx > LEASH) dir = -1;
        else if (homeCx - cx(e) > LEASH) dir = 1;
        e.vx = dir * 26;
        e.x += e.vx * dt;
        const aheadX = dir > 0 ? e.x + e.w : e.x;
        if (world.level.isSolid(Math.floor(aheadX / TILE), Math.floor((e.y + e.h / 2) / TILE))) {
          dir = (dir * -1) as Dir;
        }
        if (
          playing(world) &&
          cooldown <= 0 &&
          Math.abs(dx) <= 4 * TILE &&
          feetY(p) > feetY(e)
        ) {
          warnT = 0.5;
          dir = dx >= 0 ? 1 : -1;
          world.audio.play('beep');
        }
      }
      e.y = baseY + Math.sin((t / 2.4) * Math.PI * 2) * 10;
      e.vy = 0;
    },
    sprite() {
      if (warnT > 0) return { name: 'moderador', frame: Math.floor(t / 0.08) % 2, flip: dir < 0 };
      return { name: 'moderador', frame: Math.floor(t / 0.16) % 2, flip: dir < 0 };
    },
  };
}

// ── 4. GPU Superaquecida: fixa, cospe faísca em arco; 1º soco vira gpu_brava ──────────
function gpuAi(e: Entity): EnemyAi {
  let brava = false;
  let t = phase01(e.x, e.y) * 10;
  let timer = 1.2 + phase01(e.x, e.y) * 1.2;
  let telegraphed = false;
  let face: Dir = -1;

  const interval = (): number => (brava ? 1.6 : 2.4);

  return {
    update(_e, dt, world) {
      t += dt;
      e.vx = 0;
      e.vy = 0;
      const p = world.player;
      const dx = cx(p) - cx(e);
      if (!p.dead && Math.abs(dx) > 1) face = dx >= 0 ? 1 : -1;

      if (playing(world) && Math.abs(dx) <= 8 * TILE && Math.abs(feetY(p) - feetY(e)) <= 5 * TILE) {
        timer -= dt;
        if (timer <= 0.4 && !telegraphed) {
          telegraphed = true;
          world.fx('sparkle', cx(e) + face * 10, e.y + 4);
        }
        if (timer <= 0) {
          timer = interval();
          telegraphed = false;
          // arco mirado na posição atual do Pardo (ele desvia andando)
          const sx = cx(e) + face * 11;
          const sy = e.y + 4;
          const tx = cx(p);
          const ty = p.y + p.h / 2;
          const flight = Math.min(1.15, Math.max(0.55, Math.abs(tx - sx) / 110));
          const vx = Math.max(-150, Math.min(150, (tx - sx) / flight));
          const vy = Math.max(-260, Math.min(40, (ty - sy - 0.5 * PROJ_GRAV * flight * flight) / flight));
          world.audio.play('throw');
          world.spawn(createFaisca(sx, sy, vx, vy));
        }
      } else {
        // fora de alcance: segura o ciclo pronto, sem disparar no vazio
        timer = Math.min(Math.max(timer, 0.5), interval());
        telegraphed = false;
      }
    },
    sprite() {
      const name = brava ? 'gpu_brava' : 'gpu';
      const frame = telegraphed ? 1 : Math.floor(t / 0.14) % 2;
      return { name, frame, flip: face < 0 };
    },
    onHit(_e, _dir, world) {
      if (brava) return 'kill';
      // dissipador quebra: para de esquentar a zona (game.ts só aquece kind 'gpu') e acelera
      brava = true;
      e.kind = 'gpu_brava';
      timer = Math.min(timer, 1.2);
      telegraphed = false;
      world.audio.play('break');
      world.fx('debris', cx(e), e.y + 6);
      world.shake(2, 0.12);
      return 'stun';
    },
    onDeath(_e, world) {
      world.state.temperature = 0;
      world.audio.play('cooler_burst');
      world.fx('splash', cx(e), e.y + e.h / 2);
      world.fx('sparkle', cx(e), e.y + e.h / 2);
    },
  };
}

// ── 5. Agente Autônomo: patrulha, pensa 0,7s, dash 150 px/s, descansa vulnerável ──────
function agenteAi(e: Entity, homeCx: number): EnemyAi {
  type State = 'patrol' | 'think' | 'dash' | 'rest' | 'stun';
  const LEASH = 4 * TILE;
  let state: State = 'patrol';
  let dir: Dir = phase01(homeCx, e.y) < 0.5 ? -1 : 1;
  let timer = 0;
  let t = 0;
  let hits = 0;
  let spawned = false;

  return {
    update(_e, dt, world) {
      if (!spawned) {
        spawned = true;
        unstuckSpawnX(e, world);
      }
      t += dt;
      const p = world.player;
      const dx = cx(p) - cx(e);

      if (state === 'patrol') {
        if (cx(e) - homeCx > LEASH) dir = -1;
        else if (homeCx - cx(e) > LEASH) dir = 1;
        e.vx = dir * 24;
        const c = fall(e, dt, world);
        if (c.left || c.right) dir = c.left ? 1 : -1;
        else if (c.bottom && !safeGroundAhead(e, dir, world)) dir = (dir * -1) as Dir;
        if (
          c.bottom &&
          playing(world) &&
          Math.abs(dx) <= 7 * TILE &&
          Math.abs(feetY(p) - feetY(e)) <= 20
        ) {
          state = 'think';
          timer = 0.7;
          dir = dx >= 0 ? 1 : -1; // direção travada: sair da linha durante o pensamento funciona
          e.vx = 0;
          world.audio.play('beep');
        }
      } else if (state === 'think') {
        e.vx = 0;
        fall(e, dt, world);
        timer -= dt;
        if (timer <= 0) {
          state = 'dash';
          timer = 0.5;
          world.fx('dust', cx(e) - dir * 8, feetY(e), (dir * -1) as Dir);
        }
      } else if (state === 'dash') {
        if (!safeGroundAhead(e, dir, world)) {
          e.vx = 0;
          fall(e, dt, world);
          state = 'rest';
          timer = 1;
        } else {
          e.vx = dir * 150;
          const c = fall(e, dt, world);
          timer -= dt;
          if (c.left || c.right || (c.bottom && !safeGroundAhead(e, dir, world)) || timer <= 0) {
            e.vx = 0;
            state = 'rest';
            timer = 1;
          }
        }
      } else if (state === 'rest') {
        e.vx = 0;
        fall(e, dt, world);
        timer -= dt;
        if (timer <= 0) {
          state = 'patrol';
          dir = (dir * -1) as Dir;
        }
      } else {
        // stun: knockback curto que decai, sem cair de bordas
        e.vx *= Math.max(0, 1 - 10 * dt);
        if (Math.abs(e.vx) > 1) {
          const sd: Dir = e.vx > 0 ? 1 : -1;
          if (!safeGroundAhead(e, sd, world)) e.vx = 0;
        } else {
          e.vx = 0;
        }
        fall(e, dt, world);
        timer -= dt;
        if (timer <= 0) state = 'patrol';
      }

      guardDead(e, world);
    },
    sprite() {
      if (state === 'think' || state === 'rest' || state === 'stun') {
        return { name: 'agente', frame: 0, flip: dir < 0 };
      }
      const rate = state === 'dash' ? 0.07 : 0.22;
      return { name: 'agente', frame: Math.floor(t / rate) % 2, flip: dir < 0 };
    },
    onHit(_e, punchDir, world) {
      if (hits >= 1) return 'kill';
      hits++;
      state = 'stun';
      timer = 0.8;
      dir = (punchDir * -1) as Dir;
      e.vx = safeGroundAhead(e, punchDir, world) ? punchDir * 70 : 0;
      e.vy = -30;
      world.audio.play('stun');
      world.fx('debris', cx(e), e.y + 4);
      return 'stun';
    },
    harmless: () => state === 'rest' || state === 'stun',
    drawExtra(ctx, _e, _world) {
      if (state !== 'think') return;
      // balãozinho de pensamento enchendo: '.' → '..' → '...'
      const progress = 1 - timer / 0.7;
      const dots = '.'.repeat(1 + Math.min(2, Math.floor(progress * 3)));
      const bw = 22;
      const bh = 11;
      const bx = Math.round(cx(e) - bw / 2);
      const by = Math.round(e.y - bh - 6);
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillRect(Math.round(cx(e)) - 1, by + bh, 2, 2);
      ctx.fillRect(Math.round(cx(e)) - 1, by + bh + 3, 1, 1);
      ctx.strokeStyle = '#2a1a4a';
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
      ctx.restore();
      drawText(ctx, dots, cx(e), by + 2, { color: '#2a1a4a', align: 'center' });
    },
  };
}

// ── 6. Clone Alucinado: imita o Pardo espelhado, com ~0,8s de atraso ─────────────────
interface CloneSample {
  t: number;
  pcx: number;
  vy: number;
  onGround: boolean;
  facing: Dir;
}

function cloneAi(e: Entity, homeCx: number): EnemyAi {
  const DELAY = 0.8;
  const LEASH = 4 * TILE;
  let t = 0;
  let active = false;
  let baseCx = 0;
  let samples: CloneSample[] = [];
  let prevDelayed: CloneSample | null = null;
  let grounded = false;
  let face: Dir = -1;
  let spawned = false;

  return {
    update(_e, dt, world) {
      if (!spawned) {
        spawned = true;
        unstuckSpawnX(e, world);
      }
      t += dt;
      const p = world.player;
      const dx = cx(p) - cx(e);

      if (!active && playing(world) && Math.abs(dx) <= 10 * TILE) {
        // ativa: o deslocamento atrasado é medido a partir daqui (clone parado nos 1ºs 0,8s)
        active = true;
        baseCx = cx(p);
        samples = [];
        prevDelayed = null;
      } else if (active && Math.abs(dx) > 14 * TILE) {
        active = false;
        samples = [];
        prevDelayed = null;
      }

      if (!active) {
        // volta devagar para casa e espera
        const homeDx = homeCx - cx(e);
        e.vx = Math.abs(homeDx) > 2 && safeGroundAhead(e, homeDx > 0 ? 1 : -1, world)
          ? Math.sign(homeDx) * 30
          : 0;
        if (e.vx !== 0) face = e.vx > 0 ? 1 : -1;
        const c = fall(e, dt, world);
        grounded = c.bottom;
        guardDead(e, world);
        return;
      }

      samples.push({ t, pcx: cx(p), vy: p.vy, onGround: p.onGround, facing: p.facing });
      while (samples.length > 2 && samples[0].t < t - DELAY - 0.5) samples.shift();
      // amostra atrasada: a mais recente com t <= agora - DELAY (ou a mais antiga)
      let delayed = samples[0];
      for (const s of samples) {
        if (s.t <= t - DELAY) delayed = s;
        else break;
      }

      // posição-alvo espelhada em torno do spawn, limitada a ±4 tiles
      const disp = Math.max(-LEASH, Math.min(LEASH, delayed.pcx - baseCx));
      const targetCx = homeCx - disp;
      const diff = targetCx - cx(e);
      let vx = Math.max(-130, Math.min(130, diff * 6));
      if (Math.abs(diff) < 1) vx = 0;
      if (vx !== 0 && grounded && !safeGroundAhead(e, vx > 0 ? 1 : -1, world)) vx = 0;
      e.vx = vx;
      face = vx !== 0 ? (vx > 0 ? 1 : -1) : ((delayed.facing * -1) as Dir);

      // pulo: o Pardo atrasado decolou → o clone decola com a mesma velocidade
      if (
        prevDelayed &&
        prevDelayed.onGround &&
        !delayed.onGround &&
        delayed.vy < -80 &&
        grounded
      ) {
        e.vy = Math.max(-320, Math.min(-180, delayed.vy));
      }
      prevDelayed = delayed;

      const c = fall(e, dt, world);
      grounded = c.bottom;
      guardDead(e, world);
    },
    sprite() {
      const moving = Math.abs(e.vx) > 4;
      // glitch determinístico: deslocamento de ±1px em alguns quadros
      const glitch = Math.floor(t * 7) % 5 === 0 ? (Math.floor(t * 13) % 3) - 1 : 0;
      return {
        name: 'clone_pardo',
        frame: !grounded ? 1 : moving ? Math.floor(t / 0.14) % 2 : 0,
        flip: face < 0,
        dx: glitch,
        alpha: 0.92,
      };
    },
    onDeath(_e, world) {
      world.audio.play('zap');
      world.fx('debris', cx(e), e.y + e.h / 2);
      world.fx('sparkle', cx(e), e.y + e.h / 2);
    },
  };
}

/** (centerX, footY) = centro horizontal e superfície de referência. CONTRATO: assinatura e `kind` não mudam. */
export function createDatacenterEnemy(kind: DatacenterEnemyKind, centerX: number, footY: number): Entity {
  switch (kind) {
    case 'chatbot':
      return buildDatacenterEnemy(kind, centerX - 7, footY - 25, 14, 12, 150, 'pop', (e) =>
        chatbotAi(e, centerX, footY),
      );
    case 'crawler':
      return buildDatacenterEnemy(kind, centerX - 7, footY - 9, 14, 9, 200, 'throw', (e) =>
        crawlerAi(e, centerX),
      );
    case 'moderador':
      return buildDatacenterEnemy(kind, centerX - 7, footY - 48, 14, 12, 300, 'throw', (e) =>
        moderadorAi(e, centerX, footY),
      );
    case 'gpu':
      // fixa sobre o rack/piso, sem gravidade: nunca cai se o apoio mudar
      return buildDatacenterEnemy(kind, centerX - 9, footY - 16, 18, 16, 500, 'pop', gpuAi);
    case 'agente':
      return buildDatacenterEnemy(kind, centerX - 6, footY - 20, 12, 20, 600, 'throw', (e) =>
        agenteAi(e, centerX),
      );
    case 'clone':
      return buildDatacenterEnemy(kind, centerX - 5, footY - 20, 10, 20, 400, 'pop', (e) =>
        cloneAi(e, centerX),
      );
  }
}
