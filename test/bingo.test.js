import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  COLUMN_RANGES,
  columnForNumber,
  evaluateCard,
  generateCardWithNumbers,
  generateSeries,
} from '../src/bingoCards.js';
import { BingoStore, MAX_CARDS_PER_PLAYER } from '../src/bingoStore.js';
import { createBingoServer } from '../server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function assertValid90BallCard(card) {
  assert.equal(card.grid.length, 3, 'Debe tener 3 filas');
  assert.equal(card.numbers.length, 15, 'Debe tener exactamente 15 números');

  const seen = new Set();
  for (let r = 0; r < 3; r += 1) {
    assert.equal(card.grid[r].length, 9, 'Cada fila debe tener 9 columnas');
    const rowNums = card.grid[r].filter((n) => n !== null);
    assert.equal(rowNums.length, 5, `Fila ${r} debe tener exactamente 5 números`);
    for (const n of rowNums) {
      assert.ok(Number.isInteger(n) && n >= 1 && n <= 90, `Número fuera de rango: ${n}`);
      assert.ok(!seen.has(n), `Número duplicado en cartón: ${n}`);
      seen.add(n);
    }
  }

  for (let c = 0; c < 9; c += 1) {
    const [min, max] = COLUMN_RANGES[c];
    const colVals = [];
    for (let r = 0; r < 3; r += 1) {
      if (card.grid[r][c] !== null) colVals.push(card.grid[r][c]);
    }
    assert.ok(colVals.length >= 1 && colVals.length <= 3, `Columna ${c} debe tener entre 1 y 3 números`);
    for (const v of colVals) {
      assert.ok(v >= min && v <= max, `Número ${v} fuera de rango de columna ${c} (${min}-${max})`);
    }
    for (let i = 1; i < colVals.length; i += 1) {
      assert.ok(colVals[i] > colVals[i - 1], `Columna ${c} debe estar ordenada ascendentemente`);
    }
  }
}

test('generateSeries crea 6 cartones válidos con exactamente los 90 números sin repetir', () => {
  for (let s = 1; s <= 20; s += 1) {
    const cards = generateSeries(s, (s - 1) * 6 + 1);
    assert.equal(cards.length, 6);
    const all90 = new Set();
    for (const card of cards) {
      assertValid90BallCard(card);
      for (const n of card.numbers) all90.add(n);
    }
    assert.equal(all90.size, 90, 'La serie de 6 cartones debe cubrir del 1 al 90 sin repetidos');
  }
});

test('generateCardWithNumbers incluye todos los números solicitados y rechaza combinaciones inválidas', () => {
  const wanted = [7, 15, 22, 48, 88, 90];
  const card = generateCardWithNumbers(999, 0, wanted, new Set());
  assertValid90BallCard(card);
  for (const n of wanted) {
    assert.ok(card.numbers.includes(n), `Falta el número pedido ${n}`);
  }

  // Más de 3 números en la misma columna (10..19) debe fallar
  assert.throws(() => generateCardWithNumbers(1000, 0, [10, 11, 12, 13]), /como máximo.*3 números/i);
  // Más de 15 números debe fallar
  assert.throws(
    () => generateCardWithNumbers(1001, 0, [1, 2, 10, 11, 20, 21, 30, 31, 40, 41, 50, 51, 60, 61, 70, 71]),
    /máximo 15/i
  );
});

test('BingoStore soporta jugadores ilimitados, máximo 6 cartones por jugador y expansión automática', () => {
  const store = new BingoStore({ initialSeries: 10 }); // 60 cartones iniciales
  const allAssignedCardIds = new Set();

  // 40 jugadores × 6 cartones = 240 cartones (> 60 iniciales, fuerza expansión automática)
  for (let i = 1; i <= 40; i += 1) {
    const player = store.joinPlayer({ name: `Familiar ${i}`, socketId: `sock-${i}` });
    const { cards } = store.claimRandomCards({ playerToken: player.token, count: 6 });
    assert.equal(cards.length, MAX_CARDS_PER_PLAYER);
    for (const c of cards) {
      assert.ok(!allAssignedCardIds.has(c.id), `Cartón duplicado #${c.id}`);
      allAssignedCardIds.add(c.id);
    }

    // Intentar elegir un 7mo cartón debe fallar
    assert.throws(() => store.claimRandomCards({ playerToken: player.token, count: 1 }), /máximo de 6/i);
  }

  assert.equal(allAssignedCardIds.size, 240);
  const pub = store.getPublicState();
  assert.equal(pub.playersCount, 40);
  assert.equal(pub.poolStats.assignedCards, 240);
  assert.ok(pub.poolStats.availableCards >= 120, 'El pozo de cartones libres debe haberse expandido');
});

test('Búsqueda de cartones no asignados, filtro por números y creación de cartón libre con números pedidos', () => {
  const store = new BingoStore({ initialSeries: 25 }); // 150 cartones
  const p1 = store.joinPlayer({ name: 'Abuela Rosa', socketId: 's1' });
  const p2 = store.joinPlayer({ name: 'Tío Carlos', socketId: 's2' });

  // Reclamar cartón #001
  store.claimCard({ playerToken: p1.token, cardId: 1 });

  // #001 ya no debe aparecer en los no asignados
  const searchTaken = store.browseUnassignedCards({ searchCode: '001' });
  assert.ok(!searchTaken.cards.some((c) => c.id === 1), 'Un cartón asignado no debe figurar como libre');

  // Otro jugador no puede tomar #001
  assert.throws(() => store.claimCard({ playerToken: p2.token, cardId: 1 }), /ya fue elegido/i);

  // Filtrar por números 7 y 22
  const filtered = store.browseUnassignedCards({ numbers: [7, 22] });
  for (const card of filtered.cards) {
    assert.ok(card.numbers.includes(7) && card.numbers.includes(22));
  }

  // Reclamar cartón con combinación muy específica de 6 números
  const customNums = [3, 14, 27, 45, 68, 89];
  const { card: customCard } = store.claimCustomWithNumbers({ playerToken: p2.token, numbers: customNums });
  assertValid90BallCard(customCard);
  for (const n of customNums) {
    assert.ok(customCard.numbers.includes(n));
  }

  // Serie completa de 6 reemplaza cartones en lobby y cubre 1..90
  const { cards: seriesCards } = store.claimFullSeries({ playerToken: p1.token, replaceExisting: true });
  assert.equal(seriesCards.length, 6);
  const union = new Set(seriesCards.flatMap((c) => c.numbers));
  assert.equal(union.size, 90);
});

