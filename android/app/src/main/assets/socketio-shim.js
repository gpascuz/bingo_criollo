/**
 * Shim liviano de Socket.IO sobre WebSocket nativo (/ws) servido por la APK Android de Bingo Criollo.
 * Mantiene 100% compatibilidad con public/js/player.js y public/js/bolillero.js (incluidos Smart TVs).
 */
(function (global) {
  'use strict';

  function createEmitter() {
    var map = {};
    return {
      on: function (event, fn) {
        if (!map[event]) map[event] = [];
        map[event].push(fn);
        return this;
      },
      off: function (event, fn) {
        if (!map[event]) return this;
        if (!fn) {
          map[event] = [];
          return this;
        }
        map[event] = map[event].filter(function (f) {
          return f !== fn;
        });
        return this;
      },
      trigger: function (event, arg) {
        var list = map[event];
        if (!list) return;
        for (var i = 0; i < list.length; i += 1) {
          try {
            list[i](arg);
          } catch (err) {
            if (global.console && console.error) console.error(err);
          }
        }
      },
    };
  }

  global.io = function (opts) {
    var options = opts || {};
    var shouldReconnect = options.reconnection !== false;
    var delay = options.reconnectionDelay || 900;
    var maxDelay = options.reconnectionDelayMax || 3000;

    var emitter = createEmitter();
    var managerEmitter = createEmitter();
    var ws = null;
    var ackSeq = 0;
    var pendingAcks = {};
    var reconnectTimer = null;
    var attempts = 0;
    var manualClose = false;

    var socket = {
      connected: false,
      io: {
        on: function (ev, fn) {
          managerEmitter.on(ev, fn);
          return this;
        },
      },
      on: function (ev, fn) {
        emitter.on(ev, fn);
        return socket;
      },
      off: function (ev, fn) {
        emitter.off(ev, fn);
        return socket;
      },
      emit: function (event, payload, cb) {
        var data = payload;
        var callback = cb;
        if (typeof data === 'function') {
          callback = data;
          data = {};
        }

        if (!ws || ws.readyState !== 1) {
          if (typeof callback === 'function') {
            callback({ ok: false, error: 'Sin conexión con el servidor' });
          }
          return socket;
        }

        var packet = {
          event: event,
          data: data || {},
        };

        if (typeof callback === 'function') {
          ackSeq += 1;
          var id = ackSeq;
          packet.ackId = id;
          pendingAcks[id] = callback;
        }

        try {
          ws.send(JSON.stringify(packet));
        } catch (err) {
          if (packet.ackId && pendingAcks[packet.ackId]) {
            var fn = pendingAcks[packet.ackId];
            delete pendingAcks[packet.ackId];
            fn({ ok: false, error: 'Error enviando mensaje' });
          }
        }
        return socket;
      },
      connect: function () {
        if (ws && (ws.readyState === 0 || ws.readyState === 1)) {
          return socket;
        }
        manualClose = false;
        openSocket();
        return socket;
      },
      disconnect: function () {
        manualClose = true;
        clearTimeout(reconnectTimer);
        if (ws) {
          try {
            ws.close();
          } catch (e) {
            // Ignorar
          }
        }
        return socket;
      },
    };

    function flushPendingAcksWithError() {
      var keys = Object.keys(pendingAcks);
      for (var i = 0; i < keys.length; i += 1) {
        var k = keys[i];
        var fn = pendingAcks[k];
        delete pendingAcks[k];
        try {
          fn({ ok: false, error: 'Conexión interrumpida' });
        } catch (e) {
          // Ignorar
        }
      }
    }

    function scheduleReconnect() {
      if (!shouldReconnect || manualClose) return;
      clearTimeout(reconnectTimer);
      attempts += 1;
      var wait = Math.min(maxDelay, delay * attempts);
      reconnectTimer = setTimeout(function () {
        managerEmitter.trigger('reconnect_attempt', attempts);
        openSocket();
      }, wait);
    }

    function openSocket() {
      var proto = global.location.protocol === 'https:' ? 'wss://' : 'ws://';
      var url = proto + global.location.host + '/ws';

      try {
        ws = new global.WebSocket(url);
      } catch (err) {
        emitter.trigger('connect_error', err);
        scheduleReconnect();
        return;
      }

      ws.onopen = function () {
        attempts = 0;
        socket.connected = true;
        emitter.trigger('connect');
      };

      ws.onmessage = function (ev) {
        var msg;
        try {
          msg = JSON.parse(ev.data);
        } catch (e) {
          return;
        }

        if (msg && msg.ackId !== undefined && msg.ackId !== null) {
          var cb = pendingAcks[msg.ackId];
          if (cb) {
            delete pendingAcks[msg.ackId];
            cb(msg.data);
          }
          return;
        }

        if (msg && msg.event) {
          emitter.trigger(msg.event, msg.data);
        }
      };

      ws.onerror = function (err) {
        emitter.trigger('connect_error', err);
      };

      ws.onclose = function () {
        var wasConnected = socket.connected;
        socket.connected = false;
        ws = null;
        flushPendingAcksWithError();
        if (wasConnected) {
          emitter.trigger('disconnect');
        }
        scheduleReconnect();
      };
    }

    setTimeout(openSocket, 0);
    return socket;
  };
})(window);
