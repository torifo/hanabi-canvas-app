'use strict';

const http = require('node:http');
const { WebSocketServer, WebSocket } = require('ws');

const MAX_MESSAGE_BYTES = 256;
const MAX_MESSAGE_CHARS = 30;
const MAX_MESSAGES_PER_SECOND = 10;
// A peer that cannot drain roughly 256 maximum-size relay frames is considered
// unavailable. Terminating it bounds one slow client's queued memory.
const MAX_PEER_BUFFERED_BYTES = 64 * 1024;
const MAX_CLIENTS = 1000;
// One message costs one send per recipient, so the total is what keeps a crowd
// (or a handful of senders in one) from starving new connections of CPU.
const MAX_SENDS_PER_SECOND = 20_000;
const HEARTBEAT_MS = 30 * 1000;

/**
 * A deliberately stateless relay: it never assigns an identifier, retains a
 * spark, or writes client data to disk.  It only forwards the validated
 * protocol shape to other clients that are open at the instant of receipt.
 *
 * @param {{port?: number, host?: string, origin?: string | undefined}} [options]
 */
function createSparkServer(options = {}) {
  const port = options.port ?? Number(process.env.PORT ?? 8080);
  const allowedOrigin = options.origin ?? process.env.ALLOWED_ORIGIN;
  const requestListener = allowedOrigin
    ? (request, response) => {
        response.writeHead(404);
        response.end();
      }
    : undefined;
  const httpServer = http.createServer(requestListener);
  // ws の既定は1通100MiBまで受け取る。中継に使うのは256バイトまでなので、それより大きい通信は受け取る前に切る
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const rateTimestamps = new Map();
  const budget = { left: MAX_SENDS_PER_SECOND, at: Date.now() };
  let together = false;

  // Repeating an unchanged answer to everyone would turn each join or leave
  // into one send per client, so only the newcomer hears it again.
  const updatePresence = (newcomer) => {
    let open = 0;
    for (const peer of wss.clients) if (peer.readyState === WebSocket.OPEN) open += 1;
    const changed = together !== open > 1;
    together = open > 1;
    if (changed || newcomer) sendPresence(changed ? wss.clients : [newcomer], together);
  };

  // Phones vanish without closing; their slots must not stay taken.
  const heartbeat = setInterval(() => dropSilentPeers(wss.clients), HEARTBEAT_MS);
  heartbeat.unref();
  wss.on('close', () => clearInterval(heartbeat));

  httpServer.on('upgrade', (request, socket, head) => {
    // Nginx should be the public Origin boundary. This optional check protects
    // deployments that expose Node directly as well.
    if (allowedOrigin && request.headers.origin !== allowedOrigin) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (wss.clients.size >= MAX_CLIENTS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (client) => {
      wss.emit('connection', client, request);
    });
  });

  wss.on('connection', (client) => {
    updatePresence(client);
    client.on('pong', () => {
      client.silent = false;
    });
    client.on('message', (raw, isBinary) => {
      if (isBinary || Buffer.byteLength(raw) > MAX_MESSAGE_BYTES) return;
      if (!withinRateLimit(rateTimestamps, client)) return;

      const message = parseRelayMessage(raw);
      if (!message) return;
      if (!withinBudget(budget, wss.clients.size)) return;

      // Re-serializing forwards only the public protocol fields, never any
      // accidental metadata a client included in its JSON object.
      broadcastSpark(wss.clients, client, JSON.stringify(message));
    });

    client.on('close', () => {
      rateTimestamps.delete(client);
      updatePresence();
    });
    client.on('error', () => {
      // `ws` emits errors for malformed/abrupt peers; there is no user data to log.
    });
  });

  return {
    httpServer,
    wss,
    listen() {
      return new Promise((resolve, reject) => {
        const onError = (error) => {
          httpServer.off('listening', onListening);
          reject(error);
        };
        const onListening = () => {
          httpServer.off('error', onError);
          resolve();
        };
        httpServer.once('error', onError);
        httpServer.once('listening', onListening);
        httpServer.listen(port, options.host ?? '0.0.0.0');
      });
    },
    close() {
      for (const client of wss.clients) client.terminate();
      return new Promise((resolve, reject) => {
        wss.close((wssError) => {
          httpServer.close((serverError) => {
            if (wssError || serverError) reject(wssError ?? serverError);
            else resolve();
          });
        });
      });
    },
  };
}

