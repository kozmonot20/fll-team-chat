const crypto = require('node:crypto');
const express = require('express');
const http = require('node:http');
const path = require('node:path');
const { ExpressPeerServer } = require('peer');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT) || 3000;
const MAX_USERS = 8;
const MAX_MESSAGE_LENGTH = 2000;
const HISTORY_LIMIT = 100;
const TOTAL_MESSAGE_LIMIT = 2000;
const ATTACHMENT_LIMIT = 3 * 1024 * 1024;
const ATTACHMENT_MEMORY_LIMIT = 16 * 1024 * 1024;
const MAX_CHANNELS = 30;
const MAX_ACCOUNTS = 32;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 5 * 1024 * 1024 });
const peerServer = ExpressPeerServer(server, {
  path: '/',
  allow_discovery: false
});

app.disable('x-powered-by');
app.use('/peerjs', peerServer);
app.use(express.static(path.join(__dirname, 'public')));
app.get('/healthz', (_req, res) => res.status(200).json({ status: 'ok' }));

const channels = new Map([
  ['general', { id: 'general', name: 'Genel Sohbet', type: 'text', fixed: true }],
  ['meeting-1', { id: 'meeting-1', name: 'Toplantı Odası 1', type: 'voice', fixed: true }],
  ['meeting-2', { id: 'meeting-2', name: 'Toplantı Odası 2', type: 'voice', fixed: true }]
]);
const accounts = new Map();
const onlineUsers = new Map();
const usernameToSocket = new Map();
const histories = new Map([['general', []]]);
const messageIndex = new Map();
const messageOrder = [];
const privateChannels = new Set();
const pendingAccounts = new Set();
let teamName = process.env.TEAM_NAME || 'FLL Team';
let teamPassword = process.env.ROOM_PASSWORD || '1234';
let attachmentBytes = 0;

function normalizeUsername(username) {
  return username.toLocaleLowerCase('en-US');
}

function privateChannel(first, second) {
  return `private:${[normalizeUsername(first), normalizeUsername(second)].sort().join(':')}`;
}

function callRoomName(roomId) {
  return `call:${roomId}`;
}

function isPrivateChannelForUser(channel, username) {
  if (typeof channel !== 'string' || !channel.startsWith('private:')) return false;
  const participants = channel.slice('private:'.length).split(':');
  return participants.length === 2 && participants.includes(normalizeUsername(username));
}

function safeEqual(first, second) {
  if (typeof first !== 'string' || typeof second !== 'string') return false;
  const firstBuffer = Buffer.from(first);
  const secondBuffer = Buffer.from(second);
  return firstBuffer.length === secondBuffer.length && crypto.timingSafeEqual(firstBuffer, secondBuffer);
}

function hashPassword(password, salt = crypto.randomBytes(16)) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
      if (error) return reject(error);
      resolve({ salt: salt.toString('hex'), hash: derivedKey.toString('hex') });
    });
  });
}

async function passwordMatches(password, credential) {
  const { salt, hash } = credential;
  const derived = await hashPassword(password, Buffer.from(salt, 'hex'));
  return safeEqual(derived.hash, hash);
}

function publicChannels() {
  return [...channels.values()].map(({ id, name, type, fixed }) => ({ id, name, type, fixed }));
}

function publicUsers() {
  return [...onlineUsers.values()].map(({ username, peerId, callRoom, isAdmin }) => ({
    username,
    peerId,
    callRoom,
    isAdmin
  }));
}

function emitUserList() {
  io.emit('users:update', publicUsers());
}

function emitTeamSettings() {
  io.emit('team:update', { name: teamName });
}

function isAuthorizedForChannel(socket, channel) {
  return channel === 'general'
    || (channels.has(channel) && socket.rooms.has(channel))
    || (privateChannels.has(channel)
      && isPrivateChannelForUser(channel, socket.data.account.username)
      && socket.rooms.has(channel));
}

function getHistory(channel) {
  if (!histories.has(channel)) histories.set(channel, []);
  return histories.get(channel);
}

