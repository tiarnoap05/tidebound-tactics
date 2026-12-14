'use strict';
/* ============================================================================
   TIDEBOUND — Tactics of the Sinking Isles
   A complete turn-based tactics game in one file: grid battles on islands that
   flood a little more every round. Five heroes, five kinds of Hollow, three
   hand-built maps, boon drafts between battles, a scoring enemy AI, canvas
   art drawn entirely in code, and synthesized WebAudio sound. No assets, no
   network, no libraries.
   ============================================================================ */

// ---------- seeded RNG (deterministic battles & screenshots) ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const params = new URLSearchParams(location.search);
let rng = mulberry32(parseInt(params.get('seed') || '20261214', 10) || 20261214);
const rand = (n) => Math.floor(rng() * n);
const chance = (pct) => rng() * 100 < pct;

// ---------- board geometry ----------
const COLS = 12, ROWS = 9, TILE = 78;
const W = COLS * TILE, H = ROWS * TILE;

// ---------- terrain ----------
// char -> rules. `elev` is the default height; maps may override per tile.
const TERRAIN = {
  '.': { name: 'Meadow',    cost: 1,        elev: 1, cover: 0,  pass: true  },
  'f': { name: 'Forest',    cost: 2,        elev: 1, cover: 40, pass: true  },
  '^': { name: 'High ground', cost: 2,      elev: 3, cover: 0,  pass: true, high: true },
  's': { name: 'Shrine',    cost: 1,        elev: 2, cover: 0,  pass: true, heal: 5 },
  '~': { name: 'Shallows',  cost: 2,        elev: 0, cover: 0,  pass: true, wet: true },
  '#': { name: 'Deep water', cost: Infinity, elev: -1, cover: 0, pass: false, deep: true },
  'r': { name: 'Reef rock', cost: Infinity, elev: 3, cover: 0,  pass: false, blocks: true },
};

// ---------- unit classes ----------
const CLASSES = {
  warden: {
    name: 'Warden', glyph: '🛡', hp: 34, atk: 9, def: 5, mov: 4, rMin: 1, rMax: 1, crit: 5,
    color: '#4ea8de', dark: '#1d4e6b', blurb: 'Shield of the isles. Adjacent allies take −2 damage.',
    ability: { id: 'bulwark', name: 'Bulwark', glyph: '🧱', cd: 3,
      desc: 'Shield self and adjacent allies for 8. Always hits.' },
  },
  lancer: {
    name: 'Lancer', glyph: '🐎', hp: 26, atk: 10, def: 3, mov: 6, rMin: 1, rMax: 1, crit: 15,
    color: '#e8b64c', dark: '#7a5510', blurb: 'Charges deal +1 damage per tile moved (max +5).',
    ability: { id: 'rush', name: 'Piercing Rush', glyph: '💨', cd: 3,
      desc: 'Strike an enemy in a line up to 3 tiles away, shoving it back 1.' },
  },
  archer: {
    name: 'Archer', glyph: '🏹', hp: 20, atk: 9, def: 2, mov: 5, rMin: 2, rMax: 3, crit: 20,
    color: '#7bc950', dark: '#35651f', blurb: 'Deadly at range 2–3, helpless up close.',
    ability: { id: 'rain', name: 'Rain of Arrows', glyph: '🎯', cd: 4,
      desc: 'Bombard a 3×3 area within range 4 for 7 damage to enemies.' },
  },
  tidecaller: {
    name: 'Tidecaller', glyph: '🌊', hp: 21, atk: 10, def: 2, mov: 4, rMin: 1, rMax: 2, crit: 10,
    color: '#2ec4b6', dark: '#14665e', blurb: 'Commands the sea. Pushes drown for +6 in deep water.',
    ability: { id: 'surge', name: 'Tidal Surge', glyph: '🌀', cd: 3,
      desc: 'Blast every adjacent enemy: 5 damage and shove them 2 tiles.' },
  },
  mender: {
    name: 'Mender', glyph: '✨', hp: 22, atk: 6, def: 3, mov: 5, rMin: 1, rMax: 2, crit: 5,
    color: '#f2a7c3', dark: '#8a4462', blurb: 'Keeps the squad breathing. Heals instead of harming.',
    ability: { id: 'renewal', name: 'Renewal', glyph: '💚', cd: 4,
      desc: 'Heal every ally (including self) for 9.' },
  },
  // --- the Hollow ---
  husk: {
    name: 'Husk', glyph: '💀', hp: 18, atk: 8, def: 2, mov: 4, rMin: 1, rMax: 1, crit: 5,
    color: '#9b8ec4', dark: '#463a6b', blurb: 'A drowned sailor, still rowing toward you.',
  },
  spitter: {
    name: 'Spitter', glyph: '🐙', hp: 15, atk: 7, def: 1, mov: 4, rMin: 2, rMax: 3, crit: 5,
    color: '#5fb878', dark: '#265c38', blurb: 'Spits venom: hits also poison for 2 rounds.',
    poison: true,
  },
  brute: {
    name: 'Brute', glyph: '🦀', hp: 40, atk: 12, def: 4, mov: 3, rMin: 1, rMax: 1, crit: 5,
    color: '#e4572e', dark: '#7a2c12', blurb: 'A reef-crab the size of a rowboat. Slow, ruinous.',
    splash: true,
  },
  wraith: {
    name: 'Wraith', glyph: '👻', hp: 16, atk: 10, def: 1, mov: 6, rMin: 1, rMax: 1, crit: 25,
    color: '#cfd8dc', dark: '#546e7a', blurb: 'Blinks through the mist to strike your back line.',
    blink: true,
  },
  tyrant: {
    name: 'Tide Tyrant', glyph: '👑', hp: 58, atk: 13, def: 5, mov: 4, rMin: 1, rMax: 2, crit: 10,
    color: '#b388ff', dark: '#4a2a7a', blurb: 'The drowned king. The tide answers to him.',
    boss: true,
  },
};

const HERO_NAMES = { warden: 'Bram', lancer: 'Sella', archer: 'Ivo', tidecaller: 'Maris', mender: 'Pell' };

// ---------- maps ----------
// terrain rows + elevation rows (digit per tile; tide floods elev <= tideLevel).
// heroes/enemies: [class, x, y]. tideEvery: rounds between tide rises.
const MAPS = [
  {
    name: 'I. Gullwing Strand',
    objective: 'Rout the Hollow before the strand sinks. <b>Flashing tiles flood next round.</b>',
    tideEvery: 2, tideStart: -1,
    terrain: [
      '##..ff....##',
      '#...ff..^..#',
      '..f....^^.f.',
      '.~~..ss...f.',
      '.~~......~~.',
      '..f..rr...f.',
      '.f...rr..^..',
      '#....ff..^.#',
      '##..ff....##',
    ],
    elev: [
      '001111111100',
      '011111131110',
      '111111133111',
      '100112211111',
      '100111111001',
      '111113311111',
      '111113311131',
      '011111113110',
      '001111111100',
    ],
    heroes: [['warden', 1, 4], ['lancer', 2, 6], ['archer', 1, 2], ['tidecaller', 2, 4], ['mender', 1, 6]],
    enemies: [['husk', 9, 2], ['husk', 10, 4], ['husk', 9, 6], ['spitter', 10, 6], ['spitter', 10, 2]],
  },
  {
    name: 'II. The Drowned Chapel',
    objective: 'Hold the chapel steps. Wraiths blink — <b>guard your back line</b>.',
    tideEvery: 2, tideStart: -1,
    terrain: [
      '###..^^..###',
      '##...^^...##',
      '#..f.ss.f..#',
      '..ff....ff..',
      '.~~..rr..~~.',
      '..f..rr..f..',
      '.f...ss...f.',
      '##..f..f..##',
      '###......###',
    ],
    elev: [
      '000113311000',
      '001113311100',
      '011112211110',
      '111111111111',
      '100113311001',
      '111113311111',
      '111112211111',
      '001111111100',
      '000111111000',
    ],
    heroes: [['warden', 5, 7], ['lancer', 3, 7], ['archer', 4, 6], ['tidecaller', 6, 7], ['mender', 7, 7]],
    enemies: [['husk', 3, 3], ['husk', 8, 3], ['spitter', 5, 1], ['spitter', 6, 1],
              ['wraith', 2, 2], ['wraith', 9, 2], ['brute', 5, 3]],
  },
  {
    name: 'III. Throne of the Tide',
    objective: 'Break the <b>Tide Tyrant</b>. The sea rises every round now — finish it fast.',
    tideEvery: 1, tideStart: -1,
    terrain: [
      '####.^^.####',
      '##...^^...##',
      '#..f....f..#',
      '.~~..ss..~~.',
      '..f......f..',
      '.f..rrrr..f.',
      '..~~....~~..',
      '##...ff...##',
      '####....####',
    ],
    elev: [
      '000013310000',
      '001113311100',
      '011111111110',
      '100112211001',
      '111111111111',
      '111133331111',
      '110011110011',
      '001111111100',
      '000011110000',
    ],
    heroes: [['warden', 5, 8], ['lancer', 3, 7], ['archer', 4, 7], ['tidecaller', 6, 8], ['mender', 7, 7]],
    enemies: [['tyrant', 5, 1], ['brute', 4, 3], ['brute', 7, 3], ['spitter', 3, 2],
              ['spitter', 8, 2], ['wraith', 2, 4], ['wraith', 9, 4], ['husk', 5, 4]],
  },
];

// ---------- boons (drafted between battles) ----------
const BOONS = [
  { id: 'vigor', glyph: '❤️', name: 'Vigor of the Deep', desc: 'Every hero gains +6 max HP and heals 6.' },
  { id: 'edge', glyph: '🗡', name: 'Whetted Edge', desc: 'Every hero gains +2 Attack.' },
  { id: 'boots', glyph: '🥾', name: 'Gullwing Boots', desc: 'Every hero gains +1 Move.' },
  { id: 'aegis', glyph: '🛡', name: 'Aegis Charm', desc: 'Every hero gains +2 Defense.' },
  { id: 'focus', glyph: '🎯', name: 'Storm Focus', desc: 'Every hero gains +15% critical chance.' },
  { id: 'swift', glyph: '⏳', name: 'Swift Tides', desc: 'Ability cooldowns are 1 round shorter.' },
];

// ---------- game state ----------
const G = {
  screen: 'title',           // title | battle | boon | end
  mapIndex: 0,
  grid: [],                  // grid[y][x] = {t: terrainChar, elev}
  units: [],
  round: 1,
  tideLevel: -1,
  phase: 'player',           // player | enemy | anim
  selected: null,            // unit
  mode: 'idle',              // idle | moved (awaiting action) | targeting
  reachable: new Map(),      // "x,y" -> {cost, path:[{x,y}]}
  hover: null,               // {x,y}
  cursor: { x: 1, y: 4 },
  targeting: null,           // {ability, tiles:Set}
  boonsTaken: [],
  stats: { kills: 0, heroesLost: 0, roundsTotal: 0 },
  log: [],
  shake: 0,
  time: 0,
};
let nextId = 1;

function makeUnit(cls, side, x, y) {
  const c = CLASSES[cls];
  const u = {
    id: nextId++, cls, side, x, y, px: x * TILE, py: y * TILE,
    name: side === 'hero' ? HERO_NAMES[cls] : c.name,
    hp: c.hp, maxHp: c.hp, atk: c.atk, def: c.def, mov: c.mov,
    rMin: c.rMin, rMax: c.rMax, crit: c.crit,
    moved: false, acted: false, movedTiles: 0,
    cd: 0, shield: 0, poison: 0, slow: 0,
    alive: true, facing: side === 'hero' ? 1 : -1,
    flash: 0, bobSeed: rng() * Math.PI * 2,
  };
  return u;
}

