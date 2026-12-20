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
  let authDetails;
  let isAdmin = false;
  let adminLogin = false;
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
  const channelMap = new Map();

  function showLoginError(message) {
    loginError.textContent = message || '';
  }

  function clearMessages() {
    messageList.replaceChildren();
  }

  function formatBytes(bytes) {
    return bytes < 1024 * 1024
      ? `${Math.max(1, Math.round(bytes / 1024))} KB`
      : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function renderMessage(message, channel) {
    const article = document.createElement('article');
    article.className = 'flex gap-3';
    article.dataset.messageId = message.id;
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
    meta.append(name, time);
    body.append(meta);

    if (message.text) {
      const text = document.createElement('p');
      text.className = 'whitespace-pre-wrap break-words text-sm leading-6 text-slate-300';
      text.textContent = message.text;
      body.append(text);
    }

    for (const file of message.files || []) {
      const link = document.createElement('a');
      link.className = 'mt-2 inline-flex max-w-full items-center gap-2 rounded-lg border border-white/10 bg-panel px-3 py-2 text-sm text-violet-300 hover:bg-elevated';
      link.href = `data:${file.type};base64,${file.data}`;
      link.download = file.name;
      link.textContent = `↓ ${file.name} · ${formatBytes(file.size)}`;
      body.append(link);
    }

    if (isAdmin || message.username === currentUsername) {
      const removeButton = document.createElement('button');
      removeButton.className = 'mt-2 text-xs text-muted hover:text-rose-400';
      removeButton.textContent = 'Mesajı sil';
      removeButton.addEventListener('click', () => {
        socket.emit('chat:message:delete', { channel, id: message.id });
      });
      body.append(removeButton);
    }
    article.append(avatar, body);
    messageList.append(article);
    messageList.scrollTop = messageList.scrollHeight;
  }

  function privateChannelId(first, second) {
    return `private:${[first.toLowerCase(), second.toLowerCase()].sort().join(':')}`;
  }

  function openChannel(channel, title, privateUser = null) {
    if (activeCallRoom) leaveCall();
    activeChannel = channel;
    activePrivateUser = privateUser;
    $('#channel-title').textContent = title;
    $('#channel-subtitle').textContent = privateUser ? 'Özel mesaj' : 'Takım sohbeti';
    $('#header-icon').textContent = privateUser ? '@' : (channelMap.get(channel)?.type === 'voice' ? '◖' : '#');
    $('#message-input').placeholder = `${title} kanalına mesaj gönder`;
    $('#direct-call-controls').classList.toggle('hidden', !privateUser);
    $('#direct-call-controls').classList.toggle('flex', Boolean(privateUser));
    $('#group-call-btn').classList.toggle('hidden', channelMap.get(channel)?.type !== 'voice');
    clearMessages();
    if (!socket?.connected) return;
    if (privateUser) socket.emit('private:open', privateUser);
    else socket.emit('channel:join', channel);
    document.querySelectorAll('.channel-btn, .user-btn').forEach((button) => {
      button.classList.remove('bg-elevated', 'text-white');
    });
  }

  function renderChannels(channels) {
    channelMap.clear();
    channels.forEach((channel) => channelMap.set(channel.id, channel));
    const textList = $('#text-channels');
    const voiceList = $('#voice-channels');
    textList.replaceChildren();
    voiceList.replaceChildren();
    for (const channel of channels) {
      const button = document.createElement('button');
      button.className = 'channel-btn mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-slate-300 transition hover:bg-elevated';
      const icon = document.createElement('span');
      icon.className = 'text-lg text-muted';
      icon.textContent = channel.type === 'voice' ? '◖' : '#';
      const label = document.createElement('span');
      label.className = 'min-w-0 flex-1 truncate';
      label.textContent = channel.name;
      button.append(icon, label);
      if (isAdmin && channel.id !== 'general' && !channel.fixed) {
        const remove = document.createElement('span');
        remove.className = 'text-xs text-muted hover:text-rose-400';
        remove.textContent = '×';
        remove.title = 'Grubu sil';
        remove.addEventListener('click', (event) => {
          event.stopPropagation();
          socket.emit('admin:channel:delete', channel.id, handleResult);
        });
        button.append(remove);
      }
      button.addEventListener('click', () => openChannel(channel.id, channel.name));
      (channel.type === 'voice' ? voiceList : textList).append(button);
    }
    if (!channelMap.has(activeChannel)) openChannel('general', channelMap.get('general')?.name || 'Genel Sohbet');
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
      throw new Error('Tarayıcı ses ve görüntü erişimini desteklemiyor. HTTPS kullanın.');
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
        if (call) attachCall(call, remoteUsername);
        else connectingPeers.delete(peerId);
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
    localAudioEnabled = true;
    localVideoEnabled = true;
    $('#channel-title').textContent = activePrivateUser
      || channelMap.get(activeChannel)?.name
      || 'Genel Sohbet';
    $('#channel-subtitle').textContent = activePrivateUser ? 'Özel mesaj' : 'Takım sohbeti';
    $('#header-icon').textContent = activePrivateUser ? '@' : (channelMap.get(activeChannel)?.type === 'voice' ? '◖' : '#');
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
      name.textContent = `${user.username}${user.isAdmin ? ' · yönetici' : ''}`;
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

  function handleResult(result) {
    if (!result?.ok) window.alert(result?.error || 'İşlem tamamlanamadı.');
    else window.alert('Kaydedildi.');
  }

  function renderAccounts(names) {
    const select = $('#account-select');
    select.replaceChildren();
    if (!names.length) {
      const option = document.createElement('option');
      option.textContent = 'Henüz üye hesabı yok';
      option.value = '';
      select.append(option);
      return;
    }
    names.forEach((name) => {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      select.append(option);
    });
  }

  function resetSocketState() {
    if (activeCallRoom) leaveCall(false);
    appScreen.classList.add('hidden');
    loginScreen.classList.remove('hidden');
    $('#admin-panel').classList.add('hidden');
    currentUsername = '';
    isAdmin = false;
  }

  function setupSocketEvents() {
    socket.on('connect', () => {
      $('#connection-status').innerHTML = '<span class="h-2 w-2 rounded-full bg-emerald-400"></span>Bağlı';
      socket.emit('auth:login', authDetails, (result) => {
        if (!result?.ok) {
          showLoginError(result?.error || 'Giriş yapılamadı.');
          socket.disconnect();
          return;
        }
        currentUsername = result.username;
        isAdmin = result.isAdmin;
        $('#team-name').textContent = result.teamName;
        $('#team-name-input').value = result.teamName;
        $('#self-name').textContent = currentUsername;
        $('#self-avatar').textContent = currentUsername.slice(0, 1).toUpperCase();
        $('#admin-open').classList.toggle('hidden', !isAdmin);
        $('#account-open').classList.toggle('hidden', isAdmin);
        loginScreen.classList.add('hidden');
        appScreen.classList.remove('hidden');
        renderChannels(result.channels);
        if (activeChannel !== 'general') socket.emit('channel:join', activeChannel);
        if (activePrivateUser) socket.emit('private:open', activePrivateUser);
        if (peer?.id) socket.emit('peer:register', peer.id);
        if (!peer && window.Peer) {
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
              const name = call.metadata?.username || 'Ekip üyesi';
              attachCall(call, users.get(name.toLowerCase())?.username || name);
            } catch (error) {
              window.alert(`Görüşme başlatılamadı: ${error.message}`);
            }
          });
          peer.on('error', (error) => console.error('Peer bağlantı hatası:', error));
        }
      });
    });
    socket.on('connect_error', (error) => showLoginError(error.message));
    socket.on('disconnect', () => {
      $('#connection-status').innerHTML = '<span class="h-2 w-2 rounded-full bg-rose-400"></span>Bağlantı kesildi';
      if (appScreen.classList.contains('hidden')) return;
      window.setTimeout(() => {
        if (!socket.connected) resetSocketState();
      }, 1000);
    });
    socket.on('users:update', renderUsers);
    socket.on('team:update', ({ name }) => {
      $('#team-name').textContent = name;
      $('#team-name-input').value = name;
      document.title = `${name} · Sohbet`;
    });
    socket.on('channels:update', renderChannels);
    socket.on('channel:deleted', ({ id }) => {
      if (activeChannel === id) openChannel('general', channelMap.get('general')?.name || 'Genel Sohbet');
    });
    socket.on('chat:history', ({ channel, messages }) => {
      if (channel !== activeChannel) return;
      clearMessages();
      messages.forEach((message) => renderMessage(message, channel));
    });
    socket.on('chat:message', ({ channel, message }) => {
      if (channel === activeChannel) renderMessage(message, channel);
    });
    socket.on('chat:message-deleted', ({ channel, id }) => {
      if (channel !== activeChannel) return;
      const message = [...messageList.children].find((item) => item.dataset.messageId === id);
      message?.remove();
    });
    socket.on('accounts:update', renderAccounts);
    socket.on('call:participants', ({ participants }) => {
      participants.forEach(({ username, peerId }) => connectToPeer(peerId, username));
    });
    socket.on('call:participant-joined', ({ username, peerId }) => connectToPeer(peerId, username));
    socket.on('call:participant-updated', ({ username, peerId }) => connectToPeer(peerId, username));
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
      if (await joinCall(roomId, `${username} ile görüşme`, true) && peerUser?.peerId) {
        connectToPeer(peerUser.peerId, username);
      }
    });
  }

  $('#admin-mode').addEventListener('change', (event) => {
    adminLogin = event.target.checked;
    $('#team-password-wrap').classList.toggle('hidden', adminLogin);
    $('#team-password-input').required = !adminLogin;
    $('#password-label').textContent = adminLogin ? 'Yönetici Şifresi' : 'Kişisel Şifre';
    $('#username-input').value = adminLogin ? 'admin' : '';
    $('#username-input').readOnly = adminLogin;
  });

  loginForm.addEventListener('submit', (event) => {
    event.preventDefault();
    showLoginError('');
    authDetails = adminLogin
      ? { username: 'admin', password: $('#password-input').value, isAdmin: true }
      : {
        username: $('#username-input').value.trim(),
        teamPassword: $('#team-password-input').value,
        password: $('#password-input').value
      };
    if (!socket) {
      socket = window.io({ autoConnect: false });
      setupSocketEvents();
    }
    if (socket.connected) socket.disconnect();
    socket.connect();
  });

  document.querySelectorAll('.channel-btn').forEach((button) => {
    button.addEventListener('click', () => openChannel('general', 'Genel Sohbet'));
  });
  document.querySelectorAll('.call-room-btn').forEach((button) => {
    button.addEventListener('click', () => {
      const channel = channelMap.get(button.dataset.callRoom);
      if (channel) {
        openChannel(channel.id, channel.name);
        joinCall(channel.id, channel.name);
      }
    });
  });

  $('#group-call-btn').addEventListener('click', () => {
    const channel = channelMap.get(activeChannel);
    if (channel?.type === 'voice') joinCall(channel.id, channel.name);
  });

  $('#message-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('#message-input');
    const text = input.value.trim();
    const file = $('#file-input').files[0];
    if ((!text && !file) || !socket?.connected) return;
    const files = [];
    if (file) {
      if (file.size > 3 * 1024 * 1024) {
        window.alert('Tek seferde en fazla 3 MB dosya paylaşabilirsiniz.');
        return;
      }
      let data;
      try {
        data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(new Error('Dosya okunamadı.'));
          reader.readAsDataURL(file);
        });
      } catch (error) {
        window.alert(error.message);
        return;
      }
      files.push({ name: file.name, type: file.type || 'application/octet-stream', data });
    }
    const channel = activeChannel;
    if (channel === 'general' || activePrivateUser || channelMap.has(channel)) {
      socket.emit('chat:send', { channel, text, files });
      input.value = '';
      $('#file-input').value = '';
      $('#file-name').textContent = '';
    }
  });

  $('#file-input').addEventListener('change', (event) => {
    const file = event.target.files[0];
    $('#file-name').textContent = file ? file.name : '';
  });

  $('#mic-btn').addEventListener('click', () => {
    localAudioEnabled = !localAudioEnabled;
    myStream?.getAudioTracks().forEach((track) => { track.enabled = localAudioEnabled; });
    $('#mic-btn').classList.toggle('bg-rose-600', !localAudioEnabled);
  });
  $('#camera-btn').addEventListener('click', () => {
    localVideoEnabled = !localVideoEnabled;
    myStream?.getVideoTracks().forEach((track) => { track.enabled = localVideoEnabled; });
    $('#camera-btn').classList.toggle('bg-rose-600', !localVideoEnabled);
  });
  $('#screen-btn').addEventListener('click', async () => {
    if (!activeCallRoom) return;
    try {
      if (!screenStream) {
        screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const track = screenStream.getVideoTracks()[0];
        addVideoTile('local', `${currentUsername} (ekran)`, screenStream, true);
        for (const call of calls.values()) {
          const sender = call.peerConnection.getSenders().find((item) => item.track?.kind === 'video');
          if (sender) await sender.replaceTrack(track);
        }
        track.addEventListener('ended', async () => {
          if (!screenStream) return;
          screenStream.getTracks().forEach((item) => item.stop());
          screenStream = null;
          if (!myStream) return;
          addVideoTile('local', `${currentUsername} (siz)`, myStream, true);
          for (const call of calls.values()) {
            const sender = call.peerConnection.getSenders().find((item) => item.track?.kind === 'video');
            if (sender) await sender.replaceTrack(myStream.getVideoTracks()[0]);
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
    peer = null;
    authDetails = null;
    socket?.disconnect();
    socket = null;
    resetSocketState();
    loginForm.reset();
    $('#username-input').readOnly = false;
    $('#admin-mode').checked = false;
    $('#team-password-wrap').classList.remove('hidden');
    $('#team-password-input').required = true;
    $('#password-label').textContent = 'Kişisel Şifre';
    adminLogin = false;
    showLoginError('');
  });

  $('#admin-open').addEventListener('click', () => {
    $('#admin-panel').classList.remove('hidden');
    socket.emit('admin:accounts:request');
  });
  $('#admin-close').addEventListener('click', () => $('#admin-panel').classList.add('hidden'));
  $('#settings-form').addEventListener('submit', (event) => {
    event.preventDefault();
    socket.emit('admin:settings:update', {
      name: $('#team-name-input').value,
      teamPassword: $('#new-team-password').value
    }, (result) => {
      if (!result?.ok) return handleResult(result);
      $('#new-team-password').value = '';
      window.alert('Takım ayarları güncellendi.');
    });
  });
  $('#channel-form').addEventListener('submit', (event) => {
    event.preventDefault();
    socket.emit('admin:channel:create', {
      name: $('#new-channel-name').value,
      type: $('#new-channel-type').value
    }, (result) => {
      if (result?.ok) $('#new-channel-name').value = '';
      handleResult(result);
    });
  });
  $('#admin-password-form').addEventListener('submit', (event) => {
    event.preventDefault();
    socket.emit('admin:account:password', {
      username: $('#account-select').value,
      password: $('#reset-user-password').value
    }, (result) => {
      if (result?.ok) $('#reset-user-password').value = '';
      handleResult(result);
    });
  });
  $('#account-open').addEventListener('click', () => $('#account-panel').classList.remove('hidden'));
  $('#account-close').addEventListener('click', () => $('#account-panel').classList.add('hidden'));
  $('#account-password-form').addEventListener('submit', (event) => {
    event.preventDefault();
    socket.emit('account:password:update', {
      currentPassword: $('#current-password').value,
      newPassword: $('#new-password').value
    }, (result) => {
      if (result?.ok) {
        $('#account-password-form').reset();
        window.alert('Kişisel şifre güncellendi.');
      } else handleResult(result);
    });
  });
})();