function removeMessage(messageId) {
  const entry = messageIndex.get(messageId);
  if (!entry) return null;
  const { channel, message } = entry;
  const list = histories.get(channel) || [];
  const index = list.findIndex((item) => item.id === messageId);
  if (index !== -1) list.splice(index, 1);
  const orderIndex = messageOrder.indexOf(messageId);
  if (orderIndex !== -1) messageOrder.splice(orderIndex, 1);
  attachmentBytes -= message.files.reduce((sum, file) => sum + file.size, 0);
  messageIndex.delete(messageId);
  io.to(channel).emit('chat:message-deleted', { channel, id: messageId });
  return message;
}

function storeMessage(channel, message) {
  const list = getHistory(channel);
  list.push(message);
  messageIndex.set(message.id, { channel, message });
  messageOrder.push(message.id);
  attachmentBytes += message.files.reduce((sum, file) => sum + file.size, 0);

  while (list.length > HISTORY_LIMIT) removeMessage(list[0].id);
  while (messageIndex.size > TOTAL_MESSAGE_LIMIT || attachmentBytes > ATTACHMENT_MEMORY_LIMIT) {
    while (messageOrder.length && !messageIndex.has(messageOrder[0])) messageOrder.shift();
    if (!messageOrder.length) break;
    removeMessage(messageOrder[0]);
  }
}

function cleanHistory(channel) {
  const messages = histories.get(channel) || [];
  const removedIds = new Set(messages.map((message) => message.id));
  for (const message of messages) {
    attachmentBytes -= message.files.reduce((sum, file) => sum + file.size, 0);
    messageIndex.delete(message.id);
  }
  for (let index = messageOrder.length - 1; index >= 0; index -= 1) {
    if (removedIds.has(messageOrder[index])) messageOrder.splice(index, 1);
  }
  histories.delete(channel);
}

async function sendHistory(socket, channel) {
  socket.emit('chat:history', { channel, messages: getHistory(channel) });
}

