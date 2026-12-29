server.js
'use strict';

const express = require('express');
const http = require('node:http');
const { randomInt, randomUUID, randomBytes, timingSafeEqual } = require('node:crypto');
const { Server } = require('socket.io');
const { RULES: R, DEFAULT_LOADOUT } = require('./shared/protocol');

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  maxHttpBufferSize: 16 * 1024,
  perMessageDeflate: false,
  // When configured, reject browser handshakes from other origins.
  allowRequest: (req, cb) => cb(null, !process.env.APP_ORIGIN ||
    !req.headers.origin || req.headers.origin === process.env.APP_ORIGIN)
});

app.disable('x-powered-by');
app.get('/health', (_, res) => res.json({ ok: true }));
app.get('/rules', (_, res) => res.json(R));

const rooms = new Map();
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const kinds = Object.keys(R.COST);
const cell = (x, y) => ({ x, y });
const pos = p => cell(p.x, p.y);
const key = p => `${p.x},${p.y}`;
const same = (a, b) => a.x === b.x && a.y === b.y;
const emptyPlan = () => ({ orders: [], scan: null });
const check = (test, msg) => { if (!test) throw new Error(msg); };
const members = r => [...r.players.values()];
const real = u => u.kind === 'tank' || u.kind === 'artillery';
const cost = l => kinds.reduce((s, k) => s + l[k] * R.COST[k], 0);

function makeCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function nameOf(raw) {
  check(typeof raw === 'string', 'Name required');
  const name = raw.trim();
  check(name.length >= 1 && name.length <= 24 && !/[\u0000-\u001f\u007f]/.test(name),
    'Name must be 1–24 printable characters');
  return name;
}

function newPlayer(name) {
  return {
    id: randomUUID(), name, token: randomBytes(32).toString('hex'),
    socket: null, idle: false, grace: null, resumeUntil: 0,
    loadout: { ...DEFAULT_LOADOUT }, credits: R.BUDGET, score: 0,
    scans: R.SCANS, scanCenter: null, hq: null, revealed: false,
    plan: emptyPlan(), events: []
  };
}

function layout(n) {
  if (n === 3) return {
    grid: 'hex', radius: 5,
    spawns: [cell(5, 0), cell(-5, 5), cell(0, -5)],
    zones: [cell(2, 0), cell(-2, 2), cell(0, -2), cell(0, 0)]
      .map(p => ({ ...p, value: 1 }))
  };
  return {
    grid: 'square', radius: 5,
    spawns: n === 2 ? [cell(-5, 0), cell(5, 0)] :
      [cell(-5, -5), cell(5, -5), cell(5, 5), cell(-5, 5)],
    zones: n === 2 ?
      [cell(0, -3), cell(0, 0), cell(0, 3)].map(p => ({ ...p, value: 1 })) :
      [
        ...[cell(-3, 0), cell(0, -3), cell(3, 0), cell(0, 3)]
          .map(p => ({ ...p, value: 1 })),
        { x: 0, y: 0, value: 3 }
      ]
  };
}

function distance(m, a, b) {
  const dx = a.x - b.x, dy = a.y - b.y;
  return Math.max(Math.abs(dx), Math.abs(dy),
    m.grid === 'hex' ? Math.abs(dx + dy) : 0);
}

function onBoard(m, p) {
  return p && Number.isInteger(p.x) && Number.isInteger(p.y) &&
    distance(m, p, cell(0, 0)) <= m.radius;
}

function homeCells(m, spawn) {
  const out = [];
  for (let x = -m.radius; x <= m.radius; x++)
    for (let y = -m.radius; y <= m.radius; y++)
      if (onBoard(m, cell(x, y)) && distance(m, spawn, cell(x, y)) <= 2)
        out.push(cell(x, y));
  return out;
}

function addUnit(r, owner, kind, location) {
  const u = {
    id: randomUUID(), owner, kind, hp: kind === 'tank' ? 2 : 1,
    ...pos(location)
  };
  r.units.set(u.id, u);
}

