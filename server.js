const crypto = require('node:crypto');
const express = require('express');
const http = require('node:http');
const path = require('node:path');
const { ExpressPeerServer } = require('peer');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT) || 3000;
const ROOM_PASSWORD = process.env.ROOM_PASSWORD || '1234';
const MAX_USERS = 8;
const MAX_MESSAGE_LENGTH = 2000;
const HISTORY_LIMIT = 100;
const VALID_CALL_ROOMS = new Set(['meeting-1', 'meeting-2']);

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const peerServer = ExpressPeerServer(server, {
  path: '/',
  allow_discovery: false
});

app.disable('x-powered-by');
app.use('/peerjs', peerServer);
app.use(express.static(path.join(__dirname, 'public')));
app.get('/healthz', (_req, res) => res.status(200).json({ status: 'ok' }));

const users = new Map();
const usernameToSocket = new Map();
const histories = new Map([['general', []]]);

function normalizeUsername(username) {
  return username.toLowerCase();
}

function privateChannel(first, second) {
  return `private:${[normalizeUsername(first), normalizeUsername(second)].sort().join(':')}`;
}

function isPrivateChannelForUser(channel, username) {
  if (typeof channel !== 'string' || !channel.startsWith('private:')) return false;
  const participants = channel.slice('private:'.length).split(':');
  return participants.length === 2 && participants.includes(normalizeUsername(username));
}

function publicUsers() {
  return [...users.values()].map(({ username, peerId, callRoom }) => ({
    username,
    peerId,
    callRoom
  }));
}

function emitUserList() {
  io.emit('users:update', publicUsers());
}

function storeMessage(channel, message) {
  const messages = histories.get(channel) || [];
  messages.push(message);
  if (messages.length > HISTORY_LIMIT) messages.splice(0, messages.length - HISTORY_LIMIT);
  histories.set(channel, messages);
}

io.use((socket, next) => {
  const username = typeof socket.handshake.auth?.username === 'string'
    ? socket.handshake.auth.username.trim()
    : '';
  const password = socket.handshake.auth?.password;

  if (!/^[\p{L}\p{N}_-]{2,24}$/u.test(username)) {
    return next(new Error('Kullanıcı adı 2-24 karakter olmalı; harf, sayı, _ ve - kullanın.'));
  }
  if (password !== ROOM_PASSWORD) return next(new Error('Ekip şifresi yanlış.'));
  if (users.size >= MAX_USERS) return next(new Error('Bu ekip odası 8 kişiyle sınırlıdır.'));
  if (usernameToSocket.has(normalizeUsername(username))) {
    return next(new Error('Bu kullanıcı adı şu anda kullanımda.'));
  }

  socket.data.username = username;
  next();
});

