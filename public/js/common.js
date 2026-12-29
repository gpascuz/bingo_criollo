(function (global) {
  'use strict';

  const APODOS = {
    1: 'El agua', 2: 'El niño', 3: 'San Cono', 4: 'La cama', 5: 'El gato',
    6: 'El perro', 7: 'El revólver', 8: 'El incendio', 9: 'El arroyo', 10: 'La leche',
    11: 'El minero', 12: 'El soldado', 13: 'La yeta', 14: 'El borracho', 15: 'La niña bonita',
    16: 'El anillo', 17: 'La desgracia', 18: 'La sangre', 19: 'El pescado', 20: 'La fiesta',
    21: 'La mujer', 22: 'El loco', 23: 'El cocinero', 24: 'El caballo', 25: 'La gallina',
    26: 'La misa', 27: 'El peine', 28: 'El cerro', 29: 'San Pedro', 30: 'Santa Rosa',
    31: 'La luz', 32: 'El dinero', 33: 'Cristo', 34: 'La cabeza', 35: 'El pajarito',
    36: 'La manteca', 37: 'El dentista', 38: 'Las piedras', 39: 'La lluvia', 40: 'El cura',
    41: 'El cuchillo', 42: 'Las zapatillas', 43: 'El balcón', 44: 'La cárcel', 45: 'El vino',
    46: 'Los tomates', 47: 'El muerto', 48: 'El muerto que habla', 49: 'La carne', 50: 'El pan',
    51: 'El serrucho', 52: 'Madre e hijo', 53: 'El barco', 54: 'La vaca', 55: 'La música',
    56: 'La caída', 57: 'El jorobado', 58: 'El ahogado', 59: 'Las plantas', 60: 'La virgen',
    61: 'La escopeta', 62: 'La inundación', 63: 'El casamiento', 64: 'El llanto', 65: 'El cazador',
    66: 'Las lombrices', 67: 'La mordida', 68: 'Los sobrinos', 69: 'El espejo', 70: 'El sueño',
    71: 'El maestro', 72: 'La sorpresa', 73: 'El hospital', 74: 'El candombe', 75: 'Los besos',
    76: 'Las llamas', 77: 'Las piernas', 78: 'La gran fiesta', 79: 'El ladrón', 80: 'La bocha',
    81: 'Las flores', 82: 'La pelea', 83: 'El mal tiempo', 84: 'La iglesia', 85: 'La linterna',
    86: 'El humo', 87: 'Los piojos', 88: 'El Papa', 89: 'La rata', 90: 'El miedo',
  };

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(message, type = 'info', durationMs = 3000) {
    let container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, durationMs);
  }

  function initSplash() {
    const splash = document.getElementById('splashOverlay');
    if (!splash) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('nosplash') === '1') {
      splash.remove();
      return;
    }
    let closed = false;
    function hide() {
      if (closed) return;
      closed = true;
      splash.classList.add('fade-out');
      setTimeout(() => splash.remove(), 400);
    }
    splash.addEventListener('click', hide);
    setTimeout(hide, 1500);
  }

  // ===== Motor de Voz Femenina Argentina 100% Offline =====
  // 1) <audio> persistente desbloqueado al primer toque/clic (inmediato y sin cuelgues)
  // 2) Web Audio API (solo si AudioContext está running, nunca espera resume() sin límite)
  // 3) Respaldo nativo Android TextToSpeech (es-AR) / Web Speech API (es-AR)
  const CriolloVoice = (function () {
    const SILENT_WAV =
      'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

    let audioCtx = null;
    let sharedAudio = null;
    let audioUnlocked = false;
    let currentStopFn = null;
    let currentTag = null;
    let queue = [];
    let speaking = false;
    let generation = 0;
    let warnedAutoplay = false;
    let statusListener = null;

    function notifyStatus(status, detail) {
      if (typeof statusListener === 'function') {
        try {
          statusListener(status, detail);
        } catch {
          // Ignorar
        }
      }
    }

    function ensureAudioContext() {
      if (!audioCtx && (global.AudioContext || global.webkitAudioContext)) {
        const Ctx = global.AudioContext || global.webkitAudioContext;
        try {
          audioCtx = new Ctx();
        } catch {
          audioCtx = null;
        }
      }
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    }

    function ensureSharedAudio() {
      if (!sharedAudio) {
        sharedAudio = new Audio();
        sharedAudio.preload = 'auto';
        sharedAudio.volume = 1.0;
        sharedAudio.muted = false;
      }
      return sharedAudio;
    }

    function unlock() {
      warnedAutoplay = false;
      const ctx = ensureAudioContext();
      if (ctx) {
        try {
          const buf = ctx.createBuffer(1, 1, 22050);
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(ctx.destination);
          src.start(0);
        } catch {
          // Ignorar
        }
      }

      if (!audioUnlocked) {
        audioUnlocked = true;
        try {
          // Desbloquear la política de autoplay del elemento <audio> en gesto del usuario
          // usando un objeto efímero para no pisar un clip que ya esté sonando
          const primer = new Audio(SILENT_WAV);
          primer.volume = 0.01;
          const p = primer.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          // Ignorar
        }
      }
      ensureSharedAudio();
      if (!speaking) {
        notifyStatus('ready', 'Audio listo');
      }
    }

    // Desbloquear automáticamente el audio en la primera interacción del usuario
    (function bindAutoUnlock() {
      const handler = () => unlock();
      global.addEventListener('pointerdown', handler, { passive: true });
      global.addEventListener('touchstart', handler, { passive: true });
      global.addEventListener('click', handler, { passive: true });
      global.addEventListener('keydown', handler, { passive: true });
    })();

    function playChime(type) {
      const ctx = ensureAudioContext();
      if (!ctx || ctx.state !== 'running') return;
      const now = ctx.currentTime;

      function tone(freq, start, dur, gainVal = 0.08, wave = 'sine') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(gainVal, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + dur + 0.02);
      }

      if (type === 'ball') {
        tone(523.25, now, 0.12, 0.07, 'triangle');
        tone(659.25, now + 0.09, 0.18, 0.08, 'triangle');
      } else if (type === 'mark') {
        tone(784, now, 0.14, 0.07, 'sine');
        tone(1046.5, now + 0.08, 0.18, 0.06, 'sine');
      } else if (type === 'linea') {
        tone(523.25, now, 0.15, 0.1, 'triangle');
        tone(659.25, now + 0.12, 0.15, 0.1, 'triangle');
        tone(783.99, now + 0.24, 0.28, 0.12, 'triangle');
      } else if (type === 'bingo') {
        tone(523.25, now, 0.14, 0.12, 'triangle');
        tone(659.25, now + 0.12, 0.14, 0.12, 'triangle');
        tone(783.99, now + 0.24, 0.14, 0.12, 'triangle');
        tone(1046.5, now + 0.36, 0.45, 0.14, 'triangle');
      }
    }

    function speakFallbackText(text, myGen) {
      return new Promise((resolve) => {
        if (myGen !== generation || !text) {
          resolve();
          return;
        }

        if (global.AndroidVoice && typeof global.AndroidVoice.speak === 'function') {
          try {
            notifyStatus('playing', text);
            global.AndroidVoice.speak(text);
            const t = setTimeout(resolve, 1600);
            currentStopFn = () => {
              clearTimeout(t);
              resolve();
            };
            return;
          } catch {
            // Seguir al fallback Web Speech
          }
        }

        if (global.speechSynthesis && typeof global.SpeechSynthesisUtterance === 'function') {
          try {
            global.speechSynthesis.cancel();
            const utter = new global.SpeechSynthesisUtterance(text);
            utter.lang = 'es-AR';
            utter.rate = 1.0;
            utter.pitch = 1.08;
            const voices = global.speechSynthesis.getVoices() || [];
            const preferred =
              voices.find((v) => /es[-_]AR/i.test(v.lang) && /elena|female|mujer|sabina|laura|google/i.test(v.name)) ||
              voices.find((v) => /es[-_]AR/i.test(v.lang)) ||
              voices.find((v) => /^es/i.test(v.lang));
            if (preferred) utter.voice = preferred;

            let finished = false;
            const done = () => {
              if (finished) return;
              finished = true;
              clearTimeout(safety);
              if (currentStopFn === cancelThis) currentStopFn = null;
              resolve();
            };
            const cancelThis = () => {
              try {
                global.speechSynthesis.cancel();
              } catch {
                // Ignorar
              }
              done();
            };
            const safety = setTimeout(done, 5000);
            currentStopFn = cancelThis;
            utter.onend = done;
            utter.onerror = done;
            notifyStatus('playing', text);
            global.speechSynthesis.speak(utter);
            return;
          } catch {
            // Ignorar
          }
        }
        resolve();
      });
    }

    function playViaHtmlAudio(url, myGen, label) {
      return new Promise((resolve) => {
        if (myGen !== generation) {
          resolve({ ok: true, blocked: false });
          return;
        }

        const audio = ensureSharedAudio();
        let finished = false;

        const cleanup = () => {
          audio.onended = null;
          audio.onerror = null;
          clearTimeout(safety);
          if (currentStopFn === cancelThis) currentStopFn = null;
        };

        const done = (ok, blocked = false) => {
          if (finished) return;
          finished = true;
          cleanup();
          resolve({ ok, blocked });
        };

        const cancelThis = () => {
          try {
            audio.pause();
          } catch {
            // Ignorar
          }
          done(true, false);
        };

        const safety = setTimeout(() => done(true, false), 9000);
        currentStopFn = cancelThis;

        audio.onended = () => done(true, false);
        audio.onerror = () => done(false, false);

        try {
          audio.pause();
          audio.src = url;
          audio.volume = 1.0;
          audio.muted = false;
          audio.load();
          const playPromise = audio.play();
          if (playPromise && typeof playPromise.then === 'function') {
            playPromise
              .then(() => {
                notifyStatus('playing', label || url);
              })
              .catch((err) => {
                const isBlocked = Boolean(err && err.name === 'NotAllowedError');
                done(false, isBlocked);
              });
          } else {
            notifyStatus('playing', label || url);
          }
        } catch {
          done(false, false);
        }
      });
    }

    async function playViaWebAudio(url, myGen, label) {
      const ctx = ensureAudioContext();
      if (!ctx) return false;
      if (ctx.state === 'suspended') {
        // Nunca esperar resume() indefinidamente (en Chrome se cuelga si no hubo gesto)
        await Promise.race([
          ctx.resume().catch(() => {}),
          new Promise((r) => setTimeout(r, 250)),
        ]);
      }
      if (ctx.state !== 'running' || myGen !== generation) return false;

      const resp = await fetch(url);
      if (!resp.ok || myGen !== generation) return false;
      const arrBuf = await resp.arrayBuffer();
      if (myGen !== generation) return false;

      const audioBuf = await Promise.race([
        ctx.decodeAudioData(arrBuf.slice(0)),
        new Promise((_, rej) => setTimeout(() => rej(new Error('decode_timeout')), 2500)),
      ]);
      if (myGen !== generation) return true;

      return new Promise((resolve) => {
        const src = ctx.createBufferSource();
        src.buffer = audioBuf;
        src.connect(ctx.destination);

        let finished = false;
        const done = () => {
          if (finished) return;
          finished = true;
          clearTimeout(safety);
          src.onended = null;
          if (currentStopFn === cancelThis) currentStopFn = null;
          resolve(true);
        };
        const cancelThis = () => {
          try {
            src.stop();
          } catch {
            // Ignorar
          }
          done();
        };

        const safety = setTimeout(done, Math.ceil(audioBuf.duration * 1000) + 800);
        currentStopFn = cancelThis;
        src.onended = done;
        try {
          notifyStatus('playing', label || url);
          src.start(0);
        } catch {
          done();
        }
      });
    }

    async function playClip(item, myGen) {
      if (myGen !== generation) return;
      currentTag = item.tag || null;

      // 1. Intentar reproducción directa con <audio> (más rápida y compatible en Chrome/Edge/Android)
      const htmlRes = await playViaHtmlAudio(item.url, myGen, item.fallbackText);
      if (htmlRes.ok || myGen !== generation) return;

      // 2. Si <audio> falló o fue bloqueado, intentar con Web Audio API (acotado, sin cuelgues)
      try {
        const playedWebAudio = await playViaWebAudio(item.url, myGen, item.fallbackText);
        if (playedWebAudio || myGen !== generation) return;
      } catch {
        // Seguir al respaldo de síntesis de voz
      }

      if (htmlRes.blocked && !warnedAutoplay) {
        warnedAutoplay = true;
        notifyStatus('blocked', 'El navegador bloqueó el audio automático. Tocá "Probar voz argentina" una vez.');
        showToast('Tocá la pantalla o "Probar voz argentina" para habilitar el sonido', 'info', 4500);
      }

      // 3. Respaldo final: Android TTS nativo o Web Speech API es-AR
      if (myGen !== generation) return;
      await speakFallbackText(item.fallbackText, myGen);
    }

    async function drainQueue(myGen) {
      if (speaking) return;
      speaking = true;
      try {
        while (queue.length > 0 && myGen === generation) {
          const item = queue.shift();
          await playClip(item, myGen);
        }
      } finally {
        if (myGen === generation) {
          speaking = false;
          currentTag = null;
        }
      }
    }

    function stopCurrentOnly() {
      generation += 1;
      const stopFn = currentStopFn;
      currentStopFn = null;
      speaking = false;
      currentTag = null;
      if (stopFn) {
        try {
          stopFn();
        } catch {
          // Ignorar
        }
      }
    }

    function enqueue(url, fallbackText, interrupt = false, tag = 'generic') {
      if (interrupt) {
        queue = [];
        stopCurrentOnly();
      }
      queue.push({ url, fallbackText, tag });
      drainQueue(generation);
    }

    function speakBall(number, style = 'criollo') {
      const folder = style === 'clasico' ? 'num' : 'criollo';
      const url = `/audio/${folder}/${pad2(number)}.mp3`;
      const apodo = APODOS[number] || '';
      const fallbackText = style === 'clasico' ? `El ${number}` : `El ${number}, ${apodo}`;
      enqueue(url, fallbackText, true, 'ball');
    }

    function speakFx(key, interrupt = false) {
      const texts = {
        comienza: '¡Atención familia! Comienza el sorteo de Bingo Criollo.',
        linea: '¡Atención! ¡Hay línea! ¡Felicitaciones!',
        bingo: '¡Bingo! ¡Tenemos ganador de Bingo Criollo!',
        fin: 'Salieron las noventa bolillas. Fin del sorteo.',
        prueba: 'Hola, soy la voz de Bingo Criollo. ¡Prepárense que ya arrancamos!',
      };
      enqueue(`/audio/fx/${key}.mp3`, texts[key] || '', interrupt, key);
    }

    function stop() {
      queue = [];
      stopCurrentOnly();
      if (global.speechSynthesis) {
        try {
          global.speechSynthesis.cancel();
        } catch {
          // Ignorar
        }
      }
    }

    function onStatus(fn) {
      statusListener = fn;
    }

    return { unlock, playChime, speakBall, speakFx, stop, onStatus, isUnlocked: () => audioUnlocked };
  })();

  // ===== Renderizado reutilizable de un cartón auténtico 3x9 =====
  function renderCardHtml(card, options = {}) {
    const drawnSet = options.drawnSet || new Set();
    const lastNumber = options.lastNumber ?? null;
    const filterSet = options.filterSet || new Set();
    const interactiveMode = options.mode || 'play'; // 'play' | 'browse' | 'inspect'
    const canRelease = Boolean(options.canRelease);
    const ev = card.eval || computeEvalLocal(card, drawnSet);

    const cardClasses = ['bingo-card'];
    if (ev.hasBingo) cardClasses.push('has-bingo');
    else if (ev.hasLine) cardClasses.push('has-line');

    let statusPill = '';
    if (interactiveMode !== 'browse') {
      if (ev.hasBingo) {
        statusPill = '<span class="card-stat-pill bingo">¡BINGO!</span>';
      } else if (ev.missingForBingo === 1) {
        statusPill = '<span class="card-stat-pill warn">¡A 1 de BINGO!</span>';
      } else if (ev.hasLine) {
        statusPill = '<span class="card-stat-pill line">¡LÍNEA!</span>';
      } else if (ev.minMissingForLine === 1) {
        statusPill = '<span class="card-stat-pill warn">¡A 1 de Línea!</span>';
      }
    }

    const cells = [];
    for (let r = 0; r < 3; r += 1) {
      const rowDone = ev.completedRows && ev.completedRows.includes(r);
      for (let c = 0; c < 9; c += 1) {
        const val = card.grid[r][c];
        if (val === null || val === undefined) {
          cells.push('<div class="bingo-cell empty"></div>');
        } else {
          const cls = ['bingo-cell', 'num'];
          const isMarked = drawnSet.has(val);
          if (rowDone) cls.push('row-complete');
          if (isMarked) cls.push('marked');
          if (isMarked && val === lastNumber) cls.push('just-drawn');
          if (!isMarked && filterSet.has(val)) cls.push('filter-hit');
          cells.push(`<div class="${cls.join(' ')}"><span>${val}</span></div>`);
        }
      }
    }

    let footerHtml = '';
    if (interactiveMode === 'browse') {
      footerHtml = `
        <div class="bingo-card-foot">
          <span class="bingo-card-series">${card.seriesId > 0 ? `Serie ${card.seriesId}` : 'Cartón especial'}</span>
          <button class="btn btn-gold btn-sm" data-claim-card="${card.id}">Elegir este cartón</button>
        </div>
      `;
    } else if (interactiveMode === 'play' && canRelease) {
      footerHtml = `
        <div class="bingo-card-foot">
          <span class="bingo-card-series">${card.seriesId > 0 ? `Serie ${card.seriesId}` : 'Cartón especial'}</span>
          <button class="btn btn-ghost btn-sm" data-release-card="${card.id}">✕ Soltar</button>
        </div>
      `;
    } else if (interactiveMode === 'inspect' && options.ownerName) {
      footerHtml = `
        <div class="bingo-card-foot">
          <span class="bingo-card-series">Jugador: <strong>${escapeHtml(options.ownerName)}</strong></span>
          <span class="bingo-card-series">${ev.hits}/15 aciertos</span>
        </div>
      `;
    }

    return `
      <div class="${cardClasses.join(' ')}" data-card-id="${card.id}">
        <div class="bingo-card-head">
          <div>
            <span class="bingo-card-id">Cartón #${escapeHtml(card.code)}</span>
          </div>
          <div class="bingo-card-badges">
            ${statusPill}
            ${interactiveMode !== 'browse' ? `<span class="card-stat-pill">${ev.hits}/15</span>` : ''}
          </div>
        </div>
        <div class="bingo-grid">${cells.join('')}</div>
        ${footerHtml}
      </div>
    `;
  }

  function computeEvalLocal(card, drawnSet) {
    let hits = 0;
    let minMissingForLine = 5;
    const completedRows = [];
    for (let r = 0; r < 3; r += 1) {
      let rowHits = 0;
      for (let c = 0; c < 9; c += 1) {
        const val = card.grid[r][c];
        if (val !== null && val !== undefined && drawnSet.has(val)) {
          rowHits += 1;
          hits += 1;
        }
      }
      if (5 - rowHits < minMissingForLine) minMissingForLine = 5 - rowHits;
      if (rowHits === 5) completedRows.push(r);
    }
    return {
      hits,
      missingForBingo: 15 - hits,
      minMissingForLine,
      completedRows,
      hasLine: completedRows.length > 0,
      hasBingo: hits === 15,
    };
  }

  // ===== Confetti celebratorio 100% offline =====
  function launchConfetti(durationMs = 3600) {
    let canvas = document.getElementById('confettiCanvas');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'confettiCanvas';
      document.body.appendChild(canvas);
    }
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ['#f7df96', '#e4b84d', '#75aadb', '#ffffff', '#e53935', '#4ade80'];
    const pieces = Array.from({ length: 110 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * 200,
      w: 7 + Math.random() * 6,
      h: 5 + Math.random() * 8,
      vx: (Math.random() - 0.5) * 4,
      vy: 2.5 + Math.random() * 4.5,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.18,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));

    const endAt = performance.now() + durationMs;

    function frame(now) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vrot;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (now < endAt) {
        requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }

    requestAnimationFrame(frame);
  }

  global.BingoCommon = {
    APODOS,
    pad2,
    escapeHtml,
    showToast,
    initSplash,
    CriolloVoice,
    renderCardHtml,
    computeEvalLocal,
    launchConfetti,
  };
})(window);