function coverage(r, p) {
  const sensors = [...r.units.values()].filter(u => u.owner === p.id);
  return at => sensors.some(u => distance(r.map, u, at) <= R.RADAR) ||
    Boolean(p.scanCenter && distance(r.map, p.scanCenter, at) <= R.SCAN_RADIUS);
}

function snapshot(r, p) {
  const base = {
    code: r.code, phase: r.phase, hostId: r.hostId, selfId: p.id,
    players: members(r).map(q => ({
      id: q.id, name: q.name, connected: Boolean(q.socket),
      idle: q.idle, score: q.score
    }))
  };
  if (r.phase === 'lobby') return {
    ...base, loadout: { ...p.loadout },
    canStart: p.id === r.hostId && r.players.size >= R.MIN_PLAYERS
  };

  const visible = coverage(r, p);
  const ownUnits = [], contacts = [];
  for (const u of r.units.values()) {
    if (u.owner === p.id) {
      ownUnits.push({ id: u.id, ...pos(u), kind: u.kind, hp: u.hp });
    } else if (visible(u)) {
      contacts.push({ id: u.id, owner: u.owner, ...pos(u) });
    }
  }
  // Do not leak the insertion order of the privately purchased unit classes.
  contacts.sort((a, b) => a.id.localeCompare(b.id));
  return {
    ...base, turn: r.turn, deadline: r.deadline,
    map: { grid: r.map.grid, radius: r.map.radius, zones: r.map.zones },
    own: {
      credits: p.credits, scans: p.scans, hq: p.hq, units: ownUnits,
      plan: p.plan, scanCenter: p.scanCenter
    },
    contacts, revealedHQs: members(r).filter(q => q.revealed)
      .map(q => ({ owner: q.id, ...q.hq })),
    events: p.events, winners: r.winners
  };
}

function publish(r) {
  for (const p of r.players.values())
    if (p.socket) p.socket.emit('state', snapshot(r, p));
}

function armTurn(r) {
  r.phase = 'planning';
  r.deadline = Date.now() + R.PLAN_MS;
  r.timer = setTimeout(() => resolveTurn(r), R.PLAN_MS);
}

function start(r) {
  r.map = layout(r.players.size);
  members(r).forEach((p, i) => {
    const cells = homeCells(r.map, r.map.spawns[i]);
    const choose = () => cells[randomInt(cells.length)];
    p.hq = pos(choose());
    p.credits -= cost(p.loadout);
    for (const k of kinds)
      for (let j = 0; j < p.loadout[k]; j++) addUnit(r, p.id, k, choose());
  });
  r.turn = 1;
  armTurn(r);
  publish(r);
}

function validatePlan(r, p, data) {
  check(r.phase === 'planning' && Date.now() < r.deadline &&
    data.turn === r.turn, 'Planning window closed or stale turn');
  check(Array.isArray(data.orders) && data.orders.length <= 34, 'Invalid order list');

  const orders = [], seen = new Set();
  let spending = 0;
  for (const a of data.orders) {
    check(a && typeof a === 'object', 'Invalid order');
    const u = r.units.get(a.unitId);
    check(u && u.owner === p.id && !seen.has(u.id), 'Invalid or duplicate unit');
    check(onBoard(r.map, a), 'Target outside map');
    seen.add(u.id);
    const d = distance(r.map, u, a);
    const order = { unitId: u.id, action: a.action, ...pos(a) };
    if (a.action === 'move') {
      check(d === 1, 'Move must be one cell');
    } else if (a.action === 'fire') {
      check(real(u) && d <= (u.kind === 'tank' ? R.TANK_RANGE : R.ARTILLERY_RANGE),
        'Unit cannot fire at that cell');
    } else if (a.action === 'deploy') {
      check(real(u) && d === 1 && ['fake', 'trap'].includes(a.kind),
        'Invalid deployment');
      order.kind = a.kind;
      spending += R.COST[a.kind];
    } else throw new Error('Unknown action');
    orders.push(order);
  }
  check(spending <= p.credits, 'Insufficient credits');
  let scan = null;
  if (data.scan != null) {
    check(p.scans > 0 && onBoard(r.map, data.scan), 'Invalid scan');
    scan = pos(data.scan);
  }
  return { orders, scan };
}

