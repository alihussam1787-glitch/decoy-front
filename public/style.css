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

const socket = io({
  transports: ["websocket", "polling"],
  reconnectionAttempts: 8,
});

const state = {
  myId: null,
  roomCode: null,
  isHost: false,
  players: [],
  command: "move",
  target: null,
  sweepAngle: 0,
  world: {
    gridSize: 12,
    phase: "RECON",
    credits: 100,
    hp: 100,
    timer: null,
    units: [],
    blips: [],
    pings: [],
    strikes: [],
  },
};

// DOM references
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

// Restore saved callsign
const savedName = localStorage.getItem("df_callsign");
if (savedName) el.nameInput.value = savedName;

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

function renderRoster() {
  const count = state.players.length;
  el.playerCountText.textContent = `${count} / 4`;
  el.playerList.innerHTML = "";

  for (const p of state.players) {
    const li = document.createElement("li");
    li.className = "roster-item";
    const tags = [p.isHost ? "HOST" : null, p.id === state.myId ? "YOU" : null].filter(Boolean).join(" · ");
    li.innerHTML = `<span>${escapeHtml(p.name || p.id)}</span><span class="chip">${tags || "READY"}</span>`;
    el.playerList.appendChild(li);
  }

  const me = state.players.find((p) => p.id === state.myId);
  state.isHost = Boolean(me?.isHost);
  el.startGameBtn.disabled = !(state.isHost && count >= 2 && count <= 4);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function applyRoomState(payload) {
  if (!payload) return;
  state.roomCode = payload.code || payload.roomCode || state.roomCode;
  state.players = Array.isArray(payload.players) ? payload.players : [];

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

function applyGameState(payload) {
  if (!payload) return;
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
  state.myId = socket.id;
  el.connDot.className = "status-dot online";
  el.connText.textContent = "ONLINE";
});

socket.on("disconnect", () => {
  el.connDot.className = "status-dot offline";
  el.connText.textContent = "OFFLINE";
});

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
  pushIntel("Match deployed. Server authoritative link active.");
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
  socket.emit(EVT.ROOM_CREATE, { name: getCallsign(), maxPlayers: 4 });
});

el.joinRoomBtn.addEventListener("click", () => {
  const code = normalizeCode(el.joinCodeInput.value);
  el.joinCodeInput.value = code;
  if (code.length !== 4) {
    showError("Enter a valid 4-character room code.");
    return;
  }
  showError("");
  socket.emit(EVT.ROOM_JOIN, { code, name: getCallsign() });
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
  socket.emit(EVT.GAME_START, { code: state.roomCode });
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
  socket.emit(EVT.GAME_END_TURN, { code: state.roomCode });
  pushIntel("Turn submitted to server.");
});

el.exitMatchBtn.addEventListener("click", () => {
  setView("lobby");
});

el.backToLobbyBtn.addEventListener("click", () => {
  el.endModal.hidden = true;
  setView("lobby");
});

// Canvas sizing & tap-to-target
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

el.radarCanvas.addEventListener("pointerdown", (e) => {
  const rect = el.radarCanvas.getBoundingClientRect();
  const nx = (e.clientX - rect.left) / rect.width;
  const ny = (e.clientY - rect.top) / rect.height;
  const grid = state.world.gridSize;
  const x = Math.max(0, Math.min(grid - 1, Math.floor(nx * grid)));
  const y = Math.max(0, Math.min(grid - 1, Math.floor(ny * grid)));

  state.target = { x, y, type: state.command, at: performance.now() };

  socket.emit(EVT.GAME_ACTION, {
    code: state.roomCode,
    type: state.command,
    x,
    y,
  });

  pushIntel(`${state.command.toUpperCase()} -> (${x}, ${y})`);
});

// Radar render loop
function drawRadar() {
  resizeCanvas();
  const w = el.radarCanvas.width;
  const h = el.radarCanvas.height;
  const grid = state.world.gridSize;
  const cellW = w / grid;
  const cellH = h / grid;

  ctx.clearRect(0, 0, w, h);

  // Dark radar background
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 10, w * 0.5, h * 0.5, Math.max(w, h) * 0.65);
  grad.addColorStop(0, "#0b2019");
  grad.addColorStop(1, "#050b0e");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Grid lines
  ctx.strokeStyle = "rgba(34, 229, 132, 0.14)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= grid; i++) {
    const gx = i * cellW;
    const gy = i * cellH;
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(w, gy);
    ctx.stroke();
  }

  // Range rings
  ctx.strokeStyle = "rgba(34, 229, 132, 0.22)";
  const cx = w * 0.5;
  const cy = h * 0.5;
  const maxR = Math.min(w, h) * 0.46;
  for (const r of [0.33, 0.66, 1]) {
    ctx.beginPath();
    ctx.arc(cx, cy, maxR * r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Rotating sweep beam
  state.sweepAngle = (state.sweepAngle + 0.018) % (Math.PI * 2);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(state.sweepAngle);
  const sweepGrad = ctx.createLinearGradient(0, 0, maxR, 0);
  sweepGrad.addColorStop(0, "rgba(34, 229, 132, 0.26)");
  sweepGrad.addColorStop(1, "rgba(34, 229, 132, 0)");
  ctx.fillStyle = sweepGrad;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, maxR, -0.24, 0.24);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Blips / Decoys
  for (const b of state.world.blips) {
    const bx = (b.x + 0.5) * cellW;
    const by = (b.y + 0.5) * cellH;
    ctx.strokeStyle = b.isDecoy ? "#f5b942" : "#22e584";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(bx, by, Math.min(cellW, cellH) * 0.34, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Units
  for (const u of state.world.units) {
    const ux = (u.x + 0.5) * cellW;
    const uy = (u.y + 0.5) * cellH;
    const mine = u.ownerId === state.myId;
    ctx.fillStyle = mine ? "#22e584" : "#ff4d5a";
    ctx.beginPath();
    ctx.arc(ux, uy, Math.min(cellW, cellH) * 0.28, 0, Math.PI * 2);
    ctx.fill();
  }

  // Strike markers
  for (const s of state.world.strikes) {
    const sx = (s.x + 0.5) * cellW;
    const sy = (s.y + 0.5) * cellH;
    const r = Math.min(cellW, cellH) * 0.45;
    ctx.strokeStyle = "#ff4d5a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx - r, sy - r);
    ctx.lineTo(sx + r, sy + r);
    ctx.moveTo(sx + r, sy - r);
    ctx.lineTo(sx - r, sy + r);
    ctx.stroke();
  }

  // Local target reticle
  if (state.target && performance.now() - state.target.at < 2500) {
    const tx = (state.target.x + 0.5) * cellW;
    const ty = (state.target.y + 0.5) * cellH;
    ctx.strokeStyle = state.target.type === "strike" ? "#ff4d5a" : "#dceef2";
    ctx.lineWidth = 2;
    ctx.strokeRect(tx - cellW * 0.45, ty - cellH * 0.45, cellW * 0.9, cellH * 0.9);
  }

  requestAnimationFrame(drawRadar);
}

requestAnimationFrame(drawRadar);
