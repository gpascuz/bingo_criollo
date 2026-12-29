(function () {
  'use strict';

  const {
    APODOS,
    escapeHtml,
    showToast,
    initSplash,
    CriolloVoice,
    renderCardHtml,
    launchConfetti,
  } = window.BingoCommon;

  initSplash();

  const socket = io({
    reconnection: true,
    reconnectionDelay: 900,
    reconnectionDelayMax: 3000,
  });

  let state = null;
  let tvMode = new URLSearchParams(window.location.search).get('tv') === '1';
  let localVoiceOn = true;

  // Elementos DOM
  const hostConnDot = document.getElementById('hostConnDot');
  const hostStatusLabel = document.getElementById('hostStatusLabel');
  const hostPlayersSummary = document.getElementById('hostPlayersSummary');

  const hostWinnerBanner = document.getElementById('hostWinnerBanner');
  const hostWinnerTitle = document.getElementById('hostWinnerTitle');
  const hostWinnerChips = document.getElementById('hostWinnerChips');

  const drumRing = document.getElementById('drumRing');
  const heroBall = document.getElementById('heroBall');
  const heroApodo = document.getElementById('heroApodo');
  const heroCounter = document.getElementById('heroCounter');

  const btnDrawManual = document.getElementById('btnDrawManual');
  const btnAutoToggle = document.getElementById('btnAutoToggle');
  const btnRepeatBall = document.getElementById('btnRepeatBall');
  const speedPills = document.getElementById('speedPills');

  const btnToggleVoice = document.getElementById('btnToggleVoice');
  const btnStyleCriollo = document.getElementById('btnStyleCriollo');
  const btnStyleClasico = document.getElementById('btnStyleClasico');
  const btnTestVoice = document.getElementById('btnTestVoice');
  const voiceStatusLine = document.getElementById('voiceStatusLine');

  const lblPlayersCount = document.getElementById('lblPlayersCount');
  const lblPoolStats = document.getElementById('lblPoolStats');
  const playersList = document.getElementById('playersList');

  const lblRemainingPill = document.getElementById('lblRemainingPill');
  const lblDrawnPill = document.getElementById('lblDrawnPill');
  const hostRecentBalls = document.getElementById('hostRecentBalls');
  const masterBoard90 = document.getElementById('masterBoard90');

  const btnShowQr = document.getElementById('btnShowQr');
  const btnToggleTv = document.getElementById('btnToggleTv');
  const btnOpenSettings = document.getElementById('btnOpenSettings');
  const btnOpenReset = document.getElementById('btnOpenReset');

  const qrModal = document.getElementById('qrModal');
  const btnCloseQr = document.getElementById('btnCloseQr');
  const qrModalImg = document.getElementById('qrModalImg');
  const qrModalUrl = document.getElementById('qrModalUrl');
  const qrModalTvUrl = document.getElementById('qrModalTvUrl');

  const settingsModal = document.getElementById('settingsModal');
  const btnCloseSettings = document.getElementById('btnCloseSettings');
  const chkLockCards = document.getElementById('chkLockCards');
  const chkPauseLine = document.getElementById('chkPauseLine');
  const chkPauseBingo = document.getElementById('chkPauseBingo');

  const resetModal = document.getElementById('resetModal');
  const btnCloseReset = document.getElementById('btnCloseReset');
  const btnResetKeepCards = document.getElementById('btnResetKeepCards');
  const btnResetClearCards = document.getElementById('btnResetClearCards');

  const inspectModal = document.getElementById('inspectModal');
  const btnCloseInspect = document.getElementById('btnCloseInspect');
  const inspectModalTitle = document.getElementById('inspectModalTitle');
  const inspectCardContainer = document.getElementById('inspectCardContainer');

  if (tvMode) document.body.classList.add('tv-mode');

  function emitAck(event, payload = {}) {
    return new Promise((resolve) => {
      socket.emit(event, payload, (res) => {
        resolve(res || { ok: false, error: 'Sin respuesta del servidor' });
      });
    });
  }

  function buildMasterBoard() {
    const cells = [];
    for (let n = 1; n <= 90; n += 1) {
      cells.push(`<div class="board-num" id="bnum-${n}">${n}</div>`);
    }
    masterBoard90.innerHTML = cells.join('');
  }
  buildMasterBoard();

  function renderState(animateBall = false) {
    if (!state) return;

    const drawn = state.drawnNumbers || [];
    const drawnSet = new Set(drawn);
    const last = state.lastNumber;

    // Header
    const statusMap = {
      lobby: 'Esperando inicio',
      playing: state.autoDraw?.enabled ? 'Sorteo automático activo' : 'Sorteo manual en curso',
      paused: 'Sorteo pausado',
      finished: 'Sorteo finalizado (90/90)',
    };
    hostStatusLabel.textContent = statusMap[state.status] || '';
    hostPlayersSummary.textContent = `${state.playersCount} jugadores (${state.onlinePlayersCount} online) · ${state.poolStats?.assignedCards || 0} cartones`;

    // Bolilla principal
    if (last !== null && last !== undefined) {
      heroBall.textContent = last;
      heroBall.classList.remove('empty');
      if (animateBall) {
        heroBall.classList.remove('pop');
        void heroBall.offsetWidth;
        heroBall.classList.add('pop');
      }
      heroApodo.textContent = APODOS[last] || `Número ${last}`;
      btnRepeatBall.disabled = false;
    } else {
      heroBall.textContent = '--';
      heroBall.classList.add('empty');
      heroApodo.textContent = 'Listo para empezar';
      btnRepeatBall.disabled = true;
    }

    heroCounter.textContent = `${drawn.length} de 90 bolillas salidas · Quedan ${state.remainingCount}`;
    lblRemainingPill.textContent = `Quedan ${state.remainingCount}`;
    lblDrawnPill.textContent = `${drawn.length} / 90`;

    // Animación y botones de sorteo
    const isAuto = Boolean(state.autoDraw?.enabled);
    drumRing.classList.toggle('spinning', isAuto);
    btnDrawManual.disabled = state.remainingCount <= 0;
    btnAutoToggle.disabled = state.remainingCount <= 0 && !isAuto;
    btnAutoToggle.textContent = isAuto ? '⏸ Pausar Automático' : '▶ Iniciar Automático';
    btnAutoToggle.className = isAuto ? 'btn btn-crimson' : 'btn btn-emerald';

    // Velocidad activa
    const interval = state.autoDraw?.intervalMs || 4500;
    speedPills.querySelectorAll('.speed-pill').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.speed) === interval);
    });

    // Voz
    const voiceEnabled = localVoiceOn && state.settings?.voiceEnabled !== false;
    btnToggleVoice.textContent = voiceEnabled ? '🔊 Activada' : '🔇 Silenciada';
    btnToggleVoice.className = voiceEnabled ? 'btn btn-emerald btn-sm' : 'btn btn-ghost btn-sm';

    const style = state.settings?.voiceStyle || 'criollo';
    btnStyleCriollo.className = style === 'criollo' ? 'btn btn-gold btn-sm' : 'btn btn-ghost btn-sm';
    btnStyleClasico.className = style === 'clasico' ? 'btn btn-gold btn-sm' : 'btn btn-ghost btn-sm';

    // Ajustes modal
    chkLockCards.checked = Boolean(state.settings?.lockCardsOnStart);
    chkPauseLine.checked = Boolean(state.settings?.pauseOnLine);
    chkPauseBingo.checked = Boolean(state.settings?.pauseOnBingo);

    // Últimas bolillas
    if (drawn.length === 0) {
      hostRecentBalls.innerHTML = '<span class="setting-desc">Todavía no salió ninguna bolilla.</span>';
    } else {
      const recent = drawn.slice(-12).reverse();
      hostRecentBalls.innerHTML = recent
        .map((n, idx) => `<span class="mini-ball ${idx === 0 ? 'latest' : ''}">${n}</span>`)
        .join('');
    }

    // Tablero 1-90
    for (let n = 1; n <= 90; n += 1) {
      const cell = document.getElementById(`bnum-${n}`);
      if (!cell) continue;
      cell.classList.toggle('drawn', drawnSet.has(n));
      cell.classList.toggle('latest', n === last);
    }

    // Ganadores
    renderWinners();

    // Lista de jugadores
    renderPlayers();
  }

  function renderWinners() {
    const bingos = state.bingoWinners || [];
    const lines = state.lineWinners || [];

    if (bingos.length === 0 && lines.length === 0) {
      hostWinnerBanner.classList.add('hidden');
      return;
    }

    hostWinnerBanner.classList.remove('hidden');
    const chips = [];

    if (bingos.length > 0) {
      hostWinnerTitle.textContent = '🏆 ¡BINGO CRIOLLO! ¡TENEMOS GANADOR!';
      for (const w of bingos) {
        chips.push(
          `<button class="winner-chip" data-inspect-card="${w.cardId}">🏆 ${escapeHtml(w.playerName)} · Cartón #${escapeHtml(w.cardCode)} (Bolilla ${w.onNumber})</button>`
        );
      }
    } else {
      hostWinnerTitle.textContent = '⭐ ¡SE CANTÓ LÍNEA!';
    }

    for (const w of lines) {
      chips.push(
        `<button class="winner-chip" data-inspect-card="${w.cardId}">⭐ Línea: ${escapeHtml(w.playerName)} · Cartón #${escapeHtml(w.cardCode)}</button>`
      );
    }

    hostWinnerChips.innerHTML = chips.join('');
  }

  function renderPlayers() {
    const list = state.players || [];
    lblPlayersCount.textContent = String(list.length);
    lblPoolStats.textContent = `${state.poolStats?.assignedCards || 0} en juego · ${state.poolStats?.availableCards || 0} libres`;

    if (list.length === 0) {
      playersList.innerHTML =
        '<div class="setting-desc">Todavía no se conectaron jugadores. Tocá <strong>QR Familia</strong> para que se sumen desde su celular.</div>';
      return;
    }

    playersList.innerHTML = list
      .map((p) => {
        let badge = `<span class="pill pill-celeste">${p.bestHits}/15</span>`;
        if (p.hasBingo) badge = '<span class="pill pill-red">🏆 BINGO</span>';
        else if (p.hasLine) badge = '<span class="pill pill-green">⭐ LÍNEA</span>';
        else if (p.cardCount > 0 && p.minMissingLine === 1) badge = '<span class="pill">🔥 A 1 de Línea</span>';

        const cardsText =
          p.cardCount > 0
            ? `${p.cardCount} cart.: ${p.cardCodes.map((c) => `#${c}`).join(', ')}`
            : 'Eligiendo cartones...';

        return `
          <div class="player-row">
            <div class="player-row-left">
              <span class="status-dot ${p.online ? 'online' : 'offline'}"></span>
              <div style="min-width:0;">
                <div class="player-row-name">${escapeHtml(p.name)}</div>
                <div class="player-row-cards">${escapeHtml(cardsText)}</div>
              </div>
            </div>
            <div class="player-row-right">
              ${badge}
              ${
                !p.online
                  ? `<button class="btn btn-ghost btn-sm" data-kick-player="${escapeHtml(p.id)}" title="Quitar jugador desconectado">✕</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function inspectCard(cardId) {
    const res = await emitAck('cards:inspect', { cardId });
    if (!res.ok) {
      showToast(res.error || 'No se pudo cargar el cartón', 'error');
      return;
    }
    const drawnSet = new Set(state?.drawnNumbers || []);
    inspectModalTitle.textContent = `Cartón #${res.card.code} — ${res.card.ownerName || 'Libre'}`;
    inspectCardContainer.innerHTML = renderCardHtml(res.card, {
      drawnSet,
      lastNumber: state?.lastNumber ?? null,
      mode: 'inspect',
      ownerName: res.card.ownerName,
    });
    inspectModal.classList.remove('hidden');
  }

  async function openQrModal() {
    qrModal.classList.remove('hidden');
    qrModalUrl.textContent = 'Generando QR...';
    try {
      const [qrRes, infoRes] = await Promise.all([
        fetch('/api/qr').then((r) => r.json()),
        fetch('/api/info').then((r) => r.json()),
      ]);
      if (qrRes.dataUrl) qrModalImg.src = qrRes.dataUrl;
      qrModalUrl.textContent = qrRes.url || infoRes.lanUrl || window.location.origin;
      if (infoRes.httpsBolilleroUrl) {
        qrModalTvUrl.textContent = `Smart TV (HTTPS): ${infoRes.httpsBolilleroUrl}?tv=1`;
      } else if (infoRes.bolilleroUrl) {
        qrModalTvUrl.textContent = `Pantalla Bolillero / TV: ${infoRes.bolilleroUrl}?tv=1`;
      }
    } catch {
      qrModalUrl.textContent = window.location.origin;
    }
  }

  async function drawOneManual() {
    CriolloVoice.unlock();
    drumRing.classList.add('spinning');
    setTimeout(() => {
      if (!state?.autoDraw?.enabled) drumRing.classList.remove('spinning');
    }, 550);

    const res = await emitAck('draw:next');
    if (!res.ok) {
      showToast(res.error || 'No se pudo sacar bolilla', 'error');
    }
  }

  // ===== Eventos DOM =====
  btnDrawManual.addEventListener('click', drawOneManual);

  document.addEventListener('keydown', (ev) => {
    if (ev.code === 'Space' && !ev.target.matches('input, textarea, button')) {
      ev.preventDefault();
      if (!btnDrawManual.disabled) drawOneManual();
    }
  });

  btnAutoToggle.addEventListener('click', async () => {
    CriolloVoice.unlock();
    const isAuto = Boolean(state?.autoDraw?.enabled);
    if (isAuto) {
      await emitAck('draw:autoStop');
    } else {
      const res = await emitAck('draw:autoStart', {
        intervalMs: state?.autoDraw?.intervalMs || 4500,
      });
      if (!res.ok) {
        showToast(res.error, 'error');
      }
    }
  });

  btnRepeatBall.addEventListener('click', () => {
    CriolloVoice.unlock();
    if (state?.lastNumber) {
      CriolloVoice.speakBall(state.lastNumber, state.settings?.voiceStyle || 'criollo');
    }
  });

  speedPills.addEventListener('click', async (ev) => {
    const pill = ev.target.closest('[data-speed]');
    if (!pill) return;
    const intervalMs = Number(pill.dataset.speed);
    const res = await emitAck('draw:setInterval', { intervalMs });
    if (res.ok) {
      showToast(`Velocidad automática: ${intervalMs / 1000} segundos`);
    }
  });

  btnToggleVoice.addEventListener('click', async () => {
    CriolloVoice.unlock();
    localVoiceOn = !localVoiceOn;
    if (!localVoiceOn) CriolloVoice.stop();
    await emitAck('game:settings', { patch: { voiceEnabled: localVoiceOn } });
  });

  btnStyleCriollo.addEventListener('click', async () => {
    CriolloVoice.unlock();
    await emitAck('game:settings', { patch: { voiceStyle: 'criollo' } });
    showToast('Voz argentina criolla (con apodos tradicionales)', 'success');
  });

  btnStyleClasico.addEventListener('click', async () => {
    CriolloVoice.unlock();
    await emitAck('game:settings', { patch: { voiceStyle: 'clasico' } });
    showToast('Voz argentina clásica (solo el número)', 'success');
  });

  btnTestVoice.addEventListener('click', () => {
    CriolloVoice.unlock();
    CriolloVoice.speakFx('prueba', true);
  });

  CriolloVoice.onStatus((status, detail) => {
    if (!voiceStatusLine) return;
    if (status === 'blocked') {
      voiceStatusLine.textContent = `⚠️ ${detail}`;
      voiceStatusLine.style.color = '#fca5a5';
    } else if (status === 'playing') {
      voiceStatusLine.textContent = `🎙 Cantando: ${detail}`;
      voiceStatusLine.style.color = '#86efac';
    } else {
      voiceStatusLine.textContent = detail || 'Lista para cantar las bolillas';
      voiceStatusLine.style.color = '';
    }
  });

  btnShowQr.addEventListener('click', openQrModal);
  btnCloseQr.addEventListener('click', () => qrModal.classList.add('hidden'));
  qrModal.addEventListener('click', (ev) => {
    if (ev.target === qrModal) qrModal.classList.add('hidden');
  });

  btnToggleTv.addEventListener('click', () => {
    tvMode = !tvMode;
    document.body.classList.toggle('tv-mode', tvMode);
    btnToggleTv.textContent = tvMode ? 'Salir TV' : 'Modo TV';
  });

  btnOpenSettings.addEventListener('click', () => settingsModal.classList.remove('hidden'));
  btnCloseSettings.addEventListener('click', () => settingsModal.classList.add('hidden'));
  settingsModal.addEventListener('click', (ev) => {
    if (ev.target === settingsModal) settingsModal.classList.add('hidden');
  });

  chkLockCards.addEventListener('change', () => {
    emitAck('game:settings', { patch: { lockCardsOnStart: chkLockCards.checked } });
  });
  chkPauseLine.addEventListener('change', () => {
    emitAck('game:settings', { patch: { pauseOnLine: chkPauseLine.checked } });
  });
  chkPauseBingo.addEventListener('change', () => {
    emitAck('game:settings', { patch: { pauseOnBingo: chkPauseBingo.checked } });
  });

  btnOpenReset.addEventListener('click', () => resetModal.classList.remove('hidden'));
  btnCloseReset.addEventListener('click', () => resetModal.classList.add('hidden'));
  resetModal.addEventListener('click', (ev) => {
    if (ev.target === resetModal) resetModal.classList.add('hidden');
  });

  btnResetKeepCards.addEventListener('click', async () => {
    CriolloVoice.stop();
    await emitAck('game:reset', { keepCards: true });
    resetModal.classList.add('hidden');
    showToast('Nuevo sorteo iniciado manteniendo los cartones', 'success');
  });

  btnResetClearCards.addEventListener('click', async () => {
    CriolloVoice.stop();
    await emitAck('game:reset', { keepCards: false });
    resetModal.classList.add('hidden');
    showToast('Partida reiniciada y todos los cartones liberados', 'success');
  });

  btnCloseInspect.addEventListener('click', () => inspectModal.classList.add('hidden'));
  inspectModal.addEventListener('click', (ev) => {
    if (ev.target === inspectModal) inspectModal.classList.add('hidden');
  });

  document.addEventListener('click', async (ev) => {
    const inspectBtn = ev.target.closest('[data-inspect-card]');
    if (inspectBtn) {
      inspectCard(Number(inspectBtn.dataset.inspectCard));
      return;
    }
    const kickBtn = ev.target.closest('[data-kick-player]');
    if (kickBtn) {
      const res = await emitAck('host:kickPlayer', { playerId: kickBtn.dataset.kickPlayer });
      if (res.ok) showToast('Jugador desconectado removido');
    }
  });

  // ===== Eventos Socket =====
  socket.on('connect', async () => {
    hostConnDot.classList.add('online');
    hostConnDot.classList.remove('offline');
    const res = await emitAck('host:watch');
    if (res.ok && res.state) {
      state = res.state;
      renderState(false);
    }
  });

  socket.on('disconnect', () => {
    hostConnDot.classList.remove('online');
    hostConnDot.classList.add('offline');
  });

  socket.on('state:public', (nextState) => {
    state = nextState;
    renderState(false);
  });

  socket.on('ball:drawn', (payload) => {
    if (!payload) return;
    if (payload.state) state = payload.state;
    renderState(true);

    const voiceOn = localVoiceOn && state?.settings?.voiceEnabled !== false;
    const style = state?.settings?.voiceStyle || 'criollo';

    if (voiceOn && payload.number) {
      CriolloVoice.speakBall(payload.number, style);
    }

    if ((payload.newBingoWinners || []).length > 0) {
      launchConfetti(5500);
      if (voiceOn) {
        CriolloVoice.playChime('bingo');
        CriolloVoice.speakFx('bingo', false);
      }
      const names = payload.newBingoWinners.map((w) => `${w.playerName} (#${w.cardCode})`).join(', ');
      showToast(`🏆 ¡BINGO! Ganador: ${names}`, 'success', 6500);
    } else if ((payload.newLineWinners || []).length > 0) {
      launchConfetti(3200);
      if (voiceOn) {
        CriolloVoice.playChime('linea');
        CriolloVoice.speakFx('linea', false);
      }
      const names = payload.newLineWinners.map((w) => `${w.playerName} (#${w.cardCode})`).join(', ');
      showToast(`⭐ ¡LÍNEA! ${names}`, 'success', 5500);
    } else if (payload.remainingCount === 0 && voiceOn) {
      CriolloVoice.speakFx('fin', false);
    }
  });

  socket.on('game:reset', (payload) => {
    if (payload?.state) state = payload.state;
    renderState(false);
  });
})();
