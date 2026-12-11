const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] },
  transports: ["websocket", "polling"]
});

const PORT = process.env.PORT || 10000;
const players = new Map();
const usedGemNonces = new Set();
const pendingGemGrants = new Map();
const GEM_PACKAGES = new Map([["g1",200],["g2",600],["g3",1200],["g4",8200],["g5",18000]]);

// ===== سفارش الماس (کارت‌به‌کارت + تأیید دستی) =====
// متغیر محیطی لازم روی Render: ADMIN_KEY (رمز پنل admin.html)
const fs = require("fs");
const path = require("path");
const os = require("os");
const ADMIN_KEY = process.env.ADMIN_KEY || "";
// فایل سفارش‌ها را بیرون از پوشهٔ استاتیک نگه می‌داریم تا عکس رسیدها عمومی نشود
const ORDERS_FILE = path.join(process.env.DATA_DIR || os.tmpdir(), "orders.json");
let ordersDb = { orders: [] };
try { ordersDb = JSON.parse(fs.readFileSync(ORDERS_FILE, "utf8")); } catch (_e) {}
const saveOrders = () => { try { fs.writeFileSync(ORDERS_FILE, JSON.stringify(ordersDb)); } catch (_e) {} };
const PACK_GEMS = { g1: 200, g2: 600, g3: 1200, g4: 8200, g5: 18000 };
const PID_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;

