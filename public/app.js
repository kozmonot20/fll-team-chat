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
  let allowMemberChannels = false;
  let replyTarget = null;
  let bonusAttachments = 0;
  let spinNextAt = 0;
  let spinInProgress = false;
  let sendingMessage = false;
  let toastTimer;
  let localVideoEnabled = true;
  let localAudioEnabled = true;
  const users = new Map();
  const calls = new Map();
  const connectingPeers = new Set();
  const mediaElements = new Map();
  const callUsernames = new Map();
  const channelMap = new Map();
  const messageData = new Map();

  function showLoginError(message) {
    loginError.textContent = message || '';
  }

  function clearMessages() {
    messageList.replaceChildren();
    messageData.clear();
  }

  function formatBytes(bytes) {
    return bytes < 1024 * 1024
      ? `${Math.max(1, Math.round(bytes / 1024))} KB`
      : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function showToast(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.remove('hidden', 'toast-in');
    void toast.offsetWidth;
    toast.classList.add('toast-in');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.add('hidden'), 4200);
  }

  function celebrateTeam(username) {
    showToast(`🎉 ${username} takım için konfeti kazandı! 🎉`);
    const layer = document.createElement('div');
    layer.className = 'pointer-events-none fixed inset-0 z-30 overflow-hidden';
    const colors = ['#7c6cf2', '#d946ef', '#22d3ee', '#f59e0b', '#34d399'];
    for (let index = 0; index < 36; index += 1) {
      const piece = document.createElement('span');
      piece.className = 'confetti-piece';
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.backgroundColor = colors[index % colors.length];
      piece.style.animationDelay = `${Math.random() * 0.7}s`;
      layer.append(piece);
    }
    document.body.append(layer);
    window.setTimeout(() => layer.remove(), 3400);
  }

  function setConnectionStatus(connected) {
    const indicator = document.createElement('span');
    indicator.className = `h-2 w-2 rounded-full ${connected ? 'bg-emerald-400' : 'bg-rose-400'}`;
    const status = $('#connection-status');
    status.replaceChildren(indicator, document.createTextNode(connected ? 'Bağlı' : 'Bağlantı kesildi'));
    status.classList.toggle('text-emerald-400', connected);
    status.classList.toggle('text-rose-400', !connected);
  }

  function applyMessageFilter() {
    const query = $('#message-search').value.trim().toLocaleLowerCase('tr');
    [...messageList.children].forEach((article) => {
      article.classList.toggle('hidden', query && !article.dataset.searchText.includes(query));
    });
  }

  function renderReactions(container, message, channel) {
    container.replaceChildren();
    for (const emoji of ['👍', '❤️', '🚀', '😂']) {
      const reactors = message.reactions?.[emoji] || [];
      const button = document.createElement('button');
      button.className = `rounded-md px-1.5 py-0.5 text-xs hover:bg-elevated ${reactors.includes(currentUsername) ? 'bg-violet-500/20 text-violet-300' : 'text-muted'}`;
      button.textContent = `${emoji}${reactors.length ? ` ${reactors.length}` : ''}`;
      button.setAttribute('aria-label', `${emoji} tepkisi, ${reactors.length} kişi`);
      button.addEventListener('click', () => {
        socket.emit('chat:message:reaction', { channel, id: message.id, emoji });
      });
      container.append(button);
    }
  }

  function renderMessage(message, channel) {
    const article = document.createElement('article');
    article.className = `flex gap-3 ${message.system ? 'rounded-xl border border-violet-400/10 bg-panel/40 p-3' : ''}`;
    article.dataset.messageId = message.id;
    article.dataset.searchText = [message.username, message.text, ...(message.files || []).map((file) => file.name)]
      .join(' ')
      .toLocaleLowerCase('tr');
    messageData.set(message.id, message);
    const avatar = document.createElement('div');
    avatar.className = 'grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#394064] text-sm font-semibold';
    avatar.textContent = message.system ? '✦' : message.username.slice(0, 1).toUpperCase();
    const body = document.createElement('div');
    body.className = 'min-w-0 flex-1';
    const meta = document.createElement('div');
    meta.className = 'mb-1 flex items-baseline gap-2';
    const name = document.createElement('span');
    name.className = 'text-sm font-semibold';
    if (message.badge === 'gold') name.classList.add('text-amber-300');
    if (message.badge === 'neon') name.classList.add('text-cyan-300');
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

    if (message.replyTo) {
      const quote = document.createElement('div');
      quote.className = 'mb-2 border-l-2 border-violet-400/60 pl-2 text-xs text-muted';
      const quoteAuthor = document.createElement('span');
      quoteAuthor.className = 'font-semibold text-slate-300';
      quoteAuthor.textContent = message.replyTo.username;
      const quoteText = document.createElement('p');
      quoteText.className = 'truncate';
      quoteText.textContent = message.replyTo.text || 'Ek dosya / mesaj';
      quote.append(quoteAuthor, quoteText);
      body.append(quote);
    }

    if (message.text) {
      const text = document.createElement('p');
      text.className = 'whitespace-pre-wrap break-words text-sm leading-6 text-slate-300';
      text.textContent = message.text;
      body.append(text);
    }

    for (const file of message.files || []) {
      const link = document.createElement('a');
      const imageType = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);
      link.className = `mt-2 flex max-w-sm ${imageType ? 'flex-col items-start' : 'items-center'} gap-2 rounded-lg border border-white/10 bg-panel px-3 py-2 text-sm text-violet-300 hover:bg-elevated`;
      link.href = `data:${imageType ? file.type : 'application/octet-stream'};base64,${file.data}`;
      link.download = file.name;
      if (imageType) {
        const preview = document.createElement('img');
        preview.className = 'max-h-64 max-w-full rounded-md object-contain';
        preview.src = `data:${file.type};base64,${file.data}`;
        preview.alt = file.name;
        const caption = document.createElement('span');
        caption.textContent = `↓ ${file.name} · ${formatBytes(file.size)}`;
        link.append(preview, caption);
      } else {
        link.textContent = `↓ ${file.name} · ${formatBytes(file.size)}`;
      }
      body.append(link);
    }

    if (!message.system) {
      const actions = document.createElement('div');
      actions.className = 'mt-2 flex flex-wrap items-center gap-1';
      const reactions = document.createElement('div');
      reactions.className = 'flex flex-wrap gap-1';
      renderReactions(reactions, message, channel);
      actions.append(reactions);
      const replyButton = document.createElement('button');
      replyButton.className = 'ml-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-elevated hover:text-white';
      replyButton.textContent = 'Yanıtla';
      replyButton.addEventListener('click', () => {
        replyTarget = { id: message.id, username: message.username, text: message.text || 'Dosya' };
        $('#reply-preview-text').textContent = `${replyTarget.username}: ${replyTarget.text}`;
        $('#reply-preview').classList.remove('hidden');
        $('#reply-preview').classList.add('flex');
        $('#message-input').focus();
      });
      actions.append(replyButton);
      body.append(actions);
    }

    if (!message.system && (isAdmin || message.username === currentUsername)) {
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
    applyMessageFilter();
    messageList.scrollTop = messageList.scrollHeight;
  }

  function renderStats(stats) {
    if (!stats) return;
    const setBar = (valueId, barId, label, used, limit) => {
      $(`#${valueId}`).textContent = label;
      $(`#${barId}`).style.width = `${Math.min(100, Math.max(0, (used / limit) * 100))}%`;
    };
    setBar('stats-messages', 'stats-messages-bar',
      `${stats.messages.remaining} / ${stats.messages.limit}`, stats.messages.used, stats.messages.limit);
    const remainingMb = stats.attachments.remainingBytes / (1024 * 1024);
    setBar('stats-storage', 'stats-storage-bar',
      `${remainingMb.toFixed(1)} MB`, stats.attachments.usedBytes, stats.attachments.limitBytes);
    setBar('stats-users', 'stats-users-bar',
      `${stats.users.online} / ${stats.users.limit}`, stats.users.online, stats.users.limit);
    setBar('stats-channels', 'stats-channels-bar',
      `${stats.channels.used} / ${stats.channels.limit}`, stats.channels.used, stats.channels.limit);
  }

  function updateSpinStatus({ available, nextSpinAt }) {
    spinNextAt = nextSpinAt || 0;
    $('#spin-button').disabled = !available;
    $('#spin-button').classList.toggle('opacity-50', !available);
    $('#spin-button').textContent = available ? 'Çarkı çevir' : 'Haftaya tekrar dene';
    if (!available) {
      $('#spin-result').textContent = `Yeni hakkınız: ${new Date(spinNextAt).toLocaleDateString('tr-TR')}`;
    }
  }

  function privateChannelId(first, second) {
    return `private:${[first.toLowerCase(), second.toLowerCase()].sort().join(':')}`;
  }

  function openChannel(channel, title, privateUser = null) {
    if (activeCallRoom) leaveCall();
    activeChannel = channel;
    activePrivateUser = privateUser;
    replyTarget = null;
    $('#reply-preview').classList.add('hidden');
    $('#reply-preview').classList.remove('flex');
    $('#message-search').value = '';
    $('#channel-title').textContent = title;
    $('#channel-subtitle').textContent = privateUser
      ? 'Özel mesaj'
      : (channelMap.get(channel)?.topic || 'Takım sohbeti');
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
      button.title = channel.topic || channel.name;
      const icon = document.createElement('span');
      icon.className = 'text-lg text-muted';
      icon.textContent = channel.type === 'voice' ? '◖' : '#';
      const label = document.createElement('span');
      label.className = 'min-w-0 flex-1 truncate';
      label.textContent = channel.name;
      button.append(icon, label);
      const ownsChannel = channel.creator?.toLocaleLowerCase('en-US') === currentUsername.toLocaleLowerCase('en-US');
      if ((isAdmin || ownsChannel) && channel.id !== 'general' && !channel.fixed) {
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
    $('#member-group-open').classList.toggle('hidden', isAdmin || !allowMemberChannels);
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
      name.textContent = `${user.username}${user.isAdmin ? ' · yönetici' : ''}${user.badge === 'gold' ? ' ✦' : user.badge === 'neon' ? ' ✧' : ''}`;
      if (user.badge === 'gold') name.classList.add('text-amber-300');
      if (user.badge === 'neon') name.classList.add('text-cyan-300');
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
    bonusAttachments = 0;
    $('#spin-open').classList.add('hidden');
    $('#member-group-open').classList.add('hidden');
  }

  function setupSocketEvents() {
    socket.on('connect', () => {
      setConnectionStatus(true);
      socket.emit('auth:login', authDetails, (result) => {
        if (!result?.ok) {
          showLoginError(result?.error || 'Giriş yapılamadı.');
          socket.disconnect();
          return;
        }
        currentUsername = result.username;
        isAdmin = result.isAdmin;
        allowMemberChannels = result.allowMemberChannels === true;
        $('#team-name').textContent = result.teamName;
        $('#team-name-input').value = result.teamName;
        $('#allow-member-channels').checked = allowMemberChannels;
        $('#self-name').textContent = currentUsername;
        $('#self-avatar').textContent = currentUsername.slice(0, 1).toUpperCase();
        $('#admin-open').classList.toggle('hidden', !isAdmin);
        $('#account-open').classList.toggle('hidden', isAdmin);
        $('#spin-open').classList.toggle('hidden', isAdmin);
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
      setConnectionStatus(false);
      if (appScreen.classList.contains('hidden')) return;
      window.setTimeout(() => {
        if (!socket.connected) resetSocketState();
      }, 1000);
    });
    socket.on('users:update', renderUsers);
    socket.on('system:stats', renderStats);
    socket.on('spin:status', updateSpinStatus);
    socket.on('account:perks', ({ bonusAttachments: count, badge = '' } = {}) => {
      bonusAttachments = count || 0;
      $('#self-name').textContent = `${currentUsername}${badge === 'gold' ? ' ✦' : badge === 'neon' ? ' ✧' : ''}`;
      $('#self-name').classList.toggle('text-amber-300', badge === 'gold');
      $('#self-name').classList.toggle('text-cyan-300', badge === 'neon');
    });
    socket.on('team:update', ({ name, allowMemberChannels: allowGroups = false }) => {
      $('#team-name').textContent = name;
      $('#team-name-input').value = name;
      allowMemberChannels = allowGroups;
      $('#allow-member-channels').checked = allowGroups;
      $('#member-group-open').classList.toggle('hidden', isAdmin || !allowMemberChannels);
      document.title = `${name} · Sohbet`;
    });
    socket.on('channels:update', renderChannels);
    socket.on('channel:deleted', ({ id, name }) => {
      if (activeChannel === id) openChannel('general', channelMap.get('general')?.name || 'Genel Sohbet');
      showToast(`#${name || 'Grup'} silindi; üyeler #general kanalına yönlendirildi.`);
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
      messageData.delete(id);
    });
    socket.on('chat:reaction:update', ({ channel, id, reactions }) => {
      if (channel !== activeChannel) return;
      const message = messageData.get(id);
      if (!message) return;
      message.reactions = reactions;
      const article = [...messageList.children].find((item) => item.dataset.messageId === id);
      const reactionList = article?.querySelector('div.flex.flex-wrap.gap-1');
      if (reactionList) renderReactions(reactionList, message, channel);
    });
    socket.on('weekly:celebrate', ({ username }) => celebrateTeam(username));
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
    if ((!text && !file) || !socket?.connected || sendingMessage) return;
    if (file && file.size > (bonusAttachments ? 5 : 3) * 1024 * 1024) {
      window.alert(bonusAttachments
        ? 'Tek seferlik dosya hakkı en fazla 5 MB olabilir.'
        : 'Tek seferde en fazla 3 MB dosya paylaşabilirsiniz.');
      return;
    }
    const channel = activeChannel;
    const replyingTo = replyTarget?.id || null;
    const files = [];
    sendingMessage = true;
    const submitButton = $('#message-form button[type="submit"]');
    submitButton.disabled = true;
    if (file) {
      $('#upload-progress-wrap').classList.remove('hidden');
      $('#upload-progress-label').textContent = 'Dosya hazırlanıyor';
    }
    const updateUploadProgress = (percent, label) => {
      $('#upload-progress-value').textContent = `${percent}%`;
      $('#upload-progress-label').textContent = label;
      $('#upload-progress-bar').style.width = `${percent}%`;
    };
    try {
      if (file) {
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onprogress = (progress) => {
            if (progress.lengthComputable) {
              updateUploadProgress(Math.min(80, Math.round((progress.loaded / progress.total) * 80)), 'Dosya hazırlanıyor');
            }
          };
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(new Error('Dosya okunamadı.'));
          reader.readAsDataURL(file);
        });
        files.push({ name: file.name, type: file.type || 'application/octet-stream', data });
        updateUploadProgress(90, 'Sunucuya aktarılıyor');
      }
      const result = await new Promise((resolve, reject) => {
        socket.timeout(20000).emit('chat:send', {
          channel, text, files, replyTo: replyingTo
        }, (error, response) => {
          if (error) reject(new Error('Sunucu yanıt vermedi; mesaj gönderilemedi.'));
          else resolve(response);
        });
      });
      if (!result?.ok) throw new Error(result?.error || 'Mesaj gönderilemedi.');
      if (input.value.trim() === text) input.value = '';
      if ($('#file-input').files[0] === file) {
        $('#file-input').value = '';
        $('#file-name').textContent = '';
      }
      if (replyTarget?.id === replyingTo) {
        replyTarget = null;
        $('#reply-preview').classList.add('hidden');
        $('#reply-preview').classList.remove('flex');
      }
      if (file && bonusAttachments && file.size > 3 * 1024 * 1024) bonusAttachments -= 1;
    } catch (error) {
      window.alert(error.message);
    } finally {
      sendingMessage = false;
      submitButton.disabled = false;
      $('#upload-progress-wrap').classList.add('hidden');
      updateUploadProgress(0, 'Dosya hazırlanıyor');
    }
  });

  $('#file-input').addEventListener('change', (event) => {
    const file = event.target.files[0];
    $('#file-name').textContent = file ? file.name : '';
  });

  $('#message-search').addEventListener('input', applyMessageFilter);
  $('#reply-cancel').addEventListener('click', () => {
    replyTarget = null;
    $('#reply-preview').classList.add('hidden');
    $('#reply-preview').classList.remove('flex');
  });

  $('#spin-open').addEventListener('click', () => {
    $('#spin-result').textContent = spinNextAt > Date.now()
      ? `Yeni hakkınız: ${new Date(spinNextAt).toLocaleDateString('tr-TR')}`
      : 'Her hafta bir kez çevir, takım ruhuna ödül kat!';
    $('#spin-panel').classList.remove('hidden');
  });
  $('#spin-close').addEventListener('click', () => $('#spin-panel').classList.add('hidden'));
  $('#spin-button').addEventListener('click', () => {
    if (spinInProgress || !socket?.connected || spinNextAt > Date.now()) return;
    spinInProgress = true;
    $('#spin-button').disabled = true;
    $('#spin-wheel').classList.remove('wheel-spinning');
    void $('#spin-wheel').offsetWidth;
    $('#spin-wheel').classList.add('wheel-spinning');
    $('#spin-result').textContent = 'Şansınız dönüyor…';
    socket.emit('weekly:spin', async (result) => {
      if (!result?.ok) {
        updateSpinStatus({ available: false, nextSpinAt: result?.nextSpinAt || spinNextAt });
        $('#spin-result').textContent = result?.error || 'Çark çevrilemedi.';
        spinInProgress = false;
        return;
      }
      updateSpinStatus({ available: false, nextSpinAt: result.nextSpinAt });
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
      $('#spin-wheel').classList.remove('wheel-spinning');
      $('#spin-result').textContent = `Kazandınız: ${result.reward.label}!`;
      showToast(`🎡 Haftalık ödülünüz: ${result.reward.label}`);
      spinInProgress = false;
    });
  });

  $('#member-group-open').addEventListener('click', () => $('#member-group-panel').classList.remove('hidden'));
  $('#member-group-close').addEventListener('click', () => $('#member-group-panel').classList.add('hidden'));
  $('#member-channel-form').addEventListener('submit', (event) => {
    event.preventDefault();
    socket.emit('channel:create', {
      name: $('#member-channel-name').value,
      topic: $('#member-channel-topic').value,
      type: $('#member-channel-type').value
    }, (result) => {
      if (result?.ok) {
        $('#member-channel-form').reset();
        $('#member-group-panel').classList.add('hidden');
      }
      handleResult(result);
    });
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
      teamPassword: $('#new-team-password').value,
      allowMemberChannels: $('#allow-member-channels').checked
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
      topic: $('#new-channel-topic').value,
      type: $('#new-channel-type').value
    }, (result) => {
      if (result?.ok) {
        $('#new-channel-name').value = '';
        $('#new-channel-topic').value = '';
      }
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
