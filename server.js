'use strict';

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');

const ROOT = __dirname;
const OLLAMA_URL = 'http://127.0.0.1:11434';
const MAX_BODY_BYTES = 320 * 1024;
const MAX_SYNC_BODY_BYTES = 8 * 1024 * 1024;
const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/insights.js', ['insights.js', 'text/javascript; charset=utf-8']],
  ['/manifest.json', ['manifest.json', 'application/manifest+json']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
  ['/sw.js', ['sw.js', 'text/javascript; charset=utf-8']],
]);

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}

function readJson(request, maxBodyBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        reject(Object.assign(new Error('Request body is too large.'), { status: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Request must contain valid JSON.'), { status: 400 }));
      }
    });
    request.on('error', reject);
  });
}

async function getModels() {
  const response = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2500) });
  if (!response.ok) throw new Error('Ollama returned an error while listing models.');
  const payload = await response.json();
  return Array.isArray(payload.models) ? payload.models.filter((model) => typeof model.name === 'string') : [];
}

function getSyncConfiguration() {
  const rawUrl = process.env.SYNC_URL;
  const token = process.env.SYNC_TOKEN;
  if (!rawUrl || !token) return { error: 'Set SYNC_URL and SYNC_TOKEN on this local server.' };
  try {
    const url = new URL(rawUrl);
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (
      url.username
      || url.password
      || url.search
      || url.hash
      || !url.pathname.endsWith('/api/v1/vault')
      || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
      || token.length < 32
    ) {
      return { error: 'Sync requires a valid vault endpoint, HTTPS (or loopback HTTP), and a 32+ character token.' };
    }
    return { url: url.href, token };
  } catch {
    return { error: 'SYNC_URL is not a valid URL.' };
  }
}

