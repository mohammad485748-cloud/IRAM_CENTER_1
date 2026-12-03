const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
const PORT = process.env.PORT || 3000;
const players = new Map();

app.get("/", (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/health", (_req, res) => res.json({ ok: true, players: players.size }));

const list = () => Array.from(players.values());
const clamp = (v, m) => Math.max(-m, Math.min(m, v));
const num = (v) => typeof v === "number" && Number.isFinite(v);

io.on("connection", (socket) => {
  socket.on("join", (data) => {
    const n = String((data && data.name) || "").trim().slice(0, 24) || "بازیکن";
    players.set(socket.id, { id: socket.id, n, name: n, x: 0, y: 0, z: 0, s: 0, r: 0 });
    socket.emit("joined", players.get(socket.id));
    io.emit("players", list());
  });

  // بازی هر 100ms موقعیت می‌فرستد: x, y, s (اسکین), r (سواری/چرخش)
  socket.on("move", (d) => {
    const p = players.get(socket.id);
    if (!p || !d) return;
    for (const k of ["x", "y", "z"]) if (num(d[k])) p[k] = clamp(d[k], 100000);
    if (num(d.r)) p.r = d.r;
    if (num(d.s)) p.s = d.s;
    socket.broadcast.emit("player-moved", p);
  });

  let lastChat = 0;
  socket.on("chat", (t) => {
    const p = players.get(socket.id);
    const text = typeof t === "string" ? t.trim().slice(0, 200) : "";
    if (!p || !text || Date.now() - lastChat < 500) return;
    lastChat = Date.now();
    socket.broadcast.emit("chat", { id: socket.id, name: p.n, text });
  });

  // انتقال سکه بین بازیکنان
  socket.on("pay", (m, ack) => {
    const reply = typeof ack === "function" ? ack : () => {};
    const v = m && m.v;
    const to = m && m.to;
    if (!players.has(socket.id) || !players.has(to) || to === socket.id) return reply({ ok: false });
    if (!Number.isSafeInteger(v) || v <= 0) return reply({ ok: false });
    io.to(to).emit("pay", { from: socket.id, to, v });
    reply({ ok: true });
  });

  socket.on("disconnect", () => {
    if (players.delete(socket.id)) io.emit("player-left", socket.id);
  });
});

server.listen(PORT, "0.0.0.0", () => console.log("Server on " + PORT));
