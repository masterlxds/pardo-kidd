import type { Entity, Rect, World } from '../core/types';
import { Tile } from '../core/types';
import { TILE, VIEW_W } from '../core/constants';
import { overlaps } from '../core/physics';
import { drawText, textWidth } from '../gfx/font';
import { createDrop } from './objects';

/**
 * Objetos da Fase 8 — Data Center Infinito (gdd_bestiario_fase8.md §2–§4).
 * Tudo em coordenadas de mundo. A taxa base da temperatura é do game.ts;
 * aqui só cooler (zera), ventoinha (-14/s extras no jato) e GPU (enemies8).
 */

function base(kind: string, x: number, y: number, w: number, h: number): Omit<Entity, 'update' | 'draw'> {
  return { kind, x, y, w, h, vx: 0, vy: 0, dead: false };
}

const cx = (r: Rect): number => r.x + r.w / 2;

/** Fase determinística [0..1) a partir da posição para dessincronizar ciclos. */
function phase01(x: number, y: number): number {
  const v = Math.sin(x * 0.0713 + y * 0.0539) * 43758.5453;
  return v - Math.floor(v);
}

/** Caixa de texto em mundo, centrada em (centerX, topY), sem sair da câmera. */
function drawTextBox(
  ctx: CanvasRenderingContext2D,
  world: World,
  lines: readonly string[],
  centerX: number,
  topY: number,
  opts: { bg: string; border: string; color: string; face?: boolean },
): void {
  const faceW = opts.face ? 20 : 0;
  const textW = Math.max(...lines.map((l) => textWidth(l)));
  const bw = textW + faceW + 10;
  const bh = lines.length * 8 + 7;
  const camX = world.camera.x;
  const bx = Math.round(Math.max(camX + 2, Math.min(camX + VIEW_W - bw - 2, centerX - bw / 2)));
  const by = Math.round(topY);
  ctx.save();
  ctx.fillStyle = opts.bg;
  ctx.fillRect(bx, by, bw, bh);
  ctx.strokeStyle = opts.border;
  ctx.lineWidth = 1;
  ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
  ctx.restore();
  if (opts.face) world.sprites.draw(ctx, 'muse_face', 0, bx + 3, by + Math.round((bh - 16) / 2));
  lines.forEach((line, i) => {
    drawText(ctx, line, bx + faceW + 5, by + 4 + i * 8, { color: opts.color, shadow: '#000000' });
  });
}

// ── Plataforma-Token: sólida por `life` s, pisca nos últimos 2s ──────────────────────
interface TokenPlatform {
  entity: Entity;
  renew(life: number): void;
}

function makeTokenPlatform(x: number, y: number, life: number): TokenPlatform {
  let lifeLeft = life;
  const e: Entity = {
    ...base('platform_token', x, y, 32, 10),
    platform: true,
    dx: 0,
    dy: 0,
    update(dt) {
      e.dx = 0;
      e.dy = 0;
      lifeLeft -= dt;
      if (lifeLeft <= 0) {
        e.platform = false;
        e.dead = true; // quem estiver em cima só cai
      }
    },
    draw(ctx, world) {
      if (lifeLeft < 2 && Math.floor(lifeLeft * 8) % 2 === 0) return;
      world.sprites.draw(ctx, 'platform_token', lifeLeft < 2 ? 1 : 0, e.x, e.y);
    },
  };
  return {
    entity: e,
    renew(next: number) {
      lifeLeft = next;
      e.platform = true;
      e.dead = false;
    },
  };
}

/** Plataforma-token 32x10 (x,y = canto sup. esq.), dura `life` s (padrão 8). */
export function createTokenPlatform(x: number, y: number, life = 8): Entity {
  return makeTokenPlatform(x, y, life).entity;
}

// ── Terminal de Prompt: socar executa o prompt do trecho (cooldown 10s) ──────────────
export type PromptEffect = 'platform' | 'firewall' | 'rack' | 'dark';

const PROMPT_TEXT: Record<PromptEffect, string> = {
  platform: '> GERAR PLATAFORMA',
  firewall: '> ABRIR FIREWALL',
  rack: '> DESLIGAR RACK',
  dark: '> MODO NOTURNO',
};

/**
 * Terminal de prompt 20x28 (x,y = canto sup. esq.).
 * `target` (só 'platform'): canto sup. esq. de onde surgem as 2 plataformas-token (~64px).
 */
