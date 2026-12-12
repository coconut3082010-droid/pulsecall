/**
 * SoundFX — Tạo âm báo tin nhắn, nhạc chuông gọi đến/gọi đi bằng Web Audio API
 * Không cần tải file MP3 bên ngoài, hoạt động 100% offline/serverless.
 */
window.SoundFX = (() => {
  let ctx = null;
  let ringInterval = null;

  function ensureContext() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) ctx = new AudioCtx();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playTone(freq, duration, startOffset = 0, gainVal = 0.08, type = 'sine') {
    const audio = ensureContext();
    if (!audio) return;
    try {
      const now = audio.currentTime + startOffset;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // Ignore autoplay restrictions before user gesture
    }
  }

  function playMessage() {
    playTone(660, 0.12, 0, 0.06, 'sine');
    playTone(880, 0.14, 0.09, 0.05, 'sine');
  }

  function playConnected() {
    playTone(523.25, 0.1, 0, 0.05, 'triangle');
    playTone(659.25, 0.12, 0.08, 0.05, 'triangle');
  }

  function playCallEnd() {
    playTone(440, 0.12, 0, 0.06, 'sine');
    playTone(330, 0.18, 0.1, 0.06, 'sine');
  }

  function startIncomingRing() {
    stopRing();
    const burst = () => {
      playTone(784, 0.18, 0, 0.08, 'sine');
      playTone(987.77, 0.18, 0.2, 0.08, 'sine');
      playTone(784, 0.18, 0.4, 0.08, 'sine');
      playTone(987.77, 0.22, 0.6, 0.08, 'sine');
    };
    burst();
    ringInterval = setInterval(burst, 2200);
  }

  function startOutgoingRing() {
    stopRing();
    const burst = () => {
      playTone(440, 0.65, 0, 0.05, 'sine');
      playTone(480, 0.65, 0, 0.04, 'sine');
    };
    burst();
    ringInterval = setInterval(burst, 2400);
  }

  function stopRing() {
    if (ringInterval) {
      clearInterval(ringInterval);
      ringInterval = null;
    }
  }

  return {
    playMessage,
    playConnected,
    playCallEnd,
    startIncomingRing,
    startOutgoingRing,
    stopRing,
  };
})();
