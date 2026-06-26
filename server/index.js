const express = require('express');
const http    = require('http');
const { Server } = require('socket.io');
const path    = require('path');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, '../public')));
app.get('*', (_, res) => res.sendFile(path.join(__dirname, '../public/index.html')));

// ── ROOM STATE ──
const room = {
  users: {},   // socketId -> { name, isHost }
  video: { ytId: null, isPlaying: false, currentTime: 0, lastSyncAt: Date.now() },
  messages: []
};

function allUsers()  { return Object.values(room.users); }
function broadcast() { io.to('forzuni').emit('users_update', allUsers()); }

io.on('connection', socket => {
  console.log('+ connected:', socket.id);

  // ── JOIN ──
  socket.on('join', ({ name }) => {
    const isHost = Object.keys(room.users).length === 0;
    room.users[socket.id] = { id: socket.id, name, isHost };
    socket.join('forzuni');

    socket.emit('room_state', {
      isHost,
      users:    allUsers(),
      video:    room.video,
      messages: room.messages.slice(-60)
    });

    socket.to('forzuni').emit('user_joined', { name });
    broadcast();
    console.log(`${name} joined (host:${isHost})`);
  });

  // ── VIDEO SYNC ──
  socket.on('video_load', ({ ytId }) => {
    const u = room.users[socket.id]; if (!u) return;
    room.video = { ytId, isPlaying: false, currentTime: 0, lastSyncAt: Date.now() };
    io.to('forzuni').emit('video_load', { ytId, by: u.name });
  });

  socket.on('video_play', ({ currentTime }) => {
    const u = room.users[socket.id]; if (!u) return;
    room.video.isPlaying  = true;
    room.video.currentTime = currentTime;
    room.video.lastSyncAt  = Date.now();
    socket.to('forzuni').emit('video_play', { currentTime, by: u.name });
  });

  socket.on('video_pause', ({ currentTime }) => {
    const u = room.users[socket.id]; if (!u) return;
    room.video.isPlaying  = false;
    room.video.currentTime = currentTime;
    socket.to('forzuni').emit('video_pause', { currentTime, by: u.name });
  });

  socket.on('video_seek', ({ currentTime }) => {
    const u = room.users[socket.id]; if (!u) return;
    room.video.currentTime = currentTime;
    socket.to('forzuni').emit('video_seek', { currentTime, by: u.name });
  });

  socket.on('sync_ping', ({ currentTime, isPlaying }) => {
    room.video.currentTime = currentTime;
    room.video.isPlaying   = isPlaying;
    room.video.lastSyncAt  = Date.now();
    socket.to('forzuni').emit('sync_ping', { currentTime, isPlaying });
  });

  // ── CHAT ──
  socket.on('chat_msg', ({ text }) => {
    const u = room.users[socket.id]; if (!u || !text.trim()) return;
    const msg = {
      id:   Date.now(),
      name: u.name,
      text: text.trim().slice(0, 300),
      time: new Date().toLocaleTimeString('en-US', { hour:'2-digit', minute:'2-digit' })
    };
    room.messages.push(msg);
    if (room.messages.length > 200) room.messages.shift();
    io.to('forzuni').emit('chat_msg', msg);
  });

  // ── REACTION ──
  socket.on('reaction', ({ emoji }) => {
    const u = room.users[socket.id]; if (!u) return;
    io.to('forzuni').emit('reaction', { emoji, name: u.name });
  });

  // ── WEBRTC SIGNALING (voice) ──
  // Simple relay: forward offer/answer/ice between exactly 2 peers
  socket.on('rtc_offer', ({ offer }) => {
    socket.to('forzuni').emit('rtc_offer', { offer, from: socket.id });
  });

  socket.on('rtc_answer', ({ answer, to }) => {
    io.to(to).emit('rtc_answer', { answer });
  });

  socket.on('rtc_ice', ({ candidate, to }) => {
    if (to) io.to(to).emit('rtc_ice', { candidate });
    else socket.to('forzuni').emit('rtc_ice', { candidate });
  });

  socket.on('voice_end', () => {
    socket.to('forzuni').emit('voice_ended');
  });

  // ── DISCONNECT ──
  socket.on('disconnect', () => {
    const u = room.users[socket.id]; if (!u) return;
    const wasHost = u.isHost;
    delete room.users[socket.id];
    if (wasHost) {
      const next = Object.values(room.users)[0];
      if (next) { next.isHost = true; io.to(next.id).emit('promoted_host'); }
    }
    io.to('forzuni').emit('user_left', { name: u.name });
    socket.to('forzuni').emit('voice_ended'); // clean up call if active
    broadcast();
    console.log(`- ${u.name} left`);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`ForZuni 💕 running on :${PORT}`));