/**
 * Forward an ephemeral spark only to peers that can accept it immediately.
 * There is deliberately no per-client retry queue: a remote spark is ambient
 * and transient, whereas an unbounded queue would let a stalled peer exhaust
 * the single VPS process. A terminated client reconnects through the browser
 * client's normal backoff path.
 *
 * @param {Iterable<WebSocket>} peers
 * @param {WebSocket} sender
 * @param {string} payload
 */
function broadcastSpark(peers, sender, payload) {
  const payloadBytes = Buffer.byteLength(payload);
  for (const peer of peers) {
    if (peer === sender || peer.readyState !== WebSocket.OPEN) continue;

    const queuedBytes = Number.isFinite(peer.bufferedAmount) ? peer.bufferedAmount : 0;
    if (queuedBytes + payloadBytes > MAX_PEER_BUFFERED_BYTES) {
      terminateQuietly(peer);
      continue;
    }

    try {
      peer.send(payload, (error) => {
        if (error) terminateQuietly(peer);
      });
    } catch {
      // A peer can close after its readyState check; never let it interrupt
      // delivery to the remaining clients.
      terminateQuietly(peer);
    }
  }
}

/**
 * Tell clients whether someone else shares the sky right now. Only a boolean
 * is sent, never the number of people, so there is nothing to count.
 *
 * @param {Iterable<WebSocket>} peers
 * @param {boolean} together
 */
function sendPresence(peers, together) {
  broadcastSpark(peers, null, JSON.stringify({ type: 'presence', together }));
}

/**
 * Terminate peers that never answered the previous ping, then ping the rest.
 *
 * @param {Iterable<WebSocket>} peers
 */
function dropSilentPeers(peers) {
  for (const peer of peers) {
    if (peer.silent) {
      terminateQuietly(peer);
      continue;
    }
    peer.silent = true;
    peer.ping();
  }
}

function terminateQuietly(peer) {
  try {
    peer.terminate();
  } catch {
    // The connection may already have finished closing.
  }
}

/**
 * Permit at most ten messages in every continuous one-second interval. Each
 * client stores no more than ten timestamps, so the limiter is bounded even
 * with thousands of active sockets.
 *
 * @param {Map<WebSocket, number[]>} rateTimestamps
 * @param {WebSocket} client
 * @param {number} [now]
 */
function withinRateLimit(rateTimestamps, client, now = Date.now()) {
  const timestamps = rateTimestamps.get(client) ?? [];
  const cutoff = now - 1000;
  while (timestamps.length > 0 && timestamps[0] < cutoff) timestamps.shift();
  if (timestamps.length >= MAX_MESSAGES_PER_SECOND) return false;
  timestamps.push(now);
  rateTimestamps.set(client, timestamps);
  return true;
}

/**
 * Spend `sends` from a budget that refills continuously over one second.
 *
 * @param {{left: number, at: number}} budget
 * @param {number} sends
 * @param {number} [now]
 */
function withinBudget(budget, sends, now = Date.now()) {
  const refill = ((now - budget.at) / 1000) * MAX_SENDS_PER_SECOND;
  budget.left = Math.min(MAX_SENDS_PER_SECOND, budget.left + refill);
  budget.at = now;
  if (budget.left < sends) return false;
  budget.left -= sends;
  return true;
}

function parseRelayMessage(raw) {
  let value;
  try {
    value = JSON.parse(raw.toString());
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;

  if (value.type === 'spark') {
    if (!isNormalizedCoordinate(value.x) || !isNormalizedCoordinate(value.y)) return null;
    return { type: 'spark', x: value.x, y: value.y };
  }

  // A message firework carries no coordinates: each receiving client places it
  // in its own free sky, so position is never transmitted.
  if (value.type === 'bloom') {
    if (typeof value.text !== 'string') return null;
    const text = value.text;
    if (text.length === 0 || countChars(text) > MAX_MESSAGE_CHARS) return null;
    return { type: 'bloom', text };
  }

  return null;
}

function countChars(text) {
  return Array.from(text).length;
}

function isNormalizedCoordinate(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

if (require.main === module) {
  const server = createSparkServer();
  server.listen().catch((error) => {
    // Startup failure contains operational rather than client data.
    console.error('WebSocket relay could not start:', error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  MAX_CLIENTS,
  MAX_MESSAGE_BYTES,
  MAX_MESSAGES_PER_SECOND,
  MAX_PEER_BUFFERED_BYTES,
  MAX_SENDS_PER_SECOND,
  broadcastSpark,
  createSparkServer,
  dropSilentPeers,
  parseRelayMessage,
  withinBudget,
  withinRateLimit,
};