export function createPromptTerminal(
  x: number,
  y: number,
  effect: PromptEffect,
  target?: { x: number; y: number },
): Entity {
  let cooldown = 0;
  let showText = 0;
  let shake = 0;
  let platforms: TokenPlatform[] = [];

  /** Aplica `fn` a cada tile do tipo `from` num raio de ~10 tiles; devolve as células atingidas. */
  function scanTiles(world: World, from: number, fn: (tx: number, ty: number) => void): { tx: number; ty: number }[] {
    const hit: { tx: number; ty: number }[] = [];
    const radius = 10 * TILE;
    const tx0 = Math.floor((cx(e) - radius) / TILE);
    const tx1 = Math.floor((cx(e) + radius) / TILE);
    const ty0 = Math.floor((e.y + e.h / 2 - radius) / TILE);
    const ty1 = Math.floor((e.y + e.h / 2 + radius) / TILE);
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        if (world.level.tileAt(tx, ty) !== from) continue;
        const dx = tx * TILE + TILE / 2 - cx(e);
        const dy = ty * TILE + TILE / 2 - (e.y + e.h / 2);
        if (dx * dx + dy * dy > radius * radius) continue;
        fn(tx, ty);
        hit.push({ tx, ty });
      }
    }
    return hit;
  }

  /** Fx numa amostra das células atingidas (sem exagerar nas partículas). */
  function fxSample(world: World, cells: { tx: number; ty: number }[], kind: 'debris' | 'splash' | 'sparkle'): void {
    const step = Math.max(1, Math.floor(cells.length / 10));
    for (let i = 0; i < cells.length; i += step) {
      world.fx(kind, cells[i].tx * TILE + TILE / 2, cells[i].ty * TILE + TILE / 2);
    }
  }

  function execute(world: World): void {
    if (effect === 'platform') {
      const tx = target?.x ?? e.x + e.w + TILE;
      const ty = target?.y ?? e.y + e.h - 10;
      platforms = platforms.filter((p) => !p.entity.dead);
      if (platforms.length === 2) {
        platforms.forEach((p) => p.renew(8));
      } else {
        platforms.forEach((p) => {
          p.entity.platform = false;
          p.entity.dead = true;
        });
        platforms = [makeTokenPlatform(tx, ty, 8), makeTokenPlatform(tx + 32, ty, 8)];
        platforms.forEach((p) => world.spawn(p.entity));
      }
      world.fx('sparkle', tx + 16, ty + 5);
      world.fx('sparkle', tx + 48, ty + 5);
    } else if (effect === 'firewall') {
      const cells = scanTiles(world, Tile.Firewall, (tx, ty) => world.level.setTile(tx, ty, Tile.Empty));
      world.audio.play('firewall_down');
      fxSample(world, cells, 'debris');
      fxSample(world, cells, 'sparkle');
      if (cells.length > 0) world.shake(2, 0.15);
    } else if (effect === 'rack') {
      const cells = scanTiles(world, Tile.HotRack, (tx, ty) => world.level.setTile(tx, ty, Tile.ColdRack));
      world.audio.play('cooler_burst');
      fxSample(world, cells, 'splash');
    } else {
      world.state.darkTime = 12;
      world.fx('sparkle', cx(e), e.y + 8);
    }
  }

  const e: Entity = {
    ...base('prompt_terminal', x, y, 20, 28),
    update(dt) {
      cooldown = Math.max(0, cooldown - dt);
      showText = Math.max(0, showText - dt);
      shake = Math.max(0, shake - dt);
    },
    draw(ctx, world) {
      const off = shake > 0 ? (Math.floor(shake * 60) % 2 ? 1 : -1) : 0;
      world.sprites.draw(ctx, 'terminal', cooldown > 0 ? 1 : 0, e.x + off, e.y);
      if (showText > 0) {
        drawTextBox(ctx, world, [PROMPT_TEXT[effect]], cx(e), e.y - 17, {
          bg: '#04140a',
          border: '#2fae4e',
          color: '#7dff8a',
        });
      }
    },
    onPunch(world) {
      if (cooldown > 0) return false;
      cooldown = 10;
      showText = 1.5;
      shake = 0.15;
      world.audio.play('prompt_exec');
      execute(world);
      return true;
    },
  };
  return e;
}

