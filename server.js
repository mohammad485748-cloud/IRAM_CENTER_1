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
app.get("/d.glb", (_req, res) => res.sendFile(path.join(__dirname, "d.glb"), (e) => e && !res.headersSent && res.sendStatus(404)));
app.get("/health", (_req, res) => res.json({ ok: true, players: players.size }));

const list = () => Array.from(players.values());
const num = (v, min, max) => Math.max(min, Math.min(max, v));

io.on("connection", (socket) => {
  socket.on("join", (data) => {
    const n = String((data && data.name) || "").trim().slice(0, 16) || "بازیکن";
    const player = { id: socket.id, n, x: 0, z: 4, r: 0 };
    players.set(socket.id, player);
    socket.emit("joined", player);
    io.emit("players", list());
  });

  socket.on("move", (d) => {
    const p = players.get(socket.id);
    if (!p || !d || ![d.x, d.z, d.r].every(Number.isFinite)) return;
    p.x = num(d.x, -100, 100);
    p.z = num(d.z, -100, 100);
    p.r = d.r;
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

  socket.on("disconnect", () => {
    if (players.delete(socket.id)) io.emit("player-left", socket.id);
  });
});

server.listen(PORT, "0.0.0.0", () => console.log("Server on " + PORT));