async function readRemoteJson(response) {
  const declaredSize = Number(response.headers.get('content-length') || 0);
  if (declaredSize > MAX_SYNC_BODY_BYTES) throw new Error('Remote sync response is too large.');
  const chunks = [];
  let total = 0;
  if (response.body) {
    for await (const chunk of response.body) {
      total += chunk.length;
      if (total > MAX_SYNC_BODY_BYTES) throw new Error('Remote sync response is too large.');
      chunks.push(chunk);
    }
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function callSyncService(config, method, envelope, revision) {
  const headers = { Authorization: `Bearer ${config.token}` };
  const options = { method, headers, redirect: 'error', signal: AbortSignal.timeout(10000) };
  if (method === 'PUT') {
    headers['Content-Type'] = 'application/json';
    headers[revision ? 'If-Match' : 'If-None-Match'] = revision ? `"${revision}"` : '*';
    options.body = JSON.stringify({ envelope });
  }
  const response = await fetch(config.url, options);
  const payload = await readRemoteJson(response);
  return { status: response.status, payload };
}

function createServer() {
  let server;
  server = http.createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");

    const url = new URL(request.url, 'http://127.0.0.1');
    if (request.method === 'GET' && url.pathname === '/api/health') {
      try {
        const models = await getModels();
        return sendJson(response, 200, { available: true, models: models.length });
      } catch {
        return sendJson(response, 503, { available: false, models: 0, message: 'Local Ollama service is not available.' });
      }
    }
    if (request.method === 'GET' && url.pathname === '/api/models') {
      try {
        const models = await getModels();
        return sendJson(response, 200, { available: true, models: models.map(({ name, size, details }) => ({ name, size, family: details?.family || '' })) });
      } catch {
        return sendJson(response, 200, { available: false, models: [], error: 'Local Ollama is unavailable. Start Ollama and try again.' });
      }
    }
    if (url.pathname === '/api/sync/status' && request.method === 'GET') {
      const config = getSyncConfiguration();
      return sendJson(response, 200, { configured: Boolean(config.url), error: config.error || '' });
    }
    if (url.pathname === '/api/sync/pull' && request.method === 'GET') {
      const config = getSyncConfiguration();
      if (!config.url) return sendJson(response, 503, { error: config.error });
      try {
        const result = await callSyncService(config, 'GET');
        return sendJson(response, result.status, result.payload);
      } catch {
        return sendJson(response, 502, { error: 'Could not reach the configured sync service.' });
      }
    }
    if (url.pathname === '/api/sync/push') {
      const requestOrigin = request.headers.origin;
      const expectedOrigin = `http://${request.headers.host}`;
      const listenPort = server.address()?.port;
      const allowedHosts = new Set([`127.0.0.1:${listenPort}`, `localhost:${listenPort}`]);
      if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method not allowed.' });
      if (!requestOrigin || !allowedHosts.has(request.headers.host) || requestOrigin !== expectedOrigin || request.headers['content-type']?.split(';')[0] !== 'application/json') {
        return sendJson(response, 403, { error: 'Sync requests must come from this app.' });
      }
      const config = getSyncConfiguration();
      if (!config.url) return sendJson(response, 503, { error: config.error });
      let payload;
      try {
        payload = await readJson(request, MAX_SYNC_BODY_BYTES);
      } catch (error) {
        if (!response.destroyed) sendJson(response, error.status || 400, { error: error.message });
        return;
      }
      const envelope = payload?.envelope;
      if (
        envelope?.version !== 1
        || envelope?.kdf !== 'PBKDF2-SHA-256'
        || typeof envelope?.salt !== 'string'
        || typeof envelope?.iv !== 'string'
        || typeof envelope?.ciphertext !== 'string'
        || (payload.revision !== null && payload.revision !== undefined && typeof payload.revision !== 'string')
      ) {
        return sendJson(response, 400, { error: 'Invalid encrypted vault envelope.' });
      }
      try {
        const result = await callSyncService(config, 'PUT', envelope, payload.revision);
        return sendJson(response, result.status, result.payload);
      } catch {
        return sendJson(response, 502, { error: 'Could not reach the configured sync service.' });
      }
    }
    if (url.pathname === '/api/chat' || url.pathname === '/api/cloud-chat') {
      const cloudRequest = url.pathname === '/api/cloud-chat';
      const requestOrigin = request.headers.origin;
      const expectedOrigin = `http://${request.headers.host}`;
      const listenPort = server.address()?.port;
      const allowedHosts = new Set([`127.0.0.1:${listenPort}`, `localhost:${listenPort}`]);
      if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method not allowed.' });
      if (!requestOrigin || !allowedHosts.has(request.headers.host) || requestOrigin !== expectedOrigin || request.headers['content-type']?.split(';')[0] !== 'application/json') {
        return sendJson(response, 403, { error: 'Local chat requests must come from this app.' });
      }
      let payload;
      try {
        payload = await readJson(request);
      } catch (error) {
        if (!response.destroyed) sendJson(response, error.status || 400, { error: error.message });
        return;
      }
      if (
        (!cloudRequest && typeof payload?.model !== 'string')
        || !Array.isArray(payload.messages)
        || payload.messages.length < 1
        || payload.messages.length > 8
        || payload.messages.some((message) => !['system', 'user', 'assistant'].includes(message?.role) || typeof message.content !== 'string' || message.content.length > 12000)
      ) {
        return sendJson(response, 400, { error: 'Invalid model or message format.' });
      }
      try {
        if (cloudRequest) {
          if (!process.env.OPENAI_API_KEY) return sendJson(response, 503, { error: 'Cloud AI is not configured. Set OPENAI_API_KEY on this local server.' });
          const cloudResponse = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
            body: JSON.stringify({
              model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
              messages: payload.messages,
              max_tokens: 900,
              temperature: 0.4,
            }),
            signal: AbortSignal.timeout(90000),
          });
          if (!cloudResponse.ok) return sendJson(response, 502, { error: `Cloud AI request failed (${cloudResponse.status}).` });
          const result = await cloudResponse.json();
          const content = result.choices?.[0]?.message?.content;
          if (typeof content !== 'string') return sendJson(response, 502, { error: 'Cloud AI returned an invalid response.' });
          return sendJson(response, 200, { content: content.trim() });
        }
        const models = await getModels();
        if (!models.some((model) => model.name === payload.model)) return sendJson(response, 400, { error: 'Choose a model installed in your local Ollama instance.' });
        const ollamaResponse = await fetch(`${OLLAMA_URL}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: payload.model,
            messages: payload.messages,
            stream: false,
            options: { num_predict: 900, temperature: 0.4 },
          }),
          signal: AbortSignal.timeout(120000),
        });
        if (!ollamaResponse.ok) return sendJson(response, 502, { error: 'Local model request failed.' });
        const result = await ollamaResponse.json();
        if (typeof result.message?.content !== 'string') return sendJson(response, 502, { error: 'Local model returned an invalid response.' });
        return sendJson(response, 200, { content: result.message.content });
      } catch (error) {
        const message = cloudRequest
          ? error.name === 'TimeoutError' ? 'Cloud model took too long to respond.' : 'Could not reach the cloud model service.'
          : error.name === 'TimeoutError' ? 'Local model took too long to respond.' : 'Local Ollama is unavailable.';
        return sendJson(response, 503, { error: message });
      }
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') return sendJson(response, 405, { error: 'Method not allowed.' });
    const asset = STATIC_FILES.get(url.pathname);
    if (!asset) return sendJson(response, 404, { error: 'Not found.' });
    try {
      const content = await fs.readFile(path.join(ROOT, asset[0]));
      response.writeHead(200, {
        'Content-Type': asset[1],
        'Cache-Control': asset[0] === 'sw.js' ? 'no-cache' : 'no-store',
      });
      response.end(request.method === 'HEAD' ? undefined : content);
    } catch {
      sendJson(response, 500, { error: 'Could not load application asset.' });
    }
  });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8080);
  const server = createServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Sovereign is listening on http://127.0.0.1:${server.address().port}`);
  });
}

module.exports = { createServer };
