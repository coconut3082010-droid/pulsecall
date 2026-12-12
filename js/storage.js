/**
 * AppStorage — Quản lý hồ sơ, danh bạ và lịch sử tin nhắn cục bộ (localStorage / sessionStorage).
 */
window.AppStorage = (() => {
  const KEYS = {
    PROFILE: 'pulsecall_profile_v1',
    CONTACTS: 'pulsecall_contacts_v1',
    MESSAGES: 'pulsecall_messages_v1',
    THEME: 'pulsecall_theme_v1',
    SESSION_ID: 'pulsecall_session_peer_id',
  };

  const AVATAR_COLORS = [
    '#6366f1', '#8b5cf6', '#ec4899', '#ef4444',
    '#f59e0b', '#10b981', '#06b6d4', '#3b82f6',
  ];

  function generateShortId() {
    // Sinh mã số 2 chữ số từ 10 đến 99
    return String(Math.floor(10 + Math.random() * 90));
  }

  function normalizeShortCode(input) {
    const digits = String(input || '').replace(/\D/g, '');
    if (digits.length >= 2) return digits.slice(0, 2);
    if (digits.length === 1) return `0${digits}`;
    return '';
  }

  function getSessionPeerId() {
    let id = sessionStorage.getItem(KEYS.SESSION_ID);
    if (!id || !/^\d{2}$/.test(id)) {
      id = generateShortId();
      sessionStorage.setItem(KEYS.SESSION_ID, id);
    }
    return id;
  }

  function setSessionPeerId(id) {
    sessionStorage.setItem(KEYS.SESSION_ID, id);
  }

  function getProfile() {
    try {
      const raw = localStorage.getItem(KEYS.PROFILE);
      if (raw) return JSON.parse(raw);
    } catch {}
    const defaultProfile = {
      name: `Người dùng ${Math.floor(100 + Math.random() * 900)}`,
      color: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
      customPeerId: '',
    };
    saveProfile(defaultProfile);
    return defaultProfile;
  }

  function saveProfile(profile) {
    try {
      localStorage.setItem(KEYS.PROFILE, JSON.stringify(profile));
    } catch {}
  }

  function getTheme() {
    return localStorage.getItem(KEYS.THEME) || 'dark';
  }

  function saveTheme(theme) {
    localStorage.setItem(KEYS.THEME, theme);
  }

  function getContacts() {
    try {
      const raw = localStorage.getItem(KEYS.CONTACTS);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function saveContacts(contacts) {
    try {
      localStorage.setItem(KEYS.CONTACTS, JSON.stringify(contacts));
    } catch {}
  }

  function getMessagesMap() {
    try {
      const raw = localStorage.getItem(KEYS.MESSAGES);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function saveMessagesMap(map) {
    try {
      localStorage.setItem(KEYS.MESSAGES, JSON.stringify(map));
    } catch {
      // Nếu đầy localStorage (do nhiều ảnh), cắt bớt tin nhắn cũ nhất
      const trimmed = {};
      for (const peerId of Object.keys(map)) {
        trimmed[peerId] = map[peerId].slice(-50);
      }
      try {
        localStorage.setItem(KEYS.MESSAGES, JSON.stringify(trimmed));
      } catch {}
    }
  }

  function getMessages(peerId) {
    const map = getMessagesMap();
    return map[peerId] || [];
  }

  function appendMessage(peerId, msg) {
    const map = getMessagesMap();
    if (!map[peerId]) map[peerId] = [];
    map[peerId].push(msg);
    if (map[peerId].length > 200) {
      map[peerId] = map[peerId].slice(-200);
    }
    saveMessagesMap(map);
  }

  function clearMessages(peerId) {
    const map = getMessagesMap();
    map[peerId] = [];
    saveMessagesMap(map);
  }

  return {
    AVATAR_COLORS,
    generateShortId,
    normalizeShortCode,
    getSessionPeerId,
    setSessionPeerId,
    getProfile,
    saveProfile,
    getTheme,
    saveTheme,
    getContacts,
    saveContacts,
    getMessages,
    appendMessage,
    clearMessages,
  };
})();
