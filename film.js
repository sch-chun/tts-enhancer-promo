/* ==========================================================================
   film.js — 全片时间轴引擎
   一切画面都是 render(t) 的纯函数：可播放、可任意 seek、可离线逐帧导出。
   ========================================================================== */
(() => {
  'use strict';

  /* ---------------- 基础 ---------------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const E = {
    linear: (p) => p,
    out: (p) => 1 - Math.pow(1 - p, 3),
    out5: (p) => 1 - Math.pow(1 - p, 5),
    inOut: (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
    in: (p) => p * p * p,
    back: (p) => { const c = 1.7; return 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2); },
  };

  const S = {
    intro: $('.scene-intro'),
    before: $('.scene-before'),
    after: $('.scene-after'),
    providers: $('.scene-providers'),
    free: $('.scene-providers-secondary'),
    principle: $('.scene-principle'),
    next: $('.scene-next'),
    studio: $('.scene-studio'),
    outro: $('.scene-outro'),
  };
  const ORDER = ['intro', 'before', 'after', 'providers', 'free', 'principle', 'next', 'studio', 'outro'];
  const LABEL = { intro: '片头', before: '普通 TTS', after: '增强对比', providers: '百炼 × StepFun', free: 'MiMo × FishAudio', principle: '原理说明', next: '声音场景', studio: 'TTS Studio', outro: '片尾' };

  /* ---------------- 音频 ---------------- */
  const AUDIO_V = '2.0.1';
  const audioUrl = (file) => `audio/${file}?v=${AUDIO_V}`;
  const FILES = {
    plain: 'plain.mp3',
    enhanced: 'enhanced.mp3',
    providerPlain: 'provider-bailian-plain.mp3',
    providerEnhanced: 'provider-bailian-enhanced.mp3',
    stepfunPlain: 'stepfun-plain.mp3',
    stepfunEnhanced: 'stepfun-enhanced.mp3',
    mimoPlain: 'mimo-plain.mp3',
    mimoEnhanced: 'mimo-enhanced.mp3',
    fishPlain: 'fish-plain.mp3',
    fishEnhanced: 'fish-enhanced.mp3',
    nextRain: 'next-rain.mp3',
    nextGame: 'next-game.mp3',
  };
  const FALLBACK = { plain: 12.9, enhanced: 21.1, providerPlain: 9.34, providerEnhanced: 13.03, stepfunPlain: 7.51, stepfunEnhanced: 8.23, mimoPlain: 6.29, mimoEnhanced: 7.25, fishPlain: 3.81, fishEnhanced: 7.13, nextRain: 12.89, nextGame: 9.59 };

  const STATE = { buffers: {}, dur: {}, peaks: {}, segments: [0, 0.55, 1], segFound: false };

  /* 手动试听状态：key = before / after / bailian / stepfun / mimo / fish */
  const PREVIEW = { key: null, kind: null, p: 0 };
  const PROV_CLIPS = {
    bailian: { scene: 'providers', plain: 'providerPlain', enh: 'providerEnhanced' },
    stepfun: { scene: 'providers', plain: 'stepfunPlain', enh: 'stepfunEnhanced' },
    mimo: { scene: 'free', plain: 'mimoPlain', enh: 'mimoEnhanced' },
    fish: { scene: 'free', plain: 'fishPlain', enh: 'fishEnhanced' },
  };

  let ctx = null;
  const getCtx = () => {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
    }
    return ctx;
  };

  async function loadAudio() {
    const ac = getCtx();
    await Promise.all(Object.entries(FILES).map(async ([kind, file]) => {
      try {
        delete STATE.buffers[kind];
        const res = await fetch(audioUrl(file));
        if (!res.ok) throw new Error(String(res.status));
        const raw = await res.arrayBuffer();
        const buf = await ac.decodeAudioData(raw);
        STATE.buffers[kind] = buf;
        STATE.dur[kind] = buf.duration;
      } catch (err) {
        STATE.dur[kind] = FALLBACK[kind];
      }
    }));
  }

  /* 静音段检测：返回 [{at, len}]，单位秒 */
  function silences(buffer) {
    const data = buffer.getChannelData(0);
    const hop = Math.floor(buffer.sampleRate * 0.02);
    const rms = [];
    let peak = 0;
    for (let i = 0; i + hop <= data.length; i += hop) {
      let sum = 0;
      for (let j = 0; j < hop; j += 1) sum += data[i + j] * data[i + j];
      const v = Math.sqrt(sum / hop);
      rms.push(v);
      if (v > peak) peak = v;
    }
    const th = peak * 0.055;
    const out = [];
    let quiet = false;
    let start = 0;
    rms.forEach((v, idx) => {
      if (v < th && !quiet) { quiet = true; start = idx; }
      if (v >= th && quiet) {
        quiet = false;
        const len = (idx - start) * 0.02;
        if (len > 0.16) out.push({ at: ((start + idx) / 2) * 0.02, len });
      }
    });
    return out;
  }

  /* 供应商片段：整段播完（不再截到第一个停顿） */
  function fullOf(kind) {
    const buf = STATE.buffers[kind];
    if (!buf) return STATE.dur[kind] ? STATE.dur[kind] * 1000 : 7600;
    return Math.round(buf.duration * 1000);
  }

  /* ---------------- 时间轴 ---------------- */
  const TL = {};
  const CLIPS = [];
  let TOTAL = 0;

  function buildTimeline() {
    CLIPS.length = 0;
    let t = 0;
    const put = (key, dur, clips) => {
      TL[key] = { start: t, dur, clips: clips || [] };
      TL[key].clips.forEach((c) => CLIPS.push(c));
      t += dur;
    };

    put('intro', 3600);
    put('before', 900 + STATE.dur.plain * 1000 + 500, [{ key: 'plain', at: t + 900, dur: STATE.dur.plain * 1000 }]);
    put('after', 900 + STATE.dur.enhanced * 1000 + 900, [{ key: 'enhanced', at: t + 900, dur: STATE.dur.enhanced * 1000 }]);

    /* 供应商两屏：每张卡「普通 → 增强」整段各一遍 */
    const AB_GAP = 380;    // 换挡停顿：普通播完 → 开关翻到增强
    const CARD_GAP = 620;  // 两张卡之间
    const block = (p, e) => p + AB_GAP + e;

    const P1 = fullOf('providerPlain');
    const E1 = fullOf('providerEnhanced');
    const P2 = fullOf('stepfunPlain');
    const E2 = fullOf('stepfunEnhanced');
    const b1 = block(P1, E1);
    put('providers', 1500 + b1 + CARD_GAP + block(P2, E2) + 760, [
      { key: 'providerPlain', at: t + 1500, dur: P1 },
      { key: 'providerEnhanced', at: t + 1500 + P1 + AB_GAP, dur: E1 },
      { key: 'stepfunPlain', at: t + 1500 + b1 + CARD_GAP, dur: P2 },
      { key: 'stepfunEnhanced', at: t + 1500 + b1 + CARD_GAP + P2 + AB_GAP, dur: E2 },
    ]);

    const P3 = fullOf('mimoPlain');
    const E3 = fullOf('mimoEnhanced');
    const P4 = fullOf('fishPlain');
    const E4 = fullOf('fishEnhanced');
    const b3 = block(P3, E3);
    put('free', 1500 + b3 + CARD_GAP + block(P4, E4) + 760, [
      { key: 'mimoPlain', at: t + 1500, dur: P3 },
      { key: 'mimoEnhanced', at: t + 1500 + P3 + AB_GAP, dur: E3 },
      { key: 'fishPlain', at: t + 1500 + b3 + CARD_GAP, dur: P4 },
      { key: 'fishEnhanced', at: t + 1500 + b3 + CARD_GAP + P4 + AB_GAP, dur: E4 },
    ]);

    put('principle', 7000);

    /* 声音场景：两张卡顺序各放一遍（台词 + 音效 + 环境音一次生成） */
    const N1 = STATE.dur.nextRain * 1000;
    const N2 = STATE.dur.nextGame * 1000;
    const N_LEAD = 1400;
    const N_GAP = 700;
    put('next', N_LEAD + N1 + N_GAP + N2 + 1200, [
      { key: 'nextRain', at: t + N_LEAD, dur: N1 },
      { key: 'nextGame', at: t + N_LEAD + N1 + N_GAP, dur: N2 },
    ]);

    put('studio', 7200);
    put('outro', 5500);

    TOTAL = t;

    const enh = STATE.buffers.enhanced;
    if (enh) {
      const gaps = silences(enh).filter((g) => g.at > 1);
      const top = gaps.slice().sort((a, b) => b.len - a.len).slice(0, 2).sort((a, b) => a.at - b.at);
      if (top.length === 2) {
        STATE.segments = [0, top[0].at, top[1].at];
        STATE.segFound = true;
      }
    }
  }

  const sceneAt = (t) => {
    for (let i = ORDER.length - 1; i >= 0; i -= 1) {
      if (t >= TL[ORDER[i]].start) return ORDER[i];
    }
    return 'intro';
  };
  const clipOf = (key) => CLIPS.find((c) => c.key === key);
  const clipP = (key, t) => {
    const c = clipOf(key);
    if (!c || !c.dur) return 0;
    return clamp((t - c.at) / c.dur);
  };
  const playingNow = (t) => {
    for (const c of CLIPS) if (t >= c.at && t <= c.at + c.dur) return c.key;
    return null;
  };

  /* ---------------- 补间 ---------------- */
  const TWEENS = [];
  const COUNTERS = [];
  const TYPES = [];

  function A(key, off, dur, el, opt = {}) {
    if (!el) return;
    // 场景前段的揭示整体收快一档：切场后 0.9s 内画面必须站住，别让旁白在空台上说话
    if (!opt.prop && off < 1400 && dur >= 520) { off *= 0.72; dur = Math.max(340, dur * 0.74); }
    TWEENS.push({
      el,
      at: TL[key].start + off,
      dur,
      from: opt.from ?? 0,
      to: opt.to ?? 1,
      ease: E[opt.ease || 'out'],
      prop: opt.prop || '--p',
    });
  }
  const STAGGER = (key, off, dur, els, step = 100, opt = {}) => els.forEach((el, i) => A(key, off + i * step, dur, el, opt));

  function C(key, off, dur, el, from, to, digits, suffix = '') {
    if (!el) return;
    COUNTERS.push({ el, at: TL[key].start + off, dur, from, to, digits, suffix });
  }

  function TYPE(key, off, dur, el, full) {
    if (!el) return;
    TYPES.push({ el, at: TL[key].start + off, dur, full: full !== undefined ? full : el.textContent });
  }

  function buildTweens() {
    TWEENS.length = 0;
    COUNTERS.length = 0;
    TYPES.length = 0;

    /* ---- 片头 ---- */
    const I = S.intro;
    A('intro', 60, 640, $('.brand-lockup', I));
    A('intro', 240, 560, $('.eyebrow', I));
    A('intro', 360, 860, $('h1', I));
    A('intro', 780, 720, $('.intro-lead', I));
    STAGGER('intro', 1080, 520, $$('.tag-row span', I), 90);
    A('intro', 140, 940, $('.orbit-one', I), { ease: 'out5' });
    A('intro', 250, 940, $('.orbit-two', I), { ease: 'out5' });
    A('intro', 360, 940, $('.orbit-three', I), { ease: 'out5' });
    A('intro', 380, 860, $('.voice-core', I), { ease: 'back' });
    STAGGER('intro', 700, 620, $$('.floating-chip', I), 130, { ease: 'back' });
    A('intro', 1120, 720, $('#heroWave', I));
    A('intro', 1460, 760, $('.intro-footer', I));
    A('intro', 0, 3600, I, { prop: '--cam', ease: 'linear' });

    /* ---- 01 BEFORE ---- */
    const B = S.before;
    A('before', 40, 520, $('.scene-index', B));
    A('before', 120, 760, $('h2', B));
    A('before', 300, 700, $('.scene-heading > p', B));
    A('before', 460, 780, $('.request-card', B));
    A('before', 620, 780, $('.before-audio', B));
    A('before', 880, 480, $('.request-label', B));
    A('before', 980, 700, $('.request-text', B));
    A('before', 1240, 600, $('.request-payload', B));
    TYPE('before', 1260, 1300, $('.request-payload pre', B));
    STAGGER('before', 2860, 420, $$('.missing-row span', B), 110, { ease: 'back' });
    A('before', 3220, 560, $('.missing-row b', B), { ease: 'back' });
    STAGGER('before', 2280, 520, $$('.audio-meta > div', B), 90);
    A('before', 2960, 620, $('.audio-note', B));
    A('before', 4300, 700, $('.scene-caption', B));
    A('before', 200, TL.before.dur - 1500, B, { prop: '--cam', ease: 'linear' });

    /* ---- 02 AFTER ---- */
    const F = S.after;
    A('after', 30, 520, $('.scene-index', F));
    A('after', 100, 740, $('h2', F));
    A('after', 300, 600, $('.ab-switch', F));
    A('after', 460, 760, $('.ab-switch', F), { prop: '--k', ease: 'back' });
    A('after', 420, 780, $('.decision-card', F));
    A('after', 560, 780, $('.audio-card', F));
    A('after', 760, 700, $('.decision-top', F));

    const segs = $$('.decision-quote .seg', F);
    const lead = 900;
    const segTimes = [820, lead + STATE.segments[1] * 1000 - 140, lead + STATE.segments[2] * 1000 - 140];
    segs.forEach((el, i) => {
      const at = i === 0 ? segTimes[0] : Math.max(segTimes[0] + 200, segTimes[i]);
      A('after', at, 480, el, { ease: 'out' });
      A('after', at + 70, 460, $('.tts-tag', el), { ease: 'back' });
    });

    STAGGER('after', 1120, 520, $$('.param-grid > div', F), 90);
    C('after', 1420, 760, $('[data-count="speed"]', F) || null, 1, 0.85, 2, '×');
    C('after', 1520, 760, $('[data-count="pitch"]', F) || null, 1, 0.9, 2, '×');
    C('after', 1620, 760, $('[data-count="volume"]', F) || null, 0, 45, 0, '');
    A('after', 1250, 700, $('.mini-flow', F));
    STAGGER('after', 2560, 520, $$('.mini-flow i', F), 150);
    STAGGER('after', 2960, 520, $$('.audio-meta > div', F), 90);
    A('after', 3340, 620, $('.audio-note', F));
    A('after', 700, 1200, $('#wavePlainAfter', F), { prop: '--g', from: 1, to: 0, ease: 'linear' });
    A('after', 400, TL.after.dur - 1600, F, { prop: '--cam', ease: 'linear' });
    const bp = $('#afterPlayButton', F);
    if (bp) {
      A('after', 760, 460, bp, { ease: 'back' });
      A('after', 1480, 420, bp, { prop: '--bp', from: 1, to: 0, ease: 'inOut' });
    }

    /* ---- 03 / 04 供应商 ---- */
    const prov = (key, scene, cfg) => {
      A(key, 30, 520, $('.scene-index', scene));
      A(key, 110, 740, $('h2', scene));
      A(key, 280, 700, $('.scene-heading > p', scene));
      const cards = $$('.provider-card', scene);
      const clips = TL[key].clips;
      cards.forEach((card, i) => {
        const plain = clips[i * 2];
        const enh = clips[i * 2 + 1];
        // 两张卡一起上台：文案变短后，单卡独占半屏太久会显得空
        const base = i === 0 ? 420 : 720;
        const flip = enh.at - TL[key].start - 340;
        A(key, base, 760, card, { ease: 'out' });
        A(key, base + 100, 520, $('.window-bar', card));
        A(key, base + 180, 520, $('.provider-card-head', card));
        A(key, base + 240, 620, $('.provider-quote', card));
        STAGGER(key, base + 360, 460, $$('.instruction-row span', card), 70);
        A(key, base + 420, 520, $('.provider-audio', card));
        A(key, base + 520, 520, $('.provider-audio-meta', card));
        A(key, flip, 520, $('.provider-ab', card), { prop: '--k', ease: 'back' });
      });
      A(key, TL[key].dur - 900, 700, $('.scene-caption', scene));
      A(key, 200, TL[key].dur - 1400, scene, { prop: '--cam', ease: 'linear' });
    };
    prov('providers', S.providers, {});
    prov('free', S.free, {});

    /* ---- 05 原理 ---- */
    const P = S.principle;
    A('principle', 30, 520, $('.scene-index', P));
    A('principle', 100, 740, $('h2', P));
    A('principle', 260, 700, $('.scene-heading > p', P));
    STAGGER('principle', 380, 620, $$('.pipeline-card', P), 130);
    STAGGER('principle', 500, 460, $$('.pipeline-arrow', P), 130, { ease: 'back' });
    A('principle', 1420, 700, $('.param-panel', P));
    TYPE('principle', 1520, 1300, $('.param-panel pre', P));
    A('principle', 2600, 700, $('.principle-note', P));
    A('principle', 200, TL.principle.dur - 1500, P, { prop: '--cam', ease: 'linear' });

    /* ---- 06 声音场景 ---- */
    const N = S.next;
    A('next', 30, 520, $('.scene-index', N));
    A('next', 100, 740, $('h2', N));
    A('next', 240, 700, $('.scene-heading > p', N));
    $$('.next-card', N).forEach((card, i) => {
      const base = i === 0 ? 400 : 560;
      A('next', base, 760, card, { ease: 'out' });
      A('next', base + 80, 520, $('.window-bar', card));
      A('next', base + 150, 520, $('.provider-card-head', card));
      A('next', base + 210, 620, $('.provider-quote', card));
      STAGGER('next', base + 300, 460, $$('.instruction-row span', card), 70);
      A('next', base + 360, 520, $('.provider-audio', card));
    });
    A('next', TL.next.dur - 900, 700, $('.scene-caption', N));
    A('next', 200, TL.next.dur - 1400, N, { prop: '--cam', ease: 'linear' });

    /* ---- 07 STUDIO ---- */
    const T = S.studio;
    A('studio', 30, 520, $('.scene-index', T));
    A('studio', 100, 740, $('h2', T));
    A('studio', 260, 700, $('.scene-heading > p', T));
    A('studio', 380, 820, $('.studio-window', T));
    A('studio', 620, 600, $('.studio-volumebar', T));
    A('studio', 680, 600, $('.studio-sidebar', T));
    STAGGER('studio', 760, 520, $$('.studio-nav', T), 90);
    A('studio', 820, 600, $('.studio-main h1', T));
    A('studio', 900, 700, $('.studio-content-panel', T));
    STAGGER('studio', 1000, 460, $$('.provider-tabs span', T), 70);
    A('studio', 1080, 520, $('.auth-config', T));
    A('studio', 1180, 520, $('.clone-tip', T));
    A('studio', 1280, 520, $('.voice-list-head', T));
    STAGGER('studio', 1400, 520, $$('.sf-voice-table tbody tr', T), 110);

    const cursor = $('.studio-cursor', T);
    if (cursor) {
      A('studio', 1750, 320, cursor, { ease: 'out' });
      A('studio', 1850, 980, cursor, { prop: '--cx', from: 560, to: 1256, ease: 'inOut' });
      A('studio', 1850, 980, cursor, { prop: '--cy', from: 470, to: 340, ease: 'out' });
      A('studio', 2950, 460, cursor, { prop: '--tap', ease: 'out' });
    }
    A('studio', 1600, 700, $('.scene-caption', T));
    A('studio', 300, TL.studio.dur - 1600, T, { prop: '--cam', ease: 'linear' });

    /* ---- 07 片尾 ---- */
    const O = S.outro;
    A('outro', 80, 720, $('.outro-logo', O), { ease: 'back' });
    A('outro', 360, 560, $('.eyebrow', O));
    A('outro', 460, 820, $('h2', O));
    A('outro', 900, 620, $('.outro-lead', O));
    A('outro', 1120, 700, $('.outro-cta', O), { ease: 'back' });
    A('outro', 1420, 620, $('.outro-meta', O));
    A('outro', 1620, 620, $('.outro-content code', O));
    A('outro', 240, 1000, $('.outro-wave', O));
    A('outro', 120, 1400, $('.outro-glow', O));
    A('outro', 0, 5500, O, { prop: '--cam', ease: 'linear' });
  }

  /* ---------------- 波形 ---------------- */
  const WAVES = {};
  const COLORS = {
    plain: { base: '#b9bdc4', lit: '#5d789f' },
    enhanced: { base: '#b9c3cf', lit: '#274b7a' },
    fish: { base: '#bfc9c6', lit: '#1f5f59' },
  };

  function peaksOf(buffer, bars) {
    const data = buffer.getChannelData(0);
    const block = Math.max(1, Math.floor(data.length / bars));
    const out = [];
    let max = 0;
    for (let b = 0; b < bars; b += 1) {
      let p = 0;
      const end = Math.min(data.length, (b + 1) * block);
      for (let i = b * block; i < end; i += 1) {
        const v = Math.abs(data[i]);
        if (v > p) p = v;
      }
      out.push(p);
      if (p > max) max = p;
    }
    return out.map((v) => (max ? v / max : 0));
  }

  function peaksFor(kind, bars = 72, durMs) {
    const buf = STATE.buffers[kind];
    if (!buf) return Array.from({ length: bars }, (_, i) => 0.16 + 0.6 * Math.abs(Math.sin(i * 0.7 + 1)));
    if (!durMs || durMs >= buf.duration * 1000 - 50) return peaksOf(buf, bars);
    const data = buf.getChannelData(0);
    const n = Math.min(data.length, Math.floor(buf.sampleRate * (durMs / 1000)));
    const slice = data.subarray(0, n);
    return peaksOf({ getChannelData: () => slice, sampleRate: buf.sampleRate, duration: durMs / 1000 }, bars);
  }

  function makeWave(canvas, peaks, colors) {
    if (!canvas) return null;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || 560;
    const h = canvas.clientHeight || 126;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);

    const bake = (fill) => {
      const c = document.createElement('canvas');
      c.width = canvas.width;
      c.height = canvas.height;
      const g = c.getContext('2d');
      g.scale(dpr, dpr);
      const n = peaks.length;
      const step = w / n;
      const bw = Math.max(2, step * 0.52);
      const mid = h / 2;
      peaks.forEach((p, i) => {
        const bh = Math.max(3, p * (h - 16));
        const x = i * step + (step - bw) / 2;
        g.globalAlpha = 0.45 + p * 0.55;
        g.fillStyle = fill;
        g.beginPath();
        if (g.roundRect) g.roundRect(x, mid - bh / 2, bw, bh, bw / 2);
        else g.rect(x, mid - bh / 2, bw, bh);
        g.fill();
      });
      return c;
    };

    return { canvas, base: bake(colors.base), lit: bake(colors.lit), drawn: -1 };
  }

  function drawWave(wave, p) {
    if (!wave) return;
    p = clamp(p);
    if (Math.abs(p - wave.drawn) < 0.0006) return;
    wave.drawn = p;
    const c = wave.canvas;
    const g = c.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    g.drawImage(wave.base, 0, 0);
    if (p > 0) {
      g.save();
      g.beginPath();
      g.rect(0, 0, c.width * p, c.height);
      g.clip();
      g.drawImage(wave.lit, 0, 0);
      g.restore();
    }
    if (p > 0.002 && p < 0.998) {
      const x = c.width * p;
      g.fillStyle = 'rgba(39,75,122,.85)';
      g.fillRect(x - 1, 8, 2, c.height - 16);
      g.fillStyle = 'rgba(39,75,122,.14)';
      g.fillRect(x - 6, 8, 12, c.height - 16);
    }
  }

  function buildWaves() {
    WAVES.plain = makeWave($('#wavePlain'), peaksFor('plain'), COLORS.plain);
    WAVES.enhanced = makeWave($('#waveEnhanced'), peaksFor('enhanced'), COLORS.enhanced);
    WAVES.ghost = makeWave($('#wavePlainAfter'), peaksFor('plain'), { base: '#c9ccd2', lit: '#c9ccd2' });

    // AFTER 卡「普通」试听单独一层，避免和 ghost 抢同一块 canvas
    let pvCanvas = $('#wavePlainPreview', S.after);
    if (!pvCanvas && S.after) {
      pvCanvas = document.createElement('canvas');
      pvCanvas.className = 'waveform';
      pvCanvas.id = 'wavePlainPreview';
      pvCanvas.width = 560;
      pvCanvas.height = 150;
      const stack = $('.wave-stack', S.after);
      if (stack) stack.appendChild(pvCanvas);
    }
    if (pvCanvas) {
      pvCanvas.hidden = false;
      WAVES.afterPlain = makeWave(pvCanvas, peaksFor('plain'), COLORS.plain);
      pvCanvas.hidden = true;
    }

    /* 供应商卡：每张卡两条波形（普通 / 增强），A/B 切换时整体换层 */
    const PROV_KINDS = { bailian: 'provider', stepfun: 'stepfun', mimo: 'mimo', fish: 'fish' };
    Object.entries(PROV_KINDS).forEach(([provider, prefix]) => {
      const cP = document.querySelector(`[data-provider-wave="${provider}"][data-provider-kind="plain"]`);
      const cE = document.querySelector(`[data-provider-wave="${provider}"][data-provider-kind="enhanced"]`);
      // 两条都量一遍尺寸再烘，隐藏状态下 clientWidth 是 0
      if (cP) cP.hidden = false;
      if (cE) cE.hidden = false;
      const colors = provider === 'fish' ? COLORS.fish : COLORS.enhanced;
      WAVES[`${provider}P`] = makeWave(cP, peaksFor(`${prefix}Plain`, 72), COLORS.plain);
      WAVES[`${provider}E`] = makeWave(cE, peaksFor(`${prefix}Enhanced`, 72), colors);
      if (cP) cP.hidden = true;
    });

    /* 声音场景：两条各一张波形 */
    WAVES.nextRain = makeWave($('#waveNextRain'), peaksFor('nextRain', 72), COLORS.enhanced);
    WAVES.nextGame = makeWave($('#waveNextGame'), peaksFor('nextGame', 72), COLORS.fish);

    $$('.outro-wave i').forEach((bar, i) => {
      bar.style.setProperty('--h', `${6 + Math.abs(Math.sin(i * 0.9)) * 34}px`);
      bar.style.setProperty('--d', `${-(i % 11) * 0.13}s`);
    });

    // 片头能量条 / 片尾波形：用真实包络
    const hero = $('#heroWave');
    if (hero && !hero.childElementCount) {
      peaksFor('enhanced', 39).forEach((p) => {
        const bar = document.createElement('i');
        bar.style.setProperty('--h', `${8 + p * 46}px`);
        hero.appendChild(bar);
      });
    }
  }

  /* ---------------- 渲染 ---------------- */
  function applyTweens(t) {
    for (const tw of TWEENS) {
      const v = tw.from + (tw.to - tw.from) * tw.ease(clamp((t - tw.at) / tw.dur));
      tw.el.style.setProperty(tw.prop, String(v));
    }
    for (const c of COUNTERS) {
      const p = clamp((t - c.at) / c.dur);
      const v = c.from + (c.to - c.from) * E.out(p);
      c.el.textContent = v.toFixed(c.digits) + c.suffix;
    }
    for (const ty of TYPES) {
      const p = clamp((t - ty.at) / ty.dur);
      const n = Math.round(ty.full.length * p);
      const caret = p > 0 && p < 1 ? '<span class="caret"></span>' : '';
      ty.el.innerHTML = escapeHTML(ty.full.slice(0, n)) + caret;
    }
  }

  const escapeHTML = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

  const wipeEl = $('#wipe');

  function renderWipe(t) {
    if (!wipeEl) return;
    const cuts = [TL.before.start, TL.after.start, TL.providers.start, TL.free.start, TL.principle.start, TL.next.start, TL.studio.start, TL.outro.start];
    const half = 320;
    const hold = 80;
    let w = -2;
    for (const c of cuts) {
      if (t >= c - half && t <= c + half) {
        if (t <= c - hold) w = -1 + (t - (c - half)) / (half - hold);
        else if (t <= c + hold) w = 0;
        else w = (t - (c + hold)) / (half - hold);
      }
    }
    wipeEl.style.opacity = w === -2 ? '0' : '1';
    wipeEl.style.setProperty('--w', String(w));
  }

  const envAt = (kind, t) => {
    const c = clipOf(kind);
    const peaks = STATE.peaks[kind];
    if (!c || !peaks || !peaks.length) return 0;
    const sec = (t - c.at) / 1000;
    const full = c.dur / 1000;
    if (sec <= 0 || sec >= full) return 0;
    const x = (sec / full) * (peaks.length - 1);
    const i = Math.floor(x);
    const f = x - i;
    const a = peaks[i];
    const b = peaks[Math.min(peaks.length - 1, i + 1)];
    return a + (b - a) * f;
  };

  function paintPlayButton(btn, on, pulse) {
    if (!btn) return;
    const use = btn.querySelector('use');
    if (use) {
      const href = on ? '#i-pause' : '#i-play';
      if (use.getAttribute('href') !== href) use.setAttribute('href', href);
    }
    btn.style.setProperty('--pulse', on ? pulse.toFixed(3) : '0');
  }

  /* 某个播放器当前该画到哪儿：手动试听优先，否则跟时间轴 */
  function audioState(key, clipKey, t) {
    const c = clipOf(clipKey);
    const pre = PREVIEW.key === key;
    const p = pre ? PREVIEW.p : clipP(clipKey, t);
    const on = pre ? !!pv : playingNow(t) === clipKey;
    const pulse = on && c ? envAt(clipKey, c.at + p * c.dur) : 0;
    return { pre, p, on, pulse, c };
  }

  function renderSceneExtras(t, key) {
    // 波形 + 播放键
    if (key === 'next') {
      const cards = [['nextRain', 'rain', 'nextRain'], ['nextGame', 'game', 'nextGame']];
      cards.forEach(([clipKey, cardId], i) => {
        const c = TL.next.clips[i];
        const pre = PREVIEW.key === clipKey;
        const st = audioState(clipKey, clipKey, t);
        drawWave(WAVES[clipKey], st.p);
        paintPlayButton($(`[data-play="${clipKey}"]`, S.next), st.on, st.pulse);
        const card = $(`[data-next-card="${cardId}"]`, S.next);
        if (card) card.classList.toggle('is-focus', pre || (t >= c.at - 320 && t < c.at + c.dur + 260));
      });
    }
    if (key === 'studio') {
      const row = $('.sf-voice-table tbody tr', S.studio);
      if (row) row.classList.toggle('is-tap', t >= TL.studio.start + 3000);
    }
    if (key === 'before') {
      const st = audioState('before', 'plain', t);
      drawWave(WAVES.plain, st.p);
      paintPlayButton($('.before-audio .big-play', S.before), st.on, st.pulse);
    }
    if (key === 'after') {
      const st = audioState('after', 'enhanced', t);
      const prePlain = st.pre && PREVIEW.kind === 'plain';
      const pvCanvas = $('#wavePlainPreview', S.after);
      const ghost = $('#wavePlainAfter', S.after);
      const enhCanvas = $('#waveEnhanced', S.after);
      if (prePlain) {
        if (pvCanvas) pvCanvas.hidden = false;
        if (ghost) ghost.style.opacity = '0';
        if (enhCanvas) enhCanvas.style.opacity = '0';
        drawWave(WAVES.afterPlain, PREVIEW.p);
        paintPlayButton($('#afterPlayButton', S.after), !!pv, envAt('plain', clipOf('plain').at + PREVIEW.p * clipOf('plain').dur));
      } else {
        if (pvCanvas) pvCanvas.hidden = true;
        if (ghost) ghost.style.opacity = '';
        if (enhCanvas) enhCanvas.style.opacity = '';
        drawWave(WAVES.enhanced, st.p);
        paintPlayButton($('#afterPlayButton', S.after), st.on, st.pulse);
      }
      const abKind = st.pre ? PREVIEW.kind : (t >= TL.after.start + 720 ? 'enhanced' : 'plain');
      const ab = $('.ab-switch', S.after);
      if (ab) {
        $$('button', ab).forEach((b) => b.classList.toggle('is-active', b.dataset.ab === abKind));
      }
      const mode = st.pre ? PREVIEW.kind : 'enhanced';
      const modeEl = $('#afterAudioMode', S.after);
      const durEl = $('#afterAudioDuration', S.after);
      const labEl = $('#afterAudioLabel', S.after);
      if (modeEl && modeEl.textContent !== (mode === 'plain' ? '普通' : '增强')) modeEl.textContent = mode === 'plain' ? '普通' : '增强';
      if (durEl) {
        const want = `${STATE.dur[mode].toFixed(1)}s`;
        if (durEl.textContent !== want) durEl.textContent = want;
      }
      if (labEl) {
        const want = mode === 'plain' ? '普通合成' : '增强合成';
        if (labEl.textContent !== want) labEl.textContent = want;
      }
      $$('.decision-quote .seg', S.after).forEach((seg, i) => {
        const t0 = TL.after.start + (i === 0 ? 820 : 900 + STATE.segments[i] * 1000 - 140);
        const t1 = i === 2 ? Infinity : TL.after.start + 900 + STATE.segments[i + 1] * 1000 - 140;
        seg.classList.toggle('live', t >= t0 && t < t1);
        seg.classList.toggle('past', t >= t1);
        seg.classList.toggle('future', t < t0);
      });
    }
    if (key === 'providers' || key === 'free') {
      const scene = key === 'providers' ? S.providers : S.free;
      const map = key === 'providers'
        ? [['bailian', 'providerPlain', 'providerEnhanced'], ['stepfun', 'stepfunPlain', 'stepfunEnhanced']]
        : [['mimo', 'mimoPlain', 'mimoEnhanced'], ['fish', 'fishPlain', 'fishEnhanced']];
      const clips = TL[key].clips;
      map.forEach(([provider, pk, ek], i) => {
        const plain = clips[i * 2];
        const enh = clips[i * 2 + 1];
        const pre = PREVIEW.key === provider;
        const isEnh = pre ? PREVIEW.kind === ek : t >= enh.at - 340;
        const kind = isEnh ? ek : pk;
        const dur = isEnh ? enh.dur : plain.dur;
        const st = audioState(provider, kind, t);

        const cwP = $(`[data-provider-wave="${provider}"][data-provider-kind="plain"]`, scene);
        const cwE = $(`[data-provider-wave="${provider}"][data-provider-kind="enhanced"]`, scene);
        if (cwP) cwP.hidden = isEnh;
        if (cwE) cwE.hidden = !isEnh;
        drawWave(WAVES[provider + (isEnh ? 'E' : 'P')], st.p);
        paintPlayButton($(`[data-provider-play="${provider}"]`, scene), st.on, st.pulse);

        const card = $(`[data-provider-card="${provider}"]`, scene);
        const nextAt = clips[(i + 1) * 2] ? clips[(i + 1) * 2].at : Infinity;
        const on = pre || (t >= plain.at - 320 && t < nextAt - 320);
        if (card) card.classList.toggle('is-focus', on);

        const ab = card ? $('.provider-ab', card) : null;
        if (ab) {
          ab.classList.toggle('is-enhanced', isEnh);
          $$('button', ab).forEach((b) => b.classList.toggle('is-active', (b.dataset.providerKind === 'enhanced') === isEnh));
        }

        const lab = $(`[data-provider-mode="${provider}"]`, scene);
        if (lab) {
          const txt = `${isEnh ? '增强' : '普通'} · ${(dur / 1000).toFixed(1)}s`;
          if (lab.textContent !== txt) lab.textContent = txt;
        }
        const pillP = $(`[data-provider-status="${provider}"][data-status="${pk}"]`, scene);
        const pillE = $(`[data-provider-status="${provider}"][data-status="${ek}"]`, scene);
        if (pillP) pillP.hidden = isEnh;
        if (pillE) pillE.hidden = !isEnh;
      });
    }

  }

  function renderHud(t) {
    hudTime.textContent = fmt(t);
    if (hudTotal) hudTotal.textContent = fmt(TOTAL);
    const idx = ORDER.indexOf(curScene);
    if (hudName) hudName.textContent = LABEL[curScene] || '';
    if (hudCounter) hudCounter.textContent = `${String(idx + 1).padStart(2, '0')} / ${String(ORDER.length).padStart(2, '0')}`;
    $$('#timeline button').forEach((b, i) => {
      const seg = TL[ORDER[i]];
      const p = clamp((t - seg.start) / seg.dur);
      b.firstElementChild.style.transform = `scaleX(${p})`;
      b.classList.toggle('is-active', ORDER[i] === curScene);
    });
    $$('#filmProgress span').forEach((s, i) => {
      const seg = TL[ORDER[i]];
      s.firstElementChild.style.transform = `scaleX(${clamp((t - seg.start) / seg.dur)})`;
    });
  }

  let curScene = '';
  const hudTime = $('#currentTime');
  const hudTotal = $('#totalTime');
  const hudFill = $('#filmProgress');
  const hudName = $('#filmSceneName');
  const hudCounter = $('#filmCounter');

  function render(t) {
    t = clamp(t, 0, TOTAL);
    const key = sceneAt(t);
    if (key !== curScene) {
      curScene = key;
      ORDER.forEach((k) => S[k] && S[k].classList.toggle('is-active', k === key));
    }
    applyTweens(t);
    renderWipe(t);
    renderSceneExtras(t, key);
    renderHud(t);
  }

  /* ---------------- 播放 ---------------- */
  let playing = false;
  let t = 0;
  let anchorT = 0;
  let anchorCtx = 0;
  let raf = 0;
  let sources = [];

  const clockNow = () => (playing ? anchorT + (ctx ? (ctx.currentTime - anchorCtx) * 1000 : 0) : t);
  const fmt = (ms) => {
    const s = Math.max(0, ms) / 1000;
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  };

  function stopSources() {
    sources.forEach((s) => { try { s.stop(); } catch (e) { /* noop */ } });
    sources = [];
  }

  function scheduleAudio(fromMs) {
    if (!ctx) return;
    stopSources();
    for (const clip of CLIPS) {
      const buf = STATE.buffers[clip.key];
      if (!buf) continue;
      const end = clip.at + clip.dur;
      if (fromMs >= end) continue;
      const startAt = Math.max(fromMs, clip.at);
      const offset = (startAt - clip.at) / 1000;
      if (offset >= buf.duration) continue;
      const dur = Math.min(end - startAt, (buf.duration - offset) * 1000) / 1000;
      if (dur <= 0.03) continue;

      const when = ctx.currentTime + Math.max(0, (startAt - fromMs) / 1000);
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = buf;
      src.connect(gain).connect(ctx.destination);
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(1, when + 0.03);
      gain.gain.setValueAtTime(1, when + Math.max(0.06, dur - 0.12));
      gain.gain.linearRampToValueAtTime(0, when + dur);
      src.start(when, offset, dur);
      sources.push(src);
    }
  }

  /* ---------------- BGM：8bit 循环，跟着播放起停，人声一响就闪避 ---------------- */
  const BGM = { buf: null, src: null, gain: null, level: 0.45, duck: 0.4, enabled: true };

  async function loadBgm() {
    if (!ctx) return;
    for (const file of ['audio/bgm-8bit-loop.mp3', 'audio/bgm-8bit-loop.wav']) {
      try {
        const res = await fetch(`${file}?v=${AUDIO_V}`);
        if (!res.ok) throw new Error(String(res.status));
        BGM.buf = await ctx.decodeAudioData(await res.arrayBuffer());
        return;
      } catch (e) {
        BGM.buf = null;
      }
    }
  }

  function stopBgm() {
    if (!BGM.src) return;
    try { BGM.src.stop(); } catch (e) { /* noop */ }
    try { BGM.src.disconnect(); } catch (e) { /* noop */ }
    BGM.src = null;
    BGM.gain = null;
  }

  function startBgm(fromMs) {
    if (!BGM.buf || !ctx || !BGM.enabled) return;
    if (document.documentElement.classList.contains('render')) return;
    stopBgm();
    const src = ctx.createBufferSource();
    src.buffer = BGM.buf;
    src.loop = true;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(BGM.level, ctx.currentTime, 0.12);
    src.connect(g).connect(ctx.destination);
    src.start(ctx.currentTime, (fromMs / 1000) % BGM.buf.duration);
    BGM.src = src;
    BGM.gain = g;
  }

  function voiceActive(ms) {
    return CLIPS.some((c) => ms >= c.at - 120 && ms < c.at + c.dur + 120);
  }

  function updateBgm(ms) {
    if (!BGM.gain) return;
    const target = BGM.level * (voiceActive(ms) ? BGM.duck : 1);
    BGM.gain.gain.setTargetAtTime(target, ctx.currentTime, 0.15);
  }

  /* 顶栏的「背景音乐」开关：只换这一段，不改 HTML/CSS 文件 */
  const BGM_STYLE = `
    .bgm-toggle{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;
      border:1px solid rgba(39,75,122,.20);border-radius:999px;background:rgba(255,255,255,.5);
      color:#41536d;font:inherit;font-size:12px;letter-spacing:.02em;cursor:pointer;
      transition:border-color .18s,color .18s,background .18s}
    .bgm-toggle:hover{border-color:rgba(39,75,122,.45);color:#274b7a;background:rgba(255,255,255,.85)}
    .bgm-toggle svg{flex:none;display:block}
    .bgm-toggle .bgm-off{display:none}
    .bgm-toggle.is-off{color:#8d8574;border-color:rgba(120,110,90,.24);background:rgba(255,255,255,.32)}
    .bgm-toggle.is-off .bgm-on{display:none}
    .bgm-toggle.is-off .bgm-off{display:block}`;

  function paintBgmButton(btn) {
    btn.classList.toggle('is-off', !BGM.enabled);
    btn.setAttribute('aria-pressed', String(BGM.enabled));
    btn.title = BGM.enabled ? '关闭背景音乐' : '打开背景音乐';
  }

  function toggleBgm() {
    BGM.enabled = !BGM.enabled;
    const btn = document.getElementById('bgmToggle');
    if (btn) paintBgmButton(btn);
    if (!BGM.enabled) stopBgm();
    else if (playing) startBgm(clockNow());
  }

  function mountBgmToggle() {
    const bar = document.querySelector('.topbar-actions');
    if (!bar || document.getElementById('bgmToggle')) return;
    const style = document.createElement('style');
    style.textContent = BGM_STYLE;
    document.head.appendChild(style);
    const btn = document.createElement('button');
    btn.id = 'bgmToggle';
    btn.type = 'button';
    btn.className = 'bgm-toggle';
    btn.innerHTML =
      '<svg class="bgm-on" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M4 9.5h3.4L12 5.4v13.2l-4.6-4.1H4z"/><path d="M15.6 8.9a4.4 4.4 0 0 1 0 6.2"/>' +
      '<path d="M18.1 6.4a7.8 7.8 0 0 1 0 11.2"/></svg>' +
      '<svg class="bgm-off" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M4 9.5h3.4L12 5.4v13.2l-4.6-4.1H4z"/><path d="M16 9.6l4.4 4.8M20.4 9.6L16 14.4"/></svg>' +
      '<span>背景音乐</span>';
    btn.addEventListener('click', toggleBgm);
    paintBgmButton(btn);
    bar.appendChild(btn);
  }

  function loop() {
    raf = requestAnimationFrame(loop);
    const now = clockNow();
    if (now >= TOTAL) {
      // 网页版是无限循环：整片回到 0 接着放，BGM 一直不断
      const over = Math.min(now - TOTAL, 250);
      t = 0;
      anchorT = 0;
      anchorCtx = ctx ? ctx.currentTime - over / 1000 : 0;
      curScene = '';
      scheduleAudio(0);
      render(0);
      updateBgm(0);
      return;
    }
    render(now);
    updateBgm(now);
  }

  async function play() {
    if (playing) return;
    hideStartHint();
    if (PREVIEW.key) clearPreview(false);
    if (t >= TOTAL - 40) t = 0;
    if (ctx && ctx.state !== 'running') { try { await ctx.resume(); } catch (e) { /* noop */ } }
    anchorT = t;
    anchorCtx = ctx ? ctx.currentTime : 0;
    playing = true;
    setPlayIcon(true);
    scheduleAudio(t);
    startBgm(t);
    loop();
  }

  function pause() {
    if (!playing) return;
    t = clockNow();
    playing = false;
    cancelAnimationFrame(raf);
    stopSources();
    stopBgm();
    setPlayIcon(false);
    render(t);
  }

  function seek(ms, keepPlaying = true) {
    if (PREVIEW.key) clearPreview(false);
    t = clamp(Number(ms) || 0, 0, TOTAL);
    if (playing) {
      anchorT = t;
      anchorCtx = ctx ? ctx.currentTime : 0;
      if (keepPlaying) { scheduleAudio(t); startBgm(t); }
    }
    render(t);
  }

  /* ---------------- 手动试听：点卡片就放，电影暂停 ---------------- */
  let pv = null;

  function stopPreviewAudio() {
    if (!pv) return;
    try { pv.src.stop(); } catch (e) { /* noop */ }
    if (pv.raf) cancelAnimationFrame(pv.raf);
    pv = null;
  }

  function clearPreview(keep = true) {
    stopPreviewAudio();
    if (!keep) { PREVIEW.key = null; PREVIEW.kind = null; PREVIEW.p = 0; }
    render(t);
  }

  async function startPreview(key, kind, fromSec = 0) {
    const buf = STATE.buffers[kind];
    if (!buf) return;
    if (playing) pause();
    if (ctx && ctx.state !== 'running') { try { await ctx.resume(); } catch (e) { return; } }
    hideStartHint();
    stopPreviewAudio();
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    src.connect(gain).connect(ctx.destination);
    gain.gain.value = 1;
    const t0 = ctx.currentTime + 0.03;
    src.start(t0, Math.min(fromSec, Math.max(0, buf.duration - 0.02)));
    pv = { key, kind, src, startedAt: t0 - fromSec, dur: buf.duration, raf: 0 };
    PREVIEW.key = key;
    PREVIEW.kind = kind;
    PREVIEW.p = clamp(fromSec / buf.duration);
    const tick = () => {
      if (!pv) return;
      PREVIEW.p = clamp((ctx.currentTime - pv.startedAt) / pv.dur);
      render(t);
      if (PREVIEW.p >= 1) {
        PREVIEW.p = 1;
        stopPreviewAudio(); // 播完停在结尾，模式保持，方便来回听
        render(t);
        return;
      }
      pv.raf = requestAnimationFrame(tick);
    };
    pv.raf = requestAnimationFrame(tick);
    render(t);
  }

  function togglePreview(key, kind) {
    const same = PREVIEW.key === key && PREVIEW.kind === kind;
    if (same && pv) { clearPreview(true); return; }
    const buf = STATE.buffers[kind];
    const from = same && buf && PREVIEW.p < 0.999 ? PREVIEW.p * buf.duration : 0;
    startPreview(key, kind, from);
  }

  function providerMode(provider) {
    const map = PROV_CLIPS[provider];
    if (!map) return 'enhanced';
    if (PREVIEW.key === provider) return PREVIEW.kind === map.enh ? 'enhanced' : 'plain';
    const c = clipOf(map.enh);
    return c && t >= c.at - 340 ? 'enhanced' : 'plain';
  }

  function showStartHint() {
    if ($('#startHint') || document.documentElement.classList.contains('render')) return;
    const b = document.createElement('button');
    b.id = 'startHint';
    b.type = 'button';
    b.innerHTML = '<span class="sh-play"><svg><use href="#i-play"/></svg></span><span class="sh-text">点击开始播放<small>浏览器拦了自动播放，点一下即可 · 全片约 3 分钟</small></span>';
    b.addEventListener('click', async () => {
      try { await ctx.resume(); } catch (e) { /* noop */ }
      hideStartHint();
      play();
    });
    document.body.appendChild(b);
  }

  function hideStartHint() {
    const el = $('#startHint');
    if (el) el.remove();
  }

  const setPlayIcon = (on) => {
    const use = $('#playPause use');
    if (use) use.setAttribute('href', on ? '#i-pause' : '#i-play');
  };

  /* ---------------- 适配尺寸 ---------------- */
  function fit() {
    const stage = $('#stage');
    const shell = $('#stageShell');
    const isRender = document.documentElement.classList.contains('render');
    const isRecord = document.body.classList.contains('record-mode');
    if (isRender) {
      const scale = Math.min(window.innerWidth / 1600, window.innerHeight / 900);
      stage.style.transform = `scale(${scale})`;
      stage.style.transformOrigin = 'top left';
      stage.style.left = `${(window.innerWidth - 1600 * scale) / 2}px`;
      stage.style.top = `${(window.innerHeight - 900 * scale) / 2}px`;
      shell.style.width = '100vw';
      shell.style.height = '100vh';
      return;
    }
    const mobile = window.innerWidth <= 900;
    const landscape = window.matchMedia('(orientation: landscape)').matches;
    const horizontalPadding = isRecord ? 0 : mobile ? (landscape ? 12 : 24) : 48;
    const verticalReserve = isRecord ? 0 : mobile ? (landscape ? 86 : 138) : (window.innerHeight <= 900 ? 150 : 180);
    const w = Math.max(320, Math.min(1600, window.innerWidth - horizontalPadding, (window.innerHeight - verticalReserve) * (16 / 9)));
    shell.style.width = `${w}px`;
    shell.style.height = `${w * (9 / 16)}px`;
    stage.style.transformOrigin = 'top left';
    stage.style.left = '0';
    stage.style.top = '0';
    stage.style.transform = `scale(${w / 1600})`;
  }

  /* ---------------- 启动 ---------------- */
  const params = new URLSearchParams(location.search);
  if (params.has('render')) document.documentElement.classList.add('render');

  let resolveReady;
  window.__ready = new Promise((r) => { resolveReady = r; });

  function syncLabels() {
    $$('[data-status]').forEach((el) => {
      el.textContent = '已就绪';
      el.classList.add('is-ready');
    });
    const plainMeta = $$('.before-audio .audio-meta strong');
    if (plainMeta[2]) plainMeta[2].textContent = `${STATE.dur.plain.toFixed(1)}s`;
    const afterDur = $('#afterAudioDuration');
    if (afterDur) afterDur.textContent = `${STATE.dur.enhanced.toFixed(1)}s`;
    // 供应商卡的「普通 / 增强 · Xs」标签由 render() 按当前模式逐帧写，这里不初始化
  }

  /* 顶栏那颗状态点：加载完就换成真实结果，别再挂着「正在载入」 */
  function syncAudioBadge() {
    const el = $('#audioState');
    if (!el) return;
    const total = Object.keys(FILES).length;
    const ok = Object.keys(STATE.buffers).length;
    el.classList.toggle('is-ready', ok === total);
    el.innerHTML = ok === total
      ? `<i></i>真实音频 · ${total} 段就绪`
      : `<i></i>真实音频 ${ok}/${total} 段加载成功`;
  }

  function refreshTimeline() {
    buildTimeline();
    buildTweens();
    buildWaves();
    syncLabels();
    window.__total = TOTAL;
    window.__segments = STATE.segments;
    window.__segmentsFound = STATE.segFound;
    t = clamp(t, 0, TOTAL);
    if (playing) {
      anchorT = t;
      anchorCtx = ctx ? ctx.currentTime : 0;
      scheduleAudio(t);
    }
    render(t);
  }

  let toastTimer = 0;
  function showToast(message) {
    const toast = $('#toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2600);
  }

  function updateDropzone(kind, file = null) {
    const dropzone = document.querySelector(`[data-dropzone="${kind}"]`);
    const label = document.querySelector(`[data-file-name="${kind}"]`);
    if (label) label.textContent = file ? file.name : '拖入音频，或点击选择';
    if (dropzone) {
      dropzone.classList.toggle('is-loaded', Boolean(file));
      const small = dropzone.querySelector('small');
      if (small) small.textContent = file ? file.name : FILES[kind];
    }
  }

  async function loadAudioFile(kind, file) {
    if (!file || !FILES[kind]) return;
    const looksLikeAudio = file.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac|webm)$/i.test(file.name);
    if (!looksLikeAudio) {
      showToast('请选择音频文件');
      return;
    }
    if (playing) pause();
    clearPreview(false);
    try {
      const raw = await file.arrayBuffer();
      const decoded = await getCtx().decodeAudioData(raw.slice(0));
      STATE.buffers[kind] = decoded;
      STATE.dur[kind] = decoded.duration;
      updateDropzone(kind, file);
      refreshTimeline();
      syncAudioBadge();
      showToast(`已载入 ${file.name}`);
    } catch (error) {
      showToast('音频解码失败，请换一个文件');
    }
  }

  async function clearAudio() {
    if (playing) pause();
    clearPreview(false);
    await loadAudio();
    Object.keys(FILES).forEach((kind) => updateDropzone(kind));
    refreshTimeline();
    syncAudioBadge();
    showToast('已恢复内置音频');
  }

  let modalOpener = null;
  function openModal() {
    const modal = $('#audioModal');
    if (!modal) return;
    if (playing) pause();
    modalOpener = document.activeElement;
    modal.inert = false;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeModal() {
    const modal = $('#audioModal');
    if (!modal || !modal.classList.contains('is-open')) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    modal.inert = true;
    if (modalOpener instanceof HTMLElement) modalOpener.focus();
  }

  function toggleRecordMode() {
    const enabled = document.body.classList.toggle('record-mode');
    $('#recordMode')?.classList.toggle('is-active', enabled);
    fit();
    if (enabled) {
      seek(0, false);
      play();
      showToast('录制模式已开启 · 按 R 或 Esc 退出');
    } else {
      showToast('已退出录制模式');
    }
  }

  async function toggleFullscreen(lockLandscape = false) {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        if (lockLandscape && screen.orientation && screen.orientation.lock) {
          try { await screen.orientation.lock('landscape'); } catch (error) { /* 桌面端或浏览器不支持，忽略 */ }
        }
      } else {
        await document.exitFullscreen();
      }
    } catch (error) {
      showToast('当前浏览器不支持全屏');
    }
  }

  async function boot() {
    fit();
    await loadAudio();
    syncAudioBadge();
    mountBgmToggle();
    await loadBgm();
    buildTimeline();
    Object.keys(STATE.buffers).forEach((k) => { STATE.peaks[k] = peaksFor(k); });
    buildTweens();
    buildWaves();
    syncLabels();
    fit();

    const still = params.get('t');
    t = still !== null ? clamp(Number(still), 0, TOTAL) : 0;
    render(t);

    window.__fit = () => fit();
    window.__seek = (ms) => { if (playing) pause(); seek(ms); };
    window.__play = play;
    window.__pause = pause;
    window.__now = () => (playing ? clockNow() : t);
    window.__playing = () => playing;
    window.__total = TOTAL;
    window.__segments = STATE.segments;
    window.__segmentsFound = STATE.segFound;
    window.__preview = () => ({ key: PREVIEW.key, kind: PREVIEW.kind, p: +PREVIEW.p.toFixed(3), live: !!pv });
    window.__bgm = () => ({ loaded: !!BGM.buf, playing: !!BGM.src, level: BGM.level,
      enabled: BGM.enabled, gain: BGM.gain ? +BGM.gain.gain.value.toFixed(3) : null });
    window.__toggleBgm = toggleBgm;

    const dbg = $('#dbg');
    if (dbg) {
      dbg.textContent = JSON.stringify({
        total: +(TOTAL / 1000).toFixed(2),
        scenes: ORDER.map((k) => +(TL[k].dur / 1000).toFixed(2)),
        segments: STATE.segments.map((s) => +s.toFixed(2)),
        clips: CLIPS.map((c) => `${c.key}@${(c.at / 1000).toFixed(3)}+${(c.dur / 1000).toFixed(3)}`),
      });
    }

    // 自动播放：浏览器放行就直接起，被拦 340ms 后挂一个起播提示
    if (!document.documentElement.classList.contains('render') && still === null) {
      let auto = true;
      const start = () => {
        if (!auto || playing || pv) return;
        auto = false;
        hideStartHint();
        play();
      };
      (ctx && ctx.resume ? ctx.resume() : Promise.resolve())
        .then(() => { if (ctx && ctx.state === 'running') start(); })
        .catch(() => { /* 被拦就等用户点 */ });
      setTimeout(() => { if (auto && !playing && !pv) showStartHint(); }, 340);
    }

    resolveReady(true);
    window.__isReady = true;
  }

  /* ---------------- 交互 ---------------- */
  $$('.big-play').forEach((b) => {
    const ring = document.createElement('i');
    ring.className = 'ring';
    b.appendChild(ring);
  });

  $('#playPause').addEventListener('click', () => (playing ? pause() : play()));
  $('#prevScene').addEventListener('click', () => seek(Math.max(0, TL[curScene].start - 120)));
  $('#nextScene').addEventListener('click', () => {
    const i = ORDER.indexOf(curScene);
    seek(i >= ORDER.length - 1 ? TOTAL : TL[ORDER[i + 1]].start);
  });

  // 场景时间轴：点哪跳哪
  const timeline = $('#timeline');
  const progress = $('#filmProgress');
  ORDER.forEach((key) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.setProperty('--duration', TL[key] ? TL[key].dur : 1000);
    b.title = LABEL[key];
    b.innerHTML = '<i></i>';
    b.addEventListener('click', () => seek(TL[key].start + 1));
    timeline.appendChild(b);

    const s = document.createElement('span');
    s.innerHTML = '<i></i>';
    progress.appendChild(s);
  });


  $$('.big-play').forEach((btn) => {
    btn.addEventListener('click', () => {
      const provider = btn.dataset.providerPlay;
      if (provider) {
        const map = PROV_CLIPS[provider];
        if (map) togglePreview(provider, providerMode(provider) === 'enhanced' ? map.enh : map.plain);
        return;
      }
      const kind = btn.dataset.play;
      if (!kind) return;
      if (kind === 'nextRain' || kind === 'nextGame') { togglePreview(kind, kind); return; }
      togglePreview(kind === 'plain' ? 'before' : 'after', kind);
    });
  });

  // 供应商卡的 A/B 开关：点哪条就放哪条
  $$('.provider-ab button[data-provider-kind]').forEach((b) => {
    b.addEventListener('click', () => {
      const provider = b.dataset.providerAb;
      const map = PROV_CLIPS[provider];
      if (!map) return;
      togglePreview(provider, b.dataset.providerKind === 'enhanced' ? map.enh : map.plain);
    });
  });

  // AFTER 场景顶部的 A/B
  $$('.ab-switch button[data-ab]').forEach((b) => {
    b.addEventListener('click', () => togglePreview('after', b.dataset.ab));
  });

  $('#quickAudio')?.addEventListener('click', openModal);
  $('#openAudioModal')?.addEventListener('click', openModal);
  $('#closeAudioModal')?.addEventListener('click', closeModal);
  $('#doneAudio')?.addEventListener('click', closeModal);
  $('#clearAudio')?.addEventListener('click', clearAudio);
  $('#recordMode')?.addEventListener('click', toggleRecordMode);
  $('#fullscreen')?.addEventListener('click', () => toggleFullscreen());
  $('#mobileFullscreen')?.addEventListener('click', () => toggleFullscreen(true));
  $('#audioModal')?.addEventListener('click', (event) => {
    if (event.target === $('#audioModal')) closeModal();
  });

  document.querySelectorAll('[data-file-input]').forEach((input) => {
    input.addEventListener('change', () => loadAudioFile(input.dataset.fileInput, input.files[0]));
  });

  document.querySelectorAll('[data-dropzone]').forEach((dropzone) => {
    const kind = dropzone.dataset.dropzone;
    ['dragenter', 'dragover'].forEach((eventName) => {
      dropzone.addEventListener(eventName, (event) => {
        event.preventDefault();
        dropzone.classList.add('is-dragging');
      });
    });
    ['dragleave', 'drop'].forEach((eventName) => {
      dropzone.addEventListener(eventName, (event) => {
        event.preventDefault();
        dropzone.classList.remove('is-dragging');
      });
    });
    dropzone.addEventListener('drop', (event) => loadAudioFile(kind, event.dataTransfer.files[0]));
  });

  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.code === 'Space') { e.preventDefault(); playing ? pause() : play(); }
    else if (e.key === 'ArrowRight') { const i = ORDER.indexOf(curScene); seek(TL[ORDER[Math.min(ORDER.length - 1, i + 1)]].start + 1); }
    else if (e.key === 'ArrowLeft') { const i = ORDER.indexOf(curScene); seek(i <= 0 ? 0 : TL[ORDER[i - 1]].start + 1); }
    else if (e.key.toLowerCase() === 'a') { togglePreview('after', 'plain'); }
    else if (e.key.toLowerCase() === 'b') { togglePreview('after', 'enhanced'); }
    else if (e.key.toLowerCase() === 'r') { toggleRecordMode(); }
    else if (e.key.toLowerCase() === 'f') { toggleFullscreen(); }
    else if (e.key === 'Escape') {
      if ($('#audioModal')?.classList.contains('is-open')) closeModal();
      else if (document.body.classList.contains('record-mode')) toggleRecordMode();
    }
  });

  window.addEventListener('resize', () => { fit(); buildWaves(); render(playing ? clockNow() : t); });
  document.addEventListener('fullscreenchange', () => { fit(); buildWaves(); render(playing ? clockNow() : t); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && playing) pause(); });

  boot();
})();








