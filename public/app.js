(() => {
  const $ = (selector) => document.querySelector(selector);
  const loginScreen = $('#login-screen');
  const appScreen = $('#app-screen');
  const loginForm = $('#login-form');
  const loginError = $('#login-error');
  const messageList = $('#messages');
  const userList = $('#user-list');
  const callPanel = $('#call-panel');
  const chatPanel = $('#chat-panel');
  const videoGrid = $('#video-grid');
  const callEmpty = $('#call-empty');
  const onlineCount = $('#online-count');

  let socket;
  let peer;
  let myStream;
  let screenStream;
  let currentUsername = '';
  let activeChannel = 'general';
  let activeCallRoom = null;
  let activePrivateUser = null;
  let localVideoEnabled = true;
  let localAudioEnabled = true;
  const users = new Map();
  const calls = new Map();
  const connectingPeers = new Set();
  const mediaElements = new Map();
  const callUsernames = new Map();

  const channelTitle = {
    general: 'Genel Sohbet',
    'meeting-1': 'Toplantı Odası 1',
    'meeting-2': 'Toplantı Odası 2'
  };

  function showLoginError(message) {
    loginError.textContent = message || '';
  }

  function clearMessages() {
    messageList.replaceChildren();
  }

  function renderMessage(message) {
    const article = document.createElement('article');
    article.className = 'flex gap-3';
    const avatar = document.createElement('div');
    avatar.className = 'grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#394064] text-sm font-semibold';
    avatar.textContent = message.username.slice(0, 1).toUpperCase();
    const body = document.createElement('div');
    body.className = 'min-w-0 flex-1';
    const meta = document.createElement('div');
    meta.className = 'mb-1 flex items-baseline gap-2';
    const name = document.createElement('span');
    name.className = 'text-sm font-semibold';
    name.textContent = message.username;
    const time = document.createElement('time');
    time.className = 'text-xs text-muted';
    time.dateTime = new Date(message.timestamp).toISOString();
    time.textContent = new Date(message.timestamp).toLocaleTimeString('tr-TR', {
      hour: '2-digit',
      minute: '2-digit'
    });
    const text = document.createElement('p');
    text.className = 'whitespace-pre-wrap break-words text-sm leading-6 text-slate-300';
    text.textContent = message.text;
    meta.append(name, time);
    body.append(meta, text);
    article.append(avatar, body);
    messageList.append(article);
    messageList.scrollTop = messageList.scrollHeight;
  }

  function openChannel(channel, title, privateUser = null) {
    if (activeCallRoom) leaveCall();
    activeChannel = channel;
    activePrivateUser = privateUser;
    $('#channel-title').textContent = title;
    $('#channel-subtitle').textContent = privateUser ? 'Özel mesaj' : 'Takımınla yazış';
    $('#header-icon').textContent = privateUser ? '@' : '#';
    $('#message-input').placeholder = `${title} kanalına mesaj gönder`;
    $('#direct-call-controls').classList.toggle('hidden', !privateUser);
    $('#direct-call-controls').classList.toggle('flex', Boolean(privateUser));
    clearMessages();
    if (channel === 'general') {
      socket.emit('chat:history:request', channel);
    } else if (privateUser) {
      socket.emit('private:open', privateUser);
    }
    document.querySelectorAll('.channel-btn, .user-btn').forEach((button) => {
      button.classList.remove('bg-elevated', 'text-white');
    });
  }

  function addVideoTile(id, label, stream, isLocal = false) {
    let tile = mediaElements.get(id);
    if (!tile) {
      tile = document.createElement('div');
      tile.className = 'video-tile relative aspect-video overflow-hidden rounded-2xl border border-white/10 bg-panel';
      const video = document.createElement('video');
      video.autoplay = true;
      video.playsInline = true;
      video.className = 'h-full w-full';
      if (isLocal) video.muted = true;
      const caption = document.createElement('span');
      caption.className = 'absolute bottom-3 left-3 rounded-md bg-black/60 px-2 py-1 text-xs';
      caption.textContent = label;
      tile.append(video, caption);
      videoGrid.append(tile);
      mediaElements.set(id, tile);
    }
    tile.querySelector('video').srcObject = stream;
    callEmpty.classList.add('hidden');
  }

  function removeVideoTile(id) {
    mediaElements.get(id)?.remove();
    mediaElements.delete(id);
    if (!mediaElements.size) callEmpty.classList.remove('hidden');
  }

  async function ensureMedia() {
    if (myStream) return myStream;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Tarayıcı ses ve görüntü erişimini desteklemiyor. HTTPS bağlantısı kullanın.');
    }
    myStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    addVideoTile('local', `${currentUsername} (siz)`, myStream, true);
    return myStream;
  }

  function connectToPeer(peerId, remoteUsername) {
    if (!peer || !peerId || peerId === peer.id || calls.has(peerId)
      || connectingPeers.has(peerId)
      || currentUsername.toLowerCase().localeCompare(remoteUsername.toLowerCase()) > 0) return;
    connectingPeers.add(peerId);
    ensureMedia()
      .then((stream) => {
        const call = peer.call(peerId, stream, { metadata: { username: currentUsername } });
        if (call) {
          callUsernames.set(peerId, remoteUsername);
          attachCall(call, remoteUsername);
        } else {
          connectingPeers.delete(peerId);
        }
      })
      .catch((error) => {
        connectingPeers.delete(peerId);
        window.alert(error.message);
      });
  }

  function attachCall(call, remoteUsername) {
    calls.set(call.peer, call);
    callUsernames.set(call.peer, remoteUsername);
    call.on('stream', (stream) => addVideoTile(call.peer, remoteUsername, stream));
    call.on('close', () => {
      calls.delete(call.peer);
      connectingPeers.delete(call.peer);
      callUsernames.delete(call.peer);
      removeVideoTile(call.peer);
    });
    call.on('error', () => {
      calls.delete(call.peer);
      connectingPeers.delete(call.peer);
      callUsernames.delete(call.peer);
      removeVideoTile(call.peer);
    });
  }

  async function joinCall(roomId, title, video = true) {
    if (activeCallRoom === roomId) return true;
    await leaveCall(false);
    try {
      await ensureMedia();
      if (!video) {
        localVideoEnabled = false;
        myStream.getVideoTracks().forEach((track) => { track.enabled = false; });
        $('#camera-btn').classList.add('bg-rose-600');
      }
      activeCallRoom = roomId;
      $('#channel-title').textContent = title;
      $('#channel-subtitle').textContent = 'Sesli ve görüntülü görüşme';
      $('#header-icon').textContent = '◖';
      chatPanel.classList.add('hidden');
      callPanel.classList.remove('hidden');
      callPanel.classList.add('flex');
      socket.emit('call:join', roomId);
      return true;
    } catch (error) {
      window.alert(`Mikrofon/kamera erişilemedi: ${error.message}`);
      return false;
    }
  }

  async function leaveCall(notify = true) {
    if (notify && activeCallRoom) socket.emit('call:leave');
    activeCallRoom = null;
    for (const call of calls.values()) call.close();
    calls.clear();
    connectingPeers.clear();
    callUsernames.clear();
    for (const id of [...mediaElements.keys()]) {
      if (id !== 'local') removeVideoTile(id);
    }
    if (screenStream) {
      screenStream.getTracks().forEach((track) => track.stop());
      screenStream = null;
    }
    if (myStream) {
      myStream.getTracks().forEach((track) => track.stop());
      myStream = null;
    }
    mediaElements.clear();
    videoGrid.replaceChildren();
    callEmpty.classList.remove('hidden');
    callPanel.classList.add('hidden');
    callPanel.classList.remove('flex');
    chatPanel.classList.remove('hidden');
    $('#mic-btn').classList.remove('bg-rose-600');
    $('#camera-btn').classList.remove('bg-rose-600');
    $('#mic-btn').title = 'Mikrofonu sustur';
    $('#camera-btn').title = 'Kamerayı kapat';
    localAudioEnabled = true;
    localVideoEnabled = true;
    $('#channel-title').textContent = activePrivateUser || channelTitle[activeChannel] || 'Genel Sohbet';
    $('#channel-subtitle').textContent = activePrivateUser ? 'Özel mesaj' : 'Takımınla yazış';
    $('#header-icon').textContent = activePrivateUser ? '@' : '#';
    $('#direct-call-controls').classList.toggle('hidden', !activePrivateUser);
    $('#direct-call-controls').classList.toggle('flex', Boolean(activePrivateUser));
  }

  function renderUsers(list) {
    users.clear();
    list.forEach((user) => users.set(user.username.toLowerCase(), user));
    onlineCount.textContent = String(list.length);
    userList.replaceChildren();
    list.filter((user) => user.username !== currentUsername).forEach((user) => {
      const button = document.createElement('button');
      button.className = 'user-btn flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-elevated';
      const avatar = document.createElement('span');
      avatar.className = 'grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#394064] text-xs font-semibold';
      avatar.textContent = user.username.slice(0, 1).toUpperCase();
      const info = document.createElement('span');
      info.className = 'min-w-0 flex-1';
      const name = document.createElement('span');
      name.className = 'block truncate text-sm text-slate-300';
      name.textContent = user.username;
      const presence = document.createElement('span');
      presence.className = 'block text-[11px] text-muted';
      presence.textContent = user.callRoom ? 'Görüşmede' : 'Çevrimiçi';
      info.append(name, presence);
      button.append(avatar, info);
      button.addEventListener('click', () => openChannel(
        privateChannelId(currentUsername, user.username),
        user.username,
        user.username
      ));
      userList.append(button);
    });
  }

  function privateChannelId(first, second) {
    return `private:${[first.toLowerCase(), second.toLowerCase()].sort().join(':')}`;
  }

  loginForm.addEventListener('submit', (event) => {
    event.preventDefault();
    showLoginError('');
    currentUsername = $('#username-input').value.trim();
    socket = window.io({
      auth: {
        username: currentUsername,
        password: $('#password-input').value
      }
    });
    socket.on('connect', () => {
      loginScreen.classList.add('hidden');
      appScreen.classList.remove('hidden');
      $('#self-name').textContent = currentUsername;
      $('#self-avatar').textContent = currentUsername.slice(0, 1).toUpperCase();
      $('#connection-status').innerHTML = '<span class="h-2 w-2 rounded-full bg-emerald-400"></span>Bağlı';
      if (window.Peer) {
        peer = new window.Peer(undefined, {
          host: window.location.hostname,
          port: Number(window.location.port) || (window.location.protocol === 'https:' ? 443 : 80),
          path: '/peerjs',
          secure: window.location.protocol === 'https:'
        });
        peer.on('open', (id) => socket.emit('peer:register', id));
        peer.on('call', async (call) => {
          try {
            const stream = await ensureMedia();
            call.answer(stream);
            const caller = users.get((call.metadata?.username || '').toLowerCase());
            attachCall(call, caller?.username || call.metadata?.username || 'Ekip üyesi');
          } catch (error) {
            window.alert(`Görüşme başlatılamadı: ${error.message}`);
          }
        });
        peer.on('error', (error) => console.error('Peer bağlantı hatası:', error));
      }
    });
    socket.on('connect_error', (error) => {
      showLoginError(error.message);
      socket.disconnect();
    });
    socket.on('disconnect', () => {
      $('#connection-status').innerHTML = '<span class="h-2 w-2 rounded-full bg-rose-400"></span>Bağlantı kesildi';
    });
    socket.on('users:update', renderUsers);
    socket.on('chat:history', ({ channel, messages }) => {
      if (channel !== activeChannel) return;
      clearMessages();
      messages.forEach(renderMessage);
    });
    socket.on('chat:message', ({ channel, message }) => {
      if (channel === activeChannel) renderMessage(message);
    });
    socket.on('call:participants', ({ participants }) => {
      participants.forEach(({ username, peerId }) => connectToPeer(peerId, username));
    });
    socket.on('call:participant-joined', ({ username, peerId }) => {
      connectToPeer(peerId, username);
    });
    socket.on('call:participant-updated', ({ username, peerId }) => {
      connectToPeer(peerId, username);
    });
    socket.on('call:participant-left', ({ username }) => {
      for (const [peerId, callUsername] of callUsernames) {
        if (callUsername.toLowerCase() === username.toLowerCase()) {
          calls.get(peerId)?.close();
          calls.delete(peerId);
          callUsernames.delete(peerId);
          removeVideoTile(peerId);
        }
      }
    });
    socket.on('call:invited', async ({ roomId, username }) => {
      if (!window.confirm(`${username} sizinle özel bir görüşme başlatmak istiyor. Katılsın mı?`)) return;
      const peerUser = users.get(username.toLowerCase());
      await joinCall(roomId, `${username} ile görüşme`, true);
      if (peerUser?.peerId) connectToPeer(peerUser.peerId, username);
    });
  });

  document.querySelectorAll('.channel-btn').forEach((button) => {
    button.addEventListener('click', () => openChannel('general', 'Genel Sohbet'));
  });
  document.querySelectorAll('.call-room-btn').forEach((button) => {
    button.addEventListener('click', () => {
      const id = button.dataset.callRoom;
      joinCall(id, channelTitle[id]);
    });
  });

  $('#message-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = $('#message-input');
    const text = input.value.trim();
    if (!text || !socket?.connected) return;
    if (activeChannel === 'general' || activePrivateUser) {
      socket.emit('chat:send', { channel: activeChannel, text });
      input.value = '';
    }
  });

  $('#mic-btn').addEventListener('click', () => {
    localAudioEnabled = !localAudioEnabled;
    myStream?.getAudioTracks().forEach((track) => { track.enabled = localAudioEnabled; });
    $('#mic-btn').classList.toggle('bg-rose-600', !localAudioEnabled);
    $('#mic-btn').title = localAudioEnabled ? 'Mikrofonu sustur' : 'Mikrofon sesini aç';
  });

  $('#camera-btn').addEventListener('click', () => {
    localVideoEnabled = !localVideoEnabled;
    myStream?.getVideoTracks().forEach((track) => { track.enabled = localVideoEnabled; });
    $('#camera-btn').classList.toggle('bg-rose-600', !localVideoEnabled);
    $('#camera-btn').title = localVideoEnabled ? 'Kamerayı kapat' : 'Kamerayı aç';
  });

  $('#screen-btn').addEventListener('click', async () => {
    if (!activeCallRoom) return;
    try {
      if (!screenStream) {
        screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const screenTrack = screenStream.getVideoTracks()[0];
        addVideoTile('local', `${currentUsername} (ekran)`, screenStream, true);
        for (const call of calls.values()) {
          const sender = call.peerConnection.getSenders().find((item) => item.track?.kind === 'video');
          if (sender) await sender.replaceTrack(screenTrack);
        }
        screenTrack.addEventListener('ended', async () => {
          if (!screenStream) return;
          screenStream.getTracks().forEach((track) => track.stop());
          screenStream = null;
          if (myStream) {
            addVideoTile('local', `${currentUsername} (siz)`, myStream, true);
            for (const call of calls.values()) {
              const sender = call.peerConnection.getSenders().find((item) => item.track?.kind === 'video');
              if (sender) await sender.replaceTrack(myStream.getVideoTracks()[0]);
            }
          }
        }, { once: true });
      } else {
        screenStream.getTracks().forEach((track) => track.stop());
      }
    } catch (error) {
      if (error.name !== 'NotAllowedError') window.alert(`Ekran paylaşılamadı: ${error.message}`);
    }
  });

  $('#leave-call-btn').addEventListener('click', () => leaveCall());
  $('#voice-call-btn').addEventListener('click', async () => {
    if (!activePrivateUser) return;
    const roomId = privateChannelId(currentUsername, activePrivateUser);
    if (await joinCall(roomId, `${activePrivateUser} ile görüşme`, false)) {
      socket.emit('call:invite', activePrivateUser);
    }
  });
  $('#video-call-btn').addEventListener('click', async () => {
    if (!activePrivateUser) return;
    const roomId = privateChannelId(currentUsername, activePrivateUser);
    if (await joinCall(roomId, `${activePrivateUser} ile görüşme`, true)) {
      socket.emit('call:invite', activePrivateUser);
    }
  });
  $('#logout-btn').addEventListener('click', async () => {
    await leaveCall();
    peer?.destroy();
    socket?.disconnect();
    socket = null;
    peer = null;
    appScreen.classList.add('hidden');
    loginScreen.classList.remove('hidden');
    loginForm.reset();
    showLoginError('');
  });
})();