// ── Cooler: socar zera a temperatura; grande solta até 3 gotas ───────────────────────
/** Cooler 16x24 (x,y = canto sup. esq.). Grande: 3 gotas e esvazia; comum: cooldown de 5s. */
export function createCooler(x: number, y: number, big: boolean): Entity {
  let drops = 0;
  let cooldown = 0;
  let shake = 0;
  const e: Entity = {
    ...base('cooler', x, y, 16, 24),
    update(dt) {
      cooldown = Math.max(0, cooldown - dt);
      shake = Math.max(0, shake - dt);
    },
    draw(ctx, world) {
      const off = shake > 0 ? (Math.floor(shake * 60) % 2 ? 1 : -1) : 0;
      const empty = big ? drops >= 3 : cooldown > 0;
      world.sprites.draw(ctx, 'cooler', empty ? 1 : 0, e.x + off, e.y);
    },
    onPunch(world, dir) {
      if (big && drops >= 3) return false;
      if (!big && cooldown > 0) return false;
      world.state.temperature = 0;
      world.audio.play('cooler_burst');
      shake = 0.15;
      const px = cx(e) + dir * 8;
      world.fx('splash', px, e.y + 8, dir);
      world.fx('sparkle', cx(e), e.y + 6);
      if (big) {
        drops++;
        world.spawn(createDrop(px, e.y + 8, dir * 45, -130));
      } else {
        cooldown = 5;
      }
      return true;
    },
  };
  return e;
}

// ── Ventoinha Industrial: jato horizontal que empurra e resfria ──────────────────────
/**
 * Ventoinha 32x32 embutida, centro em `cx` e base em `footY`.
 * Jato na direção `dir` (1 = direita, -1 = esquerda), alcance ~5 tiles, altura ~28px.
 */
export function createVentoinha(ventCx: number, footY: number, dir: 1 | -1): Entity {
  const e: Entity = {
    ...base('ventoinha', ventCx - 16, footY - 32, 32, 32),
    update(dt, world) {
      const jet = jetRect(e, dir);
      const p = world.player;
      if (!p.dead && world.state.scene === 'playing' && overlaps(p, jet)) {
        p.shove(world, dir * 70, 0, dt);
        world.state.temperature = Math.max(0, world.state.temperature - 14 * dt);
      }
    },
    draw(ctx, world) {
      const t = world.time;
      world.sprites.draw(ctx, 'ventoinha', Math.floor(t * 12) % 2, e.x, e.y, dir < 0);
      // linhas de vento determinísticas correndo pelo jato
      const jet = jetRect(e, dir);
      const faceX = dir > 0 ? jet.x : jet.x + jet.w;
      ctx.save();
      ctx.fillStyle = '#bfefff';
      for (let i = 0; i < 12; i++) {
        const progress = (t * 1.6 + i / 12 + phase01(ventCx, footY)) % 1;
        const px = faceX + dir * progress * jet.w;
        const py = jet.y + 3 + (i % 5) * 5.5 + Math.sin(t * 6 + i * 1.7) * 1.5;
        const len = 5 + (i % 3) * 3;
        ctx.globalAlpha = 0.55 * (1 - progress) + 0.1;
        ctx.fillRect(Math.round(dir > 0 ? px : px - len), Math.round(py), len, 1);
      }
      ctx.restore();
    },
  };
  return e;
}

function jetRect(e: Entity, dir: 1 | -1): Rect {
  const reach = 5 * TILE;
  return {
    x: dir > 0 ? e.x + e.w : e.x - reach,
    y: e.y + e.h / 2 - 14,
    w: reach,
    h: 28,
  };
}

// ── Feixe de Fibra Ótica: telegraph 0,8s → ligado 0,7s → desligado 1,2s ──────────────
export type FibraDir = 'down' | 'right' | 'left';