io.on('connection', (socket) => {
  socket.on('auth:login', async (payload = {}, callback = () => {}) => {
    try {
      if (socket.data.account) return callback({ ok: false, error: 'Zaten giriş yaptınız.' });
      const username = typeof payload.username === 'string' ? payload.username.trim() : '';
      if (!/^[\p{L}\p{N}_-]{2,24}$/u.test(username)) {
        return callback({ ok: false, error: 'Kullanıcı adı 2-24 karakter olmalı.' });
      }

      const normalized = normalizeUsername(username);
      const isAdminLogin = payload.isAdmin === true;
      if (!isAdminLogin && normalized === 'admin') {
        return callback({ ok: false, error: 'Bu kullanıcı adı yönetici hesabı için ayrılmıştır.' });
      }
      if (onlineUsers.size >= MAX_USERS) {
        return callback({ ok: false, error: 'Ekip odası en fazla 8 çevrimiçi üyeyi kabul eder.' });
      }
      if (usernameToSocket.has(normalized)) {
        return callback({ ok: false, error: 'Bu kullanıcı adı şu anda kullanımda.' });
      }

      if (isAdminLogin) {
        if (normalized !== 'admin' || !ADMIN_PASSWORD || !safeEqual(payload.password, ADMIN_PASSWORD)) {
          return callback({
            ok: false,
            error: ADMIN_PASSWORD ? 'Yönetici adı veya şifresi yanlış.' : 'Render ortamında ADMIN_PASSWORD ayarlanmamış.'
          });
        }
        socket.data.account = { username: 'admin', isAdmin: true };
      } else {
        if (pendingAccounts.has(normalized)) {
          return callback({ ok: false, error: 'Bu hesapla giriş yapılıyor; tekrar deneyin.' });
        }
        pendingAccounts.add(normalized);
        try {
          if (!safeEqual(payload.teamPassword, teamPassword)) {
            return callback({ ok: false, error: 'Takım şifresi yanlış.' });
          }
          const password = payload.password;
          if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
            return callback({ ok: false, error: 'Kişisel şifre 8-128 karakter olmalı.' });
          }
          let account = accounts.get(normalized);
          if (account) {
            if (!await passwordMatches(password, account.credential)) {
              return callback({ ok: false, error: 'Kullanıcı adı veya kişisel şifre yanlış.' });
            }
          } else {
            if (accounts.size >= MAX_ACCOUNTS) {
              return callback({ ok: false, error: 'Bu takım için en fazla 32 üye hesabı oluşturulabilir.' });
            }
            const credential = await hashPassword(password);
            account = { username, credential };
            accounts.set(normalized, account);
          }
          socket.data.account = { username: account.username, isAdmin: false };
        } finally {
          pendingAccounts.delete(normalized);
        }
      }

      const account = socket.data.account;
      onlineUsers.set(socket.id, {
        username: account.username,
        isAdmin: account.isAdmin,
        peerId: null,
        callRoom: null
      });
      usernameToSocket.set(normalizeUsername(account.username), socket.id);
      socket.join('general');
      callback({
        ok: true,
        username: account.username,
        isAdmin: account.isAdmin,
        teamName,
        channels: publicChannels()
      });
      emitTeamSettings();
      emitUserList();
      await sendHistory(socket, 'general');
      if (account.isAdmin) {
        socket.emit('accounts:update', [...accounts.values()].map(({ username: name }) => name));
      }
    } catch (error) {
      console.error('Login failed:', error);
      callback({ ok: false, error: 'Giriş sırasında bir hata oluştu.' });
    }
  });

  socket.on('peer:register', (peerId) => {
    const account = socket.data.account;
    if (!account || typeof peerId !== 'string' || peerId.length > 128) return;
    const user = onlineUsers.get(socket.id);
    if (!user) return;
    user.peerId = peerId;
    if (user.callRoom) socket.to(callRoomName(user.callRoom)).emit('call:participant-updated', {
      username: account.username,
      peerId
    });
    emitUserList();
  });

  socket.on('channel:join', async (channel) => {
    if (!socket.data.account || !channels.has(channel)) return;
    socket.join(channel);
    await sendHistory(socket, channel);
  });

  socket.on('chat:send', (payload = {}) => {
    const account = socket.data.account;
    const { channel, text } = payload;
    if (!account || !isAuthorizedForChannel(socket, channel)) return;
    if (typeof text !== 'string') return;
    const content = text.trim();
    if (!content && !Array.isArray(payload.files)) return;
    if (content.length > MAX_MESSAGE_LENGTH) return;

    const files = [];
    if (Array.isArray(payload.files)) {
      if (payload.files.length > 1) return;
      for (const file of payload.files) {
        if (!file || typeof file.name !== 'string' || typeof file.data !== 'string'
          || typeof file.type !== 'string' || !/^[\w+/]*={0,2}$/.test(file.data)) return;
        const size = Buffer.from(file.data, 'base64').length;
        if (!size || size > ATTACHMENT_LIMIT || Buffer.byteLength(file.data) > 4.1 * 1024 * 1024) return;
        files.push({
          name: path.basename(file.name).slice(0, 180) || 'dosya',
          type: file.type.slice(0, 120) || 'application/octet-stream',
          size,
          data: file.data
        });
      }
    }
    if (!content && files.length === 0) return;
    const message = {
      id: crypto.randomUUID(),
      username: account.username,
      isAdmin: account.isAdmin,
      text: content,
      files,
      timestamp: Date.now()
    };
    storeMessage(channel, message);
    io.to(channel).emit('chat:message', { channel, message });
  });

  socket.on('chat:message:delete', ({ channel, id } = {}) => {
    const account = socket.data.account;
    const entry = messageIndex.get(id);
    if (!account || !entry || entry.channel !== channel || !isAuthorizedForChannel(socket, channel)) return;
    if (!account.isAdmin && entry.message.username !== account.username) return;
    removeMessage(id);
  });

  socket.on('private:open', (targetUsername) => {
    const account = socket.data.account;
    if (!account || typeof targetUsername !== 'string') return;
    const targetSocketId = usernameToSocket.get(normalizeUsername(targetUsername));
    if (!targetSocketId || targetSocketId === socket.id) return;
    const target = onlineUsers.get(targetSocketId);
    if (!target) return;
    const channel = privateChannel(account.username, target.username);
    privateChannels.add(channel);
    socket.data.privateThreads ??= new Set();
    socket.data.privateThreads.add(channel);
    const targetSocket = io.sockets.sockets.get(targetSocketId);
    if (targetSocket) {
      targetSocket.data.privateThreads ??= new Set();
      targetSocket.data.privateThreads.add(channel);
      targetSocket.join(channel);
    }
    socket.join(channel);
    socket.emit('private:opened', {
      channel,
      username: target.username,
      peerId: target.peerId
    });
    sendHistory(socket, channel);
  });

  socket.on('call:invite', (targetUsername) => {
    const account = socket.data.account;
    if (!account || typeof targetUsername !== 'string') return;
    const targetSocketId = usernameToSocket.get(normalizeUsername(targetUsername));
    if (!targetSocketId || targetSocketId === socket.id) return;
    const target = onlineUsers.get(targetSocketId);
    if (!target) return;
    const roomId = privateChannel(account.username, target.username);
    privateChannels.add(roomId);
    socket.data.privateThreads ??= new Set();
    socket.data.privateThreads.add(roomId);
    const targetSocket = io.sockets.sockets.get(targetSocketId);
    if (!targetSocket) return;
    targetSocket.data.privateThreads ??= new Set();
    targetSocket.data.privateThreads.add(roomId);
    targetSocket.emit('call:invited', { roomId, username: account.username });
  });

  socket.on('call:join', (roomId) => {
    const account = socket.data.account;
    if (!account) return;
    const validRoom = channels.get(roomId)?.type === 'voice';
    const validPrivate = privateChannels.has(roomId)
      && isPrivateChannelForUser(roomId, account.username)
      && socket.data.privateThreads?.has(roomId);
    if (!validRoom && !validPrivate) return;

    const user = onlineUsers.get(socket.id);
    if (socket.data.callRoom) {
      socket.to(callRoomName(socket.data.callRoom)).emit('call:participant-left', { username: account.username });
      socket.leave(callRoomName(socket.data.callRoom));
    }
    socket.join(callRoomName(roomId));
    socket.data.callRoom = roomId;
    if (user) user.callRoom = roomId;
    const participants = [...(io.sockets.adapter.rooms.get(callRoomName(roomId)) || [])]
      .filter((id) => id !== socket.id)
      .map((id) => onlineUsers.get(id))
      .filter(Boolean)
      .map(({ username, peerId }) => ({ username, peerId }));
    socket.emit('call:participants', { roomId, participants });
    socket.to(callRoomName(roomId)).emit('call:participant-joined', {
      username: account.username,
      peerId: user?.peerId || null
    });
    emitUserList();
  });

  socket.on('call:leave', () => {
    const account = socket.data.account;
    if (!account || !socket.data.callRoom) return;
    socket.to(callRoomName(socket.data.callRoom)).emit('call:participant-left', { username: account.username });
    socket.leave(callRoomName(socket.data.callRoom));
    socket.data.callRoom = null;
    const user = onlineUsers.get(socket.id);
    if (user) user.callRoom = null;
    emitUserList();
  });

  socket.on('admin:settings:update', (payload = {}, callback = () => {}) => {
    if (!socket.data.account?.isAdmin) return callback({ ok: false, error: 'Yönetici izni gerekli.' });
    const name = typeof payload.name === 'string' ? payload.name.trim() : '';
    const password = typeof payload.teamPassword === 'string' ? payload.teamPassword : '';
    if (name.length < 2 || name.length > 40) {
      return callback({ ok: false, error: 'Takım adı 2-40 karakter olmalı.' });
    }
    if (password && (password.length < 4 || password.length > 64)) {
      return callback({ ok: false, error: 'Takım şifresi 4-64 karakter olmalı.' });
    }
    teamName = name;
    if (password) teamPassword = password;
    emitTeamSettings();
    callback({ ok: true });
  });

  socket.on('admin:channel:create', (payload = {}, callback = () => {}) => {
    if (!socket.data.account?.isAdmin) return callback({ ok: false, error: 'Yönetici izni gerekli.' });
    const name = typeof payload.name === 'string' ? payload.name.trim() : '';
    const type = payload.type;
    if (name.length < 2 || name.length > 32 || !['text', 'voice'].includes(type)) {
      return callback({ ok: false, error: 'Kanal adı 2-32 karakter olmalı ve tür seçilmeli.' });
    }
    if (channels.size >= MAX_CHANNELS) return callback({ ok: false, error: 'En fazla 30 kanal oluşturulabilir.' });
    if ([...channels.values()].some((channel) => channel.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) {
      return callback({ ok: false, error: 'Bu adda bir kanal zaten var.' });
    }
    const channel = { id: `group-${crypto.randomUUID()}`, name, type, fixed: false };
    channels.set(channel.id, channel);
    histories.set(channel.id, []);
    socket.join(channel.id);
    io.emit('channels:update', publicChannels());
    callback({ ok: true });
  });

  socket.on('admin:channel:delete', (channelId, callback = () => {}) => {
    if (!socket.data.account?.isAdmin) return callback({ ok: false, error: 'Yönetici izni gerekli.' });
    const channel = channels.get(channelId);
    if (!channel || channel.fixed) return callback({ ok: false, error: 'Bu kanal silinemez.' });
    for (const [socketId, user] of onlineUsers) {
      const participant = io.sockets.sockets.get(socketId);
      if (participant?.data.callRoom === channelId) {
        participant.to(callRoomName(channelId)).emit('call:participant-left', { username: user.username });
        participant.leave(callRoomName(channelId));
        participant.data.callRoom = null;
        user.callRoom = null;
      }
      participant?.leave(channelId);
    }
    channels.delete(channelId);
    cleanHistory(channelId);
    io.emit('channels:update', publicChannels());
    io.emit('channel:deleted', { id: channelId });
    emitUserList();
    callback({ ok: true });
  });

  socket.on('admin:accounts:request', () => {
    if (!socket.data.account?.isAdmin) return;
    socket.emit('accounts:update', [...accounts.values()].map(({ username }) => username));
  });

  socket.on('admin:account:password', async ({ username, password } = {}, callback = () => {}) => {
    if (!socket.data.account?.isAdmin) return callback({ ok: false, error: 'Yönetici izni gerekli.' });
    const normalized = typeof username === 'string' ? normalizeUsername(username) : '';
    if (!accounts.has(normalized)) return callback({ ok: false, error: 'Hesap bulunamadı.' });
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return callback({ ok: false, error: 'Kişisel şifre 8-128 karakter olmalı.' });
    }
    const account = accounts.get(normalized);
    account.credential = await hashPassword(password);
    callback({ ok: true });
  });

  socket.on('account:password:update', async ({ currentPassword, newPassword } = {}, callback = () => {}) => {
    const account = socket.data.account;
    if (!account || account.isAdmin) return callback({ ok: false, error: 'Bu işlem üye hesapları içindir.' });
    const record = accounts.get(normalizeUsername(account.username));
    if (!record || typeof currentPassword !== 'string'
      || !await passwordMatches(currentPassword, record.credential)) {
      return callback({ ok: false, error: 'Mevcut kişisel şifre yanlış.' });
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
      return callback({ ok: false, error: 'Yeni kişisel şifre 8-128 karakter olmalı.' });
    }
    record.credential = await hashPassword(newPassword);
    callback({ ok: true });
  });

  socket.on('disconnect', () => {
    const account = socket.data.account;
    if (!account) return;
    if (socket.data.callRoom) {
      socket.to(callRoomName(socket.data.callRoom)).emit('call:participant-left', { username: account.username });
    }
    onlineUsers.delete(socket.id);
    usernameToSocket.delete(normalizeUsername(account.username));
    emitUserList();
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`FLL Team Chat is listening on port ${PORT}`);
});
