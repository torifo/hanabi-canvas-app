'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { once } = require('node:events');
const { WebSocket } = require('ws');
const {
  MAX_CLIENTS,
  MAX_MESSAGE_BYTES,
  MAX_PEER_BUFFERED_BYTES,
  MAX_SENDS_PER_SECOND,
  broadcastSpark,
  createSparkServer,
  dropSilentPeers,
  withinBudget,
  withinRateLimit,
} = require('../server');

async function withRelay(run, serverOptions = {}) {
  const relay = createSparkServer({ port: 0, host: '127.0.0.1', ...serverOptions });
  await relay.listen();
  const { port } = relay.httpServer.address();
  try {
    await run(`ws://127.0.0.1:${port}`, relay);
  } finally {
    await relay.close();
  }
}

async function connect(url, options = {}) {
  const socket = new WebSocket(url, options);
  await once(socket, 'open');
  return socket;
}

// presence はつながるたびに全員へ届くので、中継の検証では読み飛ばす
function nextMessage(socket, timeoutMs = 200) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      resolve(null);
    }, timeoutMs);
    function onMessage(payload) {
      const text = payload.toString();
      if (JSON.parse(text).type === 'presence') return;
      clearTimeout(timer);
      socket.off('message', onMessage);
      resolve(text);
    }
    socket.on('message', onMessage);
  });
}

function nextPresence(socket) {
  return new Promise((resolve) => {
    socket.on('message', function onMessage(payload) {
      const message = JSON.parse(payload.toString());
      if (message.type !== 'presence') return;
      socket.off('message', onMessage);
      resolve(message);
    });
  });
}

test('forwards a valid spark to other clients but never echoes it', async () => {
  await withRelay(async (url) => {
    const sender = await connect(url);
    const receiver = await connect(url);
    try {
      const remote = nextMessage(receiver);
      const echoed = nextMessage(sender);
      sender.send(JSON.stringify({ type: 'spark', x: 0.25, y: 0.75 }));
      assert.deepEqual(JSON.parse(await remote), { type: 'spark', x: 0.25, y: 0.75 });
      assert.equal(await echoed, null);
    } finally {
      sender.close();
      receiver.close();
    }
  });
});

test('forwards a message firework and never adds coordinates or identity', async () => {
  await withRelay(async (url) => {
    const sender = await connect(url);
    const receiver = await connect(url);
    try {
      const remote = nextMessage(receiver);
      const echoed = nextMessage(sender);
      sender.send(JSON.stringify({ type: 'bloom', text: 'また明日' }));
      // Position is never transmitted: each client places the bloom in its own sky.
      assert.deepEqual(JSON.parse(await remote), { type: 'bloom', text: 'また明日' });
      assert.equal(await echoed, null);
    } finally {
      sender.close();
      receiver.close();
    }
  });
});

test('drops message fireworks that are empty, overlong, or the wrong shape', async () => {
  await withRelay(async (url) => {
    const sender = await connect(url);
    const receiver = await connect(url);
    try {
      const silent = nextMessage(receiver);
      sender.send(JSON.stringify({ type: 'bloom', text: '' }));
      sender.send(JSON.stringify({ type: 'bloom', text: 'あ'.repeat(31) }));
      sender.send(JSON.stringify({ type: 'bloom' }));
      sender.send(JSON.stringify({ type: 'bloom', text: 42 }));
      assert.equal(await silent, null);

      // A valid one still gets through afterwards.
      const accepted = nextMessage(receiver);
      sender.send(JSON.stringify({ type: 'bloom', text: 'あ'.repeat(30) }));
      assert.deepEqual(JSON.parse(await accepted), { type: 'bloom', text: 'あ'.repeat(30) });
    } finally {
      sender.close();
      receiver.close();
    }
  });
});

test('accepts only the configured production Origin on direct Node upgrades', async () => {
  const origin = 'https://hanabi.example.com';
  await withRelay(async (url) => {
    const accepted = await connect(url, { origin });
    try {
      await assert.rejects(
        connect(url, { origin: 'https://untrusted.example' }),
        /Unexpected server response: 403/
      );
    } finally {
      accepted.close();
    }
  }, { origin });
});

test('silently discards malformed, oversized, and out-of-range messages', async () => {
  await withRelay(async (url) => {
    const sender = await connect(url);
    const receiver = await connect(url);
    try {
      sender.send('{not-json');
      sender.send(JSON.stringify({ type: 'spark', x: -0.01, y: 0.5 }));
      sender.send(JSON.stringify({ type: 'spark', x: 0.5, y: 0.5, padding: 'x'.repeat(300) }));
      assert.equal(await nextMessage(receiver), null);
    } finally {
      sender.close();
      receiver.close();
    }
  });
});

test('tells clients only whether someone else is there, never how many', async () => {
  await withRelay(async (url) => {
    const first = new WebSocket(url);
    assert.deepEqual(await nextPresence(first), { type: 'presence', together: false });
    const joined = nextPresence(first);
    const second = new WebSocket(url);
    assert.deepEqual(await joined, { type: 'presence', together: true });
    const left = nextPresence(first);
    second.close();
    assert.deepEqual(await left, { type: 'presence', together: false });
    first.close();
  });
});

