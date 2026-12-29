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

  const STORAGE_TOKEN = 'bingo_criollo_player_token';
  const STORAGE_NAME = 'bingo_criollo_player_name';
  const STORAGE_COMPACT = 'bingo_criollo_compact';

  const socket = io({
    reconnection: true,
    reconnectionDelay: 900,
    reconnectionDelayMax: 3000,
  });

  // Estado local del jugador
  let playerToken = localStorage.getItem(STORAGE_TOKEN) || '';
  let playerName = localStorage.getItem(STORAGE_NAME) || '';
  let selfPlayer = null;
  let publicState = null;
  let compactMode = localStorage.getItem(STORAGE_COMPACT) === '1';
  let localVoiceEnabled = false;
  let activeTab = 'auto';
  let pickerOpen = true;

  // Estado de paginación y filtros
  let browsePage = 1;
  let filterPage = 1;
  let selectedFilterNums = [];

  // Elementos DOM
  const joinScreen = document.getElementById('joinScreen');
  const playerScreen = document.getElementById('playerScreen');
  const joinForm = document.getElementById('joinForm');
  const inputPlayerName = document.getElementById('inputPlayerName');
  const connDot = document.getElementById('connDot');
  const lblPlayerName = document.getElementById('lblPlayerName');
  const lblCardQuota = document.getElementById('lblCardQuota');
  const btnTogglePicker = document.getElementById('btnTogglePicker');
  const btnOpenBoard = document.getElementById('btnOpenBoard');
  const btnToggleLocalVoice = document.getElementById('btnToggleLocalVoice');
  const btnToggleCompact = document.getElementById('btnToggleCompact');

  const playerLastBall = document.getElementById('playerLastBall');
  const playerLastApodo = document.getElementById('playerLastApodo');
  const playerBallMeta = document.getElementById('playerBallMeta');
  const playerRecentBalls = document.getElementById('playerRecentBalls');
  const playerWinnerBanner = document.getElementById('playerWinnerBanner');
  const playerWinnerTitle = document.getElementById('playerWinnerTitle');
  const playerWinnerChips = document.getElementById('playerWinnerChips');

  const pickerPanel = document.getElementById('pickerPanel');
  const pickerLockedNotice = document.getElementById('pickerLockedNotice');
  const btnReleaseAll = document.getElementById('btnReleaseAll');
  const btnClosePicker = document.getElementById('btnClosePicker');
  const tabAuto = document.getElementById('tabAuto');
  const tabBrowse = document.getElementById('tabBrowse');
  const tabFilter = document.getElementById('tabFilter');
  const btnClaimSeries = document.getElementById('btnClaimSeries');

  const inputSearchCode = document.getElementById('inputSearchCode');
  const btnSearchBrowse = document.getElementById('btnSearchBrowse');
  const btnRefreshBrowse = document.getElementById('btnRefreshBrowse');
  const browseSummary = document.getElementById('browseSummary');
  const browseGrid = document.getElementById('browseGrid');
  const browsePagination = document.getElementById('browsePagination');
  const btnBrowsePrev = document.getElementById('btnBrowsePrev');
  const btnBrowseNext = document.getElementById('btnBrowseNext');
  const lblBrowsePage = document.getElementById('lblBrowsePage');

  const inputFilterNumbers = document.getElementById('inputFilterNumbers');
  const btnApplyFilter = document.getElementById('btnApplyFilter');
  const btnToggleNumPad = document.getElementById('btnToggleNumPad');
  const btnClearFilter = document.getElementById('btnClearFilter');
  const filterChips = document.getElementById('filterChips');
  const mini90Picker = document.getElementById('mini90Picker');
  const filterError = document.getElementById('filterError');
  const filterSummary = document.getElementById('filterSummary');
  const btnClaimCustomCard = document.getElementById('btnClaimCustomCard');
  const filterGrid = document.getElementById('filterGrid');
  const filterPagination = document.getElementById('filterPagination');
  const btnFilterPrev = document.getElementById('btnFilterPrev');
  const btnFilterNext = document.getElementById('btnFilterNext');
  const lblFilterPage = document.getElementById('lblFilterPage');

  const lblMyCardsCount = document.getElementById('lblMyCardsCount');
  const myCardsProgressPill = document.getElementById('myCardsProgressPill');
  const myCardsEmpty = document.getElementById('myCardsEmpty');
  const myCardsGrid = document.getElementById('myCardsGrid');

  const boardModal = document.getElementById('boardModal');
  const modalBoardCount = document.getElementById('modalBoardCount');
  const modalBoard90 = document.getElementById('modalBoard90');
  const btnCloseBoardModal = document.getElementById('btnCloseBoardModal');

  if (playerName) {
    inputPlayerName.value = playerName;
  }

  function buildMini90Picker() {
    const html = [];
    for (let n = 1; n <= 90; n += 1) {
      html.push(`<button type="button" class="pick-num-btn" data-pick-num="${n}">${n}</button>`);
    }
    mini90Picker.innerHTML = html.join('');
  }
  buildMini90Picker();

  function parseNumsFromInput(raw) {
    const parts = String(raw || '').split(/[\s,;\-./]+/).filter(Boolean);
    const set = new Set();
    for (const p of parts) {
      const n = Number(p);
      if (Number.isInteger(n) && n >= 1 && n <= 90) set.add(n);
    }
    return [...set].sort((a, b) => a - b);
  }

  function syncFilterUi() {
    inputFilterNumbers.value = selectedFilterNums.join(', ');
    filterChips.innerHTML = selectedFilterNums
      .map((n) => `<button type="button" class="num-chip" data-remove-num="${n}">${n} ✕</button>`)
      .join('');

    const btns = mini90Picker.querySelectorAll('.pick-num-btn');
    const selSet = new Set(selectedFilterNums);
    btns.forEach((b) => {
      const n = Number(b.dataset.pickNum);
      b.classList.toggle('selected', selSet.has(n));
    });
  }

  function emitAck(event, payload = {}) {
    return new Promise((resolve) => {
      socket.emit(event, payload, (res) => {
        resolve(res || { ok: false, error: 'Sin respuesta del servidor' });
      });
    });
  }

  function updateConnectionUi(connected) {
    connDot.classList.toggle('online', connected);
    connDot.classList.toggle('offline', !connected);
  }

  function showPlayerScreen() {
    joinScreen.classList.add('hidden');
    playerScreen.classList.remove('hidden');
  }

  function setPickerVisibility(open) {
    pickerOpen = open;
    pickerPanel.classList.toggle('hidden', !open);
    btnTogglePicker.textContent = open ? 'Ocultar selector' : 'Elegir cartones';
    if (open && activeTab === 'browse') loadBrowse();
    if (open && activeTab === 'filter') loadFilter();
  }

  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('[data-picker-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.pickerTab === tab);
    });
    tabAuto.classList.toggle('hidden', tab !== 'auto');
    tabBrowse.classList.toggle('hidden', tab !== 'browse');
    tabFilter.classList.toggle('hidden', tab !== 'filter');

    if (tab === 'browse') loadBrowse();
    if (tab === 'filter') loadFilter();
  }

  function renderLiveCall(animatePop = false) {
    if (!publicState) return;
    const drawn = publicState.drawnNumbers || [];
    const last = publicState.lastNumber;

    if (last !== null && last !== undefined) {
      playerLastBall.textContent = last;
      playerLastBall.classList.remove('empty');
      if (animatePop) {
        playerLastBall.classList.remove('pop');
        void playerLastBall.offsetWidth;
        playerLastBall.classList.add('pop');
      }
      playerLastApodo.textContent = `N° ${last} · ${APODOS[last] || ''}`;
    } else {
      playerLastBall.textContent = '--';
      playerLastBall.classList.add('empty');
      playerLastApodo.textContent = 'Esperando que arranque el bolillero...';
    }

    const statusLabels = {
      lobby: 'En espera',
      playing: publicState.autoDraw?.enabled ? 'Sorteo automático' : 'Sorteo en curso',
      paused: 'Sorteo en pausa',
      finished: 'Sorteo finalizado',
    };
    playerBallMeta.textContent = `${drawn.length} / 90 bolillas · ${statusLabels[publicState.status] || ''} · ${publicState.onlinePlayersCount} en línea`;

    const recent = drawn.slice(-7).reverse();
    playerRecentBalls.innerHTML = recent
      .map((n, idx) => `<span class="mini-ball ${idx === 0 ? 'latest' : ''}">${n}</span>`)
      .join('');

    renderWinnersBanner();
    if (!boardModal.classList.contains('hidden')) {
      renderBoardModal();
    }
  }

  function renderWinnersBanner() {
    if (!publicState) return;
    const bingos = publicState.bingoWinners || [];
    const lines = publicState.lineWinners || [];

    if (bingos.length === 0 && lines.length === 0) {
      playerWinnerBanner.classList.add('hidden');
      return;
    }

    playerWinnerBanner.classList.remove('hidden');
    if (bingos.length > 0) {
      playerWinnerTitle.textContent = '🏆 ¡TENEMOS BINGO!';
      playerWinnerChips.innerHTML = bingos
        .map((w) => `<span class="winner-chip">🎉 ${escapeHtml(w.playerName)} · Cartón #${escapeHtml(w.cardCode)}</span>`)
        .join('');
    } else {
      playerWinnerTitle.textContent = '⭐ ¡SE CANTÓ LÍNEA!';
      playerWinnerChips.innerHTML = lines
        .map((w) => `<span class="winner-chip">⭐ ${escapeHtml(w.playerName)} · Cartón #${escapeHtml(w.cardCode)}</span>`)
        .join('');
    }
  }

  function renderMyCards() {
    if (!selfPlayer) return;
    const drawnSet = new Set(publicState?.drawnNumbers || []);
    const lastNumber = publicState?.lastNumber ?? null;
    const canModify = publicState ? publicState.canModifyCards : selfPlayer.canModifyCards;
    const cards = selfPlayer.cards || [];

    lblPlayerName.textContent = selfPlayer.name;
    lblCardQuota.textContent = `${cards.length} / 6 cartones`;
    lblMyCardsCount.textContent = String(cards.length);

    pickerLockedNotice.classList.toggle('hidden', canModify);
    btnReleaseAll.classList.toggle('hidden', cards.length === 0 || !canModify);
    btnClosePicker.classList.toggle('hidden', cards.length === 0);

    // Deshabilitar controles de elección si bloqueado o si ya llegó a 6
    const full = cards.length >= 6;
    document.querySelectorAll('[data-random-count]').forEach((b) => {
      b.disabled = !canModify || full;
    });
    btnClaimSeries.disabled = !canModify;

    myCardsGrid.classList.toggle('compact', compactMode);
    btnToggleCompact.textContent = compactMode ? 'Vista grande' : 'Vista compacta';

    if (cards.length === 0) {
      myCardsEmpty.classList.remove('hidden');
      myCardsGrid.innerHTML = '';
      myCardsProgressPill.textContent = 'Elegí hasta 6 cartones';
      return;
    }

    myCardsEmpty.classList.add('hidden');
    let bestHits = 0;
    let hasBingo = false;
    let hasLine = false;
    let bestMissingLine = 5;

    const html = cards.map((card) => {
      const ev = window.BingoCommon.computeEvalLocal(card, drawnSet);
      if (ev.hits > bestHits) bestHits = ev.hits;
      if (ev.hasBingo) hasBingo = true;
      if (ev.hasLine) hasLine = true;
      if (ev.minMissingForLine < bestMissingLine) bestMissingLine = ev.minMissingForLine;
      return renderCardHtml(
        { ...card, eval: ev },
        {
          drawnSet,
          lastNumber,
          mode: 'play',
          canRelease: canModify,
        }
      );
    });

    myCardsGrid.innerHTML = html.join('');

    if (hasBingo) {
      myCardsProgressPill.textContent = '🏆 ¡HICISTE BINGO!';
      myCardsProgressPill.className = 'pill pill-red';
    } else if (hasLine) {
      myCardsProgressPill.textContent = `⭐ ¡LÍNEA! Mejor cartón: ${bestHits}/15`;
      myCardsProgressPill.className = 'pill pill-green';
    } else if (bestMissingLine === 1) {
      myCardsProgressPill.textContent = `🔥 ¡A 1 de Línea! (${bestHits}/15)`;
      myCardsProgressPill.className = 'pill';
    } else {
      myCardsProgressPill.textContent = `Mejor cartón: ${bestHits} / 15`;
      myCardsProgressPill.className = 'pill pill-celeste';
    }
  }

  function renderBoardModal() {
    const drawn = publicState?.drawnNumbers || [];
    const drawnSet = new Set(drawn);
    const last = publicState?.lastNumber ?? null;
    modalBoardCount.textContent = String(drawn.length);

    const cells = [];
    for (let n = 1; n <= 90; n += 1) {
      const cls = ['board-num'];
      if (drawnSet.has(n)) cls.push('drawn');
      if (n === last) cls.push('latest');
      cells.push(`<div class="${cls.join(' ')}">${n}</div>`);
    }
    modalBoard90.innerHTML = cells.join('');
  }

  async function loadBrowse() {
    const res = await emitAck('cards:browse', {
      searchCode: inputSearchCode.value.trim(),
      page: browsePage,
      pageSize: 12,
    });
    if (!res.ok) {
      showToast(res.error || 'No se pudieron cargar cartones', 'error');
      return;
    }

    browsePage = res.page;
    browseSummary.textContent = `${res.totalMatches} cartones libres disponibles para elegir.`;
    if (res.cards.length === 0) {
      browseGrid.innerHTML = '<div class="setting-desc">No se encontraron cartones libres con ese número.</div>';
      browsePagination.classList.add('hidden');
      return;
    }

    browseGrid.innerHTML = res.cards
      .map((card) => renderCardHtml(card, { mode: 'browse' }))
      .join('');

    browsePagination.classList.toggle('hidden', res.totalPages <= 1);
    lblBrowsePage.textContent = `Página ${res.page} / ${res.totalPages}`;
    btnBrowsePrev.disabled = res.page <= 1;
    btnBrowseNext.disabled = res.page >= res.totalPages;
  }

  async function loadFilter() {
    selectedFilterNums = parseNumsFromInput(inputFilterNumbers.value);
    syncFilterUi();

    const res = await emitAck('cards:browse', {
      numbers: selectedFilterNums,
      page: filterPage,
      pageSize: 12,
    });
    if (!res.ok) {
      showToast(res.error || 'No se pudo filtrar', 'error');
      return;
    }

    filterPage = res.page;
    if (res.customError) {
      filterError.textContent = res.customError;
      filterError.classList.remove('hidden');
    } else {
      filterError.classList.add('hidden');
    }

    const canModify = publicState ? publicState.canModifyCards : true;
    const hasRoom = !selfPlayer || selfPlayer.cards.length < 6;
    btnClaimCustomCard.classList.toggle(
      'hidden',
      !(res.canGenerateCustom && canModify && hasRoom && selectedFilterNums.length > 0)
    );

    if (selectedFilterNums.length === 0) {
      filterSummary.textContent = `Ingresá uno o más números para filtrar entre los ${res.totalMatches} cartones libres.`;
    } else if (res.totalMatches === 0) {
      filterSummary.textContent = res.canGenerateCustom
        ? 'No hay ningún cartón libre actual con todos esos números juntos, pero podés crear uno oficial libre con el botón verde.'
        : 'No hay cartones válidos con esa combinación.';
    } else {
      filterSummary.textContent = `${res.totalMatches} cartones libres contienen: ${selectedFilterNums.join(', ')}.`;
    }

    const filterSet = new Set(selectedFilterNums);
    filterGrid.innerHTML = res.cards
      .map((card) => renderCardHtml(card, { mode: 'browse', filterSet }))
      .join('');

    filterPagination.classList.toggle('hidden', res.totalPages <= 1);
    lblFilterPage.textContent = `Página ${res.page} / ${res.totalPages}`;
    btnFilterPrev.disabled = res.page <= 1;
    btnFilterNext.disabled = res.page >= res.totalPages;
  }

  async function handleClaimCard(cardId) {
    const res = await emitAck('cards:claim', { playerToken, cardId });
    if (!res.ok) {
      showToast(res.error, 'error');
      if (activeTab === 'browse') loadBrowse();
      if (activeTab === 'filter') loadFilter();
      return;
    }
    selfPlayer = res.player;
    renderMyCards();
    showToast(`¡Cartón #${res.card.code} agregado! (${selfPlayer.cards.length}/6)`, 'success');
    if (selfPlayer.cards.length >= 6) {
      setPickerVisibility(false);
    } else {
      if (activeTab === 'browse') loadBrowse();
      if (activeTab === 'filter') loadFilter();
    }
  }

  async function handleReleaseCard(cardId) {
    const res = await emitAck('cards:release', { playerToken, cardId });
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    selfPlayer = res.player;
    renderMyCards();
    showToast('Cartón liberado al pozo disponible');
    if (pickerOpen) {
      if (activeTab === 'browse') loadBrowse();
      if (activeTab === 'filter') loadFilter();
    }
  }

  // ===== Eventos DOM =====
  joinForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    CriolloVoice.unlock();
    const name = inputPlayerName.value.trim();
    if (!name) return;

    const res = await emitAck('player:join', { name, playerToken });
    if (!res.ok) {
      showToast(res.error || 'No se pudo entrar', 'error');
      return;
    }

    selfPlayer = res.player;
    publicState = res.state;
    playerToken = selfPlayer.token;
    playerName = selfPlayer.name;
    localStorage.setItem(STORAGE_TOKEN, playerToken);
    localStorage.setItem(STORAGE_NAME, playerName);

    showPlayerScreen();
    renderLiveCall(false);
    renderMyCards();
    setPickerVisibility(selfPlayer.cards.length === 0 && publicState.canModifyCards);
  });

  btnTogglePicker.addEventListener('click', () => {
    setPickerVisibility(!pickerOpen);
  });

  btnClosePicker.addEventListener('click', () => {
    setPickerVisibility(false);
  });

  btnOpenBoard.addEventListener('click', () => {
    renderBoardModal();
    boardModal.classList.remove('hidden');
  });

  btnCloseBoardModal.addEventListener('click', () => {
    boardModal.classList.add('hidden');
  });

  boardModal.addEventListener('click', (ev) => {
    if (ev.target === boardModal) boardModal.classList.add('hidden');
  });

  btnToggleCompact.addEventListener('click', () => {
    compactMode = !compactMode;
    localStorage.setItem(STORAGE_COMPACT, compactMode ? '1' : '0');
    renderMyCards();
  });

  btnToggleLocalVoice.addEventListener('click', () => {
    CriolloVoice.unlock();
    localVoiceEnabled = !localVoiceEnabled;
    btnToggleLocalVoice.textContent = localVoiceEnabled ? '🔊 Voz acá' : '🔇 Voz acá';
    if (localVoiceEnabled) {
      showToast('Voz argentina activada en este celular', 'success');
    } else {
      CriolloVoice.stop();
      showToast('Voz silenciada en este celular');
    }
  });

  document.querySelectorAll('[data-picker-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.pickerTab));
  });

  document.querySelectorAll('[data-random-count]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const count = Number(btn.dataset.randomCount) || 1;
      const res = await emitAck('cards:claimRandom', { playerToken, count });
      if (!res.ok) {
        showToast(res.error, 'error');
        return;
      }
      selfPlayer = res.player;
      renderMyCards();
      showToast(`¡Recibiste ${res.addedCount} cartón(es) al azar! (${selfPlayer.cards.length}/6)`, 'success');
      if (selfPlayer.cards.length >= 6) setPickerVisibility(false);
    });
  });

  btnClaimSeries.addEventListener('click', async () => {
    const res = await emitAck('cards:claimSeries', { playerToken, replaceExisting: true });
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    selfPlayer = res.player;
    renderMyCards();
    showToast('¡Elegiste una serie completa de 6 cartones (los 90 números)!', 'success');
    setPickerVisibility(false);
  });

  btnReleaseAll.addEventListener('click', async () => {
    const res = await emitAck('cards:releaseAll', { playerToken });
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    selfPlayer = res.player;
    renderMyCards();
    showToast('Se soltaron todos tus cartones');
    if (activeTab === 'browse') loadBrowse();
    if (activeTab === 'filter') loadFilter();
  });

  btnSearchBrowse.addEventListener('click', () => {
    browsePage = 1;
    loadBrowse();
  });

  btnRefreshBrowse.addEventListener('click', () => loadBrowse());

  inputSearchCode.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      browsePage = 1;
      loadBrowse();
    }
  });

  btnBrowsePrev.addEventListener('click', () => {
    if (browsePage > 1) {
      browsePage -= 1;
      loadBrowse();
    }
  });

  btnBrowseNext.addEventListener('click', () => {
    browsePage += 1;
    loadBrowse();
  });

  btnApplyFilter.addEventListener('click', () => {
    filterPage = 1;
    loadFilter();
  });

  inputFilterNumbers.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      filterPage = 1;
      loadFilter();
    }
  });

  btnToggleNumPad.addEventListener('click', () => {
    mini90Picker.classList.toggle('hidden');
  });

  btnClearFilter.addEventListener('click', () => {
    selectedFilterNums = [];
    syncFilterUi();
    filterPage = 1;
    loadFilter();
  });

  mini90Picker.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-pick-num]');
    if (!btn) return;
    const num = Number(btn.dataset.pickNum);
    const idx = selectedFilterNums.indexOf(num);
    if (idx >= 0) {
      selectedFilterNums.splice(idx, 1);
    } else {
      if (selectedFilterNums.length >= 15) {
        showToast('Máximo 15 números por cartón', 'error');
        return;
      }
      selectedFilterNums.push(num);
      selectedFilterNums.sort((a, b) => a - b);
    }
    syncFilterUi();
    filterPage = 1;
    loadFilter();
  });

  filterChips.addEventListener('click', (ev) => {
    const chip = ev.target.closest('[data-remove-num]');
    if (!chip) return;
    const num = Number(chip.dataset.removeNum);
    selectedFilterNums = selectedFilterNums.filter((n) => n !== num);
    syncFilterUi();
    filterPage = 1;
    loadFilter();
  });

  btnClaimCustomCard.addEventListener('click', async () => {
    const res = await emitAck('cards:claimCustom', {
      playerToken,
      numbers: selectedFilterNums,
    });
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    selfPlayer = res.player;
    renderMyCards();
    showToast(`¡Cartón #${res.card.code} con tus números elegido! (${selfPlayer.cards.length}/6)`, 'success');
    if (selfPlayer.cards.length >= 6) {
      setPickerVisibility(false);
    } else {
      loadFilter();
    }
  });

  btnFilterPrev.addEventListener('click', () => {
    if (filterPage > 1) {
      filterPage -= 1;
      loadFilter();
    }
  });

  btnFilterNext.addEventListener('click', () => {
    filterPage += 1;
    loadFilter();
  });

  // Delegación para elegir / soltar cartones
  document.addEventListener('click', (ev) => {
    const claimBtn = ev.target.closest('[data-claim-card]');
    if (claimBtn) {
      handleClaimCard(Number(claimBtn.dataset.claimCard));
      return;
    }
    const releaseBtn = ev.target.closest('[data-release-card]');
    if (releaseBtn) {
      handleReleaseCard(Number(releaseBtn.dataset.releaseCard));
    }
  });

  // ===== Eventos Socket =====
  socket.on('connect', async () => {
    updateConnectionUi(true);
    if (playerToken) {
      const res = await emitAck('player:rejoin', { playerToken });
      if (res.ok) {
        selfPlayer = res.player;
        publicState = res.state;
        showPlayerScreen();
        renderLiveCall(false);
        renderMyCards();
        setPickerVisibility(selfPlayer.cards.length === 0 && publicState.canModifyCards);
        return;
      }
      // Si el servidor se reinició y no tiene el token, pero tenemos nombre guardado, mostrar formulario precargado
    }
  });

  socket.on('disconnect', () => {
    updateConnectionUi(false);
  });

  socket.on('state:public', (state) => {
    const prevCanModify = publicState?.canModifyCards;
    publicState = state;
    renderLiveCall(false);
    if (selfPlayer) {
      renderMyCards();
      if (prevCanModify && !state.canModifyCards && selfPlayer.cards.length > 0) {
        setPickerVisibility(false);
      }
    }
  });

  socket.on('player:self', (playerData) => {
    selfPlayer = playerData;
    renderMyCards();
  });

  socket.on('ball:drawn', (payload) => {
    if (!payload) return;
    if (payload.state) publicState = payload.state;
    renderLiveCall(true);

    if (selfPlayer) {
      const num = payload.number;
      const hadHit = (selfPlayer.cards || []).some((c) => c.numbers.includes(num));
      renderMyCards();

      if (hadHit && localVoiceEnabled) {
        CriolloVoice.playChime('mark');
      }

      const myLine = (payload.newLineWinners || []).some((w) => w.playerId === selfPlayer.id);
      const myBingo = (payload.newBingoWinners || []).some((w) => w.playerId === selfPlayer.id);

      if (myBingo) {
        launchConfetti(4800);
        showToast('🏆 ¡¡¡BINGO!!! ¡GANASTE LA PARTIDA!', 'success', 6000);
        if (localVoiceEnabled) CriolloVoice.playChime('bingo');
      } else if (myLine) {
        launchConfetti(2800);
        showToast('⭐ ¡HICISTE LÍNEA! ¡Felicitaciones!', 'success', 5000);
        if (localVoiceEnabled) CriolloVoice.playChime('linea');
      }
    }

    if (localVoiceEnabled && payload.number) {
      const style = publicState?.settings?.voiceStyle || 'criollo';
      CriolloVoice.speakBall(payload.number, style);
    }
  });

  socket.on('game:reset', (payload) => {
    if (payload?.state) publicState = payload.state;
    renderLiveCall(false);
    if (selfPlayer) {
      if (payload && !payload.keepCards) {
        selfPlayer.cards = [];
        setPickerVisibility(true);
      }
      renderMyCards();
    }
    showToast('¡Nuevo sorteo listo! Se reinició el bolillero.');
  });
})();
