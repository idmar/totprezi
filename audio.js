/* ═══════════════════════════════════════════════════════════
   多展廳原創純音樂生成引擎 · Generative Museum Soundscape
   1. 王國召《在場的缺席》 → 《灰燼與潮汐》(Ashes & Tide)
      D 小調懸留 · 深沉弦樂基底 · 稀疏弱音鋼琴 · 遠處海風雨絲
   2. 張林《時間與印跡》   → 《光層與回聲》(Layers of Light)
      F Lydian / 東方五聲九度 · 透明和弦層疊 · 日東月西立體聲泛音
   ═══════════════════════════════════════════════════════════ */

(() => {
  'use strict';

  const TRACK_META = {
    wangguozhao: {
      zh: '灰燼與潮汐',
      en: 'Ashes & Tide'
    },
    zhanglin: {
      zh: '光層與回聲',
      en: 'Layers of Light'
    }
  };

  let ctx = null;
  let masterGain = null;
  let dryBus = null;
  let wetBus = null;
  let isEnabled = false;
  let isHiddenPaused = false;
  let currentId = 'wangguozhao';
  let activeScene = null;

  const CROSSFADE_SEC = 2.4;

  // 建立 4.2 秒暗黑美術館空間卷積混響脈衝響應
  function createGalleryImpulse(audioCtx, duration = 4.2, decay = 2.6) {
    const rate = audioCtx.sampleRate;
    const length = Math.floor(rate * duration);
    const impulse = audioCtx.createBuffer(2, length, rate);

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decay) * (1 - Math.exp(-i / (rate * 0.025)));
        const white = Math.random() * 2 - 1;
        // 單極低通濾波，去除生硬金屬高頻，保留溫潤畫廊殘響
        lp = lp * 0.72 + white * 0.28;
        data[i] = lp * env * 0.55;
      }
    }
    return impulse;
  }

  function ensureContext() {
    if (ctx) return ctx;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    ctx = new AudioCtx();

    // 母帶溫潤低通 + 防削波壓縮
    const masterLP = ctx.createBiquadFilter();
    masterLP.type = 'lowpass';
    masterLP.frequency.value = 3400;
    masterLP.Q.value = 0.5;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 24;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.04;
    compressor.release.value = 0.35;

    masterGain = ctx.createGain();
    masterGain.gain.value = 0.0001;

    dryBus = ctx.createGain();
    dryBus.gain.value = 0.55;

    wetBus = ctx.createGain();
    wetBus.gain.value = 0.65;

    const convolver = ctx.createConvolver();
    convolver.buffer = createGalleryImpulse(ctx, 4.2, 2.6);

    dryBus.connect(masterLP);
    wetBus.connect(convolver);
    convolver.connect(masterLP);

    masterLP.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    return ctx;
  }

  function connectToMaster(node, wetRatio = 0.65) {
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    dry.gain.value = 1 - wetRatio * 0.45;
    wet.gain.value = wetRatio;
    node.connect(dry);
    node.connect(wet);
    dry.connect(dryBus);
    wet.connect(wetBus);
    return { dry, wet };
  }

  // 建立溫潤低音量環境風聲/雨絲噪聲層（用於王國召《山海/森林》肌理）
  function createAmbientWind(dest) {
    const bufferSize = ctx.sampleRate * 4;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const out = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      out[i] = (b0 + b1 + b2) * 0.25;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.9;

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.045;
    lfoGain.gain.value = 160;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const gain = ctx.createGain();
    gain.gain.value = 0.032;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    src.start();
    lfo.start();

    return () => {
      try { src.stop(); lfo.stop(); } catch (_) {}
      src.disconnect();
      lfo.disconnect();
    };
  }

  // ── 場景一：王國召《在場的缺席》→ 《灰燼與潮汐》 ──────
  function startWangGuozhaoScene() {
    const sceneGain = ctx.createGain();
    sceneGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    sceneGain.gain.exponentialRampToValueAtTime(0.85, ctx.currentTime + CROSSFADE_SEC);
    const links = connectToMaster(sceneGain, 0.72);

    const stoppers = [];
    const timers = [];

    // 1. 深沉低音弦樂持續基底（D2 + A2 + F3 暗色呼吸 Pad）
    const droneNotes = [
      { freq: 73.42, type: 'sawtooth', vol: 0.095, detune: -4 }, // D2
      { freq: 73.42, type: 'triangle', vol: 0.11, detune: 3 },   // D2
      { freq: 110.00, type: 'triangle', vol: 0.075, detune: -2 }, // A2
      { freq: 174.61, type: 'sine', vol: 0.045, detune: 2 }       // F3
    ];

    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 360;
    droneFilter.Q.value = 0.7;

    const breathLfo = ctx.createOscillator();
    const breathGain = ctx.createGain();
    breathLfo.frequency.value = 0.055; // 約 18 秒一次深呼吸
    breathGain.gain.value = 140;
    breathLfo.connect(breathGain);
    breathGain.connect(droneFilter.frequency);
    breathLfo.start();

    droneFilter.connect(sceneGain);

    const droneOscs = droneNotes.map((n) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = n.type;
      osc.frequency.value = n.freq;
      osc.detune.value = n.detune;
      g.gain.value = n.vol;
      osc.connect(g);
      g.connect(droneFilter);
      osc.start();
      return osc;
    });

    stoppers.push(() => {
      try { breathLfo.stop(); } catch (_) {}
      droneOscs.forEach((o) => { try { o.stop(); } catch (_) {} });
    });

    // 2. 極微弱海風/雨絲紋理
    stoppers.push(createAmbientWind(sceneGain));

    // 3. 稀疏弱音氈槌鋼琴（Felt Piano）— D 小調懸留音列
    const scale = [
      293.66, // D4
      329.63, // E4
      349.23, // F4
      440.00, // A4
      523.25, // C5
      587.33, // D5
      659.25  // E5
    ];
    // 沉靜樂句骨架（大量留白）
    const motifs = [
      [0, 3, 2],
      [4, 3, 1],
      [5, 3, 0],
      [2, 1, 0],
      [3, 6, 5]
    ];
    let motifIdx = 0;
    let noteInMotif = 0;
    let disposed = false;

    function playFeltNote(freq, velocity = 0.14, panVal = 0) {
      const now = ctx.currentTime;
      const noteGain = ctx.createGain();
      noteGain.gain.setValueAtTime(0.0001, now);
      noteGain.gain.linearRampToValueAtTime(velocity, now + 0.055);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, now + 5.8);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1400, now);
      lp.frequency.exponentialRampToValueAtTime(320, now + 4.5);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.value = freq;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = freq * 2;
      const g2 = ctx.createGain();
      g2.gain.value = 0.14;

      osc1.connect(lp);
      osc2.connect(g2);
      g2.connect(lp);
      lp.connect(noteGain);

      if (ctx.createStereoPanner) {
        const panner = ctx.createStereoPanner();
        panner.pan.value = panVal;
        noteGain.connect(panner);
        panner.connect(sceneGain);
      } else {
        noteGain.connect(sceneGain);
      }

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 6.0);
      osc2.stop(now + 6.0);
    }

    function scheduleNextPiano() {
      if (disposed) return;
      const motif = motifs[motifIdx % motifs.length];
      const degree = motif[noteInMotif];
      const freq = scale[degree];
      const pan = (Math.random() - 0.5) * 0.5;
      const vel = 0.11 + Math.random() * 0.05;

      playFeltNote(freq, vel, pan);

      // 偶爾輕輕疊加一個低八度或五度共振
      if (noteInMotif === 0 && Math.random() < 0.6) {
        playFeltNote(freq * 0.5, vel * 0.55, -pan * 0.5);
      }

      noteInMotif++;
      let delayMs;
      if (noteInMotif >= motif.length) {
        noteInMotif = 0;
        motifIdx++;
        // 樂句之間的「沉默」留白（5.5 ~ 8.2 秒）
        delayMs = 5500 + Math.random() * 2700;
      } else {
        delayMs = 2800 + Math.random() * 1800;
      }
      timers.push(setTimeout(scheduleNextPiano, delayMs));
    }

    timers.push(setTimeout(scheduleNextPiano, 1600));

    return {
      id: 'wangguozhao',
      fadeOutAndStop() {
        disposed = true;
        timers.forEach(clearTimeout);
        const now = ctx.currentTime;
        sceneGain.gain.cancelScheduledValues(now);
        sceneGain.gain.setValueAtTime(Math.max(sceneGain.gain.value, 0.0001), now);
        sceneGain.gain.exponentialRampToValueAtTime(0.0001, now + CROSSFADE_SEC);
        setTimeout(() => {
          stoppers.forEach((fn) => fn());
          sceneGain.disconnect();
          links.dry.disconnect();
          links.wet.disconnect();
        }, (CROSSFADE_SEC + 0.3) * 1000);
      }
    };
  }

  // ── 場景二：張林《時間與印跡》→ 《光層與回聲》 ──────────
  function startZhangLinScene() {
    const sceneGain = ctx.createGain();
    sceneGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    sceneGain.gain.exponentialRampToValueAtTime(0.85, ctx.currentTime + CROSSFADE_SEC);
    const links = connectToMaster(sceneGain, 0.68);

    const stoppers = [];
    const timers = [];
    let disposed = false;

    // 1. 透明疊層和弦流轉（Fmaj9 → Dm9 → Cmaj9 → Am11，象徵日東月西與透明色層）
    const chords = [
      [174.61, 220.00, 261.63, 329.63, 392.00], // Fmaj9 (F3 A3 C4 E4 G4)
      [146.83, 220.00, 261.63, 329.63, 349.23], // Dm9   (D3 A3 C4 E4 F4)
      [130.81, 196.00, 246.94, 293.66, 329.63], // Cmaj9 (C3 G3 B3 D4 E4)
      [110.00, 196.00, 261.63, 293.66, 329.63]  // Am11  (A2 G3 C4 D4 E4)
    ];
    let chordIdx = 0;

    function triggerPadChord() {
      if (disposed) return;
      const chord = chords[chordIdx % chords.length];
      chordIdx++;
      const now = ctx.currentTime;
      const dur = 12.5;

      const padFilter = ctx.createBiquadFilter();
      padFilter.type = 'lowpass';
      padFilter.frequency.setValueAtTime(620, now);
      padFilter.frequency.linearRampToValueAtTime(1150, now + dur * 0.45);
      padFilter.frequency.linearRampToValueAtTime(520, now + dur);

      const chordGain = ctx.createGain();
      chordGain.gain.setValueAtTime(0.0001, now);
      chordGain.gain.linearRampToValueAtTime(0.058, now + 3.6);
      chordGain.gain.linearRampToValueAtTime(0.048, now + dur - 3.6);
      chordGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      padFilter.connect(chordGain);
      chordGain.connect(sceneGain);

      chord.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        osc.type = i === 0 ? 'triangle' : 'sine';
        osc.frequency.value = freq;
        osc.detune.value = (i % 2 === 0 ? -3 : 3);
        osc.connect(padFilter);
        osc.start(now);
        osc.stop(now + dur + 0.1);
      });

      timers.push(setTimeout(triggerPadChord, 9200));
    }

    triggerPadChord();

    // 2. 玻璃豎琴 / 古琴泛音交替應答（日東「右」與月西「左」的立體聲空間對話）
    const pentatonic = [
      349.23, // F4
      392.00, // G4
      440.00, // A4
      523.25, // C5
      587.33, // D5
      659.25, // E5
      783.99, // G5
      880.00  // A5
    ];
    let eastWestToggle = 1;
    let lastDeg = 2;

    function playGlassHarmonic(freq, velocity = 0.085, panVal = 0) {
      const now = ctx.currentTime;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(velocity, now + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 4.8);

      // 輕柔 FM 泛音，呈現溫潤琉璃與古琴泛音質感
      const carrier = ctx.createOscillator();
      carrier.type = 'sine';
      carrier.frequency.value = freq;

      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.value = freq * 2.0;

      const modGain = ctx.createGain();
      modGain.gain.setValueAtTime(freq * 0.28, now);
      modGain.gain.exponentialRampToValueAtTime(0.01, now + 1.2);

      mod.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(g);

      if (ctx.createStereoPanner) {
        const panner = ctx.createStereoPanner();
        panner.pan.value = panVal;
        g.connect(panner);
        panner.connect(sceneGain);
      } else {
        g.connect(sceneGain);
      }

      carrier.start(now);
      mod.start(now);
      carrier.stop(now + 5.0);
      mod.stop(now + 5.0);
    }

    function scheduleNextHarmonic() {
      if (disposed) return;
      // 柔和級進或五度跳進，避免雜亂隨機跳音
      const stepChoices = [-2, -1, 1, 2, 3];
      const delta = stepChoices[Math.floor(Math.random() * stepChoices.length)];
      lastDeg = Math.max(0, Math.min(pentatonic.length - 1, lastDeg + delta));

      const freq = pentatonic[lastDeg];
      const pan = eastWestToggle * (0.25 + Math.random() * 0.35);
      eastWestToggle *= -1;

      playGlassHarmonic(freq, 0.075 + Math.random() * 0.03, pan);

      // 偶爾補上一顆輕柔泛音回聲
      if (Math.random() < 0.35) {
        const echoFreq = pentatonic[(lastDeg + 2) % pentatonic.length];
        timers.push(setTimeout(() => {
          if (!disposed) playGlassHarmonic(echoFreq, 0.04, -pan * 0.6);
        }, 720));
      }

      const delayMs = 2000 + Math.random() * 2200;
      timers.push(setTimeout(scheduleNextHarmonic, delayMs));
    }

    timers.push(setTimeout(scheduleNextHarmonic, 1400));

    return {
      id: 'zhanglin',
      fadeOutAndStop() {
        disposed = true;
        timers.forEach(clearTimeout);
        const now = ctx.currentTime;
        sceneGain.gain.cancelScheduledValues(now);
        sceneGain.gain.setValueAtTime(Math.max(sceneGain.gain.value, 0.0001), now);
        sceneGain.gain.exponentialRampToValueAtTime(0.0001, now + CROSSFADE_SEC);
        setTimeout(() => {
          stoppers.forEach((fn) => fn());
          sceneGain.disconnect();
          links.dry.disconnect();
          links.wet.disconnect();
        }, (CROSSFADE_SEC + 0.3) * 1000);
      }
    };
  }

  function startSceneForId(id) {
    if (!ctx) return;
    if (activeScene && activeScene.id === id) return;
    if (activeScene) {
      activeScene.fadeOutAndStop();
      activeScene = null;
    }
    if (id === 'zhanglin') {
      activeScene = startZhangLinScene();
    } else {
      activeScene = startWangGuozhaoScene();
    }
  }

  function updateButtonUI() {
    const btn = document.getElementById('audioBtn');
    if (!btn) return;
    const labelEl = btn.querySelector('.audio-label');
    const meta = TRACK_META[currentId] || TRACK_META.wangguozhao;
    btn.classList.toggle('playing', isEnabled);
    btn.setAttribute('aria-pressed', isEnabled ? 'true' : 'false');
    if (labelEl) {
      labelEl.textContent = isEnabled ? meta.zh : '展廳配樂';
    }
    btn.title = isEnabled
      ? `正在播放：${meta.zh} (${meta.en}) · 點擊靜音`
      : `開啟展廳原創純音樂：${meta.zh} (${meta.en})`;
  }

  function unlockOnGesture() {
    if (!ctx || !isEnabled) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    window.removeEventListener('pointerdown', unlockOnGesture, true);
    window.removeEventListener('keydown', unlockOnGesture, true);
  }

  function enable() {
    const audioCtx = ensureContext();
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
      // 若為 30 秒無交互自動巡展觸發且被瀏覽器自動播放策略暫停，待首次輕觸即刻解鎖出聲
      window.addEventListener('pointerdown', unlockOnGesture, { capture: true, passive: true });
      window.addEventListener('keydown', unlockOnGesture, { capture: true, passive: true });
    }
    isEnabled = true;
    const now = audioCtx.currentTime;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setValueAtTime(Math.max(masterGain.gain.value, 0.0001), now);
    masterGain.gain.exponentialRampToValueAtTime(0.9, now + 1.4);
    startSceneForId(currentId);
    updateButtonUI();
  }

  function disable() {
    isEnabled = false;
    if (ctx && masterGain) {
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(Math.max(masterGain.gain.value, 0.0001), now);
      masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
      setTimeout(() => {
        if (!isEnabled && activeScene) {
          activeScene.fadeOutAndStop();
          activeScene = null;
        }
      }, 900);
    }
    updateButtonUI();
  }

  function toggle() {
    if (isEnabled) disable();
    else enable();
  }

  function setExhibition(id) {
    if (!id) return;
    currentId = id;
    if (isEnabled && ctx) {
      startSceneForId(id);
    }
    updateButtonUI();
  }

  // 頁面切至背景自動靜音，回到前台柔和恢復
  document.addEventListener('visibilitychange', () => {
    if (!ctx || !masterGain || !isEnabled) return;
    const now = ctx.currentTime;
    if (document.hidden) {
      isHiddenPaused = true;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(Math.max(masterGain.gain.value, 0.0001), now);
      masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
    } else if (isHiddenPaused) {
      isHiddenPaused = false;
      if (ctx.state === 'suspended') ctx.resume();
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(Math.max(masterGain.gain.value, 0.0001), now);
      masterGain.gain.exponentialRampToValueAtTime(0.9, now + 1.0);
    }
  });

  window.ExhibitionAudio = {
    enable,
    disable,
    toggle,
    setExhibition,
    isPlaying: () => isEnabled,
    getTrackMeta: (id) => TRACK_META[id || currentId] || TRACK_META.wangguozhao
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', updateButtonUI);
  } else {
    updateButtonUI();
  }
})();