test('repeats presence to the room only when the answer changes', async () => {
  await withRelay(async (url) => {
    const first = await connect(url);
    const second = await connect(url);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const seen = [];
    first.on('message', (payload) => seen.push(JSON.parse(payload.toString())));
    try {
      const third = new WebSocket(url);
      assert.deepEqual(await nextPresence(third), { type: 'presence', together: true });
      third.close();
      await once(third, 'close');
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.deepEqual(seen, []);
    } finally {
      first.close();
      second.close();
    }
  });
});

test('refuses connections beyond the limit and accepts again once one leaves', async () => {
  await withRelay(async (url) => {
    const sockets = [];
    while (sockets.length < MAX_CLIENTS) {
      sockets.push(...(await Promise.all(Array.from({ length: 50 }, () => connect(url)))));
    }
    await assert.rejects(connect(url), /Unexpected server response: 503/);
    sockets[0].close();
    await once(sockets[0], 'close');
    await new Promise((resolve) => setTimeout(resolve, 50));
    (await connect(url)).close();
  });
});

test('drops a peer that no longer answers pings and keeps the others', async () => {
  await withRelay(async (url, relay) => {
    const silent = new WebSocket(url, { autoPong: false });
    await once(silent, 'open');
    const alive = await connect(url);
    dropSilentPeers(relay.wss.clients);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const gone = once(silent, 'close');
    dropSilentPeers(relay.wss.clients);
    await gone;
    assert.equal(alive.readyState, WebSocket.OPEN);
    alive.close();
  });
});

test('bounds the total number of sends per second, counting every recipient', () => {
  const budget = { left: MAX_SENDS_PER_SECOND, at: 0 };
  let relayed = 0;
  while (withinBudget(budget, 1000, 0)) relayed += 1;
  assert.equal(relayed, MAX_SENDS_PER_SECOND / 1000);
  assert.equal(withinBudget(budget, 1000, 500), true);
  assert.equal(withinBudget(budget, MAX_SENDS_PER_SECOND, 10_000), true);
  assert.equal(withinBudget(budget, 1, 10_000), false);
});

test('closes a client that sends a frame larger than the relay ever forwards', async () => {
  await withRelay(async (url) => {
    const sender = await connect(url);
    sender.send('x'.repeat(MAX_MESSAGE_BYTES + 1));
    const [code] = await once(sender, 'close');
    assert.equal(code, 1009);
  });
});

test('allows ten sparks per second and drops later sparks in that window', async () => {
  await withRelay(async (url) => {
    const sender = await connect(url);
    const receiver = await connect(url);
    try {
      const received = [];
      receiver.on('message', (payload) => {
        const message = JSON.parse(payload.toString());
        if (message.type !== 'presence') received.push(message);
      });
      for (let index = 0; index < 12; index += 1) {
        sender.send(JSON.stringify({ type: 'spark', x: index / 12, y: 0.5 }));
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
      assert.equal(received.length, 10);
    } finally {
      sender.close();
      receiver.close();
    }
  });
});

test('uses a sliding one-second window across a fixed-window boundary', () => {
  const rateTimestamps = new Map();
  const client = createPeer();

  for (let index = 0; index < 10; index += 1) {
    assert.equal(withinRateLimit(rateTimestamps, client, 999), true);
  }
  // A fixed 0–999 / 1000–1999 window would permit these immediately after
  // the boundary, yielding a 20-message burst in a continuous second.
  for (let index = 0; index < 10; index += 1) {
    assert.equal(withinRateLimit(rateTimestamps, client, 1000), false);
  }
  assert.equal(withinRateLimit(rateTimestamps, client, 2000), true);
});

test('terminates a backpressured peer without interrupting healthy recipients', () => {
  const sender = createPeer();
  const slowPeer = createPeer({ bufferedAmount: MAX_PEER_BUFFERED_BYTES });
  const healthyPeer = createPeer();
  const payload = JSON.stringify({ type: 'spark', x: 0.25, y: 0.75 });

  broadcastSpark(new Set([sender, slowPeer, healthyPeer]), sender, payload);

  assert.equal(slowPeer.terminated, true);
  assert.deepEqual(slowPeer.messages, []);
  assert.equal(healthyPeer.terminated, false);
  assert.deepEqual(healthyPeer.messages, [payload]);
});

test('contains a send failure to its peer and continues broadcasting', () => {
  const sender = createPeer();
  const brokenPeer = createPeer({ throwsOnSend: true });
  const healthyPeer = createPeer();
  const payload = JSON.stringify({ type: 'spark', x: 0.25, y: 0.75 });

  broadcastSpark(new Set([sender, brokenPeer, healthyPeer]), sender, payload);

  assert.equal(brokenPeer.terminated, true);
  assert.deepEqual(healthyPeer.messages, [payload]);
});

function createPeer({ bufferedAmount = 0, throwsOnSend = false } = {}) {
  return {
    bufferedAmount,
    messages: [],
    readyState: WebSocket.OPEN,
    terminated: false,
    send(payload, callback) {
      if (throwsOnSend) throw new Error('simulated send failure');
      this.messages.push(payload);
      callback?.();
    },
    terminate() {
      this.terminated = true;
    },
  };
}