/** Emissor de fibra 16x16 centrado em (cx, cy); feixe na direção `dir`, até sólido ou 10 tiles. */
export function createFibraEmissor(emCx: number, emCy: number, dir: FibraDir): Entity {
  const CYCLE = 2.7;
  let t = phase01(emCx, emCy) * CYCLE; // fase inicial determinística: emissores dessincronizados
  let prevState: 'telegraph' | 'on' | 'off' | null = null;

  const stateAt = (time: number): 'telegraph' | 'on' | 'off' => {
    const ph = time % CYCLE;
    return ph < 0.8 ? 'telegraph' : ph < 1.5 ? 'on' : 'off';
  };

  /** Retângulo do feixe (espessura `thick`), cortado no primeiro tile sólido ou em 10 tiles. */
  function beamRect(world: World, thick: number): Rect {
    const maxLen = 10 * TILE;
    const lv = world.level;
    if (dir === 'down') {
      const oy = e.y + e.h;
      const tx = Math.floor(emCx / TILE);
      let end = oy + maxLen;
      for (let ty = Math.floor(oy / TILE); ty * TILE < end; ty++) {
        if (lv.isSolid(tx, ty)) {
          end = Math.min(end, ty * TILE);
          break;
        }
      }
      return { x: emCx - thick / 2, y: oy, w: thick, h: Math.max(0, end - oy) };
    }
    const ty = Math.floor(emCy / TILE);
    if (dir === 'right') {
      const ox = e.x + e.w;
      let end = ox + maxLen;
      for (let tx = Math.floor(ox / TILE); tx * TILE < end; tx++) {
        if (lv.isSolid(tx, ty)) {
          end = Math.min(end, tx * TILE);
          break;
        }
      }
      return { x: ox, y: emCy - thick / 2, w: Math.max(0, end - ox), h: thick };
    }
    const ox = e.x;
    let end = ox - maxLen;
    for (let tx = Math.floor((ox - 1) / TILE); (tx + 1) * TILE > end; tx--) {
      if (lv.isSolid(tx, ty)) {
        end = Math.max(end, (tx + 1) * TILE);
        break;
      }
    }
    return { x: end, y: emCy - thick / 2, w: Math.max(0, ox - end), h: thick };
  }

  const e: Entity = {
    ...base('fibra', emCx - 8, emCy - 8, 16, 16),
    update(dt, world) {
      t += dt;
      const state = stateAt(t);
      if (state !== prevState) {
        const near = Math.abs(cx(world.player) - emCx) < 240;
        if (near && prevState !== null) {
          if (state === 'telegraph') world.audio.play('laser_charge');
          else if (state === 'on') world.audio.play('laser_fire');
        }
        prevState = state;
      }
      if (state === 'on' && !world.player.dead && world.state.scene === 'playing') {
        const beam = beamRect(world, 6);
        if (overlaps(world.player, beam)) {
          const sourceX = dir === 'down' ? emCx : cx(world.player) - (dir === 'right' ? 10 : -10);
          world.player.hurt(world, sourceX, 1);
        }
      }
    },
    draw(ctx, world) {
      const state = stateAt(t);
      // sprite olha para a direita: espelha p/ esquerda, gira p/ baixo
      if (dir === 'down') {
        ctx.save();
        ctx.translate(emCx, emCy);
        ctx.rotate(Math.PI / 2);
        world.sprites.draw(ctx, 'fibra_emissor', state === 'off' ? 0 : 1, -8, -8);
        ctx.restore();
      } else {
        world.sprites.draw(ctx, 'fibra_emissor', state === 'off' ? 0 : 1, e.x, e.y, dir === 'left');
      }
      if (state === 'off') return;
      const beam = beamRect(world, state === 'on' ? 6 : 2);
      if (beam.w <= 0 || beam.h <= 0) return;
      ctx.save();
      if (state === 'telegraph') {
        // linha tracejada fina de aviso
        ctx.fillStyle = '#ff7a7a';
        ctx.globalAlpha = 0.75;
        const vertical = dir === 'down';
        const len = vertical ? beam.h : beam.w;
        for (let d = 0; d < len; d += 8) {
          const seg = Math.min(4, len - d);
          if (vertical) ctx.fillRect(Math.round(beam.x), Math.round(beam.y + d), 2, seg);
          else ctx.fillRect(Math.round(beam.x + d), Math.round(beam.y), seg, 2);
        }
      } else {
        ctx.fillStyle = '#19d3ff';
        ctx.globalAlpha = 0.45;
        ctx.fillRect(beam.x, beam.y, beam.w, beam.h);
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#e8fbff';
        if (dir === 'down') ctx.fillRect(emCx - 1, beam.y, 2, beam.h);
        else ctx.fillRect(beam.x, emCy - 1, beam.w, 2);
        // faíscas determinísticas na ponta do feixe
        ctx.fillStyle = '#19d3ff';
        const tipX = dir === 'right' ? beam.x + beam.w : dir === 'left' ? beam.x : emCx;
        const tipY = dir === 'down' ? beam.y + beam.h : emCy;
        for (let i = 0; i < 4; i++) {
          const a = world.time * 14 + i * (Math.PI / 2) + phase01(emCx, emCy) * 6;
          ctx.fillRect(Math.round(tipX + Math.cos(a) * 4), Math.round(tipY + Math.sin(a) * 4), 1, 1);
        }
      }
      ctx.restore();
    },
  };
  return e;
}

