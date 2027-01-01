import * as Protocol from "/shared/protocol.js";

const EVENTS = Protocol.EVENTS || Protocol.default?.EVENTS || {};

const EVT = {
  ROOM_CREATE: EVENTS.ROOM_CREATE || "room:create",
  ROOM_JOIN: EVENTS.ROOM_JOIN || "room:join",
  ROOM_LEAVE: EVENTS.ROOM_LEAVE || "room:leave",
  ROOM_STATE: EVENTS.ROOM_STATE || "room:state",
  ROOM_ERROR: EVENTS.ROOM_ERROR || "room:error",
  GAME_START: EVENTS.GAME_START || "game:start",
  GAME_STATE: EVENTS.GAME_STATE || "game:state",
  GAME_ACTION: EVENTS.GAME_ACTION || "game:action",
  GAME_END_TURN: EVENTS.GAME_END_TURN || "game:end_turn",
  GAME_OVER: EVENTS.GAME_OVER || "game:over",
  INTEL_LOG: EVENTS.INTEL_LOG || "intel:log",
};

// 4 fixed team colors: Blue, Red, Yellow, Green
const TEAM_PALETTE = [
  { name: "BLUE", hex: "#2563eb", fill: "rgba(37, 99, 235, 0.28)" },
  { name: "RED", hex: "#dc2626", fill: "rgba(220, 38, 38, 0.28)" },
  { name: "YELLOW", hex: "#eab308", fill: "rgba(234, 179, 8, 0.28)" },
  { name: "GREEN", hex: "#16a34a", fill: "rgba(22, 163, 74, 0.28)" },
];
const NEUTRAL_ZONE = { name: "NEUTRAL", hex: "#6b7280", fill: "rgba(107, 114, 128, 0.16)" };

const socket = io({
  transports: ["websocket", "polling"],
  reconnectionAttempts: 8,
});

const state = {
  myId: null,
  roomCode: null,
  isHost: false,
  phase: "lobby",
  turn: 0,
  deadline: null,
  players: [],
  teamByPlayerId: new Map(),
  command: "move",
  target: null,
  sweepAngle: 0,
  world: {
    grid: "square",
    radius: 5,
    gridSize: 11,
    zones: [],
    phase: "RECON",
    credits: 100,
    hp: 100,
    timer: null,
    units: [],
    blips: [],
    pings: [],
    strikes: [],
    winners: [],
  },
};

const el = {
  connDot: document.getElementById("connDot"),
  connText: document.getElementById("connText"),
  roomBadge: document.getElementById("roomBadge"),
  roomCodeDisplay: document.getElementById("roomCodeDisplay"),
  copyCodeBtn: document.getElementById("copyCodeBtn"),
  lobbyView: document.getElementById("lobbyView"),
  gameView: document.getElementById("gameView"),
  nameInput: document.getElementById("nameInput"),
  createRoomBtn: document.getElementById("createRoomBtn"),
  joinCodeInput: document.getElementById("joinCodeInput"),
  joinRoomBtn: document.getElementById("joinRoomBtn"),
  lobbyError: document.getElementById("lobbyError"),
  roomRosterCard: document.getElementById("roomRosterCard"),
  playerCountText: document.getElementById("playerCountText"),
  playerList: document.getElementById("playerList"),
  leaveRoomBtn: document.getElementById("leaveRoomBtn"),
  startGameBtn: document.getElementById("startGameBtn"),
  phaseText: document.getElementById("phaseText"),
  creditsText: document.getElementById("creditsText"),
  hpText: document.getElementById("hpText"),
  timerText: document.getElementById("timerText"),
  radarCanvas: document.getElementById("radarCanvas"),
  modeHint: document.getElementById("modeHint"),
  endTurnBtn: document.getElementById("endTurnBtn"),
  exitMatchBtn: document.getElementById("exitMatchBtn"),
  intelList: document.getElementById("intelList"),
  endModal: document.getElementById("endModal"),
  endTitle: document.getElementById("endTitle"),
  endSummary: document.getElementById("endSummary"),
  backToLobbyBtn: document.getElementById("backToLobbyBtn"),
};

const ctx = el.radarCanvas.getContext("2d");

