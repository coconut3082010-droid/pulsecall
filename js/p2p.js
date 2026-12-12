/**
 * P2PEngine — Lõi kết nối Serverless WebRTC sử dụng PeerJS.
 * - Hỗ trợ mã số ngắn 2 chữ số (ánh xạ nội bộ sang broker ID có tiền tố riêng để tránh trùng toàn cầu).
 * - Quản lý DataChannel (nhắn tin, gửi file, typing, call-signal)
 * - Quản lý MediaConnection (gọi thoại, gọi video HD, chia sẻ màn hình, fallback thông minh khi thiếu cam/mic).
 */
window.P2PEngine = (() => {
  const BROKER_PREFIX = 'pulsecall-v2-room-';

  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];

  let peer = null;
  let myCode = null; // Mã 2 chữ số hiển thị cho người dùng (vd: "42")
  let myProfile = { name: 'Người dùng', color: '#6366f1' };

  /** @type {Map<string, any>} shortCode -> DataConnection */
  const dataConns = new Map();

  let activeCall = null;
  let pendingIncomingCall = null;
  let localStream = null;
  let screenStream = null;
  let mixAudioCtx = null;
  let mixedAudioTrack = null;
  let isScreenSharing = false;
  let currentFacingMode = 'user'; // 'user' (trước) | 'environment' (sau)
  let currentVideoDeviceId = null;
  let currentCallMeta = null; // { peerId, isVideo }
  let fallbackCanvasTimer = null;

  const handlers = {
    onReady: () => {},
    onNetworkStatus: () => {},
    onPeerConnected: () => {},
    onPeerDisconnected: () => {},
    onPeerProfile: () => {},
    onMessage: () => {},
    onTyping: () => {},
    onIncomingCall: () => {},
    onCallAccepted: () => {},
    onRemoteStream: () => {},
    onCallEnded: () => {},
    onLocalStreamChanged: () => {},
    onError: () => {},
  };

  function toBrokerId(shortCode) {
    const clean = String(shortCode || '').trim();
    if (!clean) return undefined;
    if (clean.startsWith(BROKER_PREFIX)) return clean;
    return `${BROKER_PREFIX}${clean}`;
  }

  function fromBrokerId(brokerId) {
    const raw = String(brokerId || '');
    return raw.startsWith(BROKER_PREFIX) ? raw.slice(BROKER_PREFIX.length) : raw;
  }

  function setHandlers(newHandlers) {
    Object.assign(handlers, newHandlers);
  }

  function setProfile(profile) {
    myProfile = { name: profile.name, color: profile.color };
    dataConns.forEach((conn) => {
      if (conn.open) {
        conn.send({ type: 'profile', profile: myProfile });
      }
    });
  }

  function init(desiredCode, profile) {
    if (profile) {
      myProfile = { name: profile.name, color: profile.color };
    }
    destroy();

    if (typeof window.Peer === 'undefined') {
      handlers.onNetworkStatus('offline', 'Không tải được thư viện PeerJS');
      handlers.onError('Không thể tải PeerJS. Vui lòng kiểm tra kết nối Internet.');
      return;
    }

    const shortCode = window.AppStorage.normalizeShortCode(desiredCode) || window.AppStorage.generateShortId();
    const brokerId = toBrokerId(shortCode);

    handlers.onNetworkStatus('connecting', 'Đang kết nối mạng P2P...');

    peer = new window.Peer(brokerId, {
      debug: 1,
      config: { iceServers: ICE_SERVERS },
    });

    peer.on('open', (openedBrokerId) => {
      myCode = fromBrokerId(openedBrokerId);
      window.AppStorage.setSessionPeerId(myCode);
      handlers.onNetworkStatus('online', 'Sẵn sàng P2P');
      handlers.onReady(myCode);
    });

    peer.on('connection', (conn) => {
      setupDataConnection(conn);
    });

    peer.on('call', (mediaConn) => {
      const callerCode = fromBrokerId(mediaConn.peer);
      const isVideo = Boolean(mediaConn.metadata && mediaConn.metadata.video);

      if (activeCall || pendingIncomingCall) {
        sendRaw(callerCode, { type: 'call-signal', action: 'busy' });
        mediaConn.close();
        return;
      }

      pendingIncomingCall = mediaConn;
      currentCallMeta = { peerId: callerCode, isVideo };

      if (!isConnected(callerCode)) {
        connectToPeer(callerCode);
      }

      mediaConn.on('close', () => {
        if (pendingIncomingCall === mediaConn) {
          pendingIncomingCall = null;
          currentCallMeta = null;
          handlers.onCallEnded(callerCode, 'Người gọi đã hủy cuộc gọi');
        }
      });

      handlers.onIncomingCall(callerCode, isVideo, mediaConn.metadata || {});
    });

    peer.on('disconnected', () => {
      handlers.onNetworkStatus('connecting', 'Mất kết nối, đang thử lại...');
      setTimeout(() => {
        if (peer && !peer.destroyed && peer.disconnected) {
          peer.reconnect();
        }
      }, 2000);
    });

    peer.on('error', (err) => {
      if (err.type === 'unavailable-id') {
        const fallbackCode = window.AppStorage.generateShortId();
        window.AppStorage.setSessionPeerId(fallbackCode);
        handlers.onError(`Mã số "${shortCode}" đang được dùng. Đã đổi sang "${fallbackCode}".`);
        init(fallbackCode, myProfile);
        return;
      }
      if (err.type === 'peer-unavailable') {
        handlers.onError('Không tìm thấy mã số này hoặc người đó đang ngoại tuyến.');
        return;
      }
      if (err.type === 'network' || err.type === 'server-error') {
        handlers.onNetworkStatus('offline', 'Lỗi kết nối Signaling');
      }
      handlers.onError(`Lỗi P2P: ${err.message || err.type}`);
    });
  }

  function destroy() {
    endCall(false);
    dataConns.forEach((c) => {
      try { c.close(); } catch {}
    });
    dataConns.clear();
    if (peer) {
      try { peer.destroy(); } catch {}
      peer = null;
    }
    myCode = null;
  }

  function connectToPeer(remoteCode) {
    const cleanCode = window.AppStorage.normalizeShortCode(remoteCode) || (remoteCode || '').trim();
    if (!peer || peer.destroyed || !myCode) {
      handlers.onError('Mạng P2P chưa sẵn sàng. Vui lòng đợi vài giây.');
      return null;
    }
    if (!cleanCode) return null;
    if (cleanCode === myCode) {
      handlers.onError('Bạn không thể tự kết nối với chính mã số của mình.');
      return null;
    }

    const existing = dataConns.get(cleanCode);
    if (existing && existing.open) {
      return existing;
    }

    const conn = peer.connect(toBrokerId(cleanCode), {
      reliable: true,
      metadata: { profile: myProfile },
    });
    setupDataConnection(conn);
    return conn;
  }

  function setupDataConnection(conn) {
    const peerCode = fromBrokerId(conn.peer);

    conn.on('open', () => {
      dataConns.set(peerCode, conn);
      conn.send({ type: 'profile', profile: myProfile });
      handlers.onPeerConnected(peerCode);
    });

    conn.on('data', (payload) => {
      if (!payload || typeof payload !== 'object') return;
      switch (payload.type) {
        case 'profile':
          if (payload.profile) {
            handlers.onPeerProfile(peerCode, payload.profile);
          }
          break;
        case 'chat':
        case 'file':
          handlers.onMessage(peerCode, payload);
          break;
        case 'typing':
          handlers.onTyping(peerCode, Boolean(payload.isTyping));
          break;
        case 'call-signal':
          handleCallSignal(peerCode, payload);
          break;
        default:
          break;
      }
    });

    conn.on('close', () => {
      if (dataConns.get(peerCode) === conn) {
        dataConns.delete(peerCode);
      }
      handlers.onPeerDisconnected(peerCode);
    });

    conn.on('error', () => {
      if (dataConns.get(peerCode) === conn) {
        dataConns.delete(peerCode);
      }
      handlers.onPeerDisconnected(peerCode);
    });
  }

  function handleCallSignal(peerCode, payload) {
    const activePeerCode = activeCall ? fromBrokerId(activeCall.peer) : null;
    const pendingPeerCode = pendingIncomingCall ? fromBrokerId(pendingIncomingCall.peer) : null;

    if (payload.action === 'reject') {
      if (activePeerCode === peerCode) {
        cleanupCallState();
        handlers.onCallEnded(peerCode, 'Người nhận đã từ chối cuộc gọi');
      }
    } else if (payload.action === 'busy') {
      if (activePeerCode === peerCode) {
        cleanupCallState();
        handlers.onCallEnded(peerCode, 'Người dùng đang trong một cuộc gọi khác');
      }
    } else if (payload.action === 'hangup') {
      if (activePeerCode === peerCode || pendingPeerCode === peerCode) {
        cleanupCallState();
        handlers.onCallEnded(peerCode, 'Cuộc gọi đã kết thúc');
      }
    }
  }

  function isConnected(peerCode) {
    const conn = dataConns.get(peerCode);
    return Boolean(conn && conn.open);
  }

  function sendRaw(peerCode, data) {
    const conn = dataConns.get(peerCode);
    if (conn && conn.open) {
      conn.send(data);
      return true;
    }
    return false;
  }

  function sendChatMessage(peerCode, text) {
    const msg = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: 'chat',
      text,
      timestamp: Date.now(),
    };
    const ok = sendRaw(peerCode, msg);
    return ok ? msg : null;
  }

  function sendFileMessage(peerCode, fileInfo) {
    const msg = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: 'file',
      fileName: fileInfo.name,
      fileType: fileInfo.type,
      fileSize: fileInfo.size,
      dataUrl: fileInfo.dataUrl,
      timestamp: Date.now(),
    };
    const ok = sendRaw(peerCode, msg);
    return ok ? msg : null;
  }

  function sendTyping(peerCode, isTyping) {
    sendRaw(peerCode, { type: 'typing', isTyping });
  }

  /* -------------------- Media Acquisition & Video Fallback -------------------- */

  function createSilentAudioTrack() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const dst = ctx.createMediaStreamDestination();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0;
      osc.connect(gain);
      gain.connect(dst);
      osc.start();
      return dst.stream.getAudioTracks()[0] || null;
    } catch {
      return null;
    }
  }

  /**
   * Tạo video track dự phòng bằng Canvas nếu máy không có webcam vật lý,
   * giúp Video Call vẫn kết nối video track thật và hỗ trợ chuyển sang Chia sẻ màn hình mượt mà.
   */
  function createFallbackVideoTrack() {
    stopFallbackCanvas();
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    let frame = 0;

    const draw = () => {
      frame += 1;
      const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      grad.addColorStop(0, '#0f172a');
      grad.addColorStop(1, '#1e1b4b');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Vòng tròn động nhẹ
      const pulse = 56 + Math.sin(frame * 0.12) * 8;
      ctx.beginPath();
      ctx.arc(canvas.width / 2, canvas.height / 2 - 18, pulse, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(99, 102, 241, 0.45)';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Avatar tròn
      ctx.beginPath();
      ctx.arc(canvas.width / 2, canvas.height / 2 - 18, 46, 0, Math.PI * 2);
      ctx.fillStyle = myProfile.color || '#6366f1';
      ctx.fill();

      // Chữ viết tắt
      const initials = (myProfile.name || 'U').trim().slice(0, 2).toUpperCase();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 34px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(initials, canvas.width / 2, canvas.height / 2 - 17);

      // Tên và trạng thái
      ctx.font = '600 20px Inter, sans-serif';
      ctx.fillStyle = '#f1f5f9';
      ctx.fillText(myProfile.name || 'Người dùng', canvas.width / 2, canvas.height / 2 + 54);

      ctx.font = '400 13px Inter, sans-serif';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('Không tìm thấy webcam • Đang dùng video dự phòng', canvas.width / 2, canvas.height / 2 + 80);
    };

    draw();
    fallbackCanvasTimer = setInterval(draw, 100);
    const stream = canvas.captureStream ? canvas.captureStream(15) : null;
    return stream ? stream.getVideoTracks()[0] : null;
  }

  function stopFallbackCanvas() {
    if (fallbackCanvasTimer) {
      clearInterval(fallbackCanvasTimer);
      fallbackCanvasTimer = null;
    }
  }

  async function acquireMediaStream(wantVideo) {
    const mediaDevices = navigator.mediaDevices;

    if (wantVideo) {
      // 1. Thử lấy cả Camera + Micro thật
      if (mediaDevices && mediaDevices.getUserMedia) {
        try {
          return await mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
            audio: { echoCancellation: true, noiseSuppression: true },
          });
        } catch {
          // 2. Nếu lỗi micro nhưng có Camera thật -> lấy Camera + silent audio
          try {
            const camOnly = await mediaDevices.getUserMedia({
              video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
              audio: false,
            });
            const silentAudio = createSilentAudioTrack();
            if (silentAudio) camOnly.addTrack(silentAudio);
            handlers.onError('Không tìm thấy micro — đang gọi Video chỉ bằng camera.');
            return camOnly;
          } catch {
            // 3. Không có Camera thật -> lấy Micro thật + Canvas Video dự phòng
            let audioTrack = null;
            try {
              const micOnly = await mediaDevices.getUserMedia({ audio: true, video: false });
              audioTrack = micOnly.getAudioTracks()[0] || null;
            } catch {
              audioTrack = createSilentAudioTrack();
            }
            const combined = new MediaStream();
            const fallbackVideo = createFallbackVideoTrack();
            if (fallbackVideo) combined.addTrack(fallbackVideo);
            if (audioTrack) combined.addTrack(audioTrack);
            handlers.onError('Không tìm thấy webcam thật — đang bật khung Video dự phòng.');
            return combined;
          }
        }
      }

      // Trình duyệt không có mediaDevices (không phải HTTPS/localhost)
      const combined = new MediaStream();
      const fallbackVideo = createFallbackVideoTrack();
      const silentAudio = createSilentAudioTrack();
      if (fallbackVideo) combined.addTrack(fallbackVideo);
      if (silentAudio) combined.addTrack(silentAudio);
      handlers.onError('Trình duyệt chặn camera/micro — đang bật Video dự phòng.');
      return combined;
    }

    // Gọi thoại (Audio only)
    if (mediaDevices && mediaDevices.getUserMedia) {
      try {
        return await mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: false,
        });
      } catch {
        handlers.onError('Không tìm thấy micro — chế độ chỉ nghe.');
      }
    }
    const stream = new MediaStream();
    const silentAudio = createSilentAudioTrack();
    if (silentAudio) stream.addTrack(silentAudio);
    return stream;
  }

  /* -------------------- Call Lifecycle -------------------- */

  async function startCall(peerCode, isVideo) {
    if (!peer || peer.destroyed || !myCode) {
      handlers.onError('Mạng P2P chưa sẵn sàng.');
      return false;
    }
    if (activeCall || pendingIncomingCall) {
      handlers.onError('Bạn đang ở trong một cuộc gọi khác.');
      return false;
    }

    localStream = await acquireMediaStream(isVideo);
    const hasVideoTrack = localStream.getVideoTracks().length > 0;
    currentCallMeta = { peerId: peerCode, isVideo: isVideo || hasVideoTrack };

    const call = peer.call(toBrokerId(peerCode), localStream, {
      metadata: {
        video: isVideo || hasVideoTrack,
        callerName: myProfile.name,
        callerColor: myProfile.color,
      },
    });

    if (!call) {
      cleanupCallState();
      handlers.onError('Không thể khởi tạo cuộc gọi.');
      return false;
    }

    activeCall = call;
    bindMediaCallEvents(call, peerCode);
    return true;
  }

  async function acceptIncomingCall(withVideo) {
    if (!pendingIncomingCall) return false;
    const call = pendingIncomingCall;
    const peerCode = fromBrokerId(call.peer);
    const incomingWasVideo = Boolean(currentCallMeta && currentCallMeta.isVideo);
    pendingIncomingCall = null;

    localStream = await acquireMediaStream(withVideo);
    activeCall = call;
    currentCallMeta = {
      peerId: peerCode,
      isVideo: withVideo || incomingWasVideo,
    };

    bindMediaCallEvents(call, peerCode);
    handlers.onCallAccepted(peerCode);
    handlers.onLocalStreamChanged(localStream, false);
    call.answer(localStream);
    return true;
  }

  function rejectIncomingCall() {
    if (!pendingIncomingCall) return;
    const peerCode = fromBrokerId(pendingIncomingCall.peer);
    sendRaw(peerCode, { type: 'call-signal', action: 'reject' });
    try { pendingIncomingCall.close(); } catch {}
    pendingIncomingCall = null;
    currentCallMeta = null;
  }

  function bindMediaCallEvents(call, peerCode) {
    call.on('stream', (remoteStream) => {
      handlers.onRemoteStream(peerCode, remoteStream);
    });

    call.on('close', () => {
      if (activeCall === call) {
        cleanupCallState();
        handlers.onCallEnded(peerCode, 'Cuộc gọi đã kết thúc');
      }
    });

    call.on('error', (err) => {
      if (activeCall === call) {
        cleanupCallState();
        handlers.onCallEnded(peerCode, `Lỗi cuộc gọi: ${err.message || err.type}`);
      }
    });
  }

  function endCall(notifyRemote = true) {
    const targetCode =
      (activeCall && fromBrokerId(activeCall.peer)) ||
      (pendingIncomingCall && fromBrokerId(pendingIncomingCall.peer)) ||
      (currentCallMeta && currentCallMeta.peerId);

    if (notifyRemote && targetCode) {
      sendRaw(targetCode, { type: 'call-signal', action: 'hangup' });
    }
    cleanupCallState();
    return targetCode;
  }

  function cleanupCallState() {
    stopFallbackCanvas();
    if (activeCall) {
      try { activeCall.close(); } catch {}
      activeCall = null;
    }
    if (pendingIncomingCall) {
      try { pendingIncomingCall.close(); } catch {}
      pendingIncomingCall = null;
    }
    if (screenStream) {
      screenStream.getTracks().forEach((t) => t.stop());
      screenStream = null;
    }
    stopAudioMix();
    if (localStream) {
      localStream.getTracks().forEach((t) => t.stop());
      localStream = null;
    }
    isScreenSharing = false;
    currentFacingMode = 'user';
    currentVideoDeviceId = null;
    currentCallMeta = null;
  }

  function stopAudioMix() {
    if (mixedAudioTrack) {
      try { mixedAudioTrack.stop(); } catch {}
      mixedAudioTrack = null;
    }
    if (mixAudioCtx) {
      try { mixAudioCtx.close(); } catch {}
      mixAudioCtx = null;
    }
  }

  function toggleMute() {
    if (!localStream) return false;
    const audioTracks = localStream.getAudioTracks();
    if (audioTracks.length === 0) return true;
    const nextEnabled = !audioTracks[0].enabled;
    audioTracks.forEach((t) => { t.enabled = nextEnabled; });
    return !nextEnabled;
  }

  function toggleCamera() {
    if (!localStream) return false;
    const videoTracks = localStream.getVideoTracks();
    if (videoTracks.length === 0) return true;
    const nextEnabled = !videoTracks[0].enabled;
    videoTracks.forEach((t) => { t.enabled = nextEnabled; });
    return !nextEnabled;
  }

  async function switchCamera() {
    if (!localStream || !activeCall || !activeCall.peerConnection) {
      handlers.onError('Chỉ có thể đổi camera khi đang trong cuộc gọi.');
      return null;
    }
    if (isScreenSharing) {
      handlers.onError('Hãy tắt chia sẻ màn hình trước khi đổi camera.');
      return null;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      handlers.onError('Trình duyệt không hỗ trợ đổi camera.');
      return null;
    }

    const oldVideoTracks = localStream.getVideoTracks();
    const wasEnabled = oldVideoTracks.length > 0 ? oldVideoTracks[0].enabled : true;
    const prevDeviceId = oldVideoTracks[0]?.getSettings?.().deviceId || currentVideoDeviceId;
    const nextFacingMode = currentFacingMode === 'user' ? 'environment' : 'user';

    // Dừng track camera cũ trước (bắt buộc trên nhiều máy Android để giải phóng phần cứng camera)
    stopFallbackCanvas();
    oldVideoTracks.forEach((t) => t.stop());

    let newStream = null;
    let usedFacingMode = nextFacingMode;

    // 1. Ưu tiên đổi facingMode chính xác (điện thoại: trước <-> sau)
    try {
      newStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { exact: nextFacingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
    } catch {
      // 2. Fallback: duyệt danh sách camera (máy tính có 2 webcam hoặc thiết bị không hỗ trợ exact facingMode)
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices.filter((d) => d.kind === 'videoinput');
        if (videoInputs.length >= 2) {
          const currentIdx = videoInputs.findIndex((d) => d.deviceId === prevDeviceId);
          const nextDevice = videoInputs[(currentIdx + 1) % videoInputs.length];
          newStream = await navigator.mediaDevices.getUserMedia({
            video: {
              deviceId: { exact: nextDevice.deviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
          usedFacingMode = nextDevice.label?.toLowerCase().includes('back') ||
                           nextDevice.label?.toLowerCase().includes('rear') ||
                           nextDevice.label?.toLowerCase().includes('environment')
            ? 'environment'
            : nextFacingMode;
        } else {
          // Chỉ có 1 camera -> mở lại camera cũ và báo cho người dùng
          newStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: currentFacingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          });
          handlers.onError('Thiết bị chỉ có 1 camera.');
          usedFacingMode = currentFacingMode;
        }
      } catch {
        // Không tìm thấy webcam nào -> tạo lại fallback video
        const fallbackTrack = createFallbackVideoTrack();
        if (fallbackTrack) {
          newStream = new MediaStream([fallbackTrack]);
        }
        handlers.onError('Không thể chuyển đổi camera trên thiết bị này.');
        usedFacingMode = currentFacingMode;
      }
    }

    if (!newStream || newStream.getVideoTracks().length === 0) {
      return null;
    }

    const newVideoTrack = newStream.getVideoTracks()[0];
    newVideoTrack.enabled = wasEnabled;
    currentFacingMode = usedFacingMode;
    currentVideoDeviceId = newVideoTrack.getSettings?.().deviceId || null;

    // Cập nhật track trong localStream
    oldVideoTracks.forEach((t) => localStream.removeTrack(t));
    localStream.addTrack(newVideoTrack);

    // Đẩy track camera mới lên kết nối WebRTC cho bên kia
    const senders = activeCall.peerConnection.getSenders();
    const videoSender = senders.find((s) => s.track && s.track.kind === 'video') ||
                        senders.find((s) => !s.track && s.dtmf === null);
    if (videoSender) {
      await videoSender.replaceTrack(newVideoTrack);
    } else {
      activeCall.peerConnection.addTrack(newVideoTrack, localStream);
    }

    handlers.onLocalStreamChanged(localStream, false, currentFacingMode === 'environment');
    return {
      facingMode: currentFacingMode,
      isBackCamera: currentFacingMode === 'environment',
    };
  }

  async function toggleScreenShare() {
    if (!activeCall || !activeCall.peerConnection) {
      handlers.onError('Chỉ có thể chia sẻ màn hình khi đang trong cuộc gọi.');
      return false;
    }

    if (isScreenSharing) {
      stopScreenShare();
      return false;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      handlers.onError('Trình duyệt của bạn không hỗ trợ chia sẻ màn hình.');
      return false;
    }

    try {
      // Yêu cầu cả video + audio hệ thống / audio tab (để bên kia nghe được tiếng máy tính)
      screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: 'always' },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        systemAudio: 'include',
      });

      const screenVideoTrack = screenStream.getVideoTracks()[0];
      const screenAudioTracks = screenStream.getAudioTracks();
      const senders = activeCall.peerConnection.getSenders();

      // 1. Thay video track bằng màn hình
      const videoSender = senders.find((s) => s.track && s.track.kind === 'video');
      if (videoSender && screenVideoTrack) {
        await videoSender.replaceTrack(screenVideoTrack);
      } else if (screenVideoTrack) {
        activeCall.peerConnection.addTrack(screenVideoTrack, screenStream);
      }

      // 2. Xử lý âm thanh chia sẻ màn hình: trộn tiếng màn hình + tiếng micro (nếu có)
      if (screenAudioTracks.length > 0) {
        stopAudioMix();
        const micAudioTracks = localStream ? localStream.getAudioTracks() : [];
        let outgoingAudioTrack = screenAudioTracks[0];

        try {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (AudioCtx && micAudioTracks.length > 0) {
            mixAudioCtx = new AudioCtx();
            const dest = mixAudioCtx.createMediaStreamDestination();

            const screenSource = mixAudioCtx.createMediaStreamSource(new MediaStream([screenAudioTracks[0]]));
            screenSource.connect(dest);

            const micSource = mixAudioCtx.createMediaStreamSource(new MediaStream([micAudioTracks[0]]));
            micSource.connect(dest);

            mixedAudioTrack = dest.stream.getAudioTracks()[0] || screenAudioTracks[0];
            outgoingAudioTrack = mixedAudioTrack;
          }
        } catch {
          outgoingAudioTrack = screenAudioTracks[0];
        }

        const audioSender = senders.find((s) => s.track && s.track.kind === 'audio');
        if (audioSender && outgoingAudioTrack) {
          await audioSender.replaceTrack(outgoingAudioTrack);
        } else if (outgoingAudioTrack) {
          activeCall.peerConnection.addTrack(outgoingAudioTrack, screenStream);
        }
      } else {
        handlers.onError('Đang chia sẻ màn hình không có âm thanh — hãy bật "Chia sẻ âm thanh" khi chọn tab/màn hình.');
      }

      isScreenSharing = true;
      if (screenVideoTrack) {
        screenVideoTrack.onended = () => {
          if (isScreenSharing) stopScreenShare();
        };
      }

      handlers.onLocalStreamChanged(screenStream, true, false);
      return true;
    } catch {
      return false;
    }
  }

  function stopScreenShare() {
    if (!isScreenSharing) return;
    isScreenSharing = false;

    if (screenStream) {
      screenStream.getTracks().forEach((t) => t.stop());
      screenStream = null;
    }
    stopAudioMix();

    if (activeCall && activeCall.peerConnection && localStream) {
      const senders = activeCall.peerConnection.getSenders();

      // Khôi phục camera gốc
      const camTrack = localStream.getVideoTracks()[0] || null;
      const videoSender = senders.find((s) => s.track && s.track.kind === 'video');
      if (videoSender && camTrack) {
        videoSender.replaceTrack(camTrack).catch(() => {});
      }

      // Khôi phục micro gốc
      const micTrack = localStream.getAudioTracks()[0] || null;
      const audioSender = senders.find((s) => s.track && s.track.kind === 'audio');
      if (audioSender && micTrack) {
        audioSender.replaceTrack(micTrack).catch(() => {});
      }
    }

    if (localStream) {
      handlers.onLocalStreamChanged(localStream, false, currentFacingMode === 'environment');
    }
  }

  return {
    setHandlers,
    setProfile,
    init,
    destroy,
    connectToPeer,
    isConnected,
    sendChatMessage,
    sendFileMessage,
    sendTyping,
    startCall,
    acceptIncomingCall,
    rejectIncomingCall,
    endCall,
    toggleMute,
    toggleCamera,
    switchCamera,
    toggleScreenShare,
    getMyId: () => myCode,
    getLocalStream: () => (isScreenSharing ? screenStream : localStream),
    getCurrentCallMeta: () => currentCallMeta,
  };
})();
