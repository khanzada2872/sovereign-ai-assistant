'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('./server');
const { findPotentialRecurrences } = require('./insights');

test('estimates recurrence only from three consistent saved-note timestamps', () => {
  const day = 86400000;
  const now = Date.UTC(2026, 0, 1);
  const note = (daysAgo) => ({ text: 'Weekly planning note', createdAt: new Date(now - daysAgo * day).toISOString() });

  const predictions = findPotentialRecurrences([note(41), note(27), note(13)], now);
  assert.equal(predictions.length, 1);
  assert.equal(predictions[0].medianGap, 14);
  assert.equal(predictions[0].nextDate, now + day);
});

test('does not forecast from too few or irregular saved-note timestamps', () => {
  const day = 86400000;
  const now = Date.UTC(2026, 0, 1);
  const note = (daysAgo) => ({ text: 'Monthly reminder', createdAt: new Date(now - daysAgo * day).toISOString() });

  assert.deepEqual(findPotentialRecurrences([note(30), note(15)], now), []);
  assert.deepEqual(findPotentialRecurrences([note(72), note(63), note(20), note(5)], now), []);
});

test('serves app shell with restrictive browser security headers', async (context) => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy'), /connect-src 'self'/);
  assert.match(await response.text(), /Sovereign Brain/);
});

test('does not expose local chat as a cross-origin tool endpoint', async (context) => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.example' },
    body: JSON.stringify({ model: 'anything', messages: [{ role: 'user', content: 'hello' }] }),
  });
  assert.equal(response.status, 403);
});

test('does not expose cloud chat as a cross-origin proxy', async (context) => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/cloud-chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.example' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }),
  });
  assert.equal(response.status, 403);
});

test('rejects cloud chat requests with a rebinding-style host', async (context) => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/cloud-chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://attacker.example', Host: 'attacker.example' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }),
  });
  assert.equal(response.status, 403);
});

test('fails closed when cloud chat has no server-side credential', async (context) => {
  const savedKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (savedKey !== undefined) process.env.OPENAI_API_KEY = savedKey;
  });

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/cloud-chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${server.address().port}` },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }),
  });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /not configured/i);
});

test('sends opted-in cloud chat only to the fixed provider endpoint', async (context) => {
  const savedKey = process.env.OPENAI_API_KEY;
  const savedModel = process.env.OPENAI_MODEL;
  const originalFetch = global.fetch;
  let upstream;
  process.env.OPENAI_API_KEY = 'test-only-not-a-real-key';
  process.env.OPENAI_MODEL = 'test-model';
  global.fetch = async (input, options) => {
    if (String(input) === 'https://api.openai.com/v1/chat/completions') {
      upstream = { url: String(input), authorization: options.headers.Authorization, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Test answer' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch(input, options);
  };
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await originalFetch(`http://127.0.0.1:${server.address().port}/api/cloud-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${server.address().port}` },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'consented prompt only' }] }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { content: 'Test answer' });
    assert.equal(upstream.url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(upstream.authorization, 'Bearer test-only-not-a-real-key');
    assert.equal(upstream.body.model, 'test-model');
    assert.deepEqual(upstream.body.messages, [{ role: 'user', content: 'consented prompt only' }]);
  } finally {
    global.fetch = originalFetch;
    if (savedKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = savedKey;
    if (savedModel === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = savedModel;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('does not serve paths outside the application asset allowlist', async (context) => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/package.json`);
  assert.equal(response.status, 404);
});