function resolveTurn(r) {
  if (rooms.get(r.code) !== r || r.phase !== 'planning') return;
  r.phase = 'resolution';
  const players = members(r);
  const shots = [], damage = new Map(), blasts = new Map(), hits = new Map();
  const exposed = new Set();

  // Orders were validated against an immutable planning board.
  // No competing move or deployment can displace another unit.
  for (const p of players) {
    p.events = [];
    p.scanCenter = p.plan.scan;
    if (p.scanCenter) p.scans--;
    for (const a of p.plan.orders) {
      const u = r.units.get(a.unitId);
      if (a.action === 'move') Object.assign(u, pos(a));
      if (a.action === 'deploy') {
        p.credits -= R.COST[a.kind];
        addUnit(r, p.id, a.kind, a);
      }
      if (a.action === 'fire') shots.push({ owner: p.id, ...pos(a) });
    }
    p.plan = emptyPlan();
  }

  // Freeze observers before casualties: a destroyed sensor can report its last hit.
  const observers = new Map(players.map(p => [p.id, coverage(r, p)]));
  for (const shot of shots) {
    blasts.set(key(shot), pos(shot));
    for (const u of r.units.values()) {
      if (u.owner === shot.owner || !same(u, shot)) continue;
      damage.set(u.id, (damage.get(u.id) || 0) + 1);
      hits.set(key(shot), pos(shot));
      if (u.kind === 'trap') exposed.add(shot.owner);
    }
  }
  for (const [id, amount] of damage) {
    const u = r.units.get(id);
    u.hp -= amount;
    if (u.hp <= 0) r.units.delete(id);
  }

  for (const p of players) {
    const visible = observers.get(p.id);
    for (const [type, cells] of [['explosion', blasts], ['hit', hits]]) {
      for (const at of cells.values())
        if (visible(at)) p.events.push({ type, ...at });
    }
  }
  for (const owner of exposed) {
    const q = r.players.get(owner);
    q.revealed = true;
    for (const p of players) p.events.push({ type: 'hqReveal', owner, ...q.hq });
  }

  for (const z of r.map.zones) {
    const owners = new Set([...r.units.values()]
      .filter(u => u.kind === 'tank' && same(u, z)).map(u => u.owner));
    if (owners.size === 1) r.players.get([...owners][0]).score += z.value;
  }

  if (r.turn === R.TURNS) {
    r.phase = 'finished';
    r.deadline = null;
    const best = Math.max(...players.map(p => p.score));
    r.winners = players.filter(p => p.score === best).map(p => p.id);
    r.timer = setTimeout(() => destroyRoom(r), 60_000);
  } else {
    r.turn++;
    armTurn(r);
  }
  publish(r);
}

function destroyRoom(r) {
  rooms.delete(r.code);
  clearTimeout(r.timer);
  for (const p of r.players.values()) {
    clearTimeout(p.grace);
    if (p.socket) {
      p.socket.data.seat = null;
      p.socket.emit('room:closed', { code: r.code });
    }
  }
}

function attach(s, r, p) {
  clearTimeout(p.grace);
  p.resumeUntil = 0;
  p.socket = s;
  s.data.seat = { code: r.code, id: p.id };
  publish(r);
  return { code: r.code, playerId: p.id, token: p.token };
}

