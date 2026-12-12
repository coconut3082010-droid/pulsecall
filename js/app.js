/**
 * PulseCall App Controller — Kết nối UI với P2PEngine, AppStorage và SoundFX.
 */
(() => {
  const EMOJIS = [
    '😀','😂','😍','🥰','😎','🤔','😅','😭','😡','🤯',
    '👍','👎','👏','🙏','🔥','❤️','💔','🎉','✨','💯',
    '👋','🤝','👀','📞','🎥','📎','☕','🚀',
  ];
  const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

  // State
  let profile = window.AppStorage.getProfile();
  let contacts = window.AppStorage.getContacts();
  let activePeerId = null;
  let typingTimer = null;
  let peerTypingTimers = {};
  let callTimerInterval = null;
  let callStartTime = null;
  let pendingConnectFromUrl = null;
  let selectedProfileColor = profile.color;

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  const els = {
    app: $('app'),
    myAvatar: $('my-avatar'),
    myDisplayName: $('my-display-name'),
    myPeerId: $('my-peer-id'),
    networkStatus: $('network-status'),
    btnTheme: $('btn-theme'),
    btnProfile: $('btn-profile'),
    btnCopyId: $('btn-copy-id'),
    btnCopyLink: $('btn-copy-link'),
    btnWelcomeCopy: $('btn-welcome-copy'),
    btnOpenNewTab: $('btn-open-new-tab'),
    connectForm: $('connect-form'),
    remotePeerInput: $('remote-peer-input'),
    contactsList: $('contacts-list'),
    contactsCount: $('contacts-count'),

    welcomeView: $('welcome-view'),
    chatView: $('chat-view'),
    btnMobileBack: $('btn-mobile-back'),
    chatAvatar: $('chat-avatar'),
    chatPeerName: $('chat-peer-name'),
    chatPeerStatus: $('chat-peer-status'),
    chatTyping: $('chat-typing'),
    btnReconnectPeer: $('btn-reconnect-peer'),
    btnVoiceCall: $('btn-voice-call'),
    btnVideoCall: $('btn-video-call'),
    btnClearChat: $('btn-clear-chat'),
    messagesContainer: $('messages-container'),

    messageForm: $('message-form'),
    messageInput: $('message-input'),
    btnAttach: $('btn-attach'),
    fileInput: $('file-input'),
    btnEmoji: $('btn-emoji'),
    emojiPicker: $('emoji-picker'),
    emojiGrid: $('emoji-grid'),

    callOverlay: $('call-overlay'),
    remoteVideo: $('remote-video'),
    remoteAudio: $('remote-audio'),
    callAvatarStage: $('call-avatar-stage'),
    callPeerAvatar: $('call-peer-avatar'),
    callPeerName: $('call-peer-name'),
    callStatusText: $('call-status-text'),
    callTypeLabel: $('call-type-label'),
    callTimer: $('call-timer'),
    localVideoWrap: $('local-video-wrap'),
    localVideo: $('local-video'),
    btnTogglePip: $('btn-toggle-pip'),
    btnToggleFullscreen: $('btn-toggle-fullscreen'),
    btnToggleMic: $('btn-toggle-mic'),
    btnToggleCam: $('btn-toggle-cam'),
    btnSwitchCam: $('btn-switch-cam'),
    btnScreenShare: $('btn-screen-share'),
    btnEndCall: $('btn-end-call'),

    incomingCallModal: $('incoming-call-modal'),
    incomingAvatar: $('incoming-avatar'),
    incomingCallerName: $('incoming-caller-name'),
    incomingCallType: $('incoming-call-type'),
    btnRejectCall: $('btn-reject-call'),
    btnAcceptAudio: $('btn-accept-audio'),
    btnAcceptCall: $('btn-accept-call'),

    profileModal: $('profile-modal'),
    profileForm: $('profile-form'),
    profileNameInput: $('profile-name-input'),
    customPeerIdInput: $('custom-peer-id-input'),
    colorPicker: $('color-picker'),
    btnCloseProfile: $('btn-close-profile'),
    btnCancelProfile: $('btn-cancel-profile'),

    lightbox: $('lightbox'),
    lightboxImg: $('lightbox-img'),
    btnCloseLightbox: $('btn-close-lightbox'),
    toastContainer: $('toast-container'),
  };

  /* -------------------- Utilities -------------------- */

  function getInitials(name) {
    const clean = (name || '?').trim();
    const parts = clean.split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
  }

  function formatTime(ts) {
    const d = new Date(ts);
    return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatDuration(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function extractPeerIdFromInput(raw) {
    const val = (raw || '').trim();
    if (!val) return '';
    try {
      if (val.includes('://') || val.includes('?peer=')) {
        const url = new URL(val, window.location.origin);
        const param = url.searchParams.get('peer');
        if (param) return window.AppStorage.normalizeShortCode(param) || param.trim();
      }
    } catch {}
    return window.AppStorage.normalizeShortCode(val) || val;
  }

  function buildInviteLink() {
    const id = window.P2PEngine.getMyId();
    if (!id) return window.location.href;
    const url = new URL(window.location.href);
    url.searchParams.set('peer', id);
    return url.toString();
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg, 'success');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(successMsg, 'success');
    }
  }

  function showToast(message, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    els.toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(-6px)';
      el.style.transition = 'all 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3400);
  }

  /* -------------------- Contacts & Profile UI -------------------- */

  function ensureContact(peerId, overrides = {}) {
    if (!contacts[peerId]) {
      const colors = window.AppStorage.AVATAR_COLORS;
      const hash = peerId.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
      contacts[peerId] = {
        id: peerId,
        name: overrides.name || peerId,
        color: overrides.color || colors[hash % colors.length],
        lastMessage: '',
        lastTime: Date.now(),
        unread: 0,
      };
    } else {
      if (overrides.name) contacts[peerId].name = overrides.name;
      if (overrides.color) contacts[peerId].color = overrides.color;
    }
    window.AppStorage.saveContacts(contacts);
    renderContacts();
    return contacts[peerId];
  }

  function renderMyProfile() {
    els.myDisplayName.textContent = profile.name;
    els.myAvatar.textContent = getInitials(profile.name);
    els.myAvatar.style.background = profile.color;
  }

  function renderContacts() {
    const list = Object.values(contacts).sort((a, b) => (b.lastTime || 0) - (a.lastTime || 0));
    els.contactsCount.textContent = list.length;

    if (list.length === 0) {
      els.contactsList.innerHTML = `
        <div class="empty-contacts">
          <p>Chưa có cuộc trò chuyện nào.</p>
          <small>Chia sẻ <strong>ID</strong> hoặc <strong>Link mời</strong> của bạn, hoặc nhập ID bạn bè ở trên để bắt đầu.</small>
        </div>
      `;
      return;
    }

    els.contactsList.innerHTML = list.map((c) => {
      const online = window.P2PEngine.isConnected(c.id);
      const isActive = c.id === activePeerId;
      const timeStr = c.lastTime ? formatTime(c.lastTime) : '';
      const preview = c.lastMessage || (online ? 'Đã kết nối P2P' : 'Chạm để mở hội thoại');
      const unreadHtml = c.unread > 0 ? `<span class="unread-badge">${c.unread}</span>` : '';
      return `
        <div class="contact-item ${isActive ? 'active' : ''}" data-peer-id="${escapeHtml(c.id)}">
          <div class="contact-avatar-wrap">
            <div class="avatar" style="background:${escapeHtml(c.color)}">${escapeHtml(getInitials(c.name))}</div>
            <span class="online-dot ${online ? 'online' : ''}"></span>
          </div>
          <div class="contact-meta">
            <div class="contact-top">
              <span class="contact-name">${escapeHtml(c.name)}</span>
              <span class="contact-time">${escapeHtml(timeStr)}</span>
            </div>
            <div class="contact-bottom">
              <span class="contact-preview">${escapeHtml(preview)}</span>
              ${unreadHtml}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function openChat(peerId) {
    activePeerId = peerId;
    const contact = ensureContact(peerId);
    contact.unread = 0;
    window.AppStorage.saveContacts(contacts);

    els.welcomeView.classList.add('hidden');
    els.chatView.classList.remove('hidden');
    els.app.classList.add('chat-open');

    updateChatHeader();
    renderMessages();
    renderContacts();

    // Nếu chưa kết nối thì chủ động kết nối
    if (!window.P2PEngine.isConnected(peerId)) {
      window.P2PEngine.connectToPeer(peerId);
    }

    els.messageInput.focus();
  }

  function updateChatHeader() {
    if (!activePeerId || !contacts[activePeerId]) return;
    const c = contacts[activePeerId];
    const online = window.P2PEngine.isConnected(activePeerId);

    els.chatAvatar.textContent = getInitials(c.name);
    els.chatAvatar.style.background = c.color;
    els.chatPeerName.textContent = c.name;
    els.chatPeerStatus.textContent = online ? `Trực tuyến • ${c.id}` : `Ngoại tuyến • ${c.id}`;
    els.chatPeerStatus.className = `peer-status ${online ? 'online' : 'offline'}`;
    els.btnReconnectPeer.classList.toggle('hidden', online);
  }

  function renderMessages() {
    if (!activePeerId) return;
    const msgs = window.AppStorage.getMessages(activePeerId);
    els.messagesContainer.innerHTML = '';

    if (msgs.length === 0) {
      const hint = document.createElement('div');
      hint.className = 'msg-system';
      hint.textContent = 'Tin nhắn được truyền trực tiếp P2P giữa 2 trình duyệt.';
      els.messagesContainer.appendChild(hint);
      return;
    }

    msgs.forEach((m) => appendMessageNode(m));
    scrollToBottom();
  }

  function appendMessageNode(msg) {
    if (msg.type === 'system') {
      const div = document.createElement('div');
      div.className = 'msg-system';
      div.textContent = msg.text;
      els.messagesContainer.appendChild(div);
      return;
    }

    const row = document.createElement('div');
    row.className = `msg-row ${msg.sender === 'me' ? 'me' : 'peer'}`;

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';

    if (msg.type === 'file') {
      if (msg.fileType && msg.fileType.startsWith('image/')) {
        const img = document.createElement('img');
        img.src = msg.dataUrl;
        img.alt = msg.fileName || 'Ảnh';
        img.className = 'msg-image';
        img.addEventListener('click', () => openLightbox(msg.dataUrl));
        bubble.appendChild(img);
      } else {
        const link = document.createElement('a');
        link.href = msg.dataUrl;
        link.download = msg.fileName || 'file';
        link.className = 'msg-file';
        link.innerHTML = `
          <div class="msg-file-icon">📎</div>
          <div class="msg-file-info">
            <span class="msg-file-name">${escapeHtml(msg.fileName || 'Tệp đính kèm')}</span>
            <span class="msg-file-size">${escapeHtml(formatBytes(msg.fileSize || 0))}</span>
          </div>
        `;
        bubble.appendChild(link);
      }
    } else {
      bubble.textContent = msg.text || '';
    }

    const time = document.createElement('span');
    time.className = 'msg-time';
    time.textContent = formatTime(msg.timestamp || Date.now());

    row.appendChild(bubble);
    row.appendChild(time);
    els.messagesContainer.appendChild(row);
  }

  function scrollToBottom() {
    els.messagesContainer.scrollTop = els.messagesContainer.scrollHeight;
  }

  function addSystemMessage(peerId, text) {
    const sysMsg = { type: 'system', text, timestamp: Date.now() };
    window.AppStorage.appendMessage(peerId, sysMsg);
    if (peerId === activePeerId) {
      appendMessageNode(sysMsg);
      scrollToBottom();
    }
  }

  /* -------------------- Call UI Helpers -------------------- */

  function showCallOverlay(peerId, isVideo, statusText) {
    const contact = ensureContact(peerId);
    els.callPeerAvatar.textContent = getInitials(contact.name);
    els.callPeerAvatar.style.background = contact.color;
    els.callPeerName.textContent = contact.name;
    els.callStatusText.textContent = statusText;
    els.callTypeLabel.textContent = isVideo ? 'Cuộc gọi Video' : 'Cuộc gọi Thoại';
    els.callTimer.textContent = '00:00';

    els.callAvatarStage.classList.remove('hidden');
    els.remoteVideo.classList.add('hidden');
    els.localVideoWrap.classList.toggle('hidden', !isVideo);
    resetCallControlButtons(isVideo);

    els.callOverlay.classList.remove('hidden');
  }

  function hideCallOverlay() {
    stopCallTimer();
    window.SoundFX.stopRing();
    els.callOverlay.classList.add('hidden');
    els.incomingCallModal.classList.add('hidden');
    els.remoteVideo.srcObject = null;
    els.remoteAudio.srcObject = null;
    els.localVideo.srcObject = null;
    els.localVideoWrap.classList.remove('screen-mode', 'back-cam-mode');
  }

  function resetCallControlButtons(isVideo) {
    els.btnToggleMic.classList.remove('active-off');
    els.btnToggleMic.querySelector('.icon-on').classList.remove('hidden');
    els.btnToggleMic.querySelector('.icon-off').classList.add('hidden');

    els.btnToggleCam.classList.toggle('active-off', !isVideo);
    els.btnToggleCam.querySelector('.icon-on').classList.toggle('hidden', !isVideo);
    els.btnToggleCam.querySelector('.icon-off').classList.toggle('hidden', isVideo);

    els.btnScreenShare.classList.remove('active-accent');
  }

  function startCallTimer() {
    stopCallTimer();
    callStartTime = Date.now();
    callTimerInterval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - callStartTime) / 1000);
      els.callTimer.textContent = formatDuration(elapsed);
    }, 1000);
  }

  function stopCallTimer() {
    if (callTimerInterval) {
      clearInterval(callTimerInterval);
      callTimerInterval = null;
    }
    callStartTime = null;
  }

  /* -------------------- Lightbox & Profile Modal -------------------- */

  function openLightbox(src) {
    els.lightboxImg.src = src;
    els.lightbox.classList.remove('hidden');
  }

  function openProfileModal() {
    els.profileNameInput.value = profile.name;
    els.customPeerIdInput.value = profile.customPeerId || '';
    selectedProfileColor = profile.color;
    renderColorPicker();
    els.profileModal.classList.remove('hidden');
  }

  function renderColorPicker() {
    els.colorPicker.innerHTML = window.AppStorage.AVATAR_COLORS.map((color) => `
      <button
        type="button"
        class="color-swatch ${color === selectedProfileColor ? 'selected' : ''}"
        style="background:${color}"
        data-color="${color}"
      ></button>
    `).join('');
  }

  /* -------------------- P2PEngine Event Bindings -------------------- */

  window.P2PEngine.setHandlers({
    onReady(id) {
      els.myPeerId.textContent = id;
      if (pendingConnectFromUrl && pendingConnectFromUrl !== id) {
        const target = pendingConnectFromUrl;
        pendingConnectFromUrl = null;
        openChat(target);
        showToast(`Đang kết nối tới ${target}...`, 'info');
      }
    },

    onNetworkStatus(state, text) {
      els.networkStatus.className = `status-pill ${state}`;
      els.networkStatus.querySelector('.status-text').textContent = text;
    },

    onPeerConnected(peerId) {
      const contact = ensureContact(peerId);
      window.SoundFX.playConnected();
      showToast(`Đã kết nối với ${contact.name}`, 'success');
      if (peerId === activePeerId) {
        updateChatHeader();
      }
      renderContacts();
    },

    onPeerDisconnected(peerId) {
      if (contacts[peerId]) {
        showToast(`${contacts[peerId].name} đã ngắt kết nối`, 'warning');
      }
      if (peerId === activePeerId) {
        updateChatHeader();
        els.chatTyping.classList.add('hidden');
      }
      renderContacts();
    },

    onPeerProfile(peerId, remoteProfile) {
      ensureContact(peerId, {
        name: remoteProfile.name,
        color: remoteProfile.color,
      });
      if (peerId === activePeerId) {
        updateChatHeader();
      }
    },

    onMessage(peerId, payload) {
      const contact = ensureContact(peerId);
      const storedMsg = {
        ...payload,
        sender: 'peer',
      };
      window.AppStorage.appendMessage(peerId, storedMsg);

      contact.lastMessage = payload.type === 'file'
        ? `📎 ${payload.fileName || 'Tệp đính kèm'}`
        : payload.text;
      contact.lastTime = payload.timestamp || Date.now();

      if (peerId === activePeerId) {
        appendMessageNode(storedMsg);
        scrollToBottom();
      } else {
        contact.unread = (contact.unread || 0) + 1;
      }

      window.AppStorage.saveContacts(contacts);
      renderContacts();
      window.SoundFX.playMessage();
    },

    onTyping(peerId, isTyping) {
      if (peerId !== activePeerId) return;
      els.chatTyping.classList.toggle('hidden', !isTyping);
      clearTimeout(peerTypingTimers[peerId]);
      if (isTyping) {
        peerTypingTimers[peerId] = setTimeout(() => {
          els.chatTyping.classList.add('hidden');
        }, 3500);
      }
    },

    onIncomingCall(callerId, isVideo, metadata) {
      const contact = ensureContact(callerId, {
        name: metadata.callerName,
        color: metadata.callerColor,
      });
      els.incomingAvatar.textContent = getInitials(contact.name);
      els.incomingAvatar.style.background = contact.color;
      els.incomingCallerName.textContent = contact.name;
      els.incomingCallType.textContent = isVideo ? 'Cuộc gọi Video đến...' : 'Cuộc gọi Thoại đến...';
      els.incomingCallModal.classList.remove('hidden');
      window.SoundFX.startIncomingRing();
    },

    onCallAccepted(peerId) {
      els.incomingCallModal.classList.add('hidden');
      window.SoundFX.stopRing();
      const meta = window.P2PEngine.getCurrentCallMeta();
      showCallOverlay(peerId, Boolean(meta && meta.isVideo), 'Đang kết nối...');
    },

    onLocalStreamChanged(stream, isScreen, isBackCamera = false) {
      els.localVideo.srcObject = stream;
      const hasVideo = stream && stream.getVideoTracks().length > 0;
      els.localVideoWrap.classList.toggle('hidden', !hasVideo);
      els.localVideoWrap.classList.toggle('screen-mode', Boolean(isScreen));
      els.localVideoWrap.classList.toggle('back-cam-mode', Boolean(isBackCamera) && !isScreen);
      els.btnScreenShare.classList.toggle('active-accent', Boolean(isScreen));
      if (hasVideo) {
        els.localVideo.play().catch(() => {});
      }
    },

    onRemoteStream(peerId, remoteStream) {
      window.SoundFX.stopRing();
      els.callStatusText.textContent = 'Đang trò chuyện';
      if (!callStartTime) startCallTimer();

      const applyRemoteMedia = () => {
        const videoTracks = remoteStream ? remoteStream.getVideoTracks() : [];
        const hasRemoteVideo = videoTracks.length > 0;
        if (hasRemoteVideo) {
          els.remoteAudio.srcObject = null;
          if (els.remoteVideo.srcObject !== remoteStream) {
            els.remoteVideo.srcObject = remoteStream;
          }
          els.remoteVideo.muted = false;
          els.remoteVideo.classList.remove('hidden');
          els.callAvatarStage.classList.add('hidden');
          els.remoteVideo.play().catch(() => {});
        } else {
          els.remoteVideo.srcObject = null;
          if (els.remoteAudio.srcObject !== remoteStream) {
            els.remoteAudio.srcObject = remoteStream;
          }
          els.remoteVideo.classList.add('hidden');
          els.callAvatarStage.classList.remove('hidden');
          els.remoteAudio.play().catch(() => {});
        }
      };

      applyRemoteMedia();
      if (remoteStream) {
        remoteStream.onaddtrack = () => applyRemoteMedia();
      }
      els.remoteVideo.onloadedmetadata = () => {
        if (els.remoteVideo.videoWidth > 0) {
          els.remoteVideo.classList.remove('hidden');
          els.callAvatarStage.classList.add('hidden');
          els.remoteVideo.play().catch(() => {});
        }
      };
    },

    onCallEnded(peerId, reason) {
      const hadCall = !els.callOverlay.classList.contains('hidden') ||
                      !els.incomingCallModal.classList.contains('hidden');
      hideCallOverlay();
      if (hadCall) {
        window.SoundFX.playCallEnd();
        showToast(reason || 'Cuộc gọi đã kết thúc', 'info');
        if (peerId && contacts[peerId]) {
          addSystemMessage(peerId, `📞 ${reason || 'Cuộc gọi đã kết thúc'}`);
        }
      }
    },

    onError(msg) {
      showToast(msg, 'error');
    },
  });

  /* -------------------- DOM Event Listeners -------------------- */

  // Theme toggle
  els.btnTheme.addEventListener('click', () => {
    const next = document.body.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.body.setAttribute('data-theme', next);
    window.AppStorage.saveTheme(next);
  });

  // Copy ID & Invite Link
  els.btnCopyId.addEventListener('click', () => {
    const id = window.P2PEngine.getMyId();
    if (id) copyText(id, `Đã sao chép ID: ${id}`);
  });

  const copyInviteHandler = () => {
    copyText(buildInviteLink(), 'Đã sao chép Link mời kết nối trực tiếp!');
  };
  els.btnCopyLink.addEventListener('click', copyInviteHandler);
  els.btnWelcomeCopy.addEventListener('click', copyInviteHandler);

  els.btnOpenNewTab.addEventListener('click', () => {
    window.open(buildInviteLink(), '_blank');
  });

  // Connect form
  els.connectForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const targetId = extractPeerIdFromInput(els.remotePeerInput.value);
    if (!targetId) return;
    if (targetId === window.P2PEngine.getMyId()) {
      showToast('Bạn không thể tự kết nối với chính ID của mình.', 'warning');
      return;
    }
    els.remotePeerInput.value = '';
    openChat(targetId);
  });

  // Contacts list click
  els.contactsList.addEventListener('click', (e) => {
    const item = e.target.closest('.contact-item');
    if (!item) return;
    const peerId = item.getAttribute('data-peer-id');
    if (peerId) openChat(peerId);
  });

  // Mobile back
  els.btnMobileBack.addEventListener('click', () => {
    els.app.classList.remove('chat-open');
  });

  // Reconnect peer
  els.btnReconnectPeer.addEventListener('click', () => {
    if (!activePeerId) return;
    window.P2PEngine.connectToPeer(activePeerId);
    showToast(`Đang thử kết nối lại với ${contacts[activePeerId]?.name || activePeerId}...`, 'info');
  });

  // Clear chat
  els.btnClearChat.addEventListener('click', () => {
    if (!activePeerId) return;
    window.AppStorage.clearMessages(activePeerId);
    renderMessages();
    showToast('Đã xóa lịch sử trò chuyện cục bộ.', 'info');
  });

  // Send message
  function handleSendMessage() {
    if (!activePeerId) return;
    const text = els.messageInput.value.trim();
    if (!text) return;

    if (!window.P2PEngine.isConnected(activePeerId)) {
      window.P2PEngine.connectToPeer(activePeerId);
      showToast('Chưa kết nối tới người nhận. Đang thử kết nối lại...', 'warning');
      return;
    }

    const sent = window.P2PEngine.sendChatMessage(activePeerId, text);
    if (!sent) {
      showToast('Không thể gửi tin nhắn lúc này.', 'error');
      return;
    }

    const stored = { ...sent, sender: 'me' };
    window.AppStorage.appendMessage(activePeerId, stored);
    contacts[activePeerId].lastMessage = `Bạn: ${text}`;
    contacts[activePeerId].lastTime = sent.timestamp;
    window.AppStorage.saveContacts(contacts);

    appendMessageNode(stored);
    scrollToBottom();
    renderContacts();

    els.messageInput.value = '';
    els.messageInput.style.height = 'auto';
    window.P2PEngine.sendTyping(activePeerId, false);
  }

  els.messageForm.addEventListener('submit', (e) => {
    e.preventDefault();
    handleSendMessage();
  });

  els.messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  });

  els.messageInput.addEventListener('input', () => {
    els.messageInput.style.height = 'auto';
    els.messageInput.style.height = `${Math.min(els.messageInput.scrollHeight, 120)}px`;

    if (activePeerId && window.P2PEngine.isConnected(activePeerId)) {
      window.P2PEngine.sendTyping(activePeerId, true);
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => {
        if (activePeerId) window.P2PEngine.sendTyping(activePeerId, false);
      }, 1500);
    }
  });

  // File attach
  els.btnAttach.addEventListener('click', () => els.fileInput.click());
  els.fileInput.addEventListener('change', () => {
    const file = els.fileInput.files[0];
    els.fileInput.value = '';
    if (!file || !activePeerId) return;

    if (file.size > MAX_FILE_SIZE) {
      showToast('Tệp vượt quá giới hạn 10MB cho truyền P2P trực tiếp.', 'error');
      return;
    }

    if (!window.P2PEngine.isConnected(activePeerId)) {
      showToast('Cần kết nối trực tuyến trước khi gửi tệp.', 'warning');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const sent = window.P2PEngine.sendFileMessage(activePeerId, {
        name: file.name,
        type: file.type,
        size: file.size,
        dataUrl: reader.result,
      });
      if (!sent) {
        showToast('Gửi tệp thất bại.', 'error');
        return;
      }
      const stored = { ...sent, sender: 'me' };
      window.AppStorage.appendMessage(activePeerId, stored);
      contacts[activePeerId].lastMessage = `Bạn: 📎 ${file.name}`;
      contacts[activePeerId].lastTime = sent.timestamp;
      window.AppStorage.saveContacts(contacts);

      appendMessageNode(stored);
      scrollToBottom();
      renderContacts();
    };
    reader.readAsDataURL(file);
  });

  // Emoji Picker
  els.emojiGrid.innerHTML = EMOJIS.map((em) => `<button type="button" class="emoji-btn">${em}</button>`).join('');
  els.btnEmoji.addEventListener('click', (e) => {
    e.stopPropagation();
    els.emojiPicker.classList.toggle('hidden');
  });
  els.emojiGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.emoji-btn');
    if (!btn) return;
    els.messageInput.value += btn.textContent;
    els.messageInput.focus();
  });
  document.addEventListener('click', (e) => {
    if (!els.emojiPicker.contains(e.target) && e.target !== els.btnEmoji) {
      els.emojiPicker.classList.add('hidden');
    }
  });

  // Start Calls
  async function initiateCall(isVideo) {
    if (!activePeerId) return;
    const started = await window.P2PEngine.startCall(activePeerId, isVideo);
    if (started) {
      showCallOverlay(activePeerId, isVideo, 'Đang đổ chuông...');
      const localStream = window.P2PEngine.getLocalStream();
      if (localStream) {
        els.localVideo.srcObject = localStream;
        const hasVideo = localStream.getVideoTracks().length > 0;
        els.localVideoWrap.classList.toggle('hidden', !hasVideo);
        if (hasVideo) els.localVideo.play().catch(() => {});
      }
      window.SoundFX.startOutgoingRing();
      addSystemMessage(activePeerId, isVideo ? '🎥 Đã bắt đầu cuộc gọi Video' : '📞 Đã bắt đầu cuộc gọi Thoại');
    }
  }

  els.btnVoiceCall.addEventListener('click', () => initiateCall(false));
  els.btnVideoCall.addEventListener('click', () => initiateCall(true));

  // Incoming call actions
  els.btnRejectCall.addEventListener('click', () => {
    window.SoundFX.stopRing();
    window.P2PEngine.rejectIncomingCall();
    els.incomingCallModal.classList.add('hidden');
  });

  els.btnAcceptAudio.addEventListener('click', () => {
    window.P2PEngine.acceptIncomingCall(false);
  });

  els.btnAcceptCall.addEventListener('click', () => {
    const meta = window.P2PEngine.getCurrentCallMeta();
    window.P2PEngine.acceptIncomingCall(Boolean(meta && meta.isVideo));
  });

  // In-call controls
  els.btnToggleMic.addEventListener('click', () => {
    const muted = window.P2PEngine.toggleMute();
    els.btnToggleMic.classList.toggle('active-off', muted);
    els.btnToggleMic.querySelector('.icon-on').classList.toggle('hidden', muted);
    els.btnToggleMic.querySelector('.icon-off').classList.toggle('hidden', !muted);
  });

  els.btnToggleCam.addEventListener('click', () => {
    const camOff = window.P2PEngine.toggleCamera();
    els.btnToggleCam.classList.toggle('active-off', camOff);
    els.btnToggleCam.querySelector('.icon-on').classList.toggle('hidden', camOff);
    els.btnToggleCam.querySelector('.icon-off').classList.toggle('hidden', !camOff);
  });

  els.btnSwitchCam.addEventListener('click', async () => {
    const res = await window.P2PEngine.switchCamera();
    if (res) {
      showToast(res.isBackCamera ? 'Đã chuyển sang camera sau' : 'Đã chuyển sang camera trước', 'info');
    }
  });

  els.btnScreenShare.addEventListener('click', async () => {
    await window.P2PEngine.toggleScreenShare();
  });

  els.btnEndCall.addEventListener('click', () => {
    const peerId = window.P2PEngine.endCall(true);
    hideCallOverlay();
    window.SoundFX.playCallEnd();
    if (peerId && contacts[peerId]) {
      addSystemMessage(peerId, '📞 Bạn đã kết thúc cuộc gọi');
    }
  });

  els.btnTogglePip.addEventListener('click', () => {
    const localStream = window.P2PEngine.getLocalStream();
    if (!localStream || localStream.getVideoTracks().length === 0) return;
    els.localVideoWrap.classList.toggle('hidden');
  });

  els.btnToggleFullscreen.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      els.callOverlay.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });

  // Profile modal
  els.btnProfile.addEventListener('click', openProfileModal);
  els.btnCloseProfile.addEventListener('click', () => els.profileModal.classList.add('hidden'));
  els.btnCancelProfile.addEventListener('click', () => els.profileModal.classList.add('hidden'));
  els.colorPicker.addEventListener('click', (e) => {
    const sw = e.target.closest('.color-swatch');
    if (!sw) return;
    selectedProfileColor = sw.getAttribute('data-color');
    renderColorPicker();
  });

  els.profileForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const newName = els.profileNameInput.value.trim() || profile.name;
    const rawInput = els.customPeerIdInput.value.trim();
    const rawCustomId = rawInput ? window.AppStorage.normalizeShortCode(rawInput) : '';
    const idChanged = rawCustomId !== (profile.customPeerId || '');

    profile = {
      name: newName,
      color: selectedProfileColor,
      customPeerId: rawCustomId,
    };
    window.AppStorage.saveProfile(profile);
    renderMyProfile();
    window.P2PEngine.setProfile(profile);
    els.profileModal.classList.add('hidden');

    if (idChanged) {
      const nextId = rawCustomId || window.AppStorage.getSessionPeerId();
      window.P2PEngine.init(nextId, profile);
      showToast('Đã cập nhật hồ sơ & khởi động lại ID P2P.', 'success');
    } else {
      showToast('Đã lưu hồ sơ của bạn.', 'success');
    }
  });

  // Lightbox
  els.btnCloseLightbox.addEventListener('click', () => els.lightbox.classList.add('hidden'));
  els.lightbox.addEventListener('click', (e) => {
    if (e.target === els.lightbox) els.lightbox.classList.add('hidden');
  });

  /* -------------------- Bootstrap -------------------- */

  function bootstrap() {
    // Theme
    document.body.setAttribute('data-theme', window.AppStorage.getTheme());
    renderMyProfile();
    renderContacts();

    // Đọc ?peer= trên URL nếu mở từ Link mời
    const urlParams = new URLSearchParams(window.location.search);
    const invitePeer = urlParams.get('peer');
    if (invitePeer) {
      pendingConnectFromUrl = invitePeer.trim();
      // Xóa query param cho gọn URL
      const cleanUrl = `${window.location.pathname}${window.location.hash}`;
      window.history.replaceState({}, document.title, cleanUrl);
    }

    // Nếu mở từ Link mời (thường là tab 2 trên cùng máy), luôn dùng sessionPeerId riêng để tránh trùng ID
    const initialId = (!pendingConnectFromUrl && profile.customPeerId)
      ? profile.customPeerId
      : window.AppStorage.getSessionPeerId();

    window.P2PEngine.init(initialId, profile);
  }

  bootstrap();
})();
