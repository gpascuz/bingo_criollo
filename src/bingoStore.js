import crypto from 'node:crypto';
import {
  COLUMN_RANGES,
  columnForNumber,
  cryptoRandomInt,
  evaluateCard,
  generateCardWithNumbers,
  generateSeries,
  parseRequestedNumbers,
  shuffleCrypto,
} from './bingoCards.js';

export const MAX_CARDS_PER_PLAYER = 6;
const INITIAL_SERIES_COUNT = 100; // 600 cartones iniciales (#001 a #600)
const EXPAND_SERIES_BATCH = 10;   // +60 cartones cada vez que quedan pocos libres
const MIN_AVAILABLE_THRESHOLD = 120;

export class BingoStore {
  constructor({ initialSeries = INITIAL_SERIES_COUNT } = {}) {
    this.gameId = 1;
    this.status = 'lobby'; // lobby | playing | paused | finished

    // Bolillero de 90 bolillas
    this.remainingBalls = [];
    this.drawnNumbers = [];
    this.drawnSet = new Set();

    // Auto-sorteo controlado desde el servidor
    this.autoDrawEnabled = false;
    this.autoDrawIntervalMs = 4500;

    // Configuración
    this.settings = {
      maxCardsPerPlayer: MAX_CARDS_PER_PLAYER,
      lockCardsOnStart: true,
      pauseOnLine: true,
      pauseOnBingo: true,
      voiceStyle: 'criollo', // 'criollo' | 'clasico'
      voiceEnabled: true,
    };

    // Pool dinámico e ilimitado de cartones
    this.nextSeriesId = 1;
    this.nextCardId = 1;
    this.cardsById = new Map();
    this.signatures = new Set();
    this.cardOwnerById = new Map(); // cardId -> playerToken

    // Jugadores sin límite
    this.playersByToken = new Map(); // playerToken -> player
    this.playerTokenById = new Map(); // publicId -> playerToken
    this.socketToToken = new Map(); // socketId -> playerToken

    // Ganadores de la partida actual
    this.lineWinners = [];
    this.lineAnnounced = false;
    this.bingoWinners = [];
    this.bingoAnnounced = false;
    this.recordedLineCardIds = new Set();
    this.recordedBingoCardIds = new Set();

    this._resetDrum();
    this._expandPool(initialSeries);
  }

  _resetDrum() {
    const balls = [];
    for (let n = 1; n <= 90; n += 1) balls.push(n);
    this.remainingBalls = shuffleCrypto(balls);
    this.drawnNumbers = [];
    this.drawnSet = new Set();
    this.lineWinners = [];
    this.lineAnnounced = false;
    this.bingoWinners = [];
    this.bingoAnnounced = false;
    this.recordedLineCardIds = new Set();
    this.recordedBingoCardIds = new Set();
  }

  _expandPool(seriesCount = EXPAND_SERIES_BATCH) {
    for (let s = 0; s < seriesCount; s += 1) {
      const seriesId = this.nextSeriesId++;
      const startId = this.nextCardId;
      const cards = generateSeries(seriesId, startId);
      this.nextCardId += cards.length;
      for (const card of cards) {
        this.cardsById.set(card.id, card);
        this.signatures.add(card.signature);
      }
    }
  }

  _ensureAvailablePool(minNeeded = MIN_AVAILABLE_THRESHOLD) {
    const available = this.cardsById.size - this.cardOwnerById.size;
    if (available < minNeeded) {
      const extraSeries = Math.max(EXPAND_SERIES_BATCH, Math.ceil((minNeeded - available) / 6) + 4);
      this._expandPool(extraSeries);
    }
  }

  _canModifyCards() {
    if (!this.settings.lockCardsOnStart) return true;
    return this.drawnNumbers.length === 0 && this.status === 'lobby';
  }