function loadMap(index, keepHeroes) {
  const m = MAPS[index];
  G.mapIndex = index;
  G.grid = m.terrain.map((row, y) =>
    row.split('').map((t, x) => ({ t, elev: parseInt(m.elev[y][x], 10) })));
  G.round = 1;
  G.tideLevel = m.tideStart;
  G.phase = 'player';
  G.selected = null; G.mode = 'idle'; G.targeting = null;
  G.reachable = new Map();
  const heroes = m.heroes.map(([cls, x, y]) => {
    const u = makeUnit(cls, 'hero', x, y);
    if (keepHeroes) {
      const old = keepHeroes.find((h) => h.cls === cls);
      if (old) {
        u.maxHp = old.maxHp; u.hp = Math.min(old.maxHp, old.hp + Math.ceil(old.maxHp * 0.4));
        u.atk = old.atk; u.def = old.def; u.mov = old.mov; u.crit = old.crit;
      }
    }
    return u;
  });
  const enemies = m.enemies.map(([cls, x, y]) => makeUnit(cls, 'enemy', x, y));
  G.units = [...heroes, ...enemies];
  G.cursor = { x: heroes[0].x, y: heroes[0].y };
}

// ---------- tile helpers ----------
const inBounds = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS;
const tileAt = (x, y) => G.grid[y][x];
const terrainAt = (x, y) => TERRAIN[G.grid[y][x].t];
const isFlooded = (x, y) => G.grid[y][x].elev <= G.tideLevel;
const floodsNext = (x, y) => G.grid[y][x].elev === G.tideLevel + 1 && nextTideIn() === 1;
const unitAt = (x, y) => G.units.find((u) => u.alive && u.x === x && u.y === y) || null;
const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const key = (x, y) => x + ',' + y;

function nextTideIn() {
  const every = MAPS[G.mapIndex].tideEvery;
  return every - ((G.round - 1) % every);
}
function passable(x, y, forUnit) {
  if (!inBounds(x, y)) return false;
  if (isFlooded(x, y)) return false;
  if (!terrainAt(x, y).pass) return false;
  const occ = unitAt(x, y);
  if (occ && occ !== forUnit && occ.side !== forUnit.side) return false; // enemies block
  return true;
}

// Dijkstra movement range with terrain costs; returns Map key->{cost,path}
function movementRange(unit) {
  const budget = Math.max(1, unit.mov - (unit.slow > 0 ? 2 : 0));
  const best = new Map();
  const start = { x: unit.x, y: unit.y, cost: 0, path: [{ x: unit.x, y: unit.y }] };
  best.set(key(unit.x, unit.y), start);
  const queue = [start];
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift();
    if (cur.cost > best.get(key(cur.x, cur.y)).cost) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (!passable(nx, ny, unit)) continue;
      const cost = cur.cost + terrainAt(nx, ny).cost;
      if (cost > budget) continue;
      const k = key(nx, ny);
      if (!best.has(k) || cost < best.get(k).cost) {
        const node = { x: nx, y: ny, cost, path: [...cur.path, { x: nx, y: ny }] };
        best.set(k, node);
        queue.push(node);
      }
    }
  }
  // cannot stop on an occupied tile (allies may be passed through, not stacked)
  for (const [k, node] of [...best]) {
    const occ = unitAt(node.x, node.y);
    if (occ && occ !== unit) best.delete(k);
  }
  return best;
}

// tiles a unit could attack from (x,y), honouring range band + high ground
function attackTilesFrom(unit, x, y) {
  const rMax = unit.rMax + (terrainAt(x, y).high ? 1 : 0);
  const out = [];
  for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
    const d = Math.abs(tx - x) + Math.abs(ty - y);
    if (d >= unit.rMin && d <= rMax && losClear(x, y, tx, ty)) out.push({ x: tx, y: ty });
  }
  return out;
}

// reef rock blocks line of sight (simple Bresenham)
function losClear(x0, y0, x1, y1) {
  let dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx - dy, x = x0, y = y0;
  while (x !== x1 || y !== y1) {
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
    if ((x !== x1 || y !== y1) && terrainAt(x, y).blocks) return false;
  }
  return true;
}

function log(html) {
  G.log.push(html);
  if (G.log.length > 30) G.log.shift();
  const el = document.getElementById('log');
  if (el) el.innerHTML = G.log.slice(-6).map((l) => `<div>${l}</div>`).join('');
}

// ---------- effects ----------
const particles = [];
const floaters = [];
const projectiles = [];
function burst(x, y, color, n = 14, speed = 130, size = 4, grav = 260) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, v = speed * (0.35 + rng() * 0.85);
    particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60,
      life: 0.55 + rng() * 0.5, max: 1, color, size: size * (0.5 + rng()), grav });
  }
}
function floater(x, y, text, color = '#fff', big = false) {
  floaters.push({ x, y, text, color, life: 1.15, big });
}
const center = (u) => ({ x: u.px + TILE / 2, y: u.py + TILE / 2 });

// ---------- sound (synthesized, no assets) ----------
let audioCtx = null, soundOn = true;
function beep(freq, dur = 0.12, type = 'sine', vol = 0.16, slide = 0) {
  if (!soundOn) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(t); o.stop(t + dur);
  } catch (e) { /* audio is decoration */ }
}
const sfx = {
  select: () => beep(660, 0.07, 'triangle', 0.1),
  move:   () => beep(330, 0.06, 'triangle', 0.06, 60),
  hit:    () => { beep(150, 0.14, 'square', 0.14, -70); beep(90, 0.18, 'sine', 0.18, -30); },
  crit:   () => { beep(1180, 0.16, 'square', 0.12, 500); beep(180, 0.2, 'square', 0.16, -90); },
  miss:   () => beep(520, 0.12, 'sine', 0.08, -260),
  heal:   () => { beep(784, 0.14, 'sine', 0.12); setTimeout(() => beep(1046, 0.18, 'sine', 0.12), 90); },
  splash: () => beep(300, 0.3, 'sine', 0.14, -190),
  death:  () => beep(220, 0.4, 'sawtooth', 0.1, -160),
  turn:   () => { beep(523, 0.12, 'triangle', 0.12); setTimeout(() => beep(784, 0.16, 'triangle', 0.12), 110); },
  win:    () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.28, 'triangle', 0.14), i * 140)),
  lose:   () => [392, 330, 262, 196].forEach((f, i) => setTimeout(() => beep(f, 0.34, 'triangle', 0.13), i * 170)),
};

// ---------- tile decoration (precomputed per map) ----------
function decorate() {
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const cell = G.grid[y][x];
    cell.deco = Array.from({ length: 7 }, () => ({ dx: rng(), dy: rng(), r: 1 + rng() * 2.4, a: 0.05 + rng() * 0.1 }));
    cell.trees = Array.from({ length: 3 }, (_, i) => ({
      dx: 0.22 + i * 0.27 + rng() * 0.1, dy: 0.34 + (i % 2) * 0.3 + rng() * 0.12, s: 0.8 + rng() * 0.45,
    }));
    cell.phase = rng() * Math.PI * 2;
  }
}

const TILE_COLORS = {
  '.': ['#7fae56', '#749f4e'], 'f': ['#4e7d3a', '#456f33'], '^': ['#b09a6a', '#a28a5c'],
  's': ['#8fae7a', '#82a06e'], '~': ['#c9bd8a', '#bcae7c'], '#': ['#14506e', '#0f425e'],
  'r': ['#6b7a80', '#5d6b71'],
};

function drawTile(ctx, x, y, t) {
  const cell = G.grid[y][x];
  const px = x * TILE, py = y * TILE;
  const flooded = isFlooded(x, y);
  const kind = flooded ? '#' : cell.t;
  const [c1, c2] = TILE_COLORS[kind];
  const grad = ctx.createLinearGradient(px, py, px, py + TILE);
  grad.addColorStop(0, c1); grad.addColorStop(1, c2);
  ctx.fillStyle = grad;
  ctx.fillRect(px, py, TILE, TILE);
  if ((x + y) % 2 === 0) { ctx.fillStyle = 'rgba(255,255,255,0.045)'; ctx.fillRect(px, py, TILE, TILE); }

  // speckles
  ctx.fillStyle = kind === '#' ? 'rgba(160,225,255,1)' : 'rgba(30,50,20,1)';
  for (const d of cell.deco) {
    ctx.globalAlpha = d.a;
    ctx.beginPath(); ctx.arc(px + d.dx * TILE, py + d.dy * TILE, d.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (kind === '#') {
    // animated wavelets
    ctx.strokeStyle = 'rgba(150,220,245,0.5)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const wy = py + 16 + i * 24 + Math.sin(t * 1.7 + cell.phase + i * 2.1) * 3;
      const wx = px + 12 + ((i * 23 + cell.phase * 9) % 34);
      ctx.beginPath();
      ctx.arc(wx, wy, 8, Math.PI * 1.08, Math.PI * 1.72);
      ctx.arc(wx + 15, wy, 8, Math.PI * 1.08, Math.PI * 1.72);
      ctx.stroke();
    }
    if (flooded && cell.t !== '#') { // freshly drowned land: foam edge
      ctx.strokeStyle = 'rgba(220,245,255,0.65)'; ctx.lineWidth = 3;
      ctx.strokeRect(px + 2, py + 2, TILE - 4, TILE - 4);
    }
  } else if (kind === '~') {
    ctx.fillStyle = 'rgba(46,150,180,0.4)';
    ctx.fillRect(px, py + TILE * 0.32, TILE, TILE * 0.68);
    ctx.strokeStyle = 'rgba(220,245,255,0.7)'; ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= TILE; i += 6) {
      const wy = py + TILE * 0.32 + Math.sin(t * 2.4 + cell.phase + i * 0.22) * 2.4;
      i === 0 ? ctx.moveTo(px + i, wy) : ctx.lineTo(px + i, wy);
    }
    ctx.stroke();
  } else if (kind === 'f') {
    for (const tr of cell.trees) drawPine(ctx, px + tr.dx * TILE, py + tr.dy * TILE, tr.s);
  } else if (kind === '^') {
    // plateau: lighter top, cliff shadow at the bottom, chevron
    ctx.fillStyle = 'rgba(255,244,200,0.20)';
    ctx.fillRect(px + 5, py + 4, TILE - 10, TILE - 20);
    ctx.fillStyle = 'rgba(70,52,26,0.45)';
    ctx.fillRect(px + 5, py + TILE - 16, TILE - 10, 12);
    ctx.strokeStyle = 'rgba(255,250,225,0.85)'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px + TILE * 0.36, py + TILE * 0.46);
    ctx.lineTo(px + TILE * 0.5, py + TILE * 0.32);
    ctx.lineTo(px + TILE * 0.64, py + TILE * 0.46);
    ctx.stroke();
  } else if (kind === 's') {
    const cx = px + TILE / 2, cy = py + TILE / 2;
    ctx.strokeStyle = 'rgba(240,230,200,0.9)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(cx, cy, 24, 0, 7); ctx.stroke();
    ctx.strokeStyle = 'rgba(240,230,200,0.45)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx, cy, 17, 0, 7); ctx.stroke();
    const pulse = 0.65 + Math.sin(t * 3 + cell.phase) * 0.35;
    ctx.fillStyle = `rgba(255,230,150,${pulse})`;
    ctx.font = 'bold 24px Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('✦', cx, cy + 1);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.4;
      ctx.fillStyle = '#9aa5a8';
      ctx.beginPath(); ctx.arc(cx + Math.cos(a) * 27, cy + Math.sin(a) * 27, 4.6, 0, 7); ctx.fill();
    }
  } else if (kind === 'r') {
    ctx.fillStyle = '#7d8b91';
    for (const [dx, dy, r] of [[0.34, 0.58, 19], [0.62, 0.44, 15], [0.52, 0.68, 13]]) {
      ctx.beginPath(); ctx.arc(px + dx * TILE, py + dy * TILE, r, Math.PI, 0); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.20)';
      ctx.beginPath(); ctx.arc(px + dx * TILE - r * 0.3, py + dy * TILE - r * 0.45, r * 0.42, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#7d8b91';
    }
  }

  // grid line
  ctx.strokeStyle = 'rgba(8,26,34,0.28)'; ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);

  // flood warning
  if (!flooded && floodsNext(x, y)) {
    const pulse = 0.15 + Math.sin(t * 5) * 0.07;
    ctx.fillStyle = `rgba(46,150,220,${pulse})`;
    ctx.fillRect(px, py, TILE, TILE);
    ctx.strokeStyle = 'rgba(140,215,255,0.95)'; ctx.lineWidth = 2.6;
    ctx.setLineDash([7, 5]); ctx.lineDashOffset = -t * 26;
    ctx.strokeRect(px + 3, py + 3, TILE - 6, TILE - 6);
    ctx.setLineDash([]);
    ctx.font = '17px sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'top';
    ctx.fillText('💧', px + TILE - 4, py + 3);
  }
}

