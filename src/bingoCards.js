import crypto from 'node:crypto';

export const COLUMN_RANGES = [
  [1, 9],
  [10, 19],
  [20, 29],
  [30, 39],
  [40, 49],
  [50, 59],
  [60, 69],
  [70, 79],
  [80, 90],
];

export function columnForNumber(num) {
  if (!Number.isInteger(num) || num < 1 || num > 90) return -1;
  if (num === 90) return 8;
  return Math.floor(num / 10);
}

export function cryptoRandomInt(maxExclusive) {
  if (maxExclusive <= 1) return 0;
  return crypto.randomInt(0, maxExclusive);
}

export function shuffleCrypto(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = cryptoRandomInt(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Construye la matriz de conteos 6x9 para una serie de 6 cartones (90 números sin repetidos).
 * Cada celda tiene entre 1 y 3, cada fila (cartón) suma 15, cada columna suma [9,10,...,10,11].
 */
function buildSeriesCountMatrix() {
  const colTotals = COLUMN_RANGES.map(([min, max]) => max - min + 1);

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const counts = Array.from({ length: 6 }, () => Array(9).fill(1));
    const cardNeed = Array(6).fill(6); // Cada cartón ya tiene 9, necesita +6 para llegar a 15
    const colRem = colTotals.map((t) => t - 6); // [3, 4, 4, 4, 4, 4, 4, 4, 5]

    // Ordenar columnas por remanente descendente (con empate aleatorio)
    const colOrder = shuffleCrypto([0, 1, 2, 3, 4, 5, 6, 7, 8]).sort((a, b) => colRem[b] - colRem[a]);
    let failed = false;

    for (const c of colOrder) {
      let rem = colRem[c];
      while (rem > 0) {
        const eligible = [];
        let maxNeed = 0;
        for (let k = 0; k < 6; k += 1) {
          if (cardNeed[k] > 0 && counts[k][c] < 3) {
            eligible.push(k);
            if (cardNeed[k] > maxNeed) maxNeed = cardNeed[k];
          }
        }
        if (eligible.length === 0) {
          failed = true;
          break;
        }
        // Priorizar cartones que más números necesitan, desempatando al azar
        const top = eligible.filter((k) => cardNeed[k] === maxNeed);
        const pick = top[cryptoRandomInt(top.length)];
        counts[pick][c] += 1;
        cardNeed[pick] -= 1;
        rem -= 1;
      }
      if (failed) break;
    }

    if (!failed && cardNeed.every((n) => n === 0)) {
      return counts;
    }
  }

  throw new Error('No se pudo generar la matriz de distribución de la serie');
}

/**
 * Dada una lista colCounts[0..8] (valores 1..3 que suman 15),
 * devuelve una matriz booleana 3x9 con exactamente 5 celdas activas por fila.
 */
function buildRowMaskForCard(colCounts) {
  const mask = [Array(9).fill(false), Array(9).fill(false), Array(9).fill(false)];
  const rowCounts = [0, 0, 0];

  const cols3 = [];
  const cols2 = [];
  const cols1 = [];
  for (let c = 0; c < 9; c += 1) {
    if (colCounts[c] === 3) cols3.push(c);
    else if (colCounts[c] === 2) cols2.push(c);
    else cols1.push(c);
  }

  // 1. Columnas con 3 números ocupan las 3 filas
  for (const c of cols3) {
    mask[0][c] = true;
    mask[1][c] = true;
    mask[2][c] = true;
    rowCounts[0] += 1;
    rowCounts[1] += 1;
    rowCounts[2] += 1;
  }

  // 2. Columnas con 2 números se ubican en las 2 filas con menor carga
  for (const c of shuffleCrypto(cols2)) {
    const rows = shuffleCrypto([0, 1, 2]).sort((a, b) => rowCounts[a] - rowCounts[b]);
    const r1 = rows[0];
    const r2 = rows[1];
    mask[r1][c] = true;
    mask[r2][c] = true;
    rowCounts[r1] += 1;
    rowCounts[r2] += 1;
  }

  // 3. Columnas con 1 número completan hasta 5 cada fila
  for (const c of shuffleCrypto(cols1)) {
    const rows = shuffleCrypto([0, 1, 2])
      .filter((r) => rowCounts[r] < 5)
      .sort((a, b) => rowCounts[a] - rowCounts[b]);
    const r = rows[0];
    mask[r][c] = true;
    rowCounts[r] += 1;
  }

  return mask;
}

function populateCardGrid(mask, colNumbers) {
  const grid = [Array(9).fill(null), Array(9).fill(null), Array(9).fill(null)];
  const allNumbers = [];

  for (let c = 0; c < 9; c += 1) {
    const sorted = [...colNumbers[c]].sort((a, b) => a - b);
    let idx = 0;
    for (let r = 0; r < 3; r += 1) {
      if (mask[r][c]) {
        const val = sorted[idx++];
        grid[r][c] = val;
        allNumbers.push(val);
      }
    }
  }

  allNumbers.sort((a, b) => a - b);
  return { grid, numbers: allNumbers };
}

export function cardSignature(numbers) {
  return [...numbers].sort((a, b) => a - b).join(',');
}

/**
 * Genera una serie auténtica de 6 cartones de 90 bolillas (los 90 números exactos repartidos sin repetir).
 */
export function generateSeries(seriesId, startCardId) {
  const counts = buildSeriesCountMatrix();
  const colPools = COLUMN_RANGES.map(([min, max]) => {
    const nums = [];
    for (let n = min; n <= max; n += 1) nums.push(n);
    return shuffleCrypto(nums);
  });
  const colOffsets = Array(9).fill(0);

  const cards = [];
  for (let k = 0; k < 6; k += 1) {
    const mask = buildRowMaskForCard(counts[k]);
    const colNumbers = [];
    for (let c = 0; c < 9; c += 1) {
      const cnt = counts[k][c];
      const slice = colPools[c].slice(colOffsets[c], colOffsets[c] + cnt);
      colOffsets[c] += cnt;
      colNumbers.push(slice);
    }

    const { grid, numbers } = populateCardGrid(mask, colNumbers);
    const id = startCardId + k;
    cards.push({
      id,
      code: String(id).padStart(3, '0'),
      seriesId,
      grid,
      numbers,
      signature: cardSignature(numbers),
    });
  }

  return cards;
}

/**
 * Valida y normaliza un filtro de números ingresados por un jugador.
 */
export function parseRequestedNumbers(input) {
  const raw = Array.isArray(input)
    ? input
    : String(input || '')
        .split(/[\s,;\-./]+/)
        .filter(Boolean);

  const set = new Set();
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n >= 1 && n <= 90) {
      set.add(n);
    }
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * Genera un cartón individual válido de 90 bolillas que incluye obligatoriamente `requiredNumbers`.
 */
export function generateCardWithNumbers(cardId, seriesId, requiredNumbers, existingSignatures = new Set()) {
  const req = parseRequestedNumbers(requiredNumbers);
  if (req.length === 0) {
    throw new Error('Ingresá al menos un número entre 1 y 90');
  }
  if (req.length > 15) {
    throw new Error('Un cartón tiene como máximo 15 números');
  }

  const reqByCol = Array.from({ length: 9 }, () => []);
  for (const n of req) {
    const c = columnForNumber(n);
    reqByCol[c].push(n);
    if (reqByCol[c].length > 3) {
      const [min, max] = COLUMN_RANGES[c];
      throw new Error(`Como máximo puede haber 3 números entre ${min} y ${max} en un mismo cartón`);
    }
  }

  for (let attempt = 0; attempt < 40; attempt += 1) {
    const colCounts = reqByCol.map((list) => Math.max(1, list.length));
    let sum = colCounts.reduce((a, b) => a + b, 0);
    if (sum > 15) {
      throw new Error('La combinación pedida no entra en un cartón válido de 90 bolillas (debe quedar espacio para al menos 1 número en cada columna)');
    }

    while (sum < 15) {
      const candidates = [];
      for (let c = 0; c < 9; c += 1) {
        if (colCounts[c] < 3) candidates.push(c);
      }
      const pick = candidates[cryptoRandomInt(candidates.length)];
      colCounts[pick] += 1;
      sum += 1;
    }

    const mask = buildRowMaskForCard(colCounts);
    const colNumbers = [];
    for (let c = 0; c < 9; c += 1) {
      const [min, max] = COLUMN_RANGES[c];
      const needed = colCounts[c] - reqByCol[c].length;
      const pool = [];
      for (let n = min; n <= max; n += 1) {
        if (!reqByCol[c].includes(n)) pool.push(n);
      }
      const extras = shuffleCrypto(pool).slice(0, needed);
      colNumbers.push([...reqByCol[c], ...extras]);
    }

    const { grid, numbers } = populateCardGrid(mask, colNumbers);
    const sig = cardSignature(numbers);
    if (!existingSignatures.has(sig)) {
      return {
        id: cardId,
        code: String(cardId).padStart(3, '0'),
        seriesId,
        grid,
        numbers,
        signature: sig,
      };
    }
  }

  throw new Error('No se pudo generar un cartón único con esa combinación');
}

/**
 * Evalúa aciertos, línea y bingo de un cartón contra un Set de bolillas salidas.
 */
export function evaluateCard(card, drawnSet) {
  let hits = 0;
  let completedLines = 0;
  let minMissingForLine = 5;
  const completedRows = [];

  for (let r = 0; r < 3; r += 1) {
    let rowHits = 0;
    for (let c = 0; c < 9; c += 1) {
      const n = card.grid[r][c];
      if (n !== null && drawnSet.has(n)) {
        rowHits += 1;
        hits += 1;
      }
    }
    const missing = 5 - rowHits;
    if (missing < minMissingForLine) minMissingForLine = missing;
    if (rowHits === 5) {
      completedLines += 1;
      completedRows.push(r);
    }
  }

  return {
    hits,
    missingForBingo: 15 - hits,
    minMissingForLine,
    completedLines,
    completedRows,
    hasLine: completedLines > 0,
    hasBingo: hits === 15,
  };
}
