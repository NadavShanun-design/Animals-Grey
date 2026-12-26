/* Critter Jam — 16-step beat sequencer for the six channel critters.
   External file so the page stays compatible with a strict CSP.
   Audio is scheduled ahead with AudioContext.currentTime; a timer only
   wakes the scheduler. Playback starts after a user gesture. */
(function () {
  const STEPS = 16;
  const KEYS = ['linkedin', 'email', 'agentmail', 'twitter', 'reddit', 'sms'];
  const DEFAULT_BPM = 112;
  const MIN_BPM = 60;
  const MAX_BPM = 180;
  const LOOKAHEAD_MS = 25;
  const SCHEDULE_AHEAD = 0.12;
  const HASH_RE = /^j1-(\d{2,3})-([0-9a-f]{2})-([0-9a-f]{24})$/i;

  const SOUND = {
    linkedin: 'kick',
    email: 'snare',
    agentmail: 'hat',
    twitter: 'chirp',
    reddit: 'bass',
    sms: 'mew'
  };

  const PRESET_LABEL = { parade: 'Parade', bounce: 'Bounce', night: 'Night shift', fullband: 'Full band' };

  const PRESETS = {
    parade: {
      bpm: 112,
      steps: {
        linkedin:  bits('1000100010001000'),
        email:     bits('0000100000001000'),
        agentmail: bits('1010101010101010'),
        twitter:   bits('0000001000000010'),
        reddit:    bits('1001001001001001'),
        sms:       bits('0000000100000100')
      }
    },
    bounce: {
      bpm: 124,
      steps: {
        linkedin:  bits('1000001010000010'),
        email:     bits('0000100000001000'),
        agentmail: bits('0010001000100010'),
        twitter:   bits('0001000000100001'),
        reddit:    bits('1000100100101000'),
        sms:       bits('0000010000010000')
      }
    },
    night: {
      bpm: 88,
      steps: {
        linkedin:  bits('1000000010000000'),
        email:     bits('0000000010000000'),
        agentmail: bits('1000100010001000'),
        twitter:   bits('0000000000100000'),
        reddit:    bits('1000001000001000'),
        sms:       bits('0000100000000001')
      }
    },
    fullband: {
      bpm: 132,
      steps: {
        linkedin:  bits('1000100010001010'),
        email:     bits('0000100000001001'),
        agentmail: bits('1111111111111111'),
        twitter:   bits('0010001000100010'),
        reddit:    bits('1010101010101010'),
        sms:       bits('0001000100010001')
      }
    }
  };

  function bits(str) {
    const out = [];
    for (let i = 0; i < STEPS; i++) out.push(str.charAt(i) === '1');
    return out;
  }

  function cloneSteps(src) {
    const out = {};
    KEYS.forEach((k) => { out[k] = (src[k] || bits('0000000000000000')).slice(); });
    return out;
  }

  function emptyMutes() {
    const m = {};
    KEYS.forEach((k) => { m[k] = false; });
    return m;
  }

  function defaultState() {
    return {
      bpm: PRESETS.parade.bpm,
      mutes: emptyMutes(),
      steps: cloneSteps(PRESETS.parade.steps),
      preset: 'parade'
    };
  }

  function clampBpm(n) {
    n = Math.round(Number(n));
    if (!isFinite(n)) return DEFAULT_BPM;
    return Math.min(MAX_BPM, Math.max(MIN_BPM, n));
  }

  function stepsToHex(row) {
    let v = 0;
    for (let i = 0; i < STEPS; i++) if (row[i]) v |= (1 << (15 - i));
    return ('0000' + v.toString(16)).slice(-4);
  }

  function hexToSteps(hex) {
    const v = parseInt(hex, 16);
    const row = [];
    for (let i = 0; i < STEPS; i++) row.push(!!(v & (1 << (15 - i))));
    return row;
  }

  function encodeHash(state) {
    let muteBits = 0;
    KEYS.forEach((k, i) => { if (state.mutes[k]) muteBits |= (1 << i); });
    const muteHex = ('0' + muteBits.toString(16)).slice(-2);
    const pat = KEYS.map((k) => stepsToHex(state.steps[k])).join('');
    return 'j1-' + state.bpm + '-' + muteHex + '-' + pat;
  }

  function decodeHash(raw) {
    if (!raw) return null;
    const h = String(raw).replace(/^#/, '').trim();
    if (!h) return null;
    const m = HASH_RE.exec(h);
    if (!m) return null;
    const bpm = Number(m[1]);
    if (bpm < MIN_BPM || bpm > MAX_BPM) return null;
    const muteBits = parseInt(m[2], 16);
    if (!isFinite(muteBits) || muteBits > 0x3f) return null;
    const pat = m[3].toLowerCase();
    const steps = {};
    const mutes = emptyMutes();
    for (let i = 0; i < KEYS.length; i++) {
      steps[KEYS[i]] = hexToSteps(pat.slice(i * 4, i * 4 + 4));
      mutes[KEYS[i]] = !!(muteBits & (1 << i));
    }
    return { bpm: bpm, mutes: mutes, steps: steps, preset: matchingPreset(steps, bpm) };
  }

  function matchingPreset(steps, bpm) {
    const names = Object.keys(PRESETS);
    for (let i = 0; i < names.length; i++) {
      const p = PRESETS[names[i]];
      if (p.bpm !== bpm) continue;
      let same = true;
      for (let k = 0; k < KEYS.length; k++) {
        const key = KEYS[k];
        for (let s = 0; s < STEPS; s++) {
          if (!!p.steps[key][s] !== !!steps[key][s]) { same = false; break; }
        }
        if (!same) break;
      }
      if (same) return names[i];
    }
    return null;
  }

  function makeNoiseBuffer(ctx) {
    const len = ctx.sampleRate * 1;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  function envGain(ctx, t, peak, attack, decay) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    return g;
  }

  function playKick(ctx, dest, t) {
    const osc = ctx.createOscillator();
    const g = envGain(ctx, t, 0.95, 0.004, 0.28);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(148, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    osc.connect(g); g.connect(dest);
    osc.start(t); osc.stop(t + 0.32);
  }

  function playSnare(ctx, dest, t, noiseBuf) {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    bp.Q.value = 0.8;
    const ng = envGain(ctx, t, 0.45, 0.002, 0.16);
    noise.connect(bp); bp.connect(ng); ng.connect(dest);
    noise.start(t); noise.stop(t + 0.2);

    const osc = ctx.createOscillator();
    const og = envGain(ctx, t, 0.28, 0.002, 0.1);
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, t);
    osc.frequency.exponentialRampToValueAtTime(90, t + 0.08);
    osc.connect(og); og.connect(dest);
    osc.start(t); osc.stop(t + 0.14);
  }

  function playHat(ctx, dest, t, noiseBuf) {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7000;
    const g = envGain(ctx, t, 0.22, 0.001, 0.05);
    noise.connect(hp); hp.connect(g); g.connect(dest);
    noise.start(t); noise.stop(t + 0.07);
  }

  function playChirp(ctx, dest, t) {
    const osc = ctx.createOscillator();
    const g = envGain(ctx, t, 0.18, 0.008, 0.12);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1760, t);
    osc.frequency.exponentialRampToValueAtTime(2480, t + 0.05);
    osc.frequency.exponentialRampToValueAtTime(1640, t + 0.13);
    osc.connect(g); g.connect(dest);
    osc.start(t); osc.stop(t + 0.16);
  }

  function playBass(ctx, dest, t) {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = envGain(ctx, t, 0.38, 0.006, 0.22);
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(110, t);
    osc.frequency.exponentialRampToValueAtTime(82, t + 0.18);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, t);
    filter.frequency.exponentialRampToValueAtTime(180, t + 0.2);
    osc.connect(filter); filter.connect(g); g.connect(dest);
    osc.start(t); osc.stop(t + 0.26);
  }

  function playMew(ctx, dest, t) {
    const osc = ctx.createOscillator();
    const g = envGain(ctx, t, 0.16, 0.03, 0.22);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(760, t + 0.08);
    osc.frequency.exponentialRampToValueAtTime(430, t + 0.24);
    const form = ctx.createBiquadFilter();
    form.type = 'bandpass';
    form.frequency.value = 900;
    form.Q.value = 2.2;
    osc.connect(form); form.connect(g); g.connect(dest);
    osc.start(t); osc.stop(t + 0.28);
  }

  const ready = (fn) => document.readyState !== 'loading' ? fn() : document.addEventListener('DOMContentLoaded', fn);

  ready(function () {
    const G = window.GeodoCritters;
    if (!G || !G.CRITTERS || !G.critterSVG) {
      console.error('GeodoCritters missing');
      return;
    }

    const grid = document.getElementById('jam-grid');
    const playBtn = document.getElementById('jam-play');
    const tempo = document.getElementById('jam-tempo');
    const tempoOut = document.getElementById('jam-tempo-out');
    const clearBtn = document.getElementById('jam-clear');
    const randomBtn = document.getElementById('jam-random');
    const copyBtn = document.getElementById('jam-copy');
    const statusEl = document.getElementById('jam-status');
    const presetBtns = Array.prototype.slice.call(document.querySelectorAll('.jam-preset'));

    let state = defaultState();
    const restored = decodeHash(location.hash);
    if (location.hash && location.hash !== '#' && !restored) {
      state = defaultState();
    } else if (restored) {
      state = restored;
    }

    let audioCtx = null;
    let master = null;
    let noiseBuf = null;
    let playing = false;
    let currentStep = 0;
    let nextNoteTime = 0;
    let timerId = 0;
    let rafId = 0;
    const visualQueue = [];
    const rowEls = {};
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

    function setStatus(msg) {
      if (statusEl) statusEl.textContent = msg || '';
    }

    function secondsPerStep() {
      return 60 / state.bpm / 4;
    }

    function ensureAudio() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) {
        audioCtx = new AC();
        master = audioCtx.createGain();
        master.gain.value = 0.85;
        master.connect(audioCtx.destination);
        noiseBuf = makeNoiseBuffer(audioCtx);
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return audioCtx;
    }

    function triggerSound(key, t) {
      if (!audioCtx || state.mutes[key]) return;
      const kind = SOUND[key];
      if (kind === 'kick') playKick(audioCtx, master, t);
      else if (kind === 'snare') playSnare(audioCtx, master, t, noiseBuf);
      else if (kind === 'hat') playHat(audioCtx, master, t, noiseBuf);
      else if (kind === 'chirp') playChirp(audioCtx, master, t);
      else if (kind === 'bass') playBass(audioCtx, master, t);
      else if (kind === 'mew') playMew(audioCtx, master, t);
    }

    function hopCritter(key) {
      const row = rowEls[key];
      if (!row) return;
      const hop = row.hop;
      if (!hop) return;
      if (reduceMotion && reduceMotion.matches) return;
      hop.classList.remove('jam-hit');
      void hop.offsetWidth;
      hop.classList.add('jam-hit');
    }

    function highlightStep(step) {
      const cols = grid.querySelectorAll('.jam-step');
      for (let i = 0; i < cols.length; i++) {
        cols[i].classList.toggle('is-now', Number(cols[i].dataset.step) === step);
      }
      const heads = grid.querySelectorAll('.jam-colhead');
      for (let i = 0; i < heads.length; i++) {
        heads[i].classList.toggle('is-now', Number(heads[i].dataset.step) === step);
      }
    }

    function clearHighlight() {
      highlightStep(-1);
    }

    function draw() {
      if (!playing || !audioCtx) return;
      const now = audioCtx.currentTime;
      while (visualQueue.length && visualQueue[0].time <= now) {
        const ev = visualQueue.shift();
        highlightStep(ev.step);
        ev.keys.forEach(hopCritter);
      }
      rafId = requestAnimationFrame(draw);
    }

    function scheduleStep(step, time) {
      const keys = [];
      KEYS.forEach((key) => {
        if (state.steps[key][step]) {
          triggerSound(key, time);
          if (!state.mutes[key]) keys.push(key);
        }
      });
      visualQueue.push({ step: step, time: time, keys: keys });
    }

    function nextNote() {
      nextNoteTime += secondsPerStep();
      currentStep = (currentStep + 1) % STEPS;
    }

    function scheduler() {
      if (!playing || !audioCtx) return;
      while (nextNoteTime < audioCtx.currentTime + SCHEDULE_AHEAD) {
        scheduleStep(currentStep, nextNoteTime);
        nextNote();
      }
    }

    function startPlayback() {
      const ctx = ensureAudio();
      if (!ctx) {
        setStatus('Web Audio is not available in this browser.');
        return;
      }
      playing = true;
      currentStep = 0;
      nextNoteTime = ctx.currentTime + 0.06;
      visualQueue.length = 0;
      playBtn.textContent = 'Stop';
      playBtn.setAttribute('aria-pressed', 'true');
      playBtn.setAttribute('aria-label', 'Stop Critter Jam');
      scheduler();
      timerId = window.setInterval(scheduler, LOOKAHEAD_MS);
      rafId = requestAnimationFrame(draw);
      setStatus('Playing at ' + state.bpm + ' BPM.');
    }

    function stopPlayback() {
      playing = false;
      if (timerId) { clearInterval(timerId); timerId = 0; }
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      visualQueue.length = 0;
      playBtn.textContent = 'Play';
      playBtn.setAttribute('aria-pressed', 'false');
      playBtn.setAttribute('aria-label', 'Play Critter Jam');
      clearHighlight();
      setStatus('Stopped.');
    }

    function syncTempoUi() {
      tempo.value = String(state.bpm);
      tempoOut.textContent = state.bpm + ' BPM';
      tempo.setAttribute('aria-valuetext', state.bpm + ' beats per minute');
    }

    function stepLabel(cfg, i, on) {
      return cfg.mascot + ', step ' + (i + 1) + (on ? ', on' : ', off');
    }

    function renderSteps() {
      KEYS.forEach((key) => {
        const cfg = G.CRITTERS[key];
        const row = rowEls[key];
        if (!row) return;
        row.mute.setAttribute('aria-pressed', state.mutes[key] ? 'true' : 'false');
        row.mute.setAttribute('aria-label', (state.mutes[key] ? 'Unmute ' : 'Mute ') + cfg.mascot);
        row.mute.textContent = state.mutes[key] ? 'Muted' : 'Mute';
        row.el.classList.toggle('is-muted', !!state.mutes[key]);
        row.steps.forEach((btn, i) => {
          const on = !!state.steps[key][i];
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
          btn.setAttribute('aria-label', stepLabel(cfg, i, on));
          btn.classList.toggle('is-on', on);
        });
      });
      presetBtns.forEach((btn) => {
        btn.setAttribute('aria-pressed', btn.dataset.preset === state.preset ? 'true' : 'false');
      });
      syncTempoUi();
    }

    function applyPreset(name) {
      const p = PRESETS[name];
      if (!p) return;
      state.steps = cloneSteps(p.steps);
      state.bpm = p.bpm;
      state.preset = name;
      renderSteps();
      setStatus('Loaded preset ' + (PRESET_LABEL[name] || name) + '.');
    }

    function buildGrid() {
      grid.innerHTML = '';
      const corner = document.createElement('div');
      corner.className = 'jam-corner';
      corner.setAttribute('aria-hidden', 'true');
      grid.appendChild(corner);
      for (let s = 0; s < STEPS; s++) {
        const head = document.createElement('div');
        head.className = 'jam-colhead' + (s % 4 === 0 ? ' is-beat' : '');
        head.dataset.step = String(s);
        head.textContent = String(s + 1);
        grid.appendChild(head);
      }

      KEYS.forEach((key) => {
        const cfg = G.CRITTERS[key];
        if (!cfg) return;
        const row = document.createElement('div');
        row.className = 'jam-row';
        row.dataset.key = key;
        row.style.setProperty('--jam-color', cfg.color);

        const who = document.createElement('div');
        who.className = 'jam-who';

        const hop = document.createElement('div');
        hop.className = 'jam-critter-hop';
        const critter = document.createElement('div');
        critter.className = 'critter bust c-' + cfg.animal + ' gait-' + cfg.gait + ' idle';
        critter.innerHTML = G.critterSVG(cfg.animal);
        hop.appendChild(critter);

        const meta = document.createElement('div');
        meta.className = 'jam-meta';
        const name = document.createElement('b');
        name.textContent = cfg.mascot;
        const role = document.createElement('span');
        role.textContent = cfg.name + ' · ' + SOUND[key];
        meta.appendChild(name);
        meta.appendChild(role);

        const mute = document.createElement('button');
        mute.type = 'button';
        mute.className = 'jam-mute';
        mute.addEventListener('click', function () {
          state.mutes[key] = !state.mutes[key];
          state.preset = matchingPreset(state.steps, state.bpm);
          renderSteps();
        });

        who.appendChild(hop);
        who.appendChild(meta);
        who.appendChild(mute);
        row.appendChild(who);

        const stepBtns = [];
        for (let s = 0; s < STEPS; s++) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'jam-step' + (s % 4 === 0 ? ' is-beat' : '');
          btn.dataset.step = String(s);
          btn.dataset.key = key;
          btn.addEventListener('click', function () {
            state.steps[key][s] = !state.steps[key][s];
            state.preset = matchingPreset(state.steps, state.bpm);
            renderSteps();
          });
          row.appendChild(btn);
          stepBtns.push(btn);
        }

        grid.appendChild(row);
        rowEls[key] = { el: row, hop: hop, mute: mute, steps: stepBtns };
      });
    }

    playBtn.setAttribute('aria-label', 'Play Critter Jam');
    playBtn.addEventListener('click', function () {
      if (playing) stopPlayback();
      else startPlayback();
    });

    tempo.addEventListener('input', function () {
      state.bpm = clampBpm(tempo.value);
      state.preset = matchingPreset(state.steps, state.bpm);
      renderSteps();
    });

    clearBtn.addEventListener('click', function () {
      KEYS.forEach((k) => { state.steps[k] = bits('0000000000000000'); });
      state.preset = null;
      renderSteps();
      setStatus('Cleared the beat.');
    });

    randomBtn.addEventListener('click', function () {
      KEYS.forEach((k) => {
        const density = (k === 'agentmail') ? 0.55 : (k === 'linkedin' || k === 'email') ? 0.28 : 0.22;
        state.steps[k] = [];
        for (let s = 0; s < STEPS; s++) state.steps[k].push(Math.random() < density);
      });
      state.preset = null;
      renderSteps();
      setStatus('Randomized a new beat.');
    });

    presetBtns.forEach((btn) => {
      btn.addEventListener('click', function () { applyPreset(btn.dataset.preset); });
    });

    copyBtn.addEventListener('click', function () {
      const hash = encodeHash(state);
      const url = location.origin + location.pathname + location.search + '#' + hash;
      if (history.replaceState) history.replaceState(null, '', '#' + hash);
      else location.hash = hash;
      const done = function () { setStatus('Link copied. The hash restores this beat, tempo, and mutes.'); };
      const fail = function () { setStatus('Link is in the address bar. Copy it from there.'); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done, fail);
      } else {
        fail();
      }
    });

    window.addEventListener('hashchange', function () {
      const next = decodeHash(location.hash);
      if (!next) {
        if (location.hash && location.hash !== '#') {
          state = defaultState();
          renderSteps();
          setStatus('That link was not a valid beat, so the default pattern is loaded.');
        }
        return;
      }
      state = next;
      renderSteps();
    });

    buildGrid();
    renderSteps();
    if (location.hash && location.hash !== '#' && !restored) {
      setStatus('That link was not a valid beat, so the default pattern is loaded.');
    }
  });
})();