io.on('connection', (socket) => {
  const username = socket.data.username;
  const normalized = normalizeUsername(username);
  users.set(socket.id, { username, peerId: null, callRoom: null });
  usernameToSocket.set(normalized, socket.id);
  socket.join('general');

  socket.emit('chat:history', { channel: 'general', messages: histories.get('general') });
  emitUserList();

  socket.on('peer:register', (peerId) => {
    if (typeof peerId !== 'string' || peerId.length > 128) return;
    const user = users.get(socket.id);
    if (!user) return;
    user.peerId = peerId;
    if (user.callRoom) {
      socket.to(user.callRoom).emit('call:participant-updated', {
        username,
        peerId
      });
    }
    emitUserList();
  });

  socket.on('chat:send', (payload = {}) => {
    const { channel, text } = payload;
    if (typeof text !== 'string') return;
    const content = text.trim();
    if (!content || content.length > MAX_MESSAGE_LENGTH) return;

    const allowed = channel === 'general'
      || (isPrivateChannelForUser(channel, username)
        && socket.data.privateThreads?.has(channel));
    if (!allowed) return;

    const message = {
      id: crypto.randomUUID(),
      username,
      text: content,
      timestamp: Date.now()
    };
    storeMessage(channel, message);
    if (channel === 'general') {
      io.to('general').emit('chat:message', { channel, message });
    } else {
      io.to(channel).emit('chat:message', { channel, message });
    }
  });

  socket.on('chat:history:request', (channel) => {
    if (channel === 'general') {
      socket.emit('chat:history', { channel, messages: histories.get(channel) || [] });
    } else if (isPrivateChannelForUser(channel, username)
      && socket.data.privateThreads?.has(channel)) {
      socket.emit('chat:history', { channel, messages: histories.get(channel) || [] });
    }
  });

  socket.on('private:open', (targetUsername) => {
    if (typeof targetUsername !== 'string') return;
    const targetSocketId = usernameToSocket.get(normalizeUsername(targetUsername));
    if (!targetSocketId || targetSocketId === socket.id) return;

    const target = users.get(targetSocketId);
    if (!target) return;
    const channel = privateChannel(username, target.username);
    socket.data.privateThreads ??= new Set();
    socket.data.privateThreads.add(channel);
    const targetSocket = io.sockets.sockets.get(targetSocketId);
    if (targetSocket) {
      targetSocket.data.privateThreads ??= new Set();
      targetSocket.data.privateThreads.add(channel);
      targetSocket.join(channel);
    }
    socket.join(channel);
    socket.emit('chat:history', { channel, messages: histories.get(channel) || [] });
    socket.emit('private:opened', {
      channel,
      username: target.username,
      peerId: target.peerId
    });
  });

  socket.on('call:invite', (targetUsername) => {
    if (typeof targetUsername !== 'string') return;
    const targetSocketId = usernameToSocket.get(normalizeUsername(targetUsername));
    if (!targetSocketId || targetSocketId === socket.id) return;
    const target = users.get(targetSocketId);
    if (!target) return;
    const roomId = privateChannel(username, target.username);
    socket.data.privateThreads ??= new Set();
    socket.data.privateThreads.add(roomId);
    const targetSocket = io.sockets.sockets.get(targetSocketId);
    if (!targetSocket) return;
    targetSocket.data.privateThreads ??= new Set();
    targetSocket.data.privateThreads.add(roomId);
    targetSocket.emit('call:invited', { roomId, username });
  });

  socket.on('call:join', (roomId) => {
    const validRoom = VALID_CALL_ROOMS.has(roomId);
    const validPrivate = isPrivateChannelForUser(roomId, username)
      && socket.data.privateThreads?.has(roomId);
    if (!validRoom && !validPrivate) return;

    if (socket.data.callRoom) {
      socket.to(socket.data.callRoom).emit('call:participant-left', { username });
      socket.leave(socket.data.callRoom);
    }

    socket.join(roomId);
    socket.data.callRoom = roomId;
    const user = users.get(socket.id);
    if (user) user.callRoom = roomId;
    const participants = [...(io.sockets.adapter.rooms.get(roomId) || [])]
      .filter((id) => id !== socket.id)
      .map((id) => users.get(id))
      .filter(Boolean)
      .map(({ username: participantName, peerId }) => ({
        username: participantName,
        peerId
      }));
    socket.emit('call:participants', { roomId, participants });
    socket.to(roomId).emit('call:participant-joined', {
      username,
      peerId: user?.peerId || null
    });
    emitUserList();
  });

  socket.on('call:leave', () => {
    if (!socket.data.callRoom) return;
    socket.to(socket.data.callRoom).emit('call:participant-left', { username });
    socket.leave(socket.data.callRoom);
    socket.data.callRoom = null;
    const user = users.get(socket.id);
    if (user) user.callRoom = null;
    emitUserList();
  });

  socket.on('disconnect', () => {
    if (socket.data.callRoom) {
      socket.to(socket.data.callRoom).emit('call:participant-left', { username });
    }
    users.delete(socket.id);
    usernameToSocket.delete(normalized);
    emitUserList();
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`FLL Team Chat is listening on port ${PORT}`);
});