app.use(["/api", "/health"], (req, res, next) => {
  res.set({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,x-admin-key"
  });
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use("/api", express.json({ limit: "8mb" })); // عکس رسید از ۱۰۰ کیلوبایتِ پیش‌فرض بزرگ‌تر است

const needAdmin = (req, res, next) => {
  if (!ADMIN_KEY || req.get("x-admin-key") !== ADMIN_KEY) return res.status(401).json({ error: "unauthorized" });
  next();
};

app.post("/api/order", (req, res) => {
  const { pid, pack, img } = req.body || {};
  if (!PID_RE.test(String(pid || "").toUpperCase()) || !PACK_GEMS[pack] || typeof img !== "string" || !img.startsWith("data:image/"))
    return res.status(400).json({ error: "bad request" });
  const o = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    pid: String(pid).toUpperCase(), pack, gems: PACK_GEMS[pack], img, status: "pending", text: "", claimed: false, t: Date.now() };
  ordersDb.orders.push(o); saveOrders();
  res.json({ id: o.id });
});
app.get("/api/inbox/:pid", (req, res) => {
  const items = ordersDb.orders
    .filter(o => o.pid === req.params.pid.toUpperCase() && o.status !== "pending" && !o.claimed)
    .map(o => ({ id: o.id, gems: o.status === "approved" ? o.gems : 0, text: o.text }));
  res.json({ items });
});
app.post("/api/claim", (req, res) => {
  const { pid, id } = req.body || {};
  const o = ordersDb.orders.find(x => x.id === id && x.pid === String(pid || "").toUpperCase());
  if (!o || o.status === "pending") return res.json({ first: false });
  const first = !o.claimed;
  o.claimed = true; if (first) saveOrders();
  res.json({ first });
});
app.get("/api/admin/orders", needAdmin, (req, res) => {
  const st = req.query.status || "pending";
  res.json({ orders: ordersDb.orders.filter(o => st === "all" || o.status === st).sort((a, b) => b.t - a.t) });
});
app.post("/api/admin/decide", needAdmin, (req, res) => {
  const { id, approve, text } = req.body || {};
  const o = ordersDb.orders.find(x => x.id === id);
  if (!o) return res.status(404).json({ error: "not found" });
  if (o.status !== "pending") return res.status(409).json({ error: "already decided" });
  o.status = approve ? "approved" : "rejected";
  o.text = String(text || "").slice(0, 200);
  saveOrders(); res.json({ ok: true });
});
// ===== پایان بخش سفارش =====

app.use(express.static(__dirname));
app.get("/health", (_req, res) => {
  res.json({ ok: true, gems: true, orders: true, server: "RP MASTER", players: players.size });
});

function cleanName(value) {
  return String(value || "بازیکن").replace(/[<>]/g, "").trim().slice(0, 16) || "بازیکن";
}
function publicPlayers() {
  return [...players.entries()].map(([id, p]) => ({ id, n: p.n, pid: p.pid || "", x: p.x, z: p.z, r: p.r }));
}

io.on("connection", (socket) => {
  socket.on("join", (data = {}) => {
    const n = cleanName(data.name);
    socket.data.name = n;
    const pid = String(data.playerId || "").toUpperCase();
    players.set(socket.id, { n, pid: /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/.test(pid) ? pid : "", x: 0, z: 4, r: 0, lastMove: 0, lastChat: 0 });
    socket.emit("joined", { ok: true, name: n });
    socket.emit("players", publicPlayers());
    socket.broadcast.emit("players", publicPlayers());
  });

  socket.on("move", (data = {}) => {
    const p = players.get(socket.id);
    if (!p) return;
    const now = Date.now();
    if (now - p.lastMove < 70) return;
    p.lastMove = now;
    const x = Number(data.x), z = Number(data.z), r = Number(data.r);
    if (![x, z, r].every(Number.isFinite)) return;
    p.x = Math.max(-240, Math.min(240, x));
    p.z = Math.max(-240, Math.min(240, z));
    p.r = Math.max(-Math.PI * 4, Math.min(Math.PI * 4, r));
    socket.broadcast.emit("player-moved", { id: socket.id, n: p.n, x: p.x, z: p.z, r: p.r });
  });

  socket.on("chat", (value) => {
    const p = players.get(socket.id);
    if (!p) return;
    const now = Date.now();
    if (now - p.lastChat < 700) return;
    p.lastChat = now;
    const raw = String(value || "").trim();
    // Free test transfer: ~gem~PLAYERID~PACKAGEID~NONCE
    // Do not use for paid sales without verified payment on the server.
    const grant = raw.match(/^~gem~([ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6})~(200|600|1200|8200|18000)~([a-z0-9]{6,20})$/i);
    if (grant) {
      if (p.n !== "فروشگاه") return;
      const playerId = grant[1].toUpperCase(), gems = Number(grant[2]), nonce = grant[3];
      if (!GEM_PACKAGES.has(["200","600","1200","8200","18000"].includes(String(gems)) ? ({200:"g1",600:"g2",1200:"g3",8200:"g4",18000:"g5"})[gems] : "") || usedGemNonces.has(nonce)) {
        socket.emit("chat", { id: socket.id, name: "سرور", text: "~gemerr~" + playerId + "~" + nonce });
        return;
      }
      const target = [...players.entries()].find(([, player]) => player.pid === playerId);
      if (!target) {
        socket.emit("chat", { id: socket.id, name: "سرور", text: "~gemerr~" + playerId + "~offline" });
        return;
      }
      usedGemNonces.add(nonce);
      const [targetSocketId] = target;
      const timer = setTimeout(() => {
        pendingGemGrants.delete(nonce);
        socket.emit("chat", { id: socket.id, name: "سرور", text: "~gemerr~" + playerId + "~timeout" });
      }, 10000);
      pendingGemGrants.set(nonce, { timer, socket, playerId });
      io.to(targetSocketId).emit("gem-grant", { playerId, gems, nonce });
      return;
    }
    const text = raw.replace(/[<>]/g, "").slice(0, 200);
    if (!text) return;
    socket.broadcast.emit("chat", { id: socket.id, name: p.n, text });
  });

  socket.on("gem-grant-ack", (data = {}) => {
    const nonce = String(data.nonce || ""), pending = pendingGemGrants.get(nonce);
    const player = players.get(socket.id);
    if (!pending || !player || pending.playerId !== player.pid || data.playerId !== player.pid) return;
    clearTimeout(pending.timer);
    pendingGemGrants.delete(nonce);
    pending.socket.emit("chat", { id: socket.id, name: "سرور", text: "~gemok~" + player.pid + "~" + nonce });
  });

  socket.on("disconnect", () => {
    players.delete(socket.id);
    socket.broadcast.emit("player-left", socket.id);
    io.emit("players", publicPlayers());
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`RP MASTER server listening on ${PORT}`);
});
