const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');

const app = express();
app.use(express.static('public'));
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const HUES = [120, 210, 280, 55, 180, 320]; // بدون قرمز (قرمز = زخمی شدن)
const MAX_HP = 100, START_GRENADES = 2;
const WEAPONS = {
  pistol:  { dmg: 12, cd: 330 },
  smg:     { dmg: 6,  cd: 85 },
  shotgun: { dmg: 32, cd: 850 },
  sniper:  { dmg: 65, cd: 1400 },
  knife:   { dmg: 40, cd: 600 },
  grenade: { dmg: 45, cd: 1200, max: 5 }
};
const players = new Map();
let nextId = 1, winner = null;

function snapshot() {
  return {
    type: 'state', winner,
    players: [...players.values()].map(p => ({ id: p.id, name: p.name, hue: p.hue, hp: p.hp, gr: p.gr }))
  };
}
function broadcast(obj) {
  const s = JSON.stringify(obj);
  for (const p of players.values()) if (p.ws.readyState === 1) p.ws.send(s);
}
function send(p, obj) { if (p.ws.readyState === 1) p.ws.send(JSON.stringify(obj)); }

function checkRound() {
  if (winner || players.size < 2) return;
  const alive = [...players.values()].filter(p => p.hp > 0);
  if (alive.length <= 1) {
    winner = alive[0] ? alive[0].name : 'هیچ‌کس';
    broadcast(snapshot());
    setTimeout(() => {
      winner = null;
      for (const p of players.values()) { p.hp = MAX_HP; p.gr = START_GRENADES; }
      broadcast(snapshot());
    }, 7000);
  }
}

wss.on('connection', ws => {
  let me = null;
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }

    if (m.type === 'join' && !me) {
      const used = new Set([...players.values()].map(p => p.hue));
      const hue = HUES.find(h => !used.has(h));
      if (hue === undefined) { ws.send(JSON.stringify({ type: 'full' })); return; }
      me = { id: nextId++, ws, hue, hp: MAX_HP, gr: START_GRENADES, last: 0,
             name: String(m.name || 'بازیکن').slice(0, 12) };
      players.set(me.id, me);
      send(me, { type: 'welcome', id: me.id, hue });
      broadcast(snapshot());
    }

    if (m.type === 'shoot' && me) {
      const w = WEAPONS[m.weapon];
      const now = Date.now();
      if (!w || winner || me.hp <= 0 || now - me.last < w.cd * 0.8) return;
      if (m.weapon === 'grenade') { if (me.gr <= 0) return; me.gr--; }
      me.last = now;
      const ids = [...new Set(Array.isArray(m.targets) ? m.targets : [])].slice(0, w.max || 1);
      const hitNames = [];
      for (const id of ids) {
        const t = players.get(id);
        if (!t || t.id === me.id || t.hp <= 0) continue;
        t.hp = Math.max(0, t.hp - w.dmg);
        hitNames.push(t.name);
        send(t, { type: 'hit', by: me.name, weapon: m.weapon, hp: t.hp });
        if (t.hp === 0) broadcast({ type: 'feed', text: `☠️ ${me.name} ← ${t.name}` });
      }
      send(me, { type: 'confirm', targets: hitNames, weapon: m.weapon });
      broadcast(snapshot());
      checkRound();
    }
  });
  ws.on('close', () => {
    if (!me) return;
    players.delete(me.id);
    broadcast(snapshot());
    checkRound();
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Listening on', PORT));