  _sanitizeName(raw) {
    const clean = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 28);
    if (!clean) {
      throw new Error('Ingresá tu nombre para jugar');
    }
    return clean;
  }

  joinPlayer({ name, playerToken, socketId }) {
    const cleanName = this._sanitizeName(name);
    let token = typeof playerToken === 'string' && playerToken.trim() ? playerToken.trim() : null;
    let player = token ? this.playersByToken.get(token) : null;

    if (player) {
      player.name = cleanName;
      player.online = true;
      if (player.socketId && player.socketId !== socketId) {
        this.socketToToken.delete(player.socketId);
      }
      player.socketId = socketId || null;
      if (socketId) this.socketToToken.set(socketId, player.token);
      return player;
    }

    token = token || crypto.randomBytes(12).toString('hex');
    const id = crypto.randomBytes(6).toString('hex');
    player = {
      id,
      token,
      name: cleanName,
      socketId: socketId || null,
      online: Boolean(socketId),
      cardIds: [],
      joinedAt: Date.now(),
    };
    this.playersByToken.set(token, player);
    this.playerTokenById.set(id, token);
    if (socketId) this.socketToToken.set(socketId, token);
    return player;
  }

  rejoinPlayer({ playerToken, socketId }) {
    const token = typeof playerToken === 'string' ? playerToken.trim() : '';
    const player = this.playersByToken.get(token);
    if (!player) {
      throw new Error('Sesión no encontrada');
    }
    if (player.socketId && player.socketId !== socketId) {
      this.socketToToken.delete(player.socketId);
    }
    player.socketId = socketId || null;
    player.online = true;
    if (socketId) this.socketToToken.set(socketId, token);
    return player;
  }

  renamePlayer({ playerToken, name }) {
    const player = this._requirePlayer(playerToken);
    player.name = this._sanitizeName(name);
    return player;
  }

  disconnectSocket(socketId) {
    const token = this.socketToToken.get(socketId);
    if (!token) return null;
    this.socketToToken.delete(socketId);
    const player = this.playersByToken.get(token);
    if (player && player.socketId === socketId) {
      player.socketId = null;
      player.online = false;
      return player;
    }
    return null;
  }

  leavePlayer(playerToken) {
    const player = this.playersByToken.get(playerToken);
    if (!player) return false;
    if (player.socketId) {
      this.socketToToken.delete(player.socketId);
    }
    for (const cardId of player.cardIds) {
      if (this.cardOwnerById.get(cardId) === player.token) {
        this.cardOwnerById.delete(cardId);
      }
    }
    this.playerTokenById.delete(player.id);
    this.playersByToken.delete(player.token);
    return true;
  }

  kickPlayerById(playerId) {
    const token = this.playerTokenById.get(playerId);
    if (!token) {
      throw new Error('Jugador no encontrado');
    }
    return this.leavePlayer(token);
  }

  _requirePlayer(playerToken) {
    const player = this.playersByToken.get(playerToken);
    if (!player) {
      throw new Error('Primero ingresá tu nombre para participar');
    }
    return player;
  }

  _validateNumbersFilter(nums) {
    if (nums.length === 0) return { valid: false, error: null };
    if (nums.length > 15) {
      return { valid: false, error: 'Podés elegir como máximo 15 números por cartón' };
    }
    const perCol = Array(9).fill(0);
    for (const n of nums) {
      const c = columnForNumber(n);
      perCol[c] += 1;
      if (perCol[c] > 3) {
        const [min, max] = COLUMN_RANGES[c];
        return {
          valid: false,
          error: `Un cartón de 90 números puede tener como máximo 3 números entre ${min} y ${max}`,
        };
      }
    }
    const minNeeded = perCol.reduce((acc, cnt) => acc + Math.max(1, cnt), 0);
    if (minNeeded > 15) {
      return {
        valid: false,
        error: 'Esa combinación no deja lugar para las 9 columnas del cartón (máx. 15 números en total)',
      };
    }
    return { valid: true, error: null };
  }

  browseUnassignedCards({ searchCode = '', numbers = [], page = 1, pageSize = 18 } = {}) {
    this._ensureAvailablePool();

    const cleanCode = String(searchCode || '').trim().replace(/^#/, '');
    const filterNumbers = parseRequestedNumbers(numbers);
    const validation = this._validateNumbersFilter(filterNumbers);

    const safePageSize = Math.max(6, Math.min(36, Number(pageSize) || 18));
    const safePage = Math.max(1, Number(page) || 1);

    const matches = [];
    for (const card of this.cardsById.values()) {
      if (this.cardOwnerById.has(card.id)) continue;

      if (cleanCode) {
        const numStr = String(card.id);
        if (!card.code.includes(cleanCode) && !numStr.includes(cleanCode)) {
          continue;
        }
      }

      if (filterNumbers.length > 0) {
        let allPresent = true;
        for (const reqNum of filterNumbers) {
          if (!card.numbers.includes(reqNum)) {
            allPresent = false;
            break;
          }
        }
        if (!allPresent) continue;
      }

      matches.push(card);
    }

    const totalMatches = matches.length;
    const totalPages = Math.max(1, Math.ceil(totalMatches / safePageSize));
    const clampedPage = Math.min(safePage, totalPages);
    const start = (clampedPage - 1) * safePageSize;
    const slice = matches.slice(start, start + safePageSize).map((c) => this._serializeCardBasic(c));

    return {
      cards: slice,
      totalMatches,
      page: clampedPage,
      pageSize: safePageSize,
      totalPages,
      filterNumbers,
      canGenerateCustom: filterNumbers.length > 0 && validation.valid,
      customError: validation.error,
    };
  }

  claimCard({ playerToken, cardId }) {
    const player = this._requirePlayer(playerToken);
    if (!this._canModifyCards()) {
      throw new Error('El sorteo ya comenzó. Pedile al anfitrión si necesitás cambiar cartones.');
    }
    if (player.cardIds.length >= MAX_CARDS_PER_PLAYER) {
      throw new Error(`Ya tenés el máximo de ${MAX_CARDS_PER_PLAYER} cartones`);
    }

    const id = Number(cardId);
    const card = this.cardsById.get(id);
    if (!card) {
      throw new Error('Ese cartón no existe');
    }
    if (this.cardOwnerById.has(id)) {
      throw new Error(`El cartón #${card.code} ya fue elegido por otro jugador`);
    }

    this.cardOwnerById.set(id, player.token);
    player.cardIds.push(id);
    player.cardIds.sort((a, b) => a - b);
    this._ensureAvailablePool();
    return { player, card };
  }

  claimRandomCards({ playerToken, count = 1 }) {
    const player = this._requirePlayer(playerToken);
    if (!this._canModifyCards()) {
      throw new Error('El sorteo ya comenzó. Pedile al anfitrión si necesitás cambiar cartones.');
    }

    const remainingSlots = MAX_CARDS_PER_PLAYER - player.cardIds.length;
    if (remainingSlots <= 0) {
      throw new Error(`Ya tenés el máximo de ${MAX_CARDS_PER_PLAYER} cartones`);
    }

    const want = Math.max(1, Math.min(remainingSlots, Number(count) || 1));
    this._ensureAvailablePool(Math.max(MIN_AVAILABLE_THRESHOLD, want + 30));

    const unassigned = [];
    for (const card of this.cardsById.values()) {
      if (!this.cardOwnerById.has(card.id)) unassigned.push(card);
    }

    const picked = [];
    for (let i = 0; i < want && unassigned.length > 0; i += 1) {
      const idx = cryptoRandomInt(unassigned.length);
      const card = unassigned.splice(idx, 1)[0];
      this.cardOwnerById.set(card.id, player.token);
      player.cardIds.push(card.id);
      picked.push(card);
    }
    player.cardIds.sort((a, b) => a - b);
    this._ensureAvailablePool();
    return { player, cards: picked };
  }

  claimFullSeries({ playerToken, replaceExisting = true }) {
    const player = this._requirePlayer(playerToken);
    if (!this._canModifyCards()) {
      throw new Error('El sorteo ya comenzó. Pedile al anfitrión si necesitás cambiar cartones.');
    }

    if (player.cardIds.length > 0) {
      if (!replaceExisting) {
        throw new Error('Liberá tus cartones actuales para elegir una serie completa de 6');
      }
      for (const cid of player.cardIds) {
        this.cardOwnerById.delete(cid);
      }
      player.cardIds = [];
    }

    this._ensureAvailablePool();

    // Buscar una serie completa donde los 6 cartones estén libres
    const bySeries = new Map();
    for (const card of this.cardsById.values()) {
      if (this.cardOwnerById.has(card.id)) continue;
      if (card.seriesId <= 0) continue;
      let list = bySeries.get(card.seriesId);
      if (!list) {
        list = [];
        bySeries.set(card.seriesId, list);
      }
      list.push(card);
    }

    const completeSeries = [];
    for (const list of bySeries.values()) {
      if (list.length === 6) completeSeries.push(list);
    }

    let chosenSeries;
    if (completeSeries.length > 0) {
      chosenSeries = completeSeries[cryptoRandomInt(completeSeries.length)];
    } else {
      const seriesId = this.nextSeriesId++;
      const startId = this.nextCardId;
      chosenSeries = generateSeries(seriesId, startId);
      this.nextCardId += chosenSeries.length;
      for (const card of chosenSeries) {
        this.cardsById.set(card.id, card);
        this.signatures.add(card.signature);
      }
    }

    for (const card of chosenSeries) {
      this.cardOwnerById.set(card.id, player.token);
      player.cardIds.push(card.id);
    }
    player.cardIds.sort((a, b) => a - b);
    this._ensureAvailablePool();
    return { player, cards: chosenSeries };
  }

  claimCustomWithNumbers({ playerToken, numbers }) {
    const player = this._requirePlayer(playerToken);
    if (!this._canModifyCards()) {
      throw new Error('El sorteo ya comenzó. Pedile al anfitrión si necesitás cambiar cartones.');
    }
    if (player.cardIds.length >= MAX_CARDS_PER_PLAYER) {
      throw new Error(`Ya tenés el máximo de ${MAX_CARDS_PER_PLAYER} cartones`);
    }

    const req = parseRequestedNumbers(numbers);
    const validation = this._validateNumbersFilter(req);
    if (!validation.valid) {
      throw new Error(validation.error || 'Ingresá números válidos entre 1 y 90');
    }

    // 1. Primero buscar si ya hay un cartón libre en el pool que contenga esos números
    for (const card of this.cardsById.values()) {
      if (this.cardOwnerById.has(card.id)) continue;
      if (req.every((n) => card.numbers.includes(n))) {
        this.cardOwnerById.set(card.id, player.token);
        player.cardIds.push(card.id);
        player.cardIds.sort((a, b) => a - b);
        this._ensureAvailablePool();
        return { player, card, generated: false };
      }
    }

    // 2. Si no existe aún en el pool, generar un cartón oficial único con esos números
    const cardId = this.nextCardId++;
    const card = generateCardWithNumbers(cardId, 0, req, this.signatures);
    this.cardsById.set(card.id, card);
    this.signatures.add(card.signature);
    this.cardOwnerById.set(card.id, player.token);
    player.cardIds.push(card.id);
    player.cardIds.sort((a, b) => a - b);
    return { player, card, generated: true };
  }

  releaseCard({ playerToken, cardId }) {
    const player = this._requirePlayer(playerToken);
    if (!this._canModifyCards()) {
      throw new Error('No se pueden soltar cartones mientras el sorteo está en curso');
    }
    const id = Number(cardId);
    const idx = player.cardIds.indexOf(id);
    if (idx === -1) {
      throw new Error('Ese cartón no está en tu lista');
    }
    player.cardIds.splice(idx, 1);
    if (this.cardOwnerById.get(id) === player.token) {
      this.cardOwnerById.delete(id);
    }
    return player;
  }

  releaseAllCards({ playerToken }) {
    const player = this._requirePlayer(playerToken);
    if (!this._canModifyCards()) {
      throw new Error('No se pueden soltar cartones mientras el sorteo está en curso');
    }
    for (const id of player.cardIds) {
      if (this.cardOwnerById.get(id) === player.token) {
        this.cardOwnerById.delete(id);
      }
    }
    player.cardIds = [];
    return player;
  }

  drawNextBall() {
    if (this.remainingBalls.length === 0) {
      this.status = 'finished';
      this.autoDrawEnabled = false;
      throw new Error('Ya salieron las 90 bolillas');
    }

    const number = this.remainingBalls.pop();
    this.drawnNumbers.push(number);
    this.drawnSet.add(number);

    if (this.status === 'lobby' || this.status === 'paused') {
      this.status = 'playing';
    }

    const newLineWinners = [];
    const newBingoWinners = [];

    // Evaluar todos los cartones asignados
    for (const [cardId, ownerToken] of this.cardOwnerById.entries()) {
      const card = this.cardsById.get(cardId);
      const owner = this.playersByToken.get(ownerToken);
      if (!card || !owner) continue;

      const evalRes = evaluateCard(card, this.drawnSet);

      if (evalRes.hasLine && !this.recordedLineCardIds.has(cardId)) {
        // Registrar ganadores de la primera ronda de línea (todos los que hagan línea en la misma bolilla)
        if (!this.lineAnnounced || this.lineWinners.every((w) => w.ballCount === this.drawnNumbers.length)) {
          this.recordedLineCardIds.add(cardId);
          const entry = {
            playerId: owner.id,
            playerName: owner.name,
            cardId: card.id,
            cardCode: card.code,
            rowIndex: evalRes.completedRows[0],
            onNumber: number,
            ballCount: this.drawnNumbers.length,
          };
          this.lineWinners.push(entry);
          newLineWinners.push(entry);
        }
      }

      if (evalRes.hasBingo && !this.recordedBingoCardIds.has(cardId)) {
        this.recordedBingoCardIds.add(cardId);
        const entry = {
          playerId: owner.id,
          playerName: owner.name,
          cardId: card.id,
          cardCode: card.code,
          onNumber: number,
          ballCount: this.drawnNumbers.length,
        };
        this.bingoWinners.push(entry);
        newBingoWinners.push(entry);
      }
    }

    let shouldPauseAuto = false;

    if (newLineWinners.length > 0 && !this.lineAnnounced) {
      this.lineAnnounced = true;
      if (this.settings.pauseOnLine) {
        shouldPauseAuto = true;
      }
    }

    if (newBingoWinners.length > 0) {
      this.bingoAnnounced = true;
      if (this.settings.pauseOnBingo) {
        shouldPauseAuto = true;
      }
    }

    if (this.remainingBalls.length === 0) {
      this.status = 'finished';
      this.autoDrawEnabled = false;
    } else if (shouldPauseAuto && this.autoDrawEnabled) {
      this.autoDrawEnabled = false;
      this.status = 'paused';
    }

    return {
      number,
      ballCount: this.drawnNumbers.length,
      remainingCount: this.remainingBalls.length,
      newLineWinners,
      newBingoWinners,
      pausedByWinner: shouldPauseAuto,
    };
  }

  setAutoDraw(enabled, intervalMs) {
    if (intervalMs !== undefined && intervalMs !== null) {
      const clamped = Math.max(2500, Math.min(15000, Number(intervalMs) || 4500));
      this.autoDrawIntervalMs = clamped;
    }

    if (enabled) {
      if (this.remainingBalls.length === 0) {
        throw new Error('Ya salieron las 90 bolillas. Iniciá un nuevo sorteo.');
      }
      this.autoDrawEnabled = true;
      this.status = 'playing';
    } else {
      this.autoDrawEnabled = false;
      if (this.status === 'playing' && this.drawnNumbers.length > 0) {
        this.status = 'paused';
      }
    }
  }

  updateSettings(patch = {}) {
    if (typeof patch.lockCardsOnStart === 'boolean') {
      this.settings.lockCardsOnStart = patch.lockCardsOnStart;
    }
    if (typeof patch.pauseOnLine === 'boolean') {
      this.settings.pauseOnLine = patch.pauseOnLine;
    }
    if (typeof patch.pauseOnBingo === 'boolean') {
      this.settings.pauseOnBingo = patch.pauseOnBingo;
    }
    if (patch.voiceStyle === 'criollo' || patch.voiceStyle === 'clasico') {
      this.settings.voiceStyle = patch.voiceStyle;
    }
    if (typeof patch.voiceEnabled === 'boolean') {
      this.settings.voiceEnabled = patch.voiceEnabled;
    }
    return { ...this.settings };
  }

  resetGame({ keepCards = true } = {}) {
    this.gameId += 1;
    this.status = 'lobby';
    this.autoDrawEnabled = false;
    this._resetDrum();

    if (!keepCards) {
      this.cardOwnerById.clear();
      for (const player of this.playersByToken.values()) {
        player.cardIds = [];
      }
    }
  }

  inspectCard(cardId) {
    const card = this.cardsById.get(Number(cardId));
    if (!card) throw new Error('Cartón no encontrado');
    const ownerToken = this.cardOwnerById.get(card.id);
    const owner = ownerToken ? this.playersByToken.get(ownerToken) : null;
    const evalRes = evaluateCard(card, this.drawnSet);
    return {
      ...this._serializeCardBasic(card),
      ownerName: owner ? owner.name : null,
      ownerId: owner ? owner.id : null,
      eval: evalRes,
    };
  }

  _serializeCardBasic(card) {
    return {
      id: card.id,
      code: card.code,
      seriesId: card.seriesId,
      grid: card.grid,
      numbers: card.numbers,
    };
  }

  getPlayerPayload(playerToken) {
    const player = this.playersByToken.get(playerToken);
    if (!player) return null;
    const cards = player.cardIds
      .map((id) => this.cardsById.get(id))
      .filter(Boolean)
      .map((card) => ({
        ...this._serializeCardBasic(card),
        eval: evaluateCard(card, this.drawnSet),
      }));

    return {
      id: player.id,
      token: player.token,
      name: player.name,
      online: player.online,
      cardCount: cards.length,
      maxCards: MAX_CARDS_PER_PLAYER,
      canModifyCards: this._canModifyCards(),
      cards,
    };
  }

  getConnectedPlayerSockets() {
    const list = [];
    for (const player of this.playersByToken.values()) {
      if (player.socketId) {
        list.push({ socketId: player.socketId, token: player.token });
      }
    }
    return list;
  }

  getPublicState() {
    const playersSummary = [];
    let onlineCount = 0;

    for (const player of this.playersByToken.values()) {
      if (player.online) onlineCount += 1;
      let bestHits = 0;
      let minMissingLine = 5;
      let hasLine = false;
      let hasBingo = false;
      const cardCodes = [];

      for (const cid of player.cardIds) {
        const card = this.cardsById.get(cid);
        if (!card) continue;
        cardCodes.push(card.code);
        const ev = evaluateCard(card, this.drawnSet);
        if (ev.hits > bestHits) bestHits = ev.hits;
        if (ev.minMissingForLine < minMissingLine) minMissingLine = ev.minMissingForLine;
        if (ev.hasLine) hasLine = true;
        if (ev.hasBingo) hasBingo = true;
      }

      playersSummary.push({
        id: player.id,
        name: player.name,
        online: player.online,
        cardCount: player.cardIds.length,
        cardCodes,
        bestHits,
        minMissingLine: player.cardIds.length > 0 ? minMissingLine : 5,
        hasLine,
        hasBingo,
      });
    }

    // Ordenar: primero quienes tienen bingo, luego línea, luego mayor cantidad de aciertos, luego nombre
    playersSummary.sort((a, b) => {
      if (a.hasBingo !== b.hasBingo) return a.hasBingo ? -1 : 1;
      if (a.hasLine !== b.hasLine) return a.hasLine ? -1 : 1;
      if (b.bestHits !== a.bestHits) return b.bestHits - a.bestHits;
      return a.name.localeCompare(b.name, 'es');
    });

    return {
      gameId: this.gameId,
      status: this.status,
      drawnNumbers: [...this.drawnNumbers],
      lastNumber: this.drawnNumbers.length > 0 ? this.drawnNumbers[this.drawnNumbers.length - 1] : null,
      remainingCount: this.remainingBalls.length,
      autoDraw: {
        enabled: this.autoDrawEnabled,
        intervalMs: this.autoDrawIntervalMs,
      },
      settings: { ...this.settings },
      canModifyCards: this._canModifyCards(),
      poolStats: {
        totalCards: this.cardsById.size,
        assignedCards: this.cardOwnerById.size,
        availableCards: this.cardsById.size - this.cardOwnerById.size,
      },
      lineWinners: [...this.lineWinners],
      bingoWinners: [...this.bingoWinners],
      playersCount: playersSummary.length,
      onlinePlayersCount: onlineCount,
      players: playersSummary,
    };
  }
}