io.on('connection', s => {
  function seat() {
    const a = s.data.seat;
    const r = a && rooms.get(a.code);
    const p = r && r.players.get(a.id);
    check(p && p.socket === s, 'Not seated');
    return [r, p];
  }
  function lookup(code) {
    const r = typeof code === 'string' && rooms.get(code.trim().toUpperCase());
    check(r, 'Room not found');
    return r;
  }
  let windowStart = Date.now(), requests = 0;
  function handle(event, fn) {
    s.on(event, (body, ack) => {
      const reply = typeof ack === 'function' ? ack :
        result => s.emit('command:result', { event, ...result });
      try {
        if (Date.now() - windowStart >= 1000) {
          windowStart = Date.now();
          requests = 0;
        }
        check(++requests <= 30, 'Too many requests');
        check(body && typeof body === 'object' && !Array.isArray(body),
          'Expected an object');
        reply({ ok: true, ...fn(body) });
      } catch (err) {
        reply({ ok: false, error: err.message });
      }
    });
  }

  handle('room:create', b => {
    check(!s.data.seat, 'Already seated');
    check(rooms.size < 4096, 'Server is full');
    const p = newPlayer(nameOf(b.name));
    const r = {
      code: makeCode(), hostId: p.id, phase: 'lobby',
      players: new Map([[p.id, p]]), units: new Map(),
      turn: 0, deadline: null, timer: null, winners: []
    };
    rooms.set(r.code, r);
    return attach(s, r, p);
  });

  handle('room:join', b => {
    check(!s.data.seat, 'Already seated');
    const r = lookup(b.code);
    check(r.players.size < R.MAX_PLAYERS, 'Room is full');
    check(r.phase === 'lobby', 'Match already started');
    const p = newPlayer(nameOf(b.name));
    r.players.set(p.id, p);
    return attach(s, r, p);
  });

  handle('room:resume', b => {
    check(!s.data.seat, 'Already seated');
    const r = lookup(b.code), p = r.players.get(b.playerId);
    check(p && !p.socket && !p.idle && Date.now() < p.resumeUntil &&
      typeof b.token === 'string' && /^[a-f0-9]{64}$/.test(b.token) &&
      timingSafeEqual(Buffer.from(b.token, 'hex'), Buffer.from(p.token, 'hex')),
      'Seat unavailable or invalid credentials');
    return attach(s, r, p);
  });

  handle('lobby:loadout', b => {
    const [r, p] = seat();
    check(r.phase === 'lobby', 'Lobby closed');
    const l = {};
    for (const k of kinds) {
      check(Number.isInteger(b[k]) && b[k] >= 0 && b[k] <= 33, 'Invalid unit count');
      l[k] = b[k];
    }
    check(l.tank >= 1 && cost(l) <= R.BUDGET,
      'Loadout needs at least one tank and must fit 100 credits');
    p.loadout = l;
    s.emit('state', snapshot(r, p));
  });

  handle('lobby:start', () => {
    const [r, p] = seat();
    check(r.phase === 'lobby' && r.hostId === p.id, 'Only the lobby host can start');
    check(r.players.size >= R.MIN_PLAYERS, 'At least 2 players required');
    start(r);
  });

  handle('turn:plan', b => {
    const [r, p] = seat();
    p.plan = validatePlan(r, p, b);
    // No public readiness indicator or plan broadcast.
  });

  s.on('disconnect', () => {
    if (!s.data.seat) return;
    const [r, p] = seat();
    p.socket = null;
    if (r.phase === 'lobby') {
      r.players.delete(p.id);
      if (!r.players.size) return destroyRoom(r);
      if (r.hostId === p.id) r.hostId = r.players.keys().next().value;
    } else {
      // Fail closed: no unattended orders execute during reconnect grace.
      p.plan = emptyPlan();
      p.resumeUntil = Date.now() + R.RECONNECT_MS;
      p.grace = setTimeout(() => {
        if (p.socket || rooms.get(r.code) !== r) return;
        p.idle = true;
        p.token = null;
        if (members(r).every(q => q.idle)) return destroyRoom(r);
        publish(r);
      }, R.RECONNECT_MS);
    }
    publish(r);
  });
});

const port = Number(process.env.PORT || 3000);
httpServer.listen(port, () => console.log(`Decoy Front listening on port ${port}`));