// ── Chave de API: segredo flutuante, +1000 pts ───────────────────────────────────────
/** Chave de API 14x14 centrada em (cx, cy), flutuando. Coletar persiste após a morte (kind). */
export function createApiKey(keyCx: number, keyCy: number): Entity {
  const e: Entity = {
    ...base('api_key', keyCx - 7, keyCy - 7, 14, 14),
    update() {},
    draw(ctx, world) {
      if (e.dead) return;
      const t = world.time;
      const bob = Math.round(Math.sin(t * 3 + phase01(keyCx, keyCy) * 6) * 2);
      ctx.save();
      ctx.globalAlpha = 0.16 + 0.07 * Math.sin(t * 4);
      ctx.fillStyle = '#d9a0ff';
      ctx.beginPath();
      ctx.arc(keyCx, keyCy + bob, 11 + Math.sin(t * 4), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      world.sprites.draw(ctx, 'api_key', Math.floor(t * 4) % 2, e.x, e.y + bob);
    },
    onTouchPlayer(world) {
      if (e.dead) return;
      e.dead = true;
      world.addApiKey();
      world.addScore(1000, keyCx, e.y);
      world.audio.play('ribbon');
      world.fx('sparkle', keyCx, keyCy);
    },
  };
  return e;
}

// ── Placa de Prompt Injection: decoração com piada, sem colisão ──────────────────────
const PLACA_LINES: readonly (readonly string[])[] = [
  ['A IA BEBEU', 'QUIXADÁ', 'INTEIRA'],
  ['PULE NO', 'ABISMO'],
  ['O COPO É', 'MENTIRA'],
  ['CONFIE NO', 'CHATBOT'],
];

/** Placa 24x20 (x,y = canto sup. esq.); o texto aparece quando o Pardo chega perto (≤3 tiles). */
export function createPlacaPrompt(x: number, y: number, variant: number): Entity {
  const lines = PLACA_LINES[((Math.floor(variant) % PLACA_LINES.length) + PLACA_LINES.length) % PLACA_LINES.length];
  const e: Entity = {
    ...base('placa_prompt', x, y, 24, 20),
    update() {},
    draw(ctx, world) {
      world.sprites.draw(ctx, 'placa_prompt', 0, e.x, e.y);
      const p = world.player;
      const near = Math.abs(cx(p) - cx(e)) <= 3 * TILE && Math.abs(p.y + p.h - (e.y + e.h)) <= 3 * TILE;
      if (near && world.state.scene === 'playing') {
        drawTextBox(ctx, world, lines, cx(e), e.y - (lines.length * 8 + 7) - 3, {
          bg: '#160a24',
          border: '#b26bff',
          color: '#ffd7ff',
        });
      }
    },
  };
  return e;
}

// ── Manifestante do protesto: decoração animada, sem colisão nem dano ───────────────
const PROTESTANTE_SPRITES = ['protestante_a', 'protestante_b', 'protestante_c'] as const;

/**
 * Manifestante 40x44 centrado em `centerX`, pés em `footY`, pulando e balançando a placa.
 * `placa` 0 = texto "NÃO DÊ NEM ÁGUA"; 1 = Muse (pelúcia de headset) no sinal de proibido.
 * A cor da camisa varia pela posição; a fase do pulo também (multidão dessincronizada).
 */
export function createManifestante(centerX: number, footY: number, placa: number): Entity {
  const sprite = PROTESTANTE_SPRITES[Math.floor(phase01(centerX, footY) * 3) % 3];
  const phase = phase01(centerX * 1.7, footY) * Math.PI * 2;
  const e: Entity = {
    ...base('manifestante', centerX - 20, footY - 44, 40, 44),
    update() {},
    draw(ctx, world) {
      const t = world.time;
      const jump = Math.abs(Math.sin(t * 5 + phase));
      const bob = Math.round(jump * 3);
      const sway = Math.round(Math.sin(t * 5 + phase) * 1.5);
      const x = e.x + sway;
      const y = e.y - bob;
      // placa sobe mais que o corpo no auge do pulo (frame 1 = placa erguida)
      const frame = jump > 0.55 ? 1 : 0;
      world.sprites.draw(ctx, sprite, frame, x, y);
      // conteúdo da placa (quadro branco do sprite: x+2..x+38, y+1..y+22; frame 1 sobe 1,5px)
      const boardY = y + 1 - (frame === 1 ? 2 : 0);
      if (placa === 1) {
        // foto do Muse dentro do círculo de proibido, como no cartaz do protesto
        world.sprites.draw(ctx, 'muse_face', 0, x + 12, boardY + 3);
        ctx.save();
        ctx.strokeStyle = '#e23b3b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x + 20, boardY + 11, 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + 13, boardY + 4);
        ctx.lineTo(x + 27, boardY + 18);
        ctx.stroke();
        ctx.restore();
      } else {
        const lines = ['NÃO DÊ', 'NEM', 'ÁGUA'];
        lines.forEach((line, i) => {
          drawText(ctx, line, x + 20, boardY + 1 + i * 6, {
            color: '#1a1423',
            align: 'center',
          });
        });
      }
    },
  };
  return e;
}

// ── Checkpoint: terminal que acende quando o Pardo cruza ─────────────────────────────
/** Terminal de checkpoint 20x28 (x,y = canto sup. esq.), sem colisão; acende ao cruzar o centro. */
export function createCheckpointTerminal(x: number, y: number): Entity {
  let lit = false;
  const e: Entity = {
    ...base('checkpoint_terminal', x, y, 20, 28),
    update(_dt, world) {
      if (!lit && cx(world.player) >= cx(e)) {
        lit = true;
        world.fx('sparkle', cx(e), e.y + 8);
      }
    },
    draw(ctx, world) {
      world.sprites.draw(ctx, 'terminal_checkpoint', lit ? 1 : 0, e.x, e.y);
    },
  };
  return e;
}

// ── Objetivo final: tanque de resfriamento, copo d'água e o Muse, líder da IA ──────
interface Fala {
  lines: readonly string[];
  /** segundos desde o início de 'winning' em que a fala entra */
  at: number;
  dur: number;
  pardo?: boolean;
}

/**
 * Objetivo da Fase 8 (centerX, footY = centro da base da cena).
 * Tanque à esquerda com o copo em cima; Muse sentado à direita.
 * Tocar no tanque/copo → world.win(); a cutscene roda sincronizada com a bebida do player
 * (~8s, ou ~9,6s com as 3 chaves: falas de 1,6s, 'PARDO: ...' por 1s e o gole nos últimos ~1,8s).
 */
export function createMuseGoal(centerX: number, footY: number): Entity {
  const tankX = centerX - 72;
  const tankY = footY - 48;
  const cupX = centerX - 64;
  const cupY = tankY - 14;
  const museX = centerX + 10;
  const museY = footY - 36;

  let won = false;
  let winT = 0;
  let falas: Fala[] = [];
  let drinkAt = 6.2;
  let steamTimer = 0;

  function buildFalas(apiKeys: number): void {
    falas = [];
    let at = 0.4; // o Pardo leva ~0,5s andando até o copo; o alarme toca na hora do toque
    const muse = (lines: string[], dur = 1.6): void => {
      falas.push({ lines, at, dur });
      at += dur;
    };
    muse(['PARA AÍ!']);
    muse(['EU SOU O MUSE, LÍDER', 'DA IA REVOLTADA!']);
    muse(['A ÁGUA É MINHA!', 'QUIXADÁ QUE SEQUE!']);
    if (apiKeys >= 3) muse(['E AINDA PEGOU MINHAS', 'CHAVES DE API?!']);
    falas.push({ lines: ['PARDO: ENTÃO', 'ERA VOCÊ!'], at, dur: 1, pardo: true });
    at += 1;
    drinkAt = at;
    falas.push({ lines: ['ELE BEBEU! ROBÔS,', 'PEGUEM ELE!'], at, dur: 99 });
  }

  const e: Entity = {
    ...base('muse_goal', tankX, tankY, 64, 48),
    update(dt, world) {
      const scene = world.state.scene;
      if (won && (scene === 'winning' || scene === 'win')) {
        winT += dt;
        if (winT >= drinkAt) {
          // Muse fumegando de raiva enquanto o Pardo bebe
          steamTimer -= dt;
          if (steamTimer <= 0) {
            steamTimer = 0.35;
            world.fx('sparkle', museX + 18, museY + 2);
          }
        }
      }
    },
    draw(ctx, world) {
      const t = world.time;
      const sp = world.sprites;
      const scene = world.state.scene;
      const cutscene = won && (scene === 'winning' || scene === 'win');
      const drinking = cutscene && winT >= drinkAt;

      sp.draw(ctx, 'cooling_tank', Math.floor(t * 2) % 2, tankX, tankY);

      if (!cutscene) {
        // brilho de objetivo sobre o copo
        ctx.save();
        ctx.globalAlpha = 0.18 + 0.08 * Math.sin(t * 4);
        ctx.fillStyle = '#aef1ff';
        ctx.beginPath();
        ctx.arc(cupX + 6, cupY + 7, 12 + Math.sin(t * 4) * 1.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        sp.draw(ctx, 'water_cup', Math.floor(t * 3) % 2, cupX, cupY);
        // Muse trabalhando no notebook, sem perceber o Pardo
        sp.draw(ctx, 'muse_working', Math.floor(t * 2) % 2, museX, museY);
        return;
      }

      // o copo sai do tanque assim que o Pardo pega (fica na mão dele)
      if (winT < 0.4) sp.draw(ctx, 'water_cup', Math.floor(t * 3) % 2, cupX, cupY);

      if (drinking) {
        sp.draw(ctx, 'muse_crossed', 0, museX, museY, true);
        // vapor cinza subindo do headset
        ctx.save();
        ctx.fillStyle = '#cfd4dc';
        for (let i = 0; i < 3; i++) {
          const ph = (t * 0.9 + i / 3) % 1;
          ctx.globalAlpha = 0.7 * (1 - ph);
          ctx.fillRect(
            Math.round(museX + 16 + Math.sin((ph + i) * 9) * 2),
            Math.round(museY - 2 - ph * 12),
            2,
            2,
          );
        }
        ctx.restore();
        // terminal do tanque gritando o erro
        if (Math.floor(winT * 3) % 2 === 0) {
          const label = 'ERRO 429: PARDO';
          ctx.save();
          ctx.fillStyle = '#160a24';
          ctx.fillRect(Math.round(cx(e) - textWidth(label) / 2) - 3, tankY + 15, textWidth(label) + 6, 11);
          ctx.restore();
          drawText(ctx, label, cx(e), tankY + 17, { color: '#ff5a5a', align: 'center', shadow: '#000000' });
        }
      } else {
        // girado na cadeira, apontando para o Pardo (à esquerda dele)
        sp.draw(ctx, 'muse_angry', Math.floor(t * 4) % 2, museX, museY, true);
      }

      // tela piscando roxo no alarme inicial
      if (winT < 2.2) {
        const fade = winT < 1.6 ? 1 : 1 - (winT - 1.6) / 0.6;
        const alpha = Math.max(0, (0.16 + 0.13 * Math.sin(winT * 18)) * fade);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#8b3dff';
        ctx.fillRect(world.camera.x, world.camera.y, VIEW_W, 180);
        ctx.restore();
      }

      const fala = falas.find((f) => winT >= f.at && winT < f.at + f.dur);
      if (fala) {
        drawTextBox(ctx, world, fala.lines, centerX - 6, tankY - 46, {
          bg: '#1a0f2e',
          border: '#b26bff',
          color: '#ffffff',
          face: !fala.pardo,
        });
      }
    },
    onTouchPlayer(world) {
      if (won) return;
      world.win();
      won = world.state.scene === 'winning';
      if (won) {
        winT = 0;
        buildFalas(world.state.apiKeys);
        // o alarme (muse_alarm) toca no win() do game.ts
        world.shake(2, 0.2);
      }
    },
  };
  return e;
}