test('Sorteo completo de 90 bolillas detecta Línea y Bingo automáticamente y permite reiniciar', () => {
  const store = new BingoStore({ initialSeries: 10 });
  const p1 = store.joinPlayer({ name: 'Laura', socketId: 's1' });
  store.claimFullSeries({ playerToken: p1.token });

  const drawn = new Set();
  let sawLine = false;
  let sawBingo = false;

  for (let i = 0; i < 90; i += 1) {
    const res = store.drawNextBall();
    assert.ok(res.number >= 1 && res.number <= 90);
    assert.ok(!drawn.has(res.number), 'No deben repetirse bolillas');
    drawn.add(res.number);
    if (res.newLineWinners.length > 0) sawLine = true;
    if (res.newBingoWinners.length > 0) sawBingo = true;
  }

  assert.equal(drawn.size, 90);
  assert.ok(sawLine, 'Debe detectarse ganador de Línea');
  assert.ok(sawBingo, 'Debe detectarse ganador de Bingo');
  assert.throws(() => store.drawNextBall(), /ya salieron las 90/i);

  // Reinicio manteniendo cartones
  store.resetGame({ keepCards: true });
  assert.equal(store.getPublicState().drawnNumbers.length, 0);
  assert.equal(store.getPlayerPayload(p1.token).cards.length, 6);

  // Reinicio liberando cartones
  store.resetGame({ keepCards: false });
  assert.equal(store.getPlayerPayload(p1.token).cards.length, 0);
  assert.equal(store.getPublicState().poolStats.assignedCards, 0);
});

test('Pack de voz femenina argentina offline completo (185 MP3s) y servidor HTTP/API', async () => {
  // Verificar que los 185 clips MP3 están presentes y no vacíos
  for (let n = 1; n <= 90; n += 1) {
    const code = String(n).padStart(2, '0');
    const numPath = path.join(ROOT_DIR, 'public', 'audio', 'num', `${code}.mp3`);
    const criolloPath = path.join(ROOT_DIR, 'public', 'audio', 'criollo', `${code}.mp3`);
    assert.ok(fs.existsSync(numPath) && fs.statSync(numPath).size > 1000, `Falta audio num/${code}.mp3`);
    assert.ok(fs.existsSync(criolloPath) && fs.statSync(criolloPath).size > 1000, `Falta audio criollo/${code}.mp3`);
  }
  for (const fx of ['comienza', 'linea', 'bingo', 'fin', 'prueba']) {
    const fxPath = path.join(ROOT_DIR, 'public', 'audio', 'fx', `${fx}.mp3`);
    assert.ok(fs.existsSync(fxPath) && fs.statSync(fxPath).size > 1000, `Falta audio fx/${fx}.mp3`);
  }

  // Levantar servidor en puerto efímero y probar rutas HTTP + QR + audio
  const srv = createBingoServer({ port: 0, initialSeries: 10 });
  const info = await srv.start();
  try {
    const base = `http://127.0.0.1:${info.port}`;

    const [homeRes, bolilleroRes, infoRes, qrRes, audioRes] = await Promise.all([
      fetch(`${base}/`),
      fetch(`${base}/bolillero`),
      fetch(`${base}/api/info`),
      fetch(`${base}/api/qr`),
      fetch(`${base}/audio/criollo/22.mp3`),
    ]);

    assert.equal(homeRes.status, 200);
    assert.match(await homeRes.text(), /BINGO CRIOLLO/i);

    assert.equal(bolilleroRes.status, 200);
    assert.match(await bolilleroRes.text(), /BOLILLERO/i);

    const apiInfo = await infoRes.json();
    assert.equal(apiInfo.appName, 'Bingo Criollo');

    const qrJson = await qrRes.json();
    assert.ok(qrJson.dataUrl.startsWith('data:image/png;base64,'));

    assert.equal(audioRes.status, 200);
    assert.ok((await audioRes.arrayBuffer()).byteLength > 2000);
  } finally {
    await srv.close();
  }
});

test('columnForNumber y evaluateCard verifican bordes 1, 9, 10, 80, 90', () => {
  assert.equal(columnForNumber(1), 0);
  assert.equal(columnForNumber(9), 0);
  assert.equal(columnForNumber(10), 1);
  assert.equal(columnForNumber(80), 8);
  assert.equal(columnForNumber(90), 8);

  const card = generateSeries(1, 1)[0];
  const row0Nums = card.grid[0].filter((n) => n !== null);
  const evLine = evaluateCard(card, new Set(row0Nums));
  assert.equal(evLine.hasLine, true);
  assert.equal(evLine.hasBingo, false);
  assert.equal(evLine.hits, 5);

  const evBingo = evaluateCard(card, new Set(card.numbers));
  assert.equal(evBingo.hasLine, true);
  assert.equal(evBingo.hasBingo, true);
  assert.equal(evBingo.hits, 15);
});