const savedName = localStorage.getItem("df_callsign");
if (savedName) el.nameInput.value = savedName;

function rebuildTeamMap(players) {
  state.teamByPlayerId.clear();
  players.forEach((p, idx) => {
    if (p?.id) state.teamByPlayerId.set(p.id, TEAM_PALETTE[idx % TEAM_PALETTE.length]);
  });
}

function getTeam(ownerId) {
  if (!ownerId) return NEUTRAL_ZONE;
  return state.teamByPlayerId.get(ownerId) || NEUTRAL_ZONE;
}

function setView(viewName) {
  el.lobbyView.classList.toggle("active", viewName === "lobby");
  el.gameView.classList.toggle("active", viewName === "game");
  if (viewName === "game") resizeCanvas();
}

function showError(msg) {
  if (!msg) {
    el.lobbyError.hidden = true;
    el.lobbyError.textContent = "";
    return;
  }
  el.lobbyError.hidden = false;
  el.lobbyError.textContent = msg;
}

function pushIntel(text) {
  if (!text) return;
  const li = document.createElement("li");
  const stamp = new Date().toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  li.textContent = `[${stamp}] ${text}`;
  el.intelList.prepend(li);
  while (el.intelList.children.length > 30) {
    el.intelList.lastElementChild.remove();
  }
}

function getCallsign() {
  const name = (el.nameInput.value || "").trim().slice(0, 16) || `Unit-${Math.floor(100 + Math.random() * 900)}`;
  localStorage.setItem("df_callsign", name);
  return name;
}

