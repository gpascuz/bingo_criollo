import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import QRCode from 'qrcode';

import { BingoStore } from './src/bingoStore.js';
import { detectLocalIPv4 } from './src/network.js';
import { ensureTlsCredentials } from './src/tls.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

function safeAck(cb, payload) {
  if (typeof cb === 'function') {
    cb(payload);
  }
}

export function createBingoServer({
  port = Number(process.env.PORT) || 3000,
  httpsPort = Number(process.env.HTTPS_PORT) || 3443,
  tlsCredentials = null,
  initialSeries = 100,
} = {}) {
  const store = new BingoStore({ initialSeries });
  const localIp = detectLocalIPv4();

  const app = express();
  const httpServer = http.createServer(app);
  const httpsServer = tlsCredentials ? https.createServer(tlsCredentials, app) : null;
  const io = new SocketIOServer(httpServer, {
    cors: { origin: false },
    pingInterval: 10000,
    pingTimeout: 20000,
  });

  if (httpsServer) {
    io.attach(httpsServer);
  }

  app.use(express.json());
  app.use(
    express.static(PUBLIC_DIR, {
      setHeaders(res, filePath) {
        if (/\.(html|js|css)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      },
    })
  );

  app.get(['/bolillero', '/host', '/mesa'], (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'bolillero.html'));
  });

  function getActiveHttpPort() {
    const address = httpServer.address();
    return typeof address === 'object' && address ? address.port : port;
  }

  function getActiveHttpsPort() {
    if (!httpsServer) return null;
    const address = httpsServer.address();
    return typeof address === 'object' && address ? address.port : httpsPort;
  }

  function resolveBaseUrl(req) {
    const activePort = getActiveHttpPort();
    const hostname = req?.hostname || '';
    const isLocalhost = !hostname || hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
    if (isLocalhost) {
      return `http://${localIp}:${activePort}`;
    }
    return `http://${hostname}:${activePort}`;
  }

  app.get('/api/info', (req, res) => {
    const baseUrl = resolveBaseUrl(req);
    const activeHttps = getActiveHttpsPort();
    res.json({
      appName: 'Bingo Criollo',
      ip: localIp,
      port: getActiveHttpPort(),
      httpsPort: activeHttps,
      lanUrl: baseUrl,
      bolilleroUrl: `${baseUrl}/bolillero`,
      httpsBolilleroUrl: activeHttps ? `https://${localIp}:${activeHttps}/bolillero` : null,
      playersCount: store.playersByToken.size,
      status: store.status,
    });
  });

  app.get('/api/qr', async (req, res) => {
    try {
      const baseUrl = resolveBaseUrl(req);
      const target = req.query.target === 'bolillero' ? '/bolillero' : '/';
      const url = `${baseUrl}${target}`;

      const dataUrl = await QRCode.toDataURL(url, {
        width: 340,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: {
          dark: '#081d36',
          light: '#ffffff',
        },
      });

      res.json({ url, dataUrl });
    } catch (err) {
      res.status(500).json({ error: err.message || 'No se pudo generar el QR' });
    }
  });

  // Temporizador de sorteo automático del lado servidor
  let autoDrawTimer = null;

  function clearAutoTimer() {
    if (autoDrawTimer) {
      clearTimeout(autoDrawTimer);
      autoDrawTimer = null;
    }
  }

  function emitPublicState() {
    io.emit('state:public', store.getPublicState());
  }

  function emitPlayerSelf(socketId, token) {
    if (!socketId || !token) return;
    const payload = store.getPlayerPayload(token);
    if (payload) {
      io.to(socketId).emit('player:self', payload);
    }
  }

  function emitAllPlayersSelf() {
    for (const { socketId, token } of store.getConnectedPlayerSockets()) {
      emitPlayerSelf(socketId, token);
    }
  }

  function performDrawAndBroadcast() {
    const result = store.drawNextBall();
    const state = store.getPublicState();
    io.emit('ball:drawn', {
      ...result,
      state,
    });
    io.emit('state:public', state);
    if (!store.autoDrawEnabled) {
      clearAutoTimer();
    }
    return { result, state };
  }

  function scheduleNextAutoTick(delayMs) {
    clearAutoTimer();
    if (!store.autoDrawEnabled) return;
    autoDrawTimer = setTimeout(() => {
      autoDrawTimer = null;
      if (!store.autoDrawEnabled) return;
      try {
        performDrawAndBroadcast();
        if (store.autoDrawEnabled) {
          scheduleNextAutoTick(store.autoDrawIntervalMs);
        }
      } catch {
        store.setAutoDraw(false);
        clearAutoTimer();
        emitPublicState();
      }
    }, delayMs);
  }

  io.on('connection', (socket) => {
    socket.data = { playerToken: null, role: 'guest' };

    socket.on('host:watch', (_payload = {}, cb) => {
      socket.data.role = 'host';
      const state = store.getPublicState();
      socket.emit('state:public', state);
      safeAck(cb, { ok: true, state });
    });

    socket.on('player:join', (payload = {}, cb) => {
      try {
        const player = store.joinPlayer({
          name: payload.name,
          playerToken: payload.playerToken,
          socketId: socket.id,
        });
        socket.data.playerToken = player.token;
        socket.data.role = 'player';
        const playerData = store.getPlayerPayload(player.token);
        const state = store.getPublicState();
        emitPublicState();
        socket.emit('player:self', playerData);
        safeAck(cb, { ok: true, player: playerData, state });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('player:rejoin', (payload = {}, cb) => {
      try {
        const player = store.rejoinPlayer({
          playerToken: payload.playerToken,
          socketId: socket.id,
        });
        socket.data.playerToken = player.token;
        socket.data.role = 'player';
        const playerData = store.getPlayerPayload(player.token);
        const state = store.getPublicState();
        emitPublicState();
        socket.emit('player:self', playerData);
        safeAck(cb, { ok: true, player: playerData, state });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('player:rename', (payload = {}, cb) => {
      try {
        const token = payload.playerToken || socket.data.playerToken;
        const player = store.renamePlayer({ playerToken: token, name: payload.name });
        const playerData = store.getPlayerPayload(player.token);
        emitPublicState();
        emitPlayerSelf(socket.id, player.token);
        safeAck(cb, { ok: true, player: playerData });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('player:leave', (payload = {}, cb) => {
      try {
        const token = payload.playerToken || socket.data.playerToken;
        store.leavePlayer(token);
        socket.data.playerToken = null;
        emitPublicState();
        safeAck(cb, { ok: true });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('cards:browse', (payload = {}, cb) => {
      try {
        const res = store.browseUnassignedCards({
          searchCode: payload.searchCode,
          numbers: payload.numbers,
          page: payload.page,
          pageSize: payload.pageSize,
        });
        safeAck(cb, { ok: true, ...res });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('cards:claim', (payload = {}, cb) => {
      try {
        const token = payload.playerToken || socket.data.playerToken;
        const { player, card } = store.claimCard({ playerToken: token, cardId: payload.cardId });
        const playerData = store.getPlayerPayload(player.token);
        emitPublicState();
        emitPlayerSelf(socket.id, player.token);
        safeAck(cb, { ok: true, player: playerData, card });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('cards:claimRandom', (payload = {}, cb) => {
      try {
        const token = payload.playerToken || socket.data.playerToken;
        const { player, cards } = store.claimRandomCards({
          playerToken: token,
          count: payload.count ?? 1,
        });
        const playerData = store.getPlayerPayload(player.token);
        emitPublicState();
        emitPlayerSelf(socket.id, player.token);
        safeAck(cb, { ok: true, player: playerData, addedCount: cards.length });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('cards:claimSeries', (payload = {}, cb) => {
      try {
        const token = payload.playerToken || socket.data.playerToken;
        const { player } = store.claimFullSeries({
          playerToken: token,
          replaceExisting: payload.replaceExisting !== false,
        });
        const playerData = store.getPlayerPayload(player.token);
        emitPublicState();
        emitPlayerSelf(socket.id, player.token);
        safeAck(cb, { ok: true, player: playerData });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('cards:claimCustom', (payload = {}, cb) => {
      try {
        const token = payload.playerToken || socket.data.playerToken;
        const { player, card, generated } = store.claimCustomWithNumbers({
          playerToken: token,
          numbers: payload.numbers,
        });
        const playerData = store.getPlayerPayload(player.token);
        emitPublicState();
        emitPlayerSelf(socket.id, player.token);
        safeAck(cb, { ok: true, player: playerData, card, generated });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('cards:release', (payload = {}, cb) => {
      try {
        const token = payload.playerToken || socket.data.playerToken;
        const player = store.releaseCard({ playerToken: token, cardId: payload.cardId });
        const playerData = store.getPlayerPayload(player.token);
        emitPublicState();
        emitPlayerSelf(socket.id, player.token);
        safeAck(cb, { ok: true, player: playerData });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('cards:releaseAll', (payload = {}, cb) => {
      try {
        const token = payload.playerToken || socket.data.playerToken;
        const player = store.releaseAllCards({ playerToken: token });
        const playerData = store.getPlayerPayload(player.token);
        emitPublicState();
        emitPlayerSelf(socket.id, player.token);
        safeAck(cb, { ok: true, player: playerData });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('cards:inspect', (payload = {}, cb) => {
      try {
        const card = store.inspectCard(payload.cardId);
        safeAck(cb, { ok: true, card });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('draw:next', (_payload = {}, cb) => {
      try {
        const { result, state } = performDrawAndBroadcast();
        if (store.autoDrawEnabled) {
          scheduleNextAutoTick(store.autoDrawIntervalMs);
        }
        safeAck(cb, { ok: true, ...result, state });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('draw:autoStart', (payload = {}, cb) => {
      try {
        store.setAutoDraw(true, payload.intervalMs);
        emitPublicState();
        // Si todavía no salió ninguna bolilla, sacar la primera tras 1.2s; si ya venía, tras intervalo
        const firstDelay = store.drawnNumbers.length === 0 ? 1200 : store.autoDrawIntervalMs;
        scheduleNextAutoTick(firstDelay);
        safeAck(cb, { ok: true, state: store.getPublicState() });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('draw:autoStop', (_payload = {}, cb) => {
      store.setAutoDraw(false);
      clearAutoTimer();
      const state = store.getPublicState();
      emitPublicState();
      safeAck(cb, { ok: true, state });
    });

    socket.on('draw:setInterval', (payload = {}, cb) => {
      try {
        store.setAutoDraw(store.autoDrawEnabled, payload.intervalMs);
        if (store.autoDrawEnabled) {
          scheduleNextAutoTick(store.autoDrawIntervalMs);
        }
        const state = store.getPublicState();
        emitPublicState();
        safeAck(cb, { ok: true, state });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('game:settings', (payload = {}, cb) => {
      try {
        const settings = store.updateSettings(payload.patch || payload);
        emitPublicState();
        emitAllPlayersSelf();
        safeAck(cb, { ok: true, settings });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('game:reset', (payload = {}, cb) => {
      try {
        clearAutoTimer();
        store.resetGame({ keepCards: payload.keepCards !== false });
        const state = store.getPublicState();
        io.emit('game:reset', { keepCards: payload.keepCards !== false, state });
        emitPublicState();
        emitAllPlayersSelf();
        safeAck(cb, { ok: true, state });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('host:kickPlayer', (payload = {}, cb) => {
      try {
        store.kickPlayerById(payload.playerId);
        emitPublicState();
        safeAck(cb, { ok: true });
      } catch (err) {
        safeAck(cb, { ok: false, error: err.message });
      }
    });

    socket.on('disconnect', () => {
      const player = store.disconnectSocket(socket.id);
      if (player) {
        emitPublicState();
      }
    });
  });

  async function start() {
    await new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(port, '0.0.0.0', () => {
        httpServer.off('error', reject);
        resolve();
      });
    });

    if (httpsServer) {
      await new Promise((resolve, reject) => {
        httpsServer.once('error', reject);
        httpsServer.listen(httpsPort, '0.0.0.0', () => {
          httpsServer.off('error', reject);
          resolve();
        });
      });
    }

    const activePort = getActiveHttpPort();
    const activeHttpsPort = getActiveHttpsPort();
    return {
      ip: localIp,
      port: activePort,
      httpsPort: activeHttpsPort,
      lanUrl: `http://${localIp}:${activePort}`,
      bolilleroUrl: `http://${localIp}:${activePort}/bolillero`,
      httpsBolilleroUrl: activeHttpsPort ? `https://${localIp}:${activeHttpsPort}/bolillero` : null,
    };
  }

  async function close() {
    clearAutoTimer();
    io.close();
    await new Promise((resolve) => httpServer.close(resolve));
    if (httpsServer) {
      await new Promise((resolve) => httpsServer.close(resolve));
    }
  }

  return { app, io, store, httpServer, httpsServer, start, close };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  const port = Number(process.env.PORT) || 3000;
  const httpsPort = Number(process.env.HTTPS_PORT) || 3443;
  const localIp = detectLocalIPv4();

  let tlsCredentials = null;
  try {
    tlsCredentials = await ensureTlsCredentials(path.join(__dirname, 'certs'), localIp);
  } catch (err) {
    console.warn('No se pudo habilitar HTTPS local para Smart TV:', err.message);
  }

  const server = createBingoServer({ port, httpsPort, tlsCredentials });
  const info = await server.start();

  console.log('\n============================================================');
  console.log('   BINGO CRIOLLO — Bingo Familiar Argentino (90 Bolillas)');
  console.log('   100% OFFLINE en red local (Wi-Fi / Hotspot)');
  console.log('============================================================');
  console.log(`  Jugadores (celulares): ${info.lanUrl}`);
  console.log(`  Bolillero / Anfitrión: ${info.bolilleroUrl}`);
  if (info.httpsBolilleroUrl) {
    console.log(`  Smart TV (HTTPS):      ${info.httpsBolilleroUrl}`);
  }
  console.log('============================================================\n');

  try {
    const asciiQr = await QRCode.toString(info.lanUrl, { type: 'terminal', small: true });
    console.log('Escaneá este QR con los celulares de la familia:\n');
    console.log(asciiQr);
  } catch {
    // Opcional
  }
}
