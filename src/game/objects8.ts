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
  opts: { bg: string; border: string; color: string; face?: boolean; faceFrame?: number },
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
  if (opts.face) world.sprites.draw(ctx, 'muse_face', opts.faceFrame ?? 0, bx + 3, by + Math.round((bh - 16) / 2));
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
    ...base(big ? 'cooler_water' : 'cooler', x, y, 16, 24),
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

/** Glifos 3×5 (1 px real em escala 2×) para caber com folga e acentos na placa 48×23 px reais. */
const SIGN_GLYPHS: Record<string, readonly string[]> = {
  A: ['.#.', '#.#', '###', '#.#', '#.#'],
  Á: ['.#.', '#.#', '###', '#.#', '#.#'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'],
  E: ['###', '#..', '##.', '#..', '###'],
  É: ['###', '#..', '##.', '#..', '###'],
  Ê: ['###', '#..', '##.', '#..', '###'],
  G: ['.###', '#...', '#.##', '#..#', '.##.'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#'],
  N: ['#..#', '##.#', '#.##', '#..#', '#..#'],
  O: ['.#.', '#.#', '#.#', '#.#', '.#.'],
  R: ['##.', '#.#', '##.', '#.#', '#.#'],
  S: ['.###', '#...', '.#..', '..#.', '###.'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
  U: ['#.#', '#.#', '#.#', '#.#', '###'],
  Ã: ['.#.', '#.#', '###', '#.#', '#.#'],
  ' ': ['..', '..', '..', '..', '..'],
};

const SIGN_ACCENTS: Record<string, readonly [number, number][]> = {
  Á: [[1, -2], [2, -1]],
  É: [[1, -2], [2, -1]],
  Ê: [[1, -2], [0, -1], [2, -1]],
  Ã: [[0, -1], [1, -2], [2, -1]],
};

function drawSignLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  topY: number,
  color: string,
): void {
  const px = 0.5; // 1 px real no canvas RENDER_SCALE = 2
  const charW = (ch: string): number => (SIGN_GLYPHS[ch]?.[0]?.length ?? 3);
  const totalDots = [...text].reduce((sum, ch, i) => sum + charW(ch) + (i > 0 ? 1 : 0), 0);
  let curX = Math.round((centerX - (totalDots * px) / 2) * 2) / 2;
  ctx.fillStyle = color;
  for (const ch of text) {
    const g = SIGN_GLYPHS[ch] ?? SIGN_GLYPHS[' '];
    for (let y = 0; y < g.length; y++) {
      for (let x = 0; x < g[y].length; x++) {
        if (g[y][x] === '#') ctx.fillRect(curX + x * px, topY + y * px, px, px);
      }
    }
    const acc = SIGN_ACCENTS[ch];
    if (acc) {
      for (const [ax, ay] of acc) {
        ctx.fillRect(curX + ax * px, topY + ay * px, px, px);
      }
    }
    curX += (charW(ch) + 1) * px;
  }
}

/**
 * Manifestante 36x44 centrado em `centerX`, pés em `footY`, pulando e balançando a placa.
 * `placa` 0 = "NÃO DÊ / NEM ÁGUA"; 1 = Muse no sinal de proibido; 2 = "ÁGUA É / DO SERTÃO".
 */
export function createManifestante(centerX: number, footY: number, placa: number): Entity {
  const sprite = PROTESTANTE_SPRITES[Math.floor(phase01(centerX, footY) * 3) % 3];
  const phase = phase01(centerX * 1.7, footY) * Math.PI * 2;
  const e: Entity = {
    ...base('manifestante', centerX - 18, footY - 44, 36, 44),
    update() {},
    draw(ctx, world) {
      const t = world.time;
      const jump = Math.abs(Math.sin(t * 5 + phase));
      const bob = Math.round(jump * 3);
      const sway = Math.round(Math.sin(t * 5 + phase) * 1.2);
      const x = e.x + sway;
      const y = e.y - bob;
      const frame = jump > 0.55 ? 1 : 0;
      world.sprites.draw(ctx, sprite, frame, x, y);
      // Área branca interna do sprite 36×44: x+6..x+30 (24×11,5 px lógicos = 48×23 px reais)
      const armShift = frame === 1 ? -1.5 : 0;
      const boardTop = y + 4 + armShift;
      const boardCx = x + 18;
      if (placa === 1) {
        ctx.save();
        ctx.translate(x + 13, boardTop + 0.5);
        ctx.scale(0.625, 0.625);
        world.sprites.draw(ctx, 'muse_face', 0, 0, 0);
        ctx.restore();
        ctx.save();
        ctx.strokeStyle = '#e23b3b';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(boardCx, boardTop + 5.5, 5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(boardCx - 3.6, boardTop + 1.9);
        ctx.lineTo(boardCx + 3.6, boardTop + 9.1);
        ctx.stroke();
        ctx.restore();
      } else if (placa === 2) {
        ctx.save();
        drawSignLine(ctx, 'ÁGUA É DO', boardCx, boardTop + 2.5, '#1a1423');
        drawSignLine(ctx, 'SERTÃO', boardCx, boardTop + 7.5, '#24418f');
        ctx.restore();
      } else {
        ctx.save();
        drawSignLine(ctx, 'NÃO DÊ', boardCx, boardTop + 2.5, '#9e1f2e');
        drawSignLine(ctx, 'NEM ÁGUA', boardCx, boardTop + 7.5, '#9e1f2e');
        ctx.restore();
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

// ── Cutscene Pós-Chefe: tempos compartilhados com player.ts ─────────────────────────
export const CUP_SIP_DUR = 2.3;

export interface Fala {
  lines: readonly string[];
  at: number;
  dur: number;
  speaker: 'muse' | 'pardo' | 'system';
}

export function buildCupCutscene(apiKeys: number): { falas: Fala[]; drinkAt: number; total: number } {
  const falas: Fala[] = [];
  let at = 1.4;
  falas.push({ lines: ['H2O -> QUIXADÁ: 100%', 'DESBLOQUEADO!'], at: 0.2, dur: 1.2, speaker: 'system' });
  const pushMuse = (lines: readonly string[], dur = 1.7): void => {
    falas.push({ lines, at, dur, speaker: 'muse' });
    at += dur;
  };
  pushMuse(['NÃO!! MEU RESFRIAMENTO', 'LÍQUIDO!']);
  pushMuse(['SEM ESSA ÁGUA MEU', 'CLUSTER VAI FRITAR!']);
  if (apiKeys >= 3) {
    pushMuse(['E AINDA VAZOU MINHAS', '3 CHAVES DE API?!'], 1.6);
  }
  falas.push({ lines: ['PARDO: A ÁGUA É DO SERTÃO,', 'BICHINHO DE PELÚCIA!'], at, dur: 1.5, speaker: 'pardo' });
  at += 1.5;
  const drinkAt = at;
  falas.push({ lines: ['ERRO 503...', 'FUI CANCELADO...'], at: drinkAt, dur: CUP_SIP_DUR + 10, speaker: 'muse' });
  return { falas, drinkAt, total: drinkAt + CUP_SIP_DUR };
}

export function cupTotalDur(apiKeys: number): number {
  return buildCupCutscene(apiKeys).total;
}

/** Avança para o início da próxima fala (ou direto para o gole, sem cortar o gole final). */
export function cupNextSkipTime(curT: number, apiKeys: number): number {
  const { falas, drinkAt } = buildCupCutscene(apiKeys);
  if (curT >= drinkAt) return curT;
  const next = falas.find((f) => f.at > curT + 0.12 && f.at <= drinkAt);
  return next ? next.at : drinkAt;
}

// ── Projéteis e Ondas da Boss Fight do Muse (100% determinísticos) ──────────────────
function createBossToken(x: number, y: number, vx: number): Entity {
  let age = 0;
  const e: Entity = {
    ...base('boss_token', x, y, 12, 12),
    vx,
    update(dt, world) {
      age += dt;
      e.x += e.vx * dt;
      if (e.x < 229 * TILE || e.x > 250 * TILE || age > 4) e.dead = true;
    },
    draw(ctx, world) {
      world.sprites.draw(ctx, 'boss_token', Math.floor(world.time * 10) % 2, e.x, e.y);
    },
    onPunch(world, dir) {
      e.dead = true;
      world.fx('sparkle', cx(e), e.y + 6, dir);
      world.addScore(50, cx(e), e.y);
      return true;
    },
    onTouchPlayer(world) {
      if (e.dead || world.player.dead) return;
      e.dead = true;
      world.player.hurt(world, cx(e), 1);
    },
  };
  return e;
}

function createBossWave(x: number, footY: number, dir: 1 | -1): Entity {
  const e: Entity = {
    ...base('boss_wave', x, footY - 10, 14, 10),
    vx: dir * 110,
    update(dt) {
      e.x += e.vx * dt;
      if (e.x < 229 * TILE || e.x > 249.5 * TILE) e.dead = true;
    },
    draw(ctx, world) {
      world.sprites.draw(ctx, 'boss_wave', Math.floor(world.time * 12) % 2, e.x, e.y, dir < 0);
    },
    onTouchPlayer(world) {
      if (e.dead || world.player.dead) return;
      world.player.hurt(world, cx(e), 1);
    },
  };
  return e;
}

/** Coluna de exclamação telegrafada (Fase 2 Overclock): avisa 0,75 s antes de cair! */
function createBossDropAlert(colX: number, topY: number, floorY: number): Entity {
  let t = 0;
  let falling = false;
  let y = topY;
  const e: Entity = {
    ...base('boss_token', colX - 4, topY, 8, 12),
    update(dt, world) {
      t += dt;
      if (!falling && t >= 0.75) {
        falling = true;
        e.vy = 195;
        world.audio.play('beep');
      }
      if (falling) {
        y += e.vy * dt;
        e.y = y;
        if (y + e.h >= floorY) {
          world.fx('debris', colX, floorY - 2);
          e.dead = true;
        }
      }
    },
    draw(ctx, world) {
      if (!falling) {
        ctx.save();
        ctx.strokeStyle = Math.floor(t * 14) % 2 === 0 ? '#ff5a5a' : '#ff8a2a';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(Math.round(colX) + 0.5, topY);
        ctx.lineTo(Math.round(colX) + 0.5, floorY);
        ctx.stroke();
        ctx.restore();
        drawText(ctx, '!', colX, topY + 2, { color: '#ff5a5a', align: 'center', shadow: '#000000' });
      } else {
        world.sprites.draw(ctx, 'exclamacao', Math.floor(world.time * 10) % 2, e.x, e.y);
      }
    },
    onPunch(world) {
      if (!falling) return false;
      e.dead = true;
      world.fx('sparkle', colX, e.y + 6);
      world.addScore(25, colX, e.y);
      return true;
    },
    onTouchPlayer(world) {
      if (!falling || e.dead || world.player.dead) return;
      e.dead = true;
      world.player.hurt(world, colX, 1);
    },
  };
  return e;
}

// ── Arena do Chefe Muse + Tanque de Resfriamento + Cutscene Pós-Chefe ────────────────
type BossState =
  | 'waiting'
  | 'intro'
  | 'shoot'
  | 'charge_warn'
  | 'charge'
  | 'dizzy'
  | 'slam_jump'
  | 'slam_land'
  | 'overclock'
  | 'defeated';

const BOSS_MAX_HP = 6;
const ARENA_LEFT_COL = 230;
const ARENA_DOOR_COL = 230;
const ARENA_MIN_X = (ARENA_LEFT_COL + 1) * TILE + 2; // 3698
const ARENA_MAX_X = 249 * TILE - 32; // 3952 (parede em col 249)
const ARENA_CENTER_X = 239.5 * TILE; // 3832
const BOSS_W = 28;
const BOSS_H = 34;

/**
 * Objetivo da Fase 8 + Arena do Chefe Muse (cols 230..249).
 * `centerX, footY`: âncora do marcador `G` (recomendado: col 240, linha 10).
 * Instancia o tanque selado (`LOCK 403`) e o chefe `muse_boss` (HP = 6, 2 fases).
 */
export function createMuseGoal(centerX: number, footY: number): Entity {
  const tankX = centerX - 48;
  const tankY = footY - 48;
  const cupX = tankX + 26;
  const cupY = tankY - 14;
  const bossStartX = 245 * TILE - BOSS_W / 2;
  const defeatX = 244.5 * TILE - BOSS_W / 2;

  let spawnedBoss = false;
  let sealed = true;
  let sealOpenFx = 0;
  let bossDefeated = false;
  let won = false;
  let winT = 0;
  let lastSkip = 0;
  let falas: Fala[] = [];
  let drinkAt = 6.7;
  let steamTimer = 0;

  // ── Entidade do Chefe Muse (`muse_boss`) ──
  function makeBoss(): Entity {
    let state: BossState = 'waiting';
    let stateT = 0;
    let hp = BOSS_MAX_HP;
    let phase = 1;
    let facing: 1 | -1 = -1;
    let invuln = 0;
    let flashT = 0;
    let shotsFired = 0;
    let nextAttackAfterDizzy: 'slam' | 'shoot' = 'slam';
    let chargeTargetX = ARENA_MIN_X;
    let slamStartX = bossStartX;
    let slamArcT = 0;
    let entered = false;

    const boss: Entity = {
      ...base('muse_boss', bossStartX, footY - BOSS_H, BOSS_W, BOSS_H),
      update(dt, world) {
        if (invuln > 0) invuln = Math.max(0, invuln - dt);
        if (flashT > 0) flashT = Math.max(0, flashT - dt);

        if (state === 'defeated') {
          // Pequeno arco de derrota até pousar sentado em defeatX
          if (boss.y < footY - BOSS_H || Math.abs(boss.x - defeatX) > 2) {
            boss.x += (defeatX - boss.x) * Math.min(1, dt * 6);
            boss.vy = Math.min(boss.vy + 720 * dt, 300);
            boss.y = Math.min(footY - BOSS_H, boss.y + boss.vy * dt);
          } else {
            boss.x = defeatX;
            boss.y = footY - BOSS_H;
            boss.vy = 0;
          }
          return;
        }

        if (world.state.scene !== 'playing') return;

        // Gatilho de entrada na arena (col 232)
        if (state === 'waiting') {
          if (!entered && cx(world.player) >= 232 * TILE && !world.state.bossDefeated) {
            entered = true;
            state = 'intro';
            stateT = 0;
            world.state.bossActive = true;
            world.state.bossHp = hp;
            world.state.bossMaxHp = BOSS_MAX_HP;
            world.lockBossCamera?.(ARENA_LEFT_COL * TILE);
            // Fecha a porta esquerda da arena (linhas 7..10 -> Firewall)
            for (let ty = 7; ty <= 10; ty++) {
              world.level.setTile(ARENA_DOOR_COL, ty, Tile.Firewall);
            }
            world.audio.stopMusic();
            world.audio.play('firewall_down');
            world.audio.play('muse_alarm');
            world.fx('sparkle', ARENA_DOOR_COL * TILE + 8, 9 * TILE);
            world.shake(2.5, 0.3);
          }
          return;
        }

        stateT += dt;
        // Arena climatizada: resfria devagar durante a luta
        world.state.temperature = Math.max(0, world.state.temperature - 10 * dt);

        if (state === 'intro') {
          facing = -1;
          if (stateT >= 1.8) {
            world.audio.startMusic('muse_boss');
            state = 'shoot';
            stateT = 0;
            shotsFired = 0;
          }
          return;
        }

        if (state === 'overclock') {
          if (stateT >= 1.0) {
            state = 'shoot';
            stateT = 0;
            shotsFired = 0;
          }
          return;
        }

        if (state === 'shoot') {
          facing = cx(boss) > cx(world.player) ? -1 : 1;
          const totalShots = phase === 1 ? 2 : 3;
          const firstAt = 0.55;
          const gap = phase === 1 ? 0.48 : 0.42;
          if (shotsFired < totalShots && stateT >= firstAt + shotsFired * gap) {
            const high = shotsFired % 2 === 1;
            const sy = high ? footY - 34 : footY - 14;
            const sx = facing < 0 ? boss.x - 10 : boss.x + boss.w;
            world.spawn(createBossToken(sx, sy, facing * (phase === 1 ? 118 : 138)));
            world.audio.play('prompt_exec');
            shotsFired++;
          }
          if (stateT >= firstAt + totalShots * gap + 0.35) {
            state = 'charge_warn';
            stateT = 0;
            chargeTargetX = cx(boss) > ARENA_CENTER_X ? ARENA_MIN_X : ARENA_MAX_X;
            facing = chargeTargetX > boss.x ? 1 : -1;
            world.audio.play('beep');
          }
          return;
        }

        if (state === 'charge_warn') {
          const warnDur = phase === 1 ? 0.65 : 0.55;
          if (stateT >= warnDur) {
            state = 'charge';
            stateT = 0;
          }
          return;
        }

        if (state === 'charge') {
          const speed = phase === 1 ? 165 : 195;
          boss.x += facing * speed * dt;
          if ((facing < 0 && boss.x <= chargeTargetX) || (facing > 0 && boss.x >= chargeTargetX)) {
            boss.x = chargeTargetX;
            facing = facing < 0 ? 1 : -1;
            state = 'dizzy';
            stateT = 0;
            nextAttackAfterDizzy = 'slam';
            world.shake(1.8, 0.14);
            world.fx('dust', cx(boss), footY - 4);
          }
          return;
        }

        if (state === 'dizzy') {
          const dizzyDur = nextAttackAfterDizzy === 'slam' ? (phase === 1 ? 1.65 : 1.55) : 1.4;
          if (stateT >= dizzyDur) {
            if (nextAttackAfterDizzy === 'slam') {
              state = 'slam_jump';
              stateT = 0;
              slamStartX = boss.x;
              slamArcT = 0;
            } else {
              state = 'shoot';
              stateT = 0;
              shotsFired = 0;
            }
          }
          return;
        }

        if (state === 'slam_jump') {
          const jumpDur = phase === 1 ? 0.65 : 0.58;
          slamArcT = Math.min(1, stateT / jumpDur);
          const targetX = ARENA_CENTER_X - BOSS_W / 2;
          boss.x = slamStartX + (targetX - slamStartX) * slamArcT;
          boss.y = footY - BOSS_H - Math.sin(slamArcT * Math.PI) * 58;
          if (slamArcT >= 1) {
            boss.y = footY - BOSS_H;
            state = 'slam_land';
            stateT = 0;
            world.audio.play('boss_slam');
            world.shake(2.6, 0.22);
            world.fx('debris', cx(boss), footY - 2);
            world.spawn(createBossWave(boss.x - 10, footY, -1));
            world.spawn(createBossWave(boss.x + boss.w - 4, footY, 1));
            if (phase === 2) {
              // 3 exclamações verticais telegrafadas com vãos largos seguros
              const cols = [233, 238, 245];
              cols.forEach((c) => {
                world.spawn(createBossDropAlert(c * TILE + 8, 28, footY));
              });
            }
          }
          return;
        }

        if (state === 'slam_land') {
          if (stateT >= 0.45) {
            state = 'dizzy';
            stateT = 0;
            nextAttackAfterDizzy = 'shoot';
          }
        }
      },
      draw(ctx, world) {
        const t = world.time;
        const sp = world.sprites;
        if (won && (world.state.scene === 'winning' || world.state.scene === 'win')) {
          // Na cutscene pós-chefe quem desenha o Muse derrotado é createMuseGoal
          return;
        }
        const flip = facing < 0;
        let sprName = 'muse_idle';
        let frame = Math.floor(t * 4) % 2;
        if (state === 'waiting') {
          sprName = 'muse_working';
          frame = Math.floor(t * 2) % 2;
        } else if (state === 'charge' || state === 'charge_warn') {
          sprName = state === 'charge' ? 'muse_charge' : 'muse_idle';
          frame = Math.floor(t * 10) % 2;
        } else if (state === 'slam_jump') {
          sprName = 'muse_slam';
          frame = 0;
        } else if (state === 'slam_land') {
          sprName = 'muse_slam';
          frame = 1;
        } else if (state === 'dizzy') {
          sprName = 'muse_dizzy';
          frame = Math.floor(t * 6) % 2;
        } else if (state === 'defeated') {
          sprName = 'muse_defeated';
          frame = Math.floor(t * 2) % 2;
        }

        const sz = sp.size(sprName);
        const shakeX = state === 'charge_warn' || state === 'overclock' ? (Math.floor(t * 40) % 2 ? 1 : -1) : 0;
        const dx = boss.x + boss.w / 2 - sz.w / 2 + shakeX;
        const dy = boss.y + boss.h - sz.h;

        ctx.save();
        if (flashT > 0 && Math.floor(flashT * 30) % 2 === 0) ctx.globalAlpha = 0.45;
        // Aura overclock na Fase 2
        if (phase === 2 && state !== 'defeated') {
          ctx.fillStyle = Math.floor(t * 12) % 2 === 0 ? 'rgba(255,90,180,0.22)' : 'rgba(255,138,42,0.22)';
          ctx.beginPath();
          ctx.ellipse(cx(boss), boss.y + boss.h / 2, 20, 22, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        sp.draw(ctx, sprName, frame, dx, dy, flip);
        ctx.restore();

        // Telegraphs e balões durante a luta
        if (state === 'intro') {
          drawTextBox(ctx, world, ['INTRUSO! ESSA ÁGUA', 'É DO MEU CLUSTER!'], cx(boss), boss.y - 26, {
            bg: '#1a0f2e',
            border: '#ff5ab4',
            color: '#ffffff',
            face: true,
          });
        } else if (state === 'overclock') {
          drawTextBox(ctx, world, ['MODO AGI: OVERCLOCK!'], cx(boss), boss.y - 20, {
            bg: '#2b0918',
            border: '#ff8a2a',
            color: '#ffd23f',
            face: true,
          });
        } else if (state === 'charge_warn') {
          const arrow = facing < 0 ? '<< INVESTIDA!' : 'INVESTIDA! >>';
          drawText(ctx, arrow, cx(boss), boss.y - 12, { color: '#ff5a5a', align: 'center', shadow: '#000000' });
        } else if (state === 'dizzy') {
          drawText(ctx, 'SOQUE!', cx(boss), boss.y - 14, { color: '#a8f070', align: 'center', shadow: '#000000' });
        } else if (state === 'shoot' && stateT < 0.55) {
          drawText(ctx, '> ALUCINANDO...', cx(boss), boss.y - 12, { color: '#c77dff', align: 'center', shadow: '#000000' });
        }
      },
      onPunch(world, dir) {
        if (state !== 'dizzy' || invuln > 0) return false;
        hp = Math.max(0, hp - 1);
        world.state.bossHp = hp;
        invuln = 0.55;
        flashT = 0.45;
        world.audio.play('boss_hit');
        world.fx('impact', cx(boss), boss.y + boss.h / 2, dir);
        world.addScore(300, cx(boss), boss.y);
        world.shake(2.2, 0.16);

        if (hp === 0) {
          // Derrota! Limpa todos os projéteis da arena e destrava o tanque!
          state = 'defeated';
          stateT = 0;
          boss.vy = -170;
          bossDefeated = true;
          sealed = false;
          sealOpenFx = 1.0;
          world.state.bossActive = false;
          world.state.bossDefeated = true;
          world.audio.stopMusic();
          world.audio.play('bomb');
          world.audio.play('firewall_down');
          world.audio.play('cooler_burst');
          world.shake(3.5, 0.45);
          world.addScore(2000, cx(boss), boss.y - 10);
          for (const other of world.entities) {
            if (other.kind === 'boss_token' || other.kind === 'boss_wave') other.dead = true;
          }
          return true;
        }
        if (hp === 3 && phase === 1) {
          phase = 2;
          state = 'overclock';
          stateT = 0;
          world.audio.play('thermal_throttle');
          world.shake(2.8, 0.3);
          return true;
        }
        // Após tomar soco em dizzy, parte direto para o Salto Sísmico!
        state = 'slam_jump';
        stateT = 0;
        slamStartX = boss.x;
        slamArcT = 0;
        return true;
      },
      onTouchPlayer(world) {
        // REGRA DE OURO: NUNCA fere em waiting, intro, overclock, dizzy ou defeated!
        if (state !== 'shoot' && state !== 'charge' && state !== 'slam_jump' && state !== 'slam_land') return;
        if (world.player.dead || world.state.scene !== 'playing') return;
        world.player.hurt(world, cx(boss), 1);
      },
    };
    return boss;
  }

  const e: Entity = {
    ...base('muse_goal', tankX + 10, tankY - 16, 44, 64),
    update(dt, world) {
      if (!spawnedBoss) {
        spawnedBoss = true;
        world.spawn(makeBoss());
      }
      if (sealOpenFx > 0) sealOpenFx = Math.max(0, sealOpenFx - dt);
      const scene = world.state.scene;
      if (won && (scene === 'winning' || scene === 'win')) {
        // Avanço de falas se jogador apertar confirm/jump/punch
        const skip = world.cutsceneSkip ?? 0;
        if (skip !== lastSkip) {
          lastSkip = skip;
          winT = cupNextSkipTime(winT, world.state.apiKeys);
        }
        winT += dt;
        if (winT >= drinkAt) {
          steamTimer -= dt;
          if (steamTimer <= 0) {
            steamTimer = 0.35;
            world.fx('sparkle', defeatX + 18, footY - 34);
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
      const sipProg = drinking ? Math.min(1, (winT - drinkAt) / CUP_SIP_DUR) : 0;

      // Tanque de resfriamento (esvazia visualmente durante o gole final!)
      sp.draw(ctx, 'cooling_tank', Math.floor(t * 2) % 2, tankX, tankY);
      if (drinking && sipProg > 0) {
        const dropH = Math.round(sipProg * 30);
        if (dropH > 0) {
          ctx.save();
          ctx.fillStyle = 'rgba(10,16,38,0.85)';
          ctx.fillRect(tankX + 11, tankY + 11, 34, dropH);
          ctx.restore();
        }
      }

      // Cúpula LOCK 403 enquanto o chefe não foi derrotado
      if (sealed) {
        ctx.save();
        ctx.fillStyle = 'rgba(178,107,255,0.22)';
        ctx.strokeStyle = Math.floor(t * 6) % 2 === 0 ? '#ff5ab4' : '#b26bff';
        ctx.lineWidth = 1;
        ctx.fillRect(tankX + 6, tankY - 18, 52, 66);
        ctx.strokeRect(tankX + 6.5, tankY - 17.5, 51, 65);
        ctx.restore();
        sp.draw(ctx, 'water_cup', Math.floor(t * 3) % 2, cupX, cupY);
        drawText(ctx, 'LOCK 403', tankX + 32, tankY - 26, { color: '#ff5ab4', align: 'center', shadow: '#000000' });
        return;
      }

      if (sealOpenFx > 0) {
        ctx.save();
        ctx.globalAlpha = sealOpenFx;
        ctx.strokeStyle = '#9fe0ff';
        ctx.lineWidth = 2;
        ctx.strokeRect(tankX + 6 - (1 - sealOpenFx) * 8, tankY - 18, 52 + (1 - sealOpenFx) * 16, 66);
        ctx.restore();
      }

      if (!cutscene) {
        ctx.save();
        ctx.globalAlpha = 0.22 + 0.08 * Math.sin(t * 4);
        ctx.fillStyle = '#aef1ff';
        ctx.beginPath();
        ctx.arc(cupX + 6, cupY + 7, 13 + Math.sin(t * 4) * 1.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        sp.draw(ctx, 'water_cup', Math.floor(t * 3) % 2, cupX, cupY);
        if (bossDefeated && Math.floor(t * 4) % 2 === 0) {
          drawText(ctx, 'BEBER ÁGUA!', tankX + 32, tankY - 28, { color: '#a8f070', align: 'center', shadow: '#000000' });
        }
        return;
      }

      // ── Cutscene Pós-Chefe ──
      if (winT < 0.4) sp.draw(ctx, 'water_cup', Math.floor(t * 3) % 2, cupX, cupY);

      // Muse sentado e emburrado/fumegando ao lado direito
      sp.draw(ctx, 'muse_defeated', Math.floor(t * 2) % 2, defeatX - 4, footY - 36, true);
      ctx.save();
      ctx.fillStyle = '#cfd4dc';
      for (let i = 0; i < 3; i++) {
        const ph = (t * 0.9 + i / 3) % 1;
        ctx.globalAlpha = 0.72 * (1 - ph);
        ctx.fillRect(
          Math.round(defeatX + 14 + Math.sin((ph + i) * 9) * 2),
          Math.round(footY - 38 - ph * 12),
          2,
          2,
        );
      }
      ctx.restore();

      // Monitor do tanque mudando conforme a cutscene
      const screenLabel = drinking ? 'ERRO 429: QUIXADÁ!' : 'H2O: 100%';
      const screenCol = drinking ? '#ff5a5a' : '#7dff8a';
      if (!drinking || Math.floor(winT * 4) % 2 === 0) {
        drawText(ctx, screenLabel, tankX + 28, tankY + 24, { color: screenCol, align: 'center', shadow: '#000000' });
      }

      // Shutdown suave azulado no gole final
      if (drinking) {
        ctx.save();
        ctx.globalAlpha = 0.14 * sipProg;
        ctx.fillStyle = '#2f9be0';
        ctx.fillRect(world.camera.x, world.camera.y, VIEW_W, 180);
        ctx.restore();
      }

      const fala = falas.find((f) => winT >= f.at && winT < f.at + f.dur);
      if (fala) {
        const isPardo = fala.speaker === 'pardo';
        const isSys = fala.speaker === 'system';
        drawTextBox(ctx, world, fala.lines, centerX - 4, tankY - 48, {
          bg: isPardo ? '#2e2204' : isSys ? '#04140a' : '#1a0f2e',
          border: isPardo ? '#ffd23f' : isSys ? '#7dff8a' : '#b26bff',
          color: isPardo ? '#fff7d6' : isSys ? '#a8f070' : '#ffffff',
          face: fala.speaker === 'muse',
          faceFrame: 1,
        });
      }
    },
    onTouchPlayer(world) {
      if (sealed || won) return;
      world.win();
      won = world.state.scene === 'winning';
      if (won) {
        winT = 0;
        lastSkip = world.cutsceneSkip ?? 0;
        const c = buildCupCutscene(world.state.apiKeys);
        falas = c.falas;
        drinkAt = c.drinkAt;
        world.fx('sparkle', cupX + 6, cupY + 6);
        world.shake(1.8, 0.18);
      }
    },
  };
  return e;
}