function drawPine(ctx, x, y, s) {
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath(); ctx.ellipse(x, y + 15 * s, 13 * s, 4.4 * s, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#5a4028';
  ctx.fillRect(x - 2.2 * s, y + 6 * s, 4.4 * s, 9 * s);
  for (let i = 0; i < 3; i++) {
    const wdt = (17 - i * 4.4) * s, top = y - (24 - i * 10) * s, bot = y + (8 - i * 9) * s;
    ctx.fillStyle = ['#2e5d2a', '#37702f', '#41853a'][i];
    ctx.beginPath();
    ctx.moveTo(x - wdt, bot); ctx.lineTo(x, top); ctx.lineTo(x + wdt, bot);
    ctx.closePath(); ctx.fill();
  }
}

// ---------- unit figures (all drawn in code) ----------
function drawFigure(ctx, cls, side, cx, cy, s, facing, t, bobSeed) {
  const c = CLASSES[cls];
  const bob = Math.sin(t * 2.6 + bobSeed) * 1.6 * s;
  cy += bob;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(facing * s, s);
  const body = c.color, dark = c.dark;

  const cloak = (wTop, wBot, h, col) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(-wTop, -h); ctx.quadraticCurveTo(0, -h - 7, wTop, -h);
    ctx.lineTo(wBot, 14); ctx.quadraticCurveTo(0, 19, -wBot, 14);
    ctx.closePath(); ctx.fill();
  };
  const head = (skin = '#f0c8a0') => {
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.arc(0, -26, 9.5, 0, 7); ctx.fill();
  };
  const eyes = (col = '#20242a') => {
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(3.4, -26.5, 1.7, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(8.2, -26.5, 1.7, 0, 7); ctx.fill();
  };

  if (cls === 'warden') {
    cloak(13, 19, 16, dark); head();
    ctx.fillStyle = '#c7d3da'; // helmet
    ctx.beginPath(); ctx.arc(0, -28, 11, Math.PI, 0); ctx.fill();
    ctx.fillRect(-11, -29, 22, 3.4);
    ctx.fillStyle = '#e4572e'; // plume
    ctx.beginPath(); ctx.ellipse(-3, -40, 9, 3.6, -0.5, 0, 7); ctx.fill();
    eyes();
    // tower shield
    const g = ctx.createLinearGradient(8, -18, 30, 16);
    g.addColorStop(0, '#7fb6d9'); g.addColorStop(1, '#2c6b96');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(10, -17); ctx.lineTo(29, -13); ctx.lineTo(29, 6);
    ctx.quadraticCurveTo(29, 17, 19.5, 21); ctx.quadraticCurveTo(10, 17, 10, 6);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#e8b64c'; ctx.lineWidth = 2.4; ctx.stroke();
    ctx.fillStyle = '#e8b64c'; ctx.font = 'bold 15px Georgia,serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('⚓', 19.5, 1);
  } else if (cls === 'lancer') {
    cloak(12, 17, 15, body); head();
    ctx.fillStyle = dark; // cap + pennant
    ctx.beginPath(); ctx.arc(0, -29, 10.5, Math.PI, 0); ctx.fill();
    eyes();
    ctx.strokeStyle = '#8a6a3b'; ctx.lineWidth = 3.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-14, 12); ctx.lineTo(30, -30); ctx.stroke();
    ctx.fillStyle = '#dfe7ec'; // lance tip
    ctx.beginPath(); ctx.moveTo(30, -30); ctx.lineTo(39, -38); ctx.lineTo(33, -24); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#e4572e'; // pennant
    ctx.beginPath(); ctx.moveTo(27, -27); ctx.lineTo(12, -21); ctx.lineTo(26, -17); ctx.closePath(); ctx.fill();
    ctx.fillStyle = dark; ctx.fillRect(-13, -4, 26, 5); // belt
  } else if (cls === 'archer') {
    cloak(12, 17, 15, dark); head();
    ctx.fillStyle = body; // hood
    ctx.beginPath(); ctx.arc(0, -27, 12, Math.PI * 0.95, Math.PI * 2.05); ctx.lineTo(9, -17); ctx.lineTo(-10, -17); ctx.closePath(); ctx.fill();
    eyes();
    ctx.strokeStyle = '#7a5230'; ctx.lineWidth = 3.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(17, -8, 19, -1.25, 1.25); ctx.stroke(); // bow
    ctx.strokeStyle = 'rgba(240,240,230,0.85)'; ctx.lineWidth = 1.4;
    const bx = 17 + Math.cos(1.25) * 19, by = -8 + Math.sin(1.25) * 19;
    const tx = 17 + Math.cos(-1.25) * 19, ty = -8 + Math.sin(-1.25) * 19;
    ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(14, -8); ctx.lineTo(bx, by); ctx.stroke();
    ctx.strokeStyle = '#c9a86a'; ctx.lineWidth = 2.2; // arrow
    ctx.beginPath(); ctx.moveTo(2, -8); ctx.lineTo(30, -8); ctx.stroke();
    ctx.fillStyle = '#dfe7ec';
    ctx.beginPath(); ctx.moveTo(30, -11); ctx.lineTo(37, -8); ctx.lineTo(30, -5); ctx.closePath(); ctx.fill();
  } else if (cls === 'tidecaller') {
    cloak(13, 20, 16, body);
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; // wave trim
    ctx.beginPath();
    for (let i = 0; i <= 6; i++) {
      const wx = -19 + i * 6.4, wy = 12 + Math.sin(i * 1.9) * 2.6;
      i === 0 ? ctx.moveTo(wx, wy) : ctx.lineTo(wx, wy);
    }
    ctx.lineTo(19, 18); ctx.lineTo(-19, 18); ctx.closePath(); ctx.fill();
    head();
    ctx.fillStyle = dark; // hood
    ctx.beginPath(); ctx.arc(0, -27, 12.5, Math.PI * 0.92, Math.PI * 2.08); ctx.lineTo(10, -16); ctx.lineTo(-11, -16); ctx.closePath(); ctx.fill();
    eyes('#0e3a44');
    ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 3.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(17, 14); ctx.lineTo(21, -26); ctx.stroke(); // staff
    const orb = ctx.createRadialGradient(19, -33, 1, 21, -31, 9);
    orb.addColorStop(0, '#d8fff8'); orb.addColorStop(0.5, '#2ec4b6'); orb.addColorStop(1, '#14665e');
    ctx.fillStyle = orb;
    ctx.beginPath(); ctx.arc(21, -31, 8, 0, 7); ctx.fill();
  } else if (cls === 'mender') {
    cloak(12, 18, 15, '#f5eedd');
    ctx.fillStyle = body; ctx.fillRect(-12, -6, 24, 5); // sash
    head();
    ctx.fillStyle = '#8a5a33'; // hair bun
    ctx.beginPath(); ctx.arc(-2, -35, 6, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(0, -29, 10.5, Math.PI, 0); ctx.fill();
    eyes();
    ctx.strokeStyle = '#a87f4a'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(16, 14); ctx.lineTo(18, -22); ctx.stroke();
    ctx.fillStyle = '#e8b64c'; // sun disc
    ctx.beginPath(); ctx.arc(18, -28, 7.5, 0, 7); ctx.fill();
    ctx.strokeStyle = '#e8b64c'; ctx.lineWidth = 2.4;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + t * 0.7;
      ctx.beginPath();
      ctx.moveTo(18 + Math.cos(a) * 9.5, -28 + Math.sin(a) * 9.5);
      ctx.lineTo(18 + Math.cos(a) * 13, -28 + Math.sin(a) * 13);
      ctx.stroke();
    }
  } else if (cls === 'husk') {
    cloak(13, 18, 15, dark);
    ctx.fillStyle = '#cfd6c9'; // pale drowned head
    ctx.beginPath(); ctx.arc(0, -26, 9.5, 0, 7); ctx.fill();
    ctx.fillStyle = '#14181f';
    ctx.beginPath(); ctx.arc(3.4, -26, 2.4, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(8.4, -26, 2.4, 0, 7); ctx.fill();
    ctx.strokeStyle = '#9fb4a8'; ctx.lineWidth = 2.6; ctx.lineCap = 'round'; // seaweed strands
    for (const dx of [-8, -3, 3]) {
      ctx.beginPath(); ctx.moveTo(dx, -33);
      ctx.quadraticCurveTo(dx + 3, -24, dx - 2, -14); ctx.stroke();
    }
    ctx.strokeStyle = '#cfd6c9'; ctx.lineWidth = 3.4; // claw arm
    ctx.beginPath(); ctx.moveTo(10, -6); ctx.lineTo(24, 2); ctx.stroke();
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath(); ctx.moveTo(24, 2); ctx.lineTo(31, 2 + i * 5); ctx.stroke();
    }
  } else if (cls === 'spitter') {
    ctx.strokeStyle = dark; ctx.lineWidth = 5; ctx.lineCap = 'round'; // tentacles
    for (let i = 0; i < 4; i++) {
      const tx = -14 + i * 9;
      ctx.beginPath(); ctx.moveTo(tx, 8);
      ctx.quadraticCurveTo(tx + Math.sin(t * 3 + i * 1.7 + bobSeed) * 6, 16, tx + 3, 19);
      ctx.stroke();
    }
    const g = ctx.createRadialGradient(-4, -26, 4, 0, -12, 26);
    g.addColorStop(0, '#8fd6a4'); g.addColorStop(1, body);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(0, -11, 18, 21, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(4, -19, 6.4, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(13, -16, 4.6, 0, 7); ctx.fill();
    ctx.fillStyle = '#17301f';
    ctx.beginPath(); ctx.arc(6, -19, 3, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(14.6, -16, 2.2, 0, 7); ctx.fill();
    ctx.fillStyle = '#265c38'; // spitting mouth
    ctx.beginPath(); ctx.ellipse(12, -4, 5.4, 4, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#b8f26d';
    ctx.beginPath(); ctx.arc(12, -4, 2.4, 0, 7); ctx.fill();
  } else if (cls === 'brute') {
    ctx.strokeStyle = dark; ctx.lineWidth = 5; ctx.lineCap = 'round'; // legs
    for (const dx of [-16, -7, 7, 16]) {
      ctx.beginPath(); ctx.moveTo(dx, 6); ctx.lineTo(dx * 1.35, 18); ctx.stroke();
    }
    const g = ctx.createLinearGradient(0, -30, 0, 14);
    g.addColorStop(0, '#f0834f'); g.addColorStop(1, body);
    ctx.fillStyle = g; // shell
    ctx.beginPath(); ctx.ellipse(0, -6, 25, 19, 0, Math.PI, 0); ctx.lineTo(25, 8); ctx.lineTo(-25, 8); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(122,44,18,0.55)'; ctx.lineWidth = 2.4;
    for (const dx of [-13, 0, 13]) {
      ctx.beginPath(); ctx.arc(dx, -4, 9, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
    }
    // great claw
    ctx.fillStyle = body;
    ctx.beginPath(); ctx.ellipse(27, -14, 12, 9, -0.5, 0, 7); ctx.fill();
    ctx.fillStyle = '#f0834f';
    ctx.beginPath(); ctx.moveTo(33, -22); ctx.lineTo(45, -28); ctx.lineTo(37, -14); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(35, -10); ctx.lineTo(46, -8); ctx.lineTo(36, -3); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff'; // stalk eyes
    ctx.beginPath(); ctx.arc(6, -27, 4.6, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(15, -25, 4.6, 0, 7); ctx.fill();
    ctx.fillStyle = '#2a1408';
    ctx.beginPath(); ctx.arc(7.6, -27, 2.3, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(16.6, -25, 2.3, 0, 7); ctx.fill();
  } else if (cls === 'wraith') {
    ctx.globalAlpha = 0.88;
    const g = ctx.createLinearGradient(0, -38, 0, 18);
    g.addColorStop(0, '#f2f7f9'); g.addColorStop(1, 'rgba(160,190,205,0.25)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-14, 16);
    ctx.quadraticCurveTo(-17, -20, 0, -34);
    ctx.quadraticCurveTo(17, -20, 14, 16);
    for (let i = 0; i < 4; i++) { // tattered hem
      const hx = 14 - (i + 0.5) * 7;
      ctx.quadraticCurveTo(hx, 8 + Math.sin(t * 4 + i + bobSeed) * 3, hx - 3.5, 16);
    }
    ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#17303c'; // hollow eyes
    ctx.beginPath(); ctx.ellipse(3.6, -22, 2.8, 4.2, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(10.4, -22, 2.8, 4.2, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(7, -12, 2.6, 3.6, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(207,216,220,0.9)'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(11, -8); ctx.lineTo(24, -1); ctx.stroke();
  } else if (cls === 'tyrant') {
    cloak(16, 24, 19, dark);
    ctx.fillStyle = body; ctx.fillRect(-16, -8, 32, 6); // royal sash
    ctx.fillStyle = '#d9c8f2'; // pale kingly head
    ctx.beginPath(); ctx.arc(0, -29, 11, 0, 7); ctx.fill();
    ctx.fillStyle = '#2a1450';
    ctx.beginPath(); ctx.arc(4, -29, 2.2, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(9.6, -29, 2.2, 0, 7); ctx.fill();
    ctx.strokeStyle = '#8a6a3b'; ctx.lineWidth = 3; // beard of kelp
    for (const dx of [-6, 0, 6]) {
      ctx.beginPath(); ctx.moveTo(dx + 3, -21);
      ctx.quadraticCurveTo(dx + 6, -12, dx + 2, -4); ctx.stroke();
    }
    ctx.fillStyle = '#e8b64c'; // crown
    ctx.beginPath();
    ctx.moveTo(-12, -37); ctx.lineTo(-12, -47); ctx.lineTo(-6, -40); ctx.lineTo(0, -50);
    ctx.lineTo(6, -40); ctx.lineTo(12, -47); ctx.lineTo(12, -37);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#2ec4b6';
    ctx.beginPath(); ctx.arc(0, -40, 3, 0, 7); ctx.fill();
    ctx.strokeStyle = '#c9a86a'; ctx.lineWidth = 3.8; ctx.lineCap = 'round'; // trident
    ctx.beginPath(); ctx.moveTo(20, 16); ctx.lineTo(24, -34); ctx.stroke();
    for (const dx of [-6, 0, 6]) {
      ctx.beginPath(); ctx.moveTo(24 + dx, -34); ctx.lineTo(24 + dx, -46); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(18, -34); ctx.lineTo(30, -34); ctx.stroke();
  }
  ctx.restore();
}

function drawUnit(ctx, u, t) {
  const cx = u.px + TILE / 2, cy = u.py + TILE / 2 + 8;
  const hero = u.side === 'hero';
  const done = hero && u.moved && u.acted;
  // shadow + team ring
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath(); ctx.ellipse(cx, cy + 22, 24, 7.5, 0, 0, 7); ctx.fill();
  ctx.lineWidth = 3.4;
  ctx.strokeStyle = hero ? 'rgba(46,196,182,0.95)' : 'rgba(228,87,46,0.95)';
  if (done) ctx.strokeStyle = 'rgba(150,160,160,0.7)';
  ctx.beginPath(); ctx.ellipse(cx, cy + 22, 26, 9, 0, 0, 7); ctx.stroke();
  ctx.fillStyle = hero ? 'rgba(46,196,182,0.16)' : 'rgba(228,87,46,0.16)';
  ctx.beginPath(); ctx.ellipse(cx, cy + 22, 26, 9, 0, 0, 7); ctx.fill();

  if (done) ctx.globalAlpha = 0.62;
  const scale = CLASSES[u.cls].boss ? 1.18 : 1;
  drawFigure(ctx, u.cls, u.side, cx, cy, scale, u.facing, t, u.bobSeed);
  ctx.globalAlpha = 1;
  if (u.flash > 0) {
    ctx.globalAlpha = Math.min(0.75, u.flash * 2.4);
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.ellipse(cx, cy - 8, 24, 32, 0, 0, 7); ctx.fill();
    ctx.globalAlpha = 1;
  }
  if (u.shield > 0) {
    ctx.strokeStyle = `rgba(126,200,255,${0.55 + Math.sin(t * 4) * 0.2})`;
    ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.ellipse(cx, cy - 8, 30, 38, 0, 0, 7); ctx.stroke();
  }
  // HP bar
  const bw = CLASSES[u.cls].boss ? 62 : 46, bx = cx - bw / 2, by = u.py + 3;
  ctx.fillStyle = 'rgba(6,18,26,0.78)';
  ctx.beginPath(); ctx.roundRect(bx - 1.5, by - 1.5, bw + 3, 9, 4); ctx.fill();
  const frac = Math.max(0, u.hp / u.maxHp);
  ctx.fillStyle = frac > 0.5 ? '#7bc950' : frac > 0.25 ? '#e8b64c' : '#e4572e';
  if (frac > 0) { ctx.beginPath(); ctx.roundRect(bx, by, bw * frac, 6, 3); ctx.fill(); }
  if (u.shield > 0) {
    ctx.fillStyle = '#7ec8ff';
    const sw = Math.min(bw, (u.shield / u.maxHp) * bw);
    ctx.beginPath(); ctx.roundRect(bx + bw * frac, by, Math.min(sw, bw - bw * frac), 6, 3); ctx.fill();
  }
  // status pips
  let pip = '';
  if (u.poison > 0) pip += '☠';
  if (u.slow > 0) pip += '🐌';
  if (done) pip += '✓';
  if (pip) {
    ctx.font = '13px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(pip, bx + bw + 3, by - 3);
  }
  // selected chevron
  if (G.selected === u && G.phase === 'player') {
    const bounce = Math.sin(t * 6) * 3.4;
    ctx.fillStyle = '#f6d488';
    ctx.beginPath();
    ctx.moveTo(cx - 9, u.py - 12 + bounce); ctx.lineTo(cx + 9, u.py - 12 + bounce); ctx.lineTo(cx, u.py - 1 + bounce);
    ctx.closePath(); ctx.fill();
  }
}

// ---------- board rendering ----------
const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');

function drawBoard(t) {
  ctx.save();
  if (G.shake > 0.2) {
    ctx.translate((rng() - 0.5) * G.shake, (rng() - 0.5) * G.shake);
  }
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) drawTile(ctx, x, y, t);

  const sel = G.selected;
  // movement range
  if (sel && G.phase === 'player' && !sel.moved && G.mode !== 'targeting') {
    for (const node of G.reachable.values()) {
      if (node.x === sel.x && node.y === sel.y) continue;
      ctx.fillStyle = 'rgba(78,168,222,0.40)';
      ctx.fillRect(node.x * TILE + 2, node.y * TILE + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = 'rgba(150,210,255,0.55)'; ctx.lineWidth = 1.6;
      ctx.strokeRect(node.x * TILE + 2, node.y * TILE + 2, TILE - 4, TILE - 4);
    }
    // path preview to hovered tile
    if (G.hover && G.reachable.has(key(G.hover.x, G.hover.y))) {
      const path = G.reachable.get(key(G.hover.x, G.hover.y)).path;
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      for (const p of path.slice(1)) {
        ctx.beginPath();
        ctx.arc(p.x * TILE + TILE / 2, p.y * TILE + TILE / 2, 5.5, 0, 7);
        ctx.fill();
      }
    }
  }
  // attackable enemies pulse
  if (sel && G.phase === 'player' && !sel.acted && G.mode !== 'targeting') {
    for (const e of attackableFrom(sel, sel.x, sel.y)) {
      const pulse = 0.55 + Math.sin(t * 6) * 0.3;
      ctx.strokeStyle = `rgba(255,90,60,${pulse})`; ctx.lineWidth = 3.4;
      ctx.strokeRect(e.x * TILE + 4, e.y * TILE + 4, TILE - 8, TILE - 8);
      ctx.fillStyle = `rgba(255,90,60,${pulse})`;
      ctx.font = 'bold 19px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('⚔', e.x * TILE + TILE - 14, e.y * TILE + 15);
    }
    // mender heal targets
    if (sel.cls === 'mender') {
      for (const a of healableFrom(sel)) {
        ctx.strokeStyle = 'rgba(123,201,80,0.85)'; ctx.lineWidth = 3;
        ctx.strokeRect(a.x * TILE + 4, a.y * TILE + 4, TILE - 8, TILE - 8);
      }
    }
  }
  // ability targeting overlay
  if (G.mode === 'targeting' && G.targeting) {
    for (const k of G.targeting.tiles) {
      const [tx, ty] = k.split(',').map(Number);
      ctx.fillStyle = 'rgba(255,170,60,0.32)';
      ctx.fillRect(tx * TILE + 2, ty * TILE + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = 'rgba(255,190,90,0.8)'; ctx.lineWidth = 1.8;
      ctx.strokeRect(tx * TILE + 2, ty * TILE + 2, TILE - 4, TILE - 4);
    }
    if (G.hover && G.targeting.area) {
      for (const p of G.targeting.area(G.hover.x, G.hover.y)) {
        if (!inBounds(p.x, p.y)) continue;
        ctx.fillStyle = 'rgba(255,90,60,0.42)';
        ctx.fillRect(p.x * TILE + 2, p.y * TILE + 2, TILE - 4, TILE - 4);
      }
    }
  }
  // hover / cursor
  const cur = G.hover || G.cursor;
  if (cur && G.screen === 'battle') {
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2.4;
    const cx = cur.x * TILE, cy = cur.y * TILE, L = 16;
    ctx.beginPath();
    for (const [ox, oy, dx, dy] of [[0, 0, 1, 1], [TILE, 0, -1, 1], [0, TILE, 1, -1], [TILE, TILE, -1, -1]]) {
      ctx.moveTo(cx + ox + dx * L, cy + oy);
      ctx.lineTo(cx + ox, cy + oy);
      ctx.lineTo(cx + ox, cy + oy + dy * L);
    }
    ctx.stroke();
  }

  // units, back to front
  const sorted = [...G.units].filter((u) => u.alive).sort((a, b) => a.py - b.py);
  for (const u of sorted) drawUnit(ctx, u, t);

  // projectiles
  for (const p of projectiles) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.atan2(p.vy, p.vx));
    ctx.font = '20px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(p.glyph, 0, 0);
    ctx.restore();
  }
  // particles
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // floating combat text
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const f of floaters) {
    ctx.globalAlpha = Math.min(1, f.life * 1.6);
    ctx.font = `bold ${f.big ? 30 : 21}px Georgia, serif`;
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(6,18,26,0.85)';
    ctx.strokeText(f.text, f.x, f.y);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  // vignette
  const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.85);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(4,14,20,0.42)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, W, H);
}

// ---------- combat math ----------
function wardenAura(defender) {
  return G.units.some((u) => u.alive && u.cls === 'warden' && u !== defender &&
    u.side === defender.side && dist(u, defender) === 1);
}
function strikeDamage(attacker, defender, fromX, fromY) {
  let dmg = attacker.atk - defender.def;
  if (attacker.cls === 'lancer' && attacker.movedTiles >= 3) {
    dmg += Math.min(5, attacker.movedTiles - 1); // charge
  }
  if (terrainAt(fromX, fromY).high && !terrainAt(defender.x, defender.y).high) dmg *= 1.25;
  if (wardenAura(defender)) dmg -= 2;
  return Math.max(1, Math.round(dmg));
}
function hitChance(attacker, defender, fromX, fromY) {
  let hit = 90;
  if (terrainAt(defender.x, defender.y).cover) hit -= terrainAt(defender.x, defender.y).cover;
  if (terrainAt(fromX, fromY).high && !terrainAt(defender.x, defender.y).high) hit += 10;
  if (isFlooded(defender.x, defender.y)) hit += 10; // floundering target
  return Math.max(30, Math.min(100, hit));
}
function canCounter(defender, attacker) {
  const d = dist(defender, attacker);
  const rMax = defender.rMax + (terrainAt(defender.x, defender.y).high ? 1 : 0);
  return d >= defender.rMin && d <= rMax && losClear(defender.x, defender.y, attacker.x, attacker.y);
}
function forecast(attacker, defender, fromX = attacker.x, fromY = attacker.y) {
  const dmg = strikeDamage(attacker, defender, fromX, fromY);
  const hit = hitChance(attacker, defender, fromX, fromY);
  let counter = null;
  if (defender.hp - dmg > 0 && canCounter(defender, attacker)) {
    counter = {
      dmg: strikeDamage(defender, attacker, defender.x, defender.y),
      hit: hitChance(defender, attacker, defender.x, defender.y),
    };
  }
  return { dmg, hit, crit: attacker.crit, lethal: dmg >= defender.hp + defender.shield, counter };
}
function attackableFrom(unit, x, y) {
  const tiles = new Set(attackTilesFrom(unit, x, y).map((p) => key(p.x, p.y)));
  return G.units.filter((u) => u.alive && u.side !== unit.side && tiles.has(key(u.x, u.y)));
}
function healableFrom(unit) {
  const tiles = new Set(attackTilesFrom(unit, unit.x, unit.y).map((p) => key(p.x, p.y)));
  tiles.add(key(unit.x, unit.y));
  return G.units.filter((u) => u.alive && u.side === unit.side && u.hp < u.maxHp && tiles.has(key(u.x, u.y)));
}

// ---------- damage, healing, death ----------
function applyDamage(unit, amount, opts = {}) {
  if (!unit.alive || amount <= 0) return 0;
  let remaining = amount;
  if (unit.shield > 0 && !opts.pierce) {
    const absorbed = Math.min(unit.shield, remaining);
    unit.shield -= absorbed;
    remaining -= absorbed;
    if (absorbed > 0) floater(unit.px + TILE / 2, unit.py + 6, `🛡${absorbed}`, '#7ec8ff');
  }
  unit.hp -= remaining;
  unit.flash = 0.32;
  const c = center(unit);
  if (remaining > 0) {
    floater(c.x, unit.py - 8, `-${remaining}`, opts.crit ? '#ffd24d' : '#ff8a66', opts.crit);
    burst(c.x, c.y, opts.color || '#e4572e', opts.crit ? 26 : 15, opts.crit ? 190 : 130);
  }
  if (unit.hp <= 0) killUnit(unit);
  return remaining;
}
function healUnit(unit, amount) {
  if (!unit.alive) return;
  const healed = Math.min(amount, unit.maxHp - unit.hp);
  unit.hp += healed;
  const c = center(unit);
  if (healed > 0) {
    floater(c.x, unit.py - 8, `+${healed}`, '#8fe388');
    burst(c.x, c.y, '#7bc950', 12, 80, 3.4, -120);
  }
}
function killUnit(unit) {
  unit.alive = false;
  unit.hp = 0;
  const c = center(unit);
  burst(c.x, c.y, CLASSES[unit.cls].color, 34, 200, 5);
  burst(c.x, c.y, '#ffffff', 12, 120, 3);
  floater(c.x, unit.py - 16, '✝', '#ffffff', true);
  sfx.death();
  if (unit.side === 'enemy') { G.stats.kills++; log(`<b>${unit.name}</b> is broken.`); }
  else { G.stats.heroesLost++; log(`<b>${unit.name}</b> has fallen!`); }
  if (G.selected === unit) G.selected = null;
}

// shove a unit; deep water drowns, walls bruise
function pushUnit(unit, dx, dy, tiles) {
  let moved = 0;
  for (let i = 0; i < tiles; i++) {
    const nx = unit.x + dx, ny = unit.y + dy;
    if (!inBounds(nx, ny) || terrainAt(nx, ny).blocks || unitAt(nx, ny)) {
      applyDamage(unit, 2, { color: '#c9b995' });
      floater(unit.px + TILE / 2, unit.py - 22, '💥', '#fff');
      break;
    }
    unit.x = nx; unit.y = ny; moved++;
    if (isFlooded(nx, ny) || terrainAt(nx, ny).deep) {
      const c = center(unit);
      burst(c.x, c.y + 16, '#4ea8de', 26, 170, 4.4);
      sfx.splash();
      floater(c.x, unit.py - 24, '🌊 DROWNING', '#7ec8ff', true);
      applyDamage(unit, 6, { pierce: true, color: '#4ea8de' });
      unit.slow = Math.max(unit.slow, 1);
      break;
    }
  }
  return moved;
}

// ---------- animation helpers ----------
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function tween(dur, fn) {
  return new Promise((resolve) => {
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / dur);
      fn(k);
      if (k < 1) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
}
async function animateMove(unit, path) {
  unit.movedTiles = path.length - 1;
  for (const step of path.slice(1)) {
    const fromX = unit.px, fromY = unit.py;
    const toX = step.x * TILE, toY = step.y * TILE;
    unit.facing = toX > fromX ? 1 : toX < fromX ? -1 : unit.facing;
    unit.x = step.x; unit.y = step.y;
    sfx.move();
    await tween(150, (k) => {
      unit.px = fromX + (toX - fromX) * k;
      unit.py = fromY + (toY - fromY) * k - Math.sin(k * Math.PI) * 7; // hop
    });
    unit.px = toX; unit.py = toY;
  }
}
async function animateStrike(attacker, defender) {
  attacker.facing = defender.x >= attacker.x ? 1 : -1;
  const ranged = dist(attacker, defender) > 1;
  if (ranged) {
    const a = center(attacker), b = center(defender);
    const glyph = attacker.cls === 'archer' ? '➶' : attacker.cls === 'spitter' ? '🟢' : '✦';
    const p = { x: a.x, y: a.y - 18, vx: 0, vy: 0, glyph };
    projectiles.push(p);
    await tween(300, (k) => {
      p.x = a.x + (b.x - a.x) * k;
      p.y = (a.y - 18) + (b.y - 14 - (a.y - 18)) * k - Math.sin(k * Math.PI) * 46;
      p.vx = b.x - a.x; p.vy = (b.y - a.y) - Math.cos(k * Math.PI) * 60;
    });
    projectiles.splice(projectiles.indexOf(p), 1);
  } else {
    const ox = attacker.px, oy = attacker.py;
    const dx = (defender.px - ox) * 0.34, dy = (defender.py - oy) * 0.34;
    await tween(120, (k) => { attacker.px = ox + dx * k; attacker.py = oy + dy * k; });
    await tween(170, (k) => { attacker.px = ox + dx * (1 - k); attacker.py = oy + dy * (1 - k); });
    attacker.px = ox; attacker.py = oy;
  }
}

// resolve one attack (with counter) — returns after animations
async function resolveAttack(attacker, defender) {
  const f = forecast(attacker, defender);
  await animateStrike(attacker, defender);
  if (chance(f.hit)) {
    const crit = chance(f.crit);
    const dmg = crit ? Math.round(f.dmg * 1.5) : f.dmg;
    applyDamage(defender, dmg, { crit });
    if (crit) { G.shake = 9; sfx.crit(); floater(defender.px + TILE / 2, defender.py - 34, 'CRIT!', '#ffd24d', true); }
    else sfx.hit();
    log(`<b>${attacker.name}</b> hits <b>${defender.name}</b> for ${dmg}${crit ? ' (crit!)' : ''}.`);
    if (CLASSES[attacker.cls].poison && defender.alive) {
      defender.poison = Math.max(defender.poison, 2);
      floater(defender.px + TILE / 2, defender.py - 26, '☠ poisoned', '#b8f26d');
    }
    if (CLASSES[attacker.cls].splash) {
      for (const u of G.units.filter((x) => x.alive && x.side !== attacker.side && x !== defender && dist(x, defender) === 1)) {
        applyDamage(u, Math.ceil(dmg / 2), { color: '#f0834f' });
        log(`The slam splashes <b>${u.name}</b>.`);
      }
    }
  } else {
    sfx.miss();
    floater(defender.px + TILE / 2, defender.py - 10, 'MISS', '#cfd8dc', true);
    log(`<b>${attacker.name}</b> misses <b>${defender.name}</b>.`);
  }
  await wait(240);
  // counterattack
  if (defender.alive && attacker.alive && canCounter(defender, attacker)) {
    const cf = forecast(defender, attacker);
    await animateStrike(defender, attacker);
    if (chance(cf.hit)) {
      const crit = chance(cf.crit);
      const dmg = crit ? Math.round(cf.dmg * 1.5) : cf.dmg;
      applyDamage(attacker, dmg, { crit });
      sfx.hit();
      log(`<b>${defender.name}</b> counters for ${dmg}.`);
      if (CLASSES[defender.cls].poison && attacker.alive) attacker.poison = Math.max(attacker.poison, 2);
    } else {
      sfx.miss();
      floater(attacker.px + TILE / 2, attacker.py - 10, 'MISS', '#cfd8dc');
    }
    await wait(220);
  }
}

// ---------- abilities ----------
function abilityReady(unit) {
  return unit.side === 'hero' && CLASSES[unit.cls].ability && unit.cd <= 0 && !unit.acted;
}
function startCooldown(unit) {
  const swift = G.boonsTaken.includes('swift') ? 1 : 0;
  unit.cd = Math.max(1, CLASSES[unit.cls].ability.cd - swift);
}
async function useAbility(unit, targetTile) {
  const ab = CLASSES[unit.cls].ability;
  unit.acted = true;
  startCooldown(unit);
  const c = center(unit);
  log(`<b>${unit.name}</b> uses <b>${ab.name}</b>!`);
  if (ab.id === 'bulwark') {
    sfx.heal();
    for (const u of G.units.filter((x) => x.alive && x.side === 'hero' && dist(x, unit) <= 1)) {
      u.shield += 8;
      const uc = center(u);
      burst(uc.x, uc.y, '#7ec8ff', 12, 90, 3.6, -60);
      floater(uc.x, u.py - 10, '🛡 +8', '#7ec8ff');
    }
    await wait(420);
  } else if (ab.id === 'renewal') {
    sfx.heal();
    for (const u of G.units.filter((x) => x.alive && x.side === 'hero')) healUnit(u, 9);
    burst(c.x, c.y, '#8fe388', 30, 220, 4, -80);
    await wait(460);
  } else if (ab.id === 'surge') {
    sfx.splash();
    G.shake = 7;
    burst(c.x, c.y, '#2ec4b6', 44, 280, 5, 120);
    const victims = G.units.filter((x) => x.alive && x.side === 'enemy' && dist(x, unit) === 1);
    for (const v of victims) {
      applyDamage(v, 5, { color: '#2ec4b6' });
      if (v.alive) pushUnit(v, Math.sign(v.x - unit.x), Math.sign(v.y - unit.y), 2);
    }
    await wait(520);
  } else if (ab.id === 'rain') {
    const { x: tx, y: ty } = targetTile;
    for (let i = 0; i < 9; i++) {
      const gx = tx + (i % 3) - 1, gy = ty + Math.floor(i / 3) - 1;
      if (!inBounds(gx, gy)) continue;
      const p = { x: c.x, y: c.y - 30, vx: 1, vy: 1, glyph: '➶' };
      projectiles.push(p);
      const destX = gx * TILE + TILE / 2, destY = gy * TILE + TILE / 2;
      tween(320 + i * 36, (k) => {
        p.x = c.x + (destX - c.x) * k;
        p.y = (c.y - 30) + (destY - (c.y - 30)) * k - Math.sin(k * Math.PI) * 90;
        p.vx = destX - c.x; p.vy = 120 - Math.cos(k * Math.PI) * 160;
      }).then(() => {
        projectiles.splice(projectiles.indexOf(p), 1);
        burst(destX, destY, '#e8b64c', 8, 110, 3.4);
      });
    }
    await wait(760);
    sfx.hit(); G.shake = 6;
    for (const v of G.units.filter((x) => x.alive && x.side === 'enemy' &&
        Math.abs(x.x - tx) <= 1 && Math.abs(x.y - ty) <= 1)) {
      applyDamage(v, 7, { color: '#e8b64c' });
    }
    await wait(380);
  } else if (ab.id === 'rush') {
    const v = unitAt(targetTile.x, targetTile.y);
    const dx = Math.sign(v.x - unit.x), dy = Math.sign(v.y - unit.y);
    unit.facing = dx !== 0 ? dx : unit.facing;
    const ox = unit.px, oy = unit.py;
    await tween(200, (k) => {
      unit.px = ox + (v.px - TILE * 0.55 * dx - ox) * k;
      unit.py = oy + (v.py - TILE * 0.55 * dy - oy) * k;
    });
    sfx.hit(); G.shake = 6;
    applyDamage(v, unit.atk + 2 - v.def > 1 ? unit.atk + 2 - v.def : 1, { color: '#e8b64c' });
    if (v.alive) pushUnit(v, dx, dy, 1);
    await tween(220, (k) => { unit.px = unit.x * TILE; unit.py = unit.y * TILE; });
    await wait(200);
  }
  refreshHUD();
}

// ---------- enemy AI ----------
function blinkTiles(unit) {
  const out = [{ x: unit.x, y: unit.y, cost: 0, path: [{ x: unit.x, y: unit.y }] }];
  const budget = unit.mov - (unit.slow > 0 ? 2 : 0);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const d = Math.abs(x - unit.x) + Math.abs(y - unit.y);
    if (d === 0 || d > budget) continue;
    if (!passable(x, y, unit) || unitAt(x, y)) continue;
    out.push({ x, y, cost: d, path: [{ x: unit.x, y: unit.y }, { x, y }] });
  }
  return out;
}

function tileValue(unit, x, y, heroes) {
  let s = 0;
  const t = terrainAt(x, y);
  if (t.cover) s += 7;
  if (t.high) s += 9;
  if (t.heal) s += 5;
  if (t.wet) s -= 4;
  if (floodsNext(x, y)) s -= 42;              // the sea is coming for this tile
  if (isFlooded(x, y)) s -= 60;
  // exposure: heroes who could reach this tile next turn
  for (const h of heroes) {
    const d = Math.abs(h.x - x) + Math.abs(h.y - y);
    if (d <= h.mov + h.rMax + (terrainAt(h.x, h.y).high ? 1 : 0)) s -= h.atk * 0.14;
    if (d === 1 && h.cls === 'tidecaller' && h.cd <= 0) s -= 9; // surge bait
  }
  return s;
}

async function enemyAct(u) {
  if (!u.alive) return;
  const heroes = G.units.filter((x) => x.alive && x.side === 'hero');
  if (!heroes.length) return;
  const nodes = CLASSES[u.cls].blink ? blinkTiles(u) : [...movementRange(u).values()];
  let best = null;
  const consider = (score, node, target) => {
    if (!best || score > best.score) best = { score, node, target };
  };
  for (const node of nodes) {
    const base = tileValue(u, node.x, node.y, heroes) - node.cost * 0.18;
    // tyrant slam: surrounded heroes get shoved toward the sea
    if (CLASSES[u.cls].boss) {
      const adj = heroes.filter((h) => Math.abs(h.x - node.x) + Math.abs(h.y - node.y) === 1);
      if (adj.length >= 2) consider(base + adj.length * 17, node, 'slam');
    }
    for (const h of attackableFrom(u, node.x, node.y)) {
      const f = forecast(u, h, node.x, node.y);
      let s = base + (f.dmg * f.hit) / 100 * 2.3;
      if (f.lethal) s += 48;
      if (h.hp <= h.maxHp * 0.4) s += 9;                    // finish the wounded
      if (h.cls === 'mender') s += 6;                       // kill the healer first
      if (CLASSES[u.cls].poison) s += 7;
      if (CLASSES[u.cls].splash) {
        s += heroes.filter((x) => x !== h && dist(x, h) === 1).length * 7;
      }
      if (f.counter) s -= (f.counter.dmg * f.counter.hit) / 100 * 1.15;
      consider(s, node, h);
    }
    const dNear = Math.min(...heroes.map((h) => Math.abs(h.x - node.x) + Math.abs(h.y - node.y)));
    consider(base - dNear * 3.4, node, null);               // advance
  }
  if (!best) return;
  const { node, target } = best;
  if (node.x !== u.x || node.y !== u.y) {
    if (CLASSES[u.cls].blink) {
      const c = center(u);
      burst(c.x, c.y, '#cfd8dc', 20, 140, 4, -40);
      u.x = node.x; u.y = node.y; u.px = node.x * TILE; u.py = node.y * TILE;
      const c2 = center(u);
      burst(c2.x, c2.y, '#cfd8dc', 20, 140, 4, -40);
      sfx.move();
      await wait(300);
    } else {
      await animateMove(u, node.path);
    }
  }
  u.moved = true;
  refreshHUD();
  if (target === 'slam') {
    u.acted = true;
    log(`<b>${u.name}</b> slams the shallows!`);
    G.shake = 10; sfx.splash();
    const c = center(u);
    burst(c.x, c.y, '#b388ff', 46, 300, 5, 140);
    for (const h of heroes.filter((x) => x.alive && dist(x, u) === 1)) {
      applyDamage(h, 8, { color: '#b388ff' });
      if (h.alive) pushUnit(h, Math.sign(h.x - u.x), Math.sign(h.y - u.y), 1);
    }
    await wait(520);
  } else if (target && target.alive) {
    u.acted = true;
    await resolveAttack(u, target);
  }
  refreshHUD();
}

// ---------- turn flow ----------
function showBanner(text, enemy = false, ms = 1150) {
  const b = document.getElementById('banner');
  b.textContent = text;
  b.className = 'show' + (enemy ? ' enemy' : '');
  setTimeout(() => { b.className = ''; }, ms);
}

function heroesAlive() { return G.units.filter((u) => u.alive && u.side === 'hero'); }
function enemiesAlive() { return G.units.filter((u) => u.alive && u.side === 'enemy'); }

function checkEnd() {
  if (G.screen !== 'battle') return true;
  if (heroesAlive().length === 0) { battleLost(); return true; }
  const tyrant = G.units.find((u) => u.cls === 'tyrant');
  if ((tyrant && !tyrant.alive) || enemiesAlive().length === 0) { battleWon(); return true; }
  return false;
}

function starCount() {
  const par = [6, 8, 9][G.mapIndex];
  const lostThisMap = 5 - heroesAlive().length;
  if (lostThisMap === 0 && G.round <= par) return 3;
  if (lostThisMap <= 1) return 2;
  return 1;
}
const starHtml = (n) => '★★★'.split('').map((s, i) => i < n ? s : `<span class="off">★</span>`).join('');

function battleWon() {
  G.phase = 'anim';
  G.stats.roundsTotal += G.round;
  sfx.win();
  for (const h of heroesAlive()) {
    const c = center(h);
    burst(c.x, c.y - 20, '#f6d488', 22, 170, 4, 60);
  }
  log(`<b>${MAPS[G.mapIndex].name}</b> held in ${G.round} rounds!`);
  setTimeout(() => {
    if (G.mapIndex < MAPS.length - 1) {
      G.screen = 'boon';
      document.getElementById('boonstars').innerHTML = starHtml(starCount());
      document.getElementById('boonsub').textContent =
        `${MAPS[G.mapIndex].name} held in ${G.round} rounds — choose a boon`;
      const pool = [...BOONS].filter((b) => !G.boonsTaken.includes(b.id) || b.id === 'vigor');
      const picks = [];
      while (picks.length < 3 && pool.length) picks.push(pool.splice(rand(pool.length), 1)[0]);
      const wrap = document.getElementById('boons');
      wrap.innerHTML = '';
      for (const boon of picks) {
        const btn = document.createElement('button');
        btn.className = 'boon';
        btn.innerHTML = `<span class="glyph">${boon.glyph}</span><b>${boon.name}</b><p>${boon.desc}</p>`;
        btn.onclick = () => { applyBoon(boon); };
        wrap.appendChild(btn);
      }
      document.getElementById('boon').classList.add('show');
    } else {
      G.screen = 'end';
      document.getElementById('endtitle').textContent = 'THE ISLES ENDURE';
      document.getElementById('endstars').innerHTML = starHtml(starCount());
      document.getElementById('endtext').innerHTML =
        `The Tide Tyrant breaks against the rocks and the sea, grudgingly, gives the isles back. ` +
        `Campaign complete in <b>${G.stats.roundsTotal} rounds</b> — ${G.stats.kills} Hollow broken, ` +
        `${G.stats.heroesLost} hero${G.stats.heroesLost === 1 ? '' : 'es'} lost to the deep.`;
      document.getElementById('againbtn').textContent = '↻ PLAY AGAIN';
      document.getElementById('end').classList.add('show');
    }
  }, 900);
}

function battleLost() {
  G.phase = 'anim';
  G.screen = 'end';
  sfx.lose();
  setTimeout(() => {
    document.getElementById('endtitle').textContent = 'THE SEA PREVAILS';
    document.getElementById('endstars').innerHTML = starHtml(0);
    document.getElementById('endtext').innerHTML =
      `The last banner slips beneath the waves on <b>${MAPS[G.mapIndex].name}</b>. ` +
      `The Hollow keep the isles — this time.`;
    document.getElementById('againbtn').textContent = '↻ RETRY BATTLE';
    document.getElementById('end').classList.add('show');
  }, 800);
}

function applyBoon(boon) {
  G.boonsTaken.push(boon.id);
  const heroes = heroesAlive();
  for (const h of heroes) {
    if (boon.id === 'vigor') { h.maxHp += 6; h.hp += 6; }
    if (boon.id === 'edge') h.atk += 2;
    if (boon.id === 'boots') h.mov += 1;
    if (boon.id === 'aegis') h.def += 2;
    if (boon.id === 'focus') h.crit += 15;
  }
  log(`Boon taken: <b>${boon.name}</b>.`);
  document.getElementById('boon').classList.remove('show');
  startBattle(G.mapIndex + 1, heroes);
}

function startBattle(index, keepHeroes) {
  loadMap(index, keepHeroes);
  decorate();
  log(`<b>${MAPS[index].name}</b> — the tide is coming.`);
  G.screen = 'battle';
  document.getElementById('title').classList.remove('show');
  document.getElementById('help').classList.remove('show');
  document.getElementById('end').classList.remove('show');
  showBanner(MAPS[index].name.toUpperCase(), false, 1400);
  sfx.turn();
  const first = heroesAlive()[0];
  if (first) selectUnit(first, true);
  refreshHUD();
}

async function endPlayerTurn() {
  if (G.phase !== 'player' || G.screen !== 'battle') return;
  G.phase = 'anim';
  G.selected = null; G.mode = 'idle'; G.targeting = null;
  for (const h of heroesAlive()) if (h.slow > 0) h.slow--; // slow spent with the turn it hindered
  refreshHUD();
  showBanner('ENEMY PHASE', true);
  await wait(1050);
  for (const e of enemiesAlive()) {
    await enemyAct(e);
    if (checkEnd()) return;
    await wait(130);
  }
  // new round
  G.round++;
  const every = MAPS[G.mapIndex].tideEvery;
  if ((G.round - 1) % every === 0) {
    G.tideLevel++;
    showBanner('🌊 THE TIDE RISES', true, 1300);
    sfx.splash();
    G.shake = 6;
    await wait(700);
    for (const u of G.units.filter((x) => x.alive && isFlooded(x.x, x.y) && terrainAt(x.x, x.y).t !== '#')) {
      const c = center(u);
      burst(c.x, c.y + 16, '#4ea8de', 24, 160, 4.4);
      floater(c.x, u.py - 20, '🌊 -6', '#7ec8ff', true);
      applyDamage(u, 6, { pierce: true, color: '#4ea8de' });
      u.slow = Math.max(u.slow, 1);
      log(`The tide catches <b>${u.name}</b>!`);
    }
    refreshHUD();
    if (checkEnd()) return;
    await wait(500);
  }
  // round-start effects
  for (const u of G.units.filter((x) => x.alive)) {
    if (u.poison > 0) {
      u.poison--;
      floater(u.px + TILE / 2, u.py - 10, '☠ -3', '#b8f26d');
      applyDamage(u, 3, { pierce: true, color: '#5fb878' });
    }
    if (u.alive && terrainAt(u.x, u.y).heal && !isFlooded(u.x, u.y)) healUnit(u, terrainAt(u.x, u.y).heal);
  }
  for (const e of enemiesAlive()) if (e.slow > 0) e.slow--; // hindered the phase just played
  if (checkEnd()) return;
  for (const h of heroesAlive()) {
    h.moved = false; h.acted = false; h.movedTiles = 0;
    if (h.cd > 0) h.cd--;
  }
  for (const e of enemiesAlive()) { e.moved = false; e.acted = false; e.movedTiles = 0; }
  G.phase = 'player';
  showBanner('YOUR TURN');
  sfx.turn();
  const first = heroesAlive().find((h) => !h.moved || !h.acted);
  if (first) selectUnit(first, true);
  refreshHUD();
}

// ---------- selection & player actions ----------
G.inspected = null;
function selectUnit(u, silent = false) {
  G.selected = u;
  G.inspected = u;
  G.mode = 'idle';
  G.targeting = null;
  G.reachable = (u && u.side === 'hero' && !u.moved && G.phase === 'player')
    ? movementRange(u) : new Map();
  if (u) G.cursor = { x: u.x, y: u.y };
  if (!silent) sfx.select();
  refreshHUD();
}

function nextUnfinishedHero() {
  return heroesAlive().find((h) => !h.moved || !h.acted) || null;
}
function afterHeroAction(hero) {
  refreshHUD();
  if (checkEnd()) return;
  if (hero.moved && hero.acted) {
    const next = nextUnfinishedHero();
    if (next) selectUnit(next, true);
    else { G.selected = null; G.reachable = new Map(); refreshHUD(); }
  } else {
    G.reachable = hero.moved ? new Map() : movementRange(hero);
    refreshHUD();
  }
}

async function clickTile(x, y) {
  if (G.screen !== 'battle' || G.phase !== 'player') return;
  G.cursor = { x, y };
  const clicked = unitAt(x, y);
  const sel = G.selected;

  if (G.mode === 'targeting' && G.targeting) {
    if (G.targeting.tiles.has(key(x, y))) {
      const hero = sel, tile = { x, y };
      G.mode = 'idle'; G.targeting = null;
      G.phase = 'anim';
      await useAbility(hero, tile);
      G.phase = 'player';
      afterHeroAction(hero);
    } else {
      G.mode = 'idle'; G.targeting = null;
      refreshHUD();
    }
    return;
  }

  if (clicked && clicked.side === 'hero') { selectUnit(clicked); return; }

  if (sel && sel.side === 'hero' && !sel.acted && clicked && clicked.side === 'enemy' &&
      attackableFrom(sel, sel.x, sel.y).includes(clicked)) {
    G.phase = 'anim';
    sel.acted = true;
    await resolveAttack(sel, clicked);
    G.phase = 'player';
    afterHeroAction(sel);
    return;
  }
  if (sel && sel.cls === 'mender' && !sel.acted && clicked && clicked.side === 'hero' &&
      healableFrom(sel).includes(clicked)) {
    G.phase = 'anim';
    sel.acted = true;
    sfx.heal();
    healUnit(clicked, sel.atk + 4);
    log(`<b>${sel.name}</b> mends <b>${clicked.name}</b>.`);
    await wait(420);
    G.phase = 'player';
    afterHeroAction(sel);
    return;
  }
  if (sel && sel.side === 'hero' && !sel.moved && G.reachable.has(key(x, y)) &&
      !(x === sel.x && y === sel.y)) {
    const node = G.reachable.get(key(x, y));
    G.phase = 'anim';
    sel.moved = true;
    await animateMove(sel, node.path);
    G.phase = 'player';
    log(`<b>${sel.name}</b> moves to ${terrainAt(x, y).name.toLowerCase()}${floodsNext(x, y) ? ' — ⚠ floods next round!' : ''}.`);
    afterHeroAction(sel);
    return;
  }
  if (clicked) { G.inspected = clicked; refreshHUD(); }
}

function beginTargeting(hero) {
  const ab = CLASSES[hero.cls].ability;
  if (ab.id === 'rain') {
    const tiles = new Set();
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      if (Math.abs(x - hero.x) + Math.abs(y - hero.y) <= 4) tiles.add(key(x, y));
    }
    G.targeting = { ability: ab, tiles, area: (cx, cy) => {
      const out = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push({ x: cx + dx, y: cy + dy });
      return out;
    } };
    G.mode = 'targeting';
  } else if (ab.id === 'rush') {
    const tiles = new Set();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (let d = 1; d <= 3; d++) {
        const tx = hero.x + dx * d, ty = hero.y + dy * d;
        if (!inBounds(tx, ty) || terrainAt(tx, ty).blocks) break;
        const occ = unitAt(tx, ty);
        if (occ) {
          if (occ.side === 'enemy') tiles.add(key(tx, ty));
          break;
        }
      }
    }
    G.targeting = { ability: ab, tiles, area: (cx, cy) => [{ x: cx, y: cy }] };
    G.mode = 'targeting';
  }
  refreshHUD();
}

async function pressAbility() {
  const hero = G.selected;
  if (!hero || !abilityReady(hero) || G.phase !== 'player') return;
  const ab = CLASSES[hero.cls].ability;
  if (ab.id === 'rain' || ab.id === 'rush') { beginTargeting(hero); sfx.select(); return; }
  G.phase = 'anim';
  await useAbility(hero, null);
  G.phase = 'player';
  afterHeroAction(hero);
}

// ---------- HUD ----------
const $ = (id) => document.getElementById(id);
function drawPortrait(u) {
  const pc = $('portrait'), pctx = pc.getContext('2d');
  const g = pctx.createRadialGradient(74, 62, 8, 74, 74, 96);
  if (u && u.side === 'enemy') { g.addColorStop(0, '#4a2c33'); g.addColorStop(1, '#1c1418'); }
  else { g.addColorStop(0, '#24506b'); g.addColorStop(1, '#0d2230'); }
  pctx.fillStyle = g;
  pctx.fillRect(0, 0, 148, 148);
  if (u) {
    pctx.strokeStyle = CLASSES[u.cls].color; pctx.lineWidth = 3;
    pctx.beginPath(); pctx.arc(74, 74, 62, 0, 7); pctx.stroke();
    drawFigure(pctx, u.cls, u.side, 74, 92, 1.62, 1, G.time, u.bobSeed);
  }
}

function refreshHUD() {
  const m = MAPS[G.mapIndex];
  $('mapname').textContent = m.name;
  $('roundnum').textContent = G.round;
  $('objective').innerHTML = m.objective;
  const tidePct = Math.max(0, Math.min(100, ((G.tideLevel + 2) / 5) * 100));
  $('tidefill').style.width = tidePct + '%';
  $('tidenote').textContent = nextTideIn() === 1 ? '⚠ next round' : `in ${nextTideIn()} rounds`;
  $('tidenote').style.color = nextTideIn() === 1 ? '#ff9d7a' : '';

  const u = G.inspected || G.selected;
  drawPortrait(u);
  if (u) {
    const c = CLASSES[u.cls];
    $('unitname').textContent = u.name;
    $('unitclass').textContent = (u.side === 'hero' ? '✦ ' : '☠ ') + c.name;
    $('unitclass').style.color = u.side === 'hero' ? 'var(--teal)' : '#ff9d7a';
    const status = [];
    if (u.shield > 0) status.push(`🛡 shield ${u.shield}`);
    if (u.poison > 0) status.push(`☠ poison ${u.poison}`);
    if (u.slow > 0) status.push('🐌 slowed');
    if (u.side === 'hero' && u.moved && u.acted) status.push('✓ done');
    else if (u.side === 'hero' && u.moved) status.push('moved · can act');
    else if (u.side === 'hero' && u.acted) status.push('acted · can move');
    if (floodsNext(u.x, u.y)) status.push('⚠ tile floods!');
    $('unitstatus').textContent = status.join(' · ') || c.blurb;
    const frac = Math.max(0, u.hp / u.maxHp) * 100;
    $('hpfill').style.width = frac + '%';
    $('hpfill').className = 'hpfill' + (frac <= 30 ? ' low' : '');
    $('hptext').textContent = `${Math.max(0, u.hp)} / ${u.maxHp} HP`;
    $('st-atk').textContent = u.atk;
    $('st-def').textContent = u.def;
    $('st-mov').textContent = u.mov - (u.slow > 0 ? 2 : 0);
    $('st-rng').textContent = u.rMin === u.rMax ? u.rMax : `${u.rMin}–${u.rMax}`;
  }

  // ability buttons for the selected hero
  const wrap = $('abilities');
  wrap.innerHTML = '';
  const sel = G.selected;
  if (sel && sel.side === 'hero' && G.phase === 'player') {
    const ab = CLASSES[sel.cls].ability;
    const btn = document.createElement('button');
    btn.className = 'ability';
    btn.disabled = !abilityReady(sel);
    btn.innerHTML = `<span class="glyph">${ab.glyph}</span>
      <span><span class="aname">${ab.name}</span><br><span class="adesc">${ab.desc}</span></span>
      <span class="cd">${sel.cd > 0 ? `⏳ ${sel.cd}` : sel.acted ? 'acted' : '<kbd>1</kbd>'}</span>`;
    btn.onclick = pressAbility;
    wrap.appendChild(btn);
    const waitBtn = document.createElement('button');
    waitBtn.className = 'ability';
    waitBtn.disabled = sel.moved && sel.acted;
    waitBtn.innerHTML = `<span class="glyph">⏸</span>
      <span><span class="aname">Wait</span><br><span class="adesc">End ${sel.name}'s turn here.</span></span>
      <span class="cd"><kbd>2</kbd></span>`;
    waitBtn.onclick = () => {
      sel.moved = true; sel.acted = true;
      log(`<b>${sel.name}</b> holds position.`);
      afterHeroAction(sel);
    };
    wrap.appendChild(waitBtn);
  } else if (u && u.side === 'enemy') {
    const div = document.createElement('div');
    div.className = 'card';
    div.innerHTML = `<h3>${CLASSES[u.cls].glyph} ${CLASSES[u.cls].name}</h3>
      <div style="font-size:12.5px;line-height:1.5;color:var(--ink-dim)">${CLASSES[u.cls].blurb}</div>`;
    wrap.appendChild(div);
  }

  // forces pips
  const order = $('order');
  order.innerHTML = '';
  for (const unit of G.units) {
    const pip = document.createElement('div');
    pip.className = 'pip ' + unit.side +
      (!unit.alive ? ' dead' : unit.side === 'hero' && unit.moved && unit.acted ? ' done' : '');
    pip.textContent = CLASSES[unit.cls].glyph;
    pip.title = `${unit.name} — ${Math.max(0, unit.hp)}/${unit.maxHp} HP`;
    order.appendChild(pip);
  }

  $('endturn').disabled = G.phase !== 'player' || G.screen !== 'battle';
  const hint = $('hint');
  if (G.mode === 'targeting') hint.textContent = 'Choose a target tile — Esc to cancel.';
  else if (sel && G.phase === 'player') {
    hint.textContent = !sel.moved && !sel.acted ? `${sel.name}: move, then act (or act first).`
      : !sel.acted ? `${sel.name}: attack, use an ability, or Wait.`
      : !sel.moved ? `${sel.name}: reposition, or Wait.`
      : 'All heroes spent — end the turn.';
  } else hint.textContent = 'The tide rises every round — blue-flashing tiles flood next round.';
  updateForecast();
}

function updateForecast() {
  const box = $('forecast');
  const sel = G.selected;
  const hov = G.hover ? unitAt(G.hover.x, G.hover.y) : null;
  if (!sel || sel.side !== 'hero' || sel.acted || G.phase !== 'player' || !hov || G.mode === 'targeting') {
    box.className = 'card';
    return;
  }
  if (hov.side === 'enemy' && attackableFrom(sel, sel.x, sel.y).includes(hov)) {
    const f = forecast(sel, hov);
    $('forecast-title').textContent = `⚔ ${sel.name} → ${hov.name}`;
    $('forecast-body').innerHTML =
      `<div class="frow"><span>Damage</span><b class="${f.lethal ? 'good' : ''}">${f.dmg}${f.lethal ? ' ☠ LETHAL' : ''}</b></div>` +
      `<div class="frow"><span>Hit chance</span><b>${f.hit}%</b></div>` +
      `<div class="frow"><span>Critical</span><b>${f.crit}% (×1.5)</b></div>` +
      (f.counter
        ? `<div class="frow"><span>Counter</span><b class="bad">${f.counter.dmg} dmg · ${f.counter.hit}%</b></div>`
        : `<div class="frow"><span>Counter</span><b class="good">none</b></div>`);
    box.className = 'card show';
  } else if (sel.cls === 'mender' && hov.side === 'hero' && healableFrom(sel).includes(hov)) {
    $('forecast-title').textContent = `✨ ${sel.name} → ${hov.name}`;
    $('forecast-body').innerHTML =
      `<div class="frow"><span>Heal</span><b class="good">+${Math.min(sel.atk + 4, hov.maxHp - hov.hp)} HP</b></div>`;
    box.className = 'card show';
  } else {
    box.className = 'card';
  }
}

// ---------- input ----------
function tileFromEvent(ev) {
  const r = canvas.getBoundingClientRect();
  const x = Math.floor((ev.clientX - r.left) / r.width * COLS);
  const y = Math.floor((ev.clientY - r.top) / r.height * ROWS);
  return inBounds(x, y) ? { x, y } : null;
}
canvas.addEventListener('mousemove', (ev) => {
  const t = tileFromEvent(ev);
  if (t && (!G.hover || t.x !== G.hover.x || t.y !== G.hover.y)) {
    G.hover = t;
    G.cursor = t;
    updateForecast();
  }
});
canvas.addEventListener('mouseleave', () => { G.hover = null; updateForecast(); });
canvas.addEventListener('click', (ev) => {
  const t = tileFromEvent(ev);
  if (t) clickTile(t.x, t.y);
});
canvas.addEventListener('contextmenu', (ev) => {
  ev.preventDefault();
  if (G.mode === 'targeting') { G.mode = 'idle'; G.targeting = null; refreshHUD(); }
});
document.addEventListener('keydown', (ev) => {
  if (G.screen !== 'battle') return;
  const k = ev.key.toLowerCase();
  if (k === 'tab') {
    ev.preventDefault();
    const ready = heroesAlive().filter((h) => !h.moved || !h.acted);
    if (ready.length) {
      const i = ready.indexOf(G.selected);
      selectUnit(ready[(i + 1) % ready.length]);
    }
  } else if (k === ' ' || k === 'e') {
    ev.preventDefault();
    endPlayerTurn();
  } else if (k === 'escape') {
    if (G.mode === 'targeting') { G.mode = 'idle'; G.targeting = null; refreshHUD(); }
    else { G.selected = null; G.reachable = new Map(); refreshHUD(); }
  } else if (k === '1') pressAbility();
  else if (k === '2') {
    const sel = G.selected;
    if (sel && G.phase === 'player' && !(sel.moved && sel.acted)) {
      sel.moved = true; sel.acted = true;
      afterHeroAction(sel);
    }
  } else if (k === 'enter') clickTile(G.cursor.x, G.cursor.y);
  else {
    const dirs = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1],
                   arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] };
    if (dirs[k]) {
      ev.preventDefault();
      G.cursor = {
        x: Math.max(0, Math.min(COLS - 1, G.cursor.x + dirs[k][0])),
        y: Math.max(0, Math.min(ROWS - 1, G.cursor.y + dirs[k][1])),
      };
      G.hover = { ...G.cursor };
      updateForecast();
    }
  }
});

// ---------- buttons & screens ----------
$('startbtn').onclick = () => {
  G.boonsTaken = [];
  G.stats = { kills: 0, heroesLost: 0, roundsTotal: 0 };
  startBattle(0, null);
};
$('howbtn').onclick = () => { $('title').classList.remove('show'); $('help').classList.add('show'); };
$('helpbtn').onclick = () => { $('help').classList.add('show'); };
$('helpclose').onclick = () => {
  $('help').classList.remove('show');
  if (G.screen === 'title') $('title').classList.add('show');
};
$('endturn').onclick = endPlayerTurn;
$('soundbtn').onclick = () => {
  soundOn = !soundOn;
  $('soundbtn').textContent = soundOn ? '🔊' : '🔇';
  if (soundOn) sfx.select();
};
$('restartbtn').onclick = () => {
  if (G.screen !== 'battle' || G.phase === 'anim') return;
  const heroes = heroesAlive().map((h) => ({ ...h, hp: h.maxHp }));
  log('The battle is refought.');
  startBattle(G.mapIndex, heroes.length ? heroes : null);
};
$('againbtn').onclick = () => {
  $('end').classList.remove('show');
  if (heroesAlive().length === 0) {
    // defeat: retry the same battle, boons kept, heroes restored
    const heroes = G.units.filter((u) => u.side === 'hero').map((h) => ({ ...h, hp: h.maxHp }));
    startBattle(G.mapIndex, heroes);
  } else {
    G.boonsTaken = [];
    G.stats = { kills: 0, heroesLost: 0, roundsTotal: 0 };
    startBattle(0, null);
  }
};

// ---------- screenshot staging (?shot=title|battle|ability|victory) ----------
function stage(unit, x, y, hp) {
  unit.x = x; unit.y = y; unit.px = x * TILE; unit.py = y * TILE;
  if (hp !== undefined) unit.hp = hp;
}
function setupShot(name) {
  const byCls = (cls, side) => G.units.find((u) => u.cls === cls && u.side === side);
  const foes = () => G.units.filter((u) => u.side === 'enemy');
  if (name === 'battle') {
    startBattle(0, null);
    G.round = 3; G.tideLevel = 0;
    stage(byCls('warden', 'hero'), 4, 4, 26); byCls('warden', 'hero').shield = 8;
    stage(byCls('lancer', 'hero'), 4, 6);
    stage(byCls('archer', 'hero'), 5, 2);
    stage(byCls('tidecaller', 'hero'), 5, 4);
    stage(byCls('mender', 'hero'), 3, 5, 17);
    const [h1, h2, h3, s1, s2] = [foes()[0], foes()[1], foes()[2], foes()[3], foes()[4]];
    stage(h1, 7, 3, 9); stage(h2, 8, 5); stage(h3, 7, 6, 12);
    stage(s1, 9, 6); stage(s2, 9, 2);
    log('<b>Sella</b> charges <b>Husk</b> for 11.');
    log('<b>Bram</b> raises Bulwark. 🛡');
    log('The shallows are already drowned. 🌊');
    selectUnit(byCls('archer', 'hero'), true);
    G.hover = { x: 7, y: 3 }; G.cursor = { x: 7, y: 3 };
    floater(7 * TILE + 39, 3 * TILE - 6, '-11', '#ff8a66', true);
    floaters[floaters.length - 1].life = 999;
    refreshHUD();
  } else if (name === 'ability') {
    startBattle(1, null);
    G.round = 4; G.tideLevel = 0;
    stage(byCls('warden', 'hero'), 4, 5, 28);
    stage(byCls('lancer', 'hero'), 3, 6);
    stage(byCls('archer', 'hero'), 5, 6);
    stage(byCls('tidecaller', 'hero'), 6, 6);
    stage(byCls('mender', 'hero'), 7, 6);
    const f = foes();
    stage(f[0], 6, 3, 14);            // husk
    stage(f[1], 8, 3);                // husk
    stage(f[2], 6, 2);                // spitter
    stage(f[3], 5, 1);                // spitter
    stage(f[4], 2, 4);                // wraith
    stage(f[5], 9, 4);                // wraith
    stage(f[6], 5, 3, 33);            // brute
    log('<b>Maris</b> shoves <b>Wraith</b> toward the deep. 🌊');
    selectUnit(byCls('archer', 'hero'), true);
    beginTargeting(byCls('archer', 'hero'));
    G.hover = { x: 6, y: 3 }; G.cursor = { x: 6, y: 3 };
    refreshHUD();
  } else if (name === 'victory') {
    startBattle(2, null);
    G.round = 7; G.tideLevel = 0;
    stage(byCls('warden', 'hero'), 5, 5, 19);
    stage(byCls('lancer', 'hero'), 4, 6, 22);
    stage(byCls('archer', 'hero'), 4, 7);
    stage(byCls('tidecaller', 'hero'), 6, 5, 15);
    stage(byCls('mender', 'hero'), 7, 6);
    const tyrant = byCls('tyrant', 'enemy');
    tyrant.alive = false; tyrant.hp = 0;
    for (const e of foes()) if (e !== tyrant) { e.alive = false; e.hp = 0; }
    G.stats = { kills: 20, heroesLost: 0, roundsTotal: 19 };
    G.screen = 'end';
    $('endtitle').textContent = 'THE ISLES ENDURE';
    $('endstars').innerHTML = starHtml(3);
    $('endtext').innerHTML =
      'The Tide Tyrant breaks against the rocks and the sea, grudgingly, gives the isles back. ' +
      'Campaign complete in <b>19 rounds</b> — 20 Hollow broken, 0 heroes lost to the deep.';
    $('againbtn').textContent = '↻ PLAY AGAIN';
    $('end').classList.add('show');
    refreshHUD();
  }
  // 'title' is the default boot state
}

// ---------- main loop ----------
let lastNow = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - lastNow) / 1000);
  lastNow = now;
  G.time += dt;
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += p.grav * dt;
  }
  for (let i = floaters.length - 1; i >= 0; i--) {
    const f = floaters[i];
    if (f.life < 100) f.life -= dt;
    f.y -= dt * 34;
    if (f.life <= 0) floaters.splice(i, 1);
  }
  for (const u of G.units) {
    if (u.flash > 0) u.flash -= dt;
    const tx = u.x * TILE, ty = u.y * TILE;
    u.px += (tx - u.px) * Math.min(1, dt * 7);
    u.py += (ty - u.py) * Math.min(1, dt * 7);
  }
  if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 26);
  drawBoard(G.time);
  requestAnimationFrame(loop);
}

// fit the 1280×800 frame into any desktop window
function fit() {
  const s = Math.min(window.innerWidth / 1280, window.innerHeight / 800, 1.25);
  document.getElementById('frame').style.transform = `scale(${s})`;
}
window.addEventListener('resize', fit);

// ---------- boot ----------
loadMap(0, null);
decorate();
refreshHUD();
fit();
const shot = params.get('shot');
if (shot && shot !== 'title') setupShot(shot);
requestAnimationFrame(loop);