function normalizeCode(raw) {
  return (raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderRoster() {
  const count = state.players.length;
  el.playerCountText.textContent = `${count} / 4`;
  el.playerList.innerHTML = "";

  for (const p of state.players) {
    const team = getTeam(p.id);
    const li = document.createElement("li");
    li.className = "roster-item";
    const tags = [
      team.name,
      p.isHost || p.id === state.hostId ? "HOST" : null,
      p.id === state.myId ? "YOU" : null,
      typeof p.score === "number" ? `PTS:${p.score}` : null,
    ].filter(Boolean).join(" · ");

    li.innerHTML = `
      <span style="display:inline-flex;align-items:center;gap:8px;">
        <span style="width:10px;height:10px;border-radius:999px;background:${team.hex};display:inline-block;"></span>
        ${escapeHtml(p.name || p.id)}
      </span>
      <span class="chip" style="border-color:${team.hex};color:${team.hex};">${tags || "READY"}</span>
    `;
    el.playerList.appendChild(li);
  }

  state.isHost = Boolean(state.hostId && state.hostId === state.myId);
  el.startGameBtn.disabled = !(state.isHost && count >= 2 && count <= 4);
}

function applyRoomState(payload) {
  if (!payload) return;
  state.roomCode = payload.code || payload.roomCode || state.roomCode;
  state.hostId = payload.hostId ?? state.hostId;
  state.players = Array.isArray(payload.players) ? payload.players : [];
  rebuildTeamMap(state.players);

  if (state.roomCode) {
    el.roomBadge.hidden = false;
    el.roomCodeDisplay.textContent = state.roomCode;
    el.roomRosterCard.hidden = false;
    showError("");
    renderRoster();
  } else {
    el.roomBadge.hidden = true;
    el.roomRosterCard.hidden = true;
  }
}

function applyServerSnapshot(payload) {
  if (!payload) return;
  state.myId = payload.selfId || state.myId;
  state.roomCode = payload.code || state.roomCode;
  state.hostId = payload.hostId ?? state.hostId;
  state.phase = payload.phase || state.phase;
  state.turn = payload.turn ?? state.turn;
  state.deadline = payload.deadline ?? null;

  if (Array.isArray(payload.players)) {
    state.players = payload.players;
    rebuildTeamMap(state.players);
    renderRoster();
  }

  if (state.roomCode) {
    el.roomBadge.hidden = false;
    el.roomCodeDisplay.textContent = state.roomCode;
  }

  if (payload.phase === "lobby") {
    setView("lobby");
    return;
  }

  const w = state.world;
  if (payload.map) {
    w.grid = payload.map.grid || "square";
    w.radius = Number.isFinite(payload.map.radius) ? payload.map.radius : 5;
    w.gridSize = w.radius * 2 + 1;
    w.zones = Array.isArray(payload.map.zones) ? payload.map.zones : [];
  }

  const ownUnits = Array.isArray(payload.own?.units)
    ? payload.own.units.map((u) => ({ ...u, ownerId: state.myId }))
    : [];
  const contactUnits = Array.isArray(payload.contacts)
    ? payload.contacts.map((c) => ({ ...c, ownerId: c.owner, kind: "contact" }))
    : [];
  w.units = [...ownUnits, ...contactUnits];

  w.phase = payload.turn ? `T${payload.turn} · ${String(payload.phase).toUpperCase()}` : String(payload.phase || "PLAY").toUpperCase();
  if (typeof payload.own?.credits === "number") w.credits = payload.own.credits;

  const me = state.players.find((p) => p.id === state.myId);
  if (me && typeof me.score === "number") w.hp = me.score;

  w.timer = payload.deadline ? Math.max(0, (payload.deadline - Date.now()) / 1000) : null;
  w.winners = Array.isArray(payload.winners) ? payload.winners : [];

  if (Array.isArray(payload.events)) {
    w.strikes = payload.events.filter((ev) => ev.type === "explosion" || ev.type === "hit");
  }

  el.phaseText.textContent = w.phase;
  el.creditsText.textContent = String(w.credits);
  el.hpText.textContent = String(w.hp);
  el.timerText.textContent = w.timer == null ? "--" : `${Math.ceil(w.timer)}s`;

  setView("game");

  if (payload.phase === "finished") {
    const names = w.winners.map((id) => {
      const p = state.players.find((pl) => pl.id === id);
      const t = getTeam(id);
      return `${p?.name || id} (${t.name})`;
    });
    el.endTitle.textContent = w.winners.includes(state.myId) ? "VICTORY" : "MATCH OVER";
    el.endSummary.textContent = names.length ? `Winners: ${names.join(", ")}` : "Match finished.";
    el.endModal.hidden = false;
  }
}

function applyGameState(payload) {
  if (!payload) return;
  if (payload.map && payload.own) {
    applyServerSnapshot(payload);
    return;
  }
  const w = state.world;
  w.gridSize = payload.gridSize || w.gridSize;
  w.phase = payload.phase || w.phase;
  w.timer = payload.timer ?? w.timer;
  w.units = Array.isArray(payload.units) ? payload.units : w.units;
  w.blips = Array.isArray(payload.blips) ? payload.blips : w.blips;
  w.pings = Array.isArray(payload.pings) ? payload.pings : [];
  w.strikes = Array.isArray(payload.strikes) ? payload.strikes : [];

  const me = payload.players?.find((p) => p.id === state.myId) || payload.me;
  if (me) {
    w.credits = me.credits ?? w.credits;
    w.hp = me.hp ?? w.hp;
  } else if (typeof payload.credits === "number") {
    w.credits = payload.credits;
  }

  el.phaseText.textContent = String(w.phase).toUpperCase();
  el.creditsText.textContent = String(w.credits);
  el.hpText.textContent = String(w.hp);
  el.timerText.textContent = w.timer == null ? "--" : `${Math.max(0, Math.ceil(w.timer))}s`;
}

// Socket lifecycle
socket.on("connect", () => {
  state.myId = state.myId || socket.id;
  el.connDot.className = "status-dot online";
  el.connText.textContent = "ONLINE";
});

socket.on("disconnect", () => {
  el.connDot.className = "status-dot offline";
  el.connText.textContent = "OFFLINE";
});

socket.on("state", applyServerSnapshot);
socket.on(EVT.ROOM_STATE, applyRoomState);
socket.on("room:update", applyRoomState);

socket.on(EVT.ROOM_ERROR, (err) => {
  const msg = typeof err === "string" ? err : err?.message || "Room error";
  showError(msg);
  pushIntel(`ERROR: ${msg}`);
});
socket.on("error:msg", (err) => showError(typeof err === "string" ? err : err?.message));

socket.on(EVT.GAME_START, (payload) => {
  el.endModal.hidden = true;
  if (payload?.code) {
    state.roomCode = payload.code;
    el.roomBadge.hidden = false;
    el.roomCodeDisplay.textContent = state.roomCode;
  }
  if (payload?.state) applyGameState(payload.state);
  setView("game");
  pushIntel("Match deployed.");
});

socket.on(EVT.GAME_STATE, applyGameState);
socket.on("state:update", applyGameState);

socket.on(EVT.INTEL_LOG, (entry) => {
  const msg = typeof entry === "string" ? entry : entry?.message;
  pushIntel(msg);
});

socket.on(EVT.GAME_OVER, (payload) => {
  const winner = payload?.winnerName || payload?.winner || "Unknown";
  el.endTitle.textContent = payload?.isWinner ? "VICTORY" : "MATCH OVER";
  el.endSummary.textContent = payload?.summary || `Winner: ${winner}`;
  el.endModal.hidden = false;
});

// Lobby UI events
el.createRoomBtn.addEventListener("click", () => {
  showError("");
  socket.emit(EVT.ROOM_CREATE, { name: getCallsign(), maxPlayers: 4 }, (res) => {
    if (res && !res.ok) showError(res.error);
  });
});

el.joinRoomBtn.addEventListener("click", () => {
  const code = normalizeCode(el.joinCodeInput.value);
  el.joinCodeInput.value = code;
  if (code.length !== 4) {
    showError("Enter a valid 4-character room code.");
    return;
  }
  showError("");
  socket.emit(EVT.ROOM_JOIN, { code, name: getCallsign() }, (res) => {
    if (res && !res.ok) showError(res.error);
  });
});

el.copyCodeBtn.addEventListener("click", async () => {
  if (!state.roomCode) return;
  try {
    await navigator.clipboard.writeText(state.roomCode);
    el.copyCodeBtn.textContent = "COPIED";
    setTimeout(() => (el.copyCodeBtn.textContent = "COPY"), 1200);
  } catch {
    pushIntel(`Room code: ${state.roomCode}`);
  }
});

el.leaveRoomBtn.addEventListener("click", () => {
  socket.emit(EVT.ROOM_LEAVE, { code: state.roomCode });
  state.roomCode = null;
  state.players = [];
  renderRoster();
  el.roomBadge.hidden = true;
  el.roomRosterCard.hidden = true;
});

el.startGameBtn.addEventListener("click", () => {
  socket.emit("lobby:start", {}, (res) => {
    if (res && !res.ok) showError(res.error);
  });
});

// Command dock events
const cmdButtons = Array.from(document.querySelectorAll(".cmd-btn"));
const HINTS = {
  move: "TAP RADAR: MOVE",
  decoy: "TAP RADAR: PLACE DECOY",
  scan: "TAP RADAR: SCAN SECTOR",
  strike: "TAP RADAR: LOCK & STRIKE",
};

for (const btn of cmdButtons) {
  btn.addEventListener("click", () => {
    state.command = btn.dataset.cmd || "move";
    for (const b of cmdButtons) b.classList.toggle("active", b === btn);
    el.modeHint.textContent = HINTS[state.command] || "TAP RADAR";
  });
}

el.endTurnBtn.addEventListener("click", () => {
  socket.emit("turn:plan", { turn: state.turn, orders: [], scan: null }, (res) => {
    if (res && !res.ok) pushIntel(`PLAN ERROR: ${res.error}`);
    else pushIntel("Turn plan submitted.");
  });
});

el.exitMatchBtn.addEventListener("click", () => setView("lobby"));
el.backToLobbyBtn.addEventListener("click", () => {
  el.endModal.hidden = true;
  setView("lobby");
});

function resizeCanvas() {
  const rect = el.radarCanvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.floor(rect.width * dpr));
  const h = Math.max(1, Math.floor(rect.height * dpr));
  if (el.radarCanvas.width !== w || el.radarCanvas.height !== h) {
    el.radarCanvas.width = w;
    el.radarCanvas.height = h;
  }
}

window.addEventListener("resize", resizeCanvas);

function coordToCanvas(x, y, w, h) {
  const r = state.world.radius || 5;
  const span = r * 2 + 1;
  const cellW = w / span;
  const cellH = h / span;
  const gx = x + r;
  const gy = y + r;
  return {
    cx: (gx + 0.5) * cellW,
    cy: (gy + 0.5) * cellH,
    cellW,
    cellH,
  };
}

el.radarCanvas.addEventListener("pointerdown", (e) => {
  const rect = el.radarCanvas.getBoundingClientRect();
  const nx = (e.clientX - rect.left) / rect.width;
  const ny = (e.clientY - rect.top) / rect.height;
  const r = state.world.radius || 5;
  const span = r * 2 + 1;
  const x = Math.max(-r, Math.min(r, Math.floor(nx * span) - r));
  const y = Math.max(-r, Math.min(r, Math.floor(ny * span) - r));
  state.target = { x, y, type: state.command, at: performance.now() };
  pushIntel(`${state.command.toUpperCase()} -> (${x}, ${y})`);
});

function drawRadar() {
  resizeCanvas();
  const w = el.radarCanvas.width;
  const h = el.radarCanvas.height;
  const r = state.world.radius || 5;
  const span = r * 2 + 1;
  const cellW = w / span;
  const cellH = h / span;

  ctx.clearRect(0, 0, w, h);

  const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 10, w * 0.5, h * 0.5, Math.max(w, h) * 0.65);
  grad.addColorStop(0, "#0b2019");
  grad.addColorStop(1, "#050b0e");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Grid lines
  ctx.strokeStyle = "rgba(34, 229, 132, 0.14)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= span; i++) {
    ctx.beginPath();
    ctx.moveTo(i * cellW, 0);
    ctx.lineTo(i * cellW, h);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i * cellH);
    ctx.lineTo(w, i * cellH);
    ctx.stroke();
  }

  // Control zones colored by owner (Blue / Red / Yellow / Green / Neutral Gray)
  for (const z of state.world.zones) {
    const team = getTeam(z.owner);
    const { cx, cy } = coordToCanvas(z.x, z.y, w, h);
    const rad = Math.min(cellW, cellH) * 0.44;

    ctx.fillStyle = team.fill;
    ctx.strokeStyle = team.hex;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#f8fafc";
    ctx.font = `bold ${Math.max(11, Math.floor(rad * 0.72))}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`+${z.value || 1}`, cx, cy);
  }

  // Sweep beam
  const centerX = w * 0.5;
  const centerY = h * 0.5;
  const maxR = Math.min(w, h) * 0.46;
  state.sweepAngle = (state.sweepAngle + 0.018) % (Math.PI * 2);
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate(state.sweepAngle);
  const sweepGrad = ctx.createLinearGradient(0, 0, maxR, 0);
  sweepGrad.addColorStop(0, "rgba(34, 229, 132, 0.22)");
  sweepGrad.addColorStop(1, "rgba(34, 229, 132, 0)");
  ctx.fillStyle = sweepGrad;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, maxR, -0.24, 0.24);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Units colored by team
  for (const u of state.world.units) {
    const team = getTeam(u.ownerId);
    const { cx, cy } = coordToCanvas(u.x, u.y, w, h);
    const rad = Math.min(cellW, cellH) * 0.27;

    ctx.fillStyle = team.hex;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = u.ownerId === state.myId ? 2 : 1;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Strikes
  for (const s of state.world.strikes) {
    const { cx, cy } = coordToCanvas(s.x, s.y, w, h);
    const rad = Math.min(cellW, cellH) * 0.42;
    ctx.strokeStyle = "#ff4d5a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - rad, cy - rad);
    ctx.lineTo(cx + rad, cy + rad);
    ctx.moveTo(cx + rad, cy - rad);
    ctx.lineTo(cx - rad, cy + rad);
    ctx.stroke();
  }

  // Target reticle
  if (state.target && performance.now() - state.target.at < 2500) {
    const { cx, cy } = coordToCanvas(state.target.x, state.target.y, w, h);
    ctx.strokeStyle = "#dceef2";
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - cellW * 0.45, cy - cellH * 0.45, cellW * 0.9, cellH * 0.9);
  }

  requestAnimationFrame(drawRadar);
}

requestAnimationFrame(drawRadar);
