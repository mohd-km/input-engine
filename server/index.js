// Zero-dependency Node server for the Input Engine demo and NDJSON chat endpoint.
// Run with `npm run demo` or `node server/index.js`.

import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCommandRegistry } from '../src/core.js';
import { detectAvailableClis, resolveBackend, runBackend } from './backends.js';
import { createFastAnswerRegistry, withAutoParallel, withFastAnswer } from '../src/front-door.js';
import { normalizeInbound } from '../src/inbound.js';

// Built-in Tier-0 reads. Hosts add their own with createServer({ fastActions }).
export function defaultFastActions({ backend, availableClis }) {
  return [
    { id: 'backend-status', match: /^(\/status|which backend|what backend|are you (online|up))\??$/i, run: () => `Online. Backend: ${backend}. Local CLIs found: ${availableClis.length ? availableClis.join(', ') : 'none'}.` },
    { id: 'clock', match: /^(what('?s| is) the )?(time|date)( now| today)?\??$/i, run: () => new Date().toUTCString() },
  ];
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key && !(key in process.env)) process.env[key] = val;
  }
}

loadDotEnv(path.join(ROOT, '.env'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function readBody(req, limitBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function createServer({ env = process.env, backend = null, commands = [], fastActions = null } = {}) {
  const commandRegistry = createCommandRegistry(commands);
  const availableClis = detectAvailableClis();
  const activeBackend = backend || resolveBackend(env, availableClis);
  const apiToken = env.INPUT_ENGINE_API_TOKEN ? Buffer.from(`Bearer ${env.INPUT_ENGINE_API_TOKEN}`) : null;
  const activeControllers = new Map();
  const sseClients = new Set();
  const fastRegistry = createFastAnswerRegistry(fastActions ?? (env.INPUT_ENGINE_FAST_ANSWERS === '0' ? [] : defaultFastActions({ backend: activeBackend, availableClis })));
  const backendAdapter = (name) => ({ name: 'backend', send: (request, emit, signal) => runBackend(request, emit, signal, { env, backend: name, commandRegistry }) });
  const pipelineFor = (name) => {
    const base = env.INPUT_ENGINE_AUTO_PARALLEL === '1' ? withAutoParallel(backendAdapter(name), { maxParts: Number(env.INPUT_ENGINE_MAX_PARTS || 4) }) : backendAdapter(name);
    return fastRegistry.length ? withFastAnswer(base, fastRegistry) : base;
  };

  function broadcastLiveEvent(payload) {
    const frame = `event: live_event\ndata: ${JSON.stringify({ ts: Date.now(), ...payload })}\n\n`;
    for (const client of sseClients) {
      if (!client.writableEnded && !client.destroyed) client.write(frame);
      else sseClients.delete(client);
    }
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (apiToken && url.pathname.startsWith('/api/')) {
      const authorization = Buffer.from(req.headers.authorization || '');
      if (authorization.length !== apiToken.length || !timingSafeEqual(authorization, apiToken)) {
        res.writeHead(401, { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer' });
        res.end(JSON.stringify({ error: 'Authorization required' }));
        return;
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, backend: activeBackend, availableClis }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/live-events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      sseClients.add(res);
      res.write(`event: live_event\ndata: ${JSON.stringify({ type: 'connected', backend: activeBackend, ts: Date.now() })}\n\n`);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/stop') {
      let body = {};
      try { body = JSON.parse((await readBody(req)) || '{}'); } catch { /* ignore */ }
      let stopped = 0;
      for (const [id, entry] of activeControllers.entries()) {
        if ((!body.messageId || id === body.messageId) && (!body.scopeKey || entry.scopeKey === body.scopeKey)) {
          entry.controller.abort();
          activeControllers.delete(id);
          stopped += 1;
        }
      }
      broadcastLiveEvent({ type: 'stopped', stopped, scopeKey: body.scopeKey || null, messageId: body.messageId || null });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, stopped }));
      return;
    }

    const inboundMatch = /^\/api\/inbound\/([a-z][a-z0-9_-]{0,39})$/.exec(url.pathname);
    if (req.method === 'POST' && inboundMatch) {
      try {
        const envelope = normalizeInbound(inboundMatch[1], JSON.parse((await readBody(req)) || '{}'));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(envelope));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message || 'Invalid inbound message' }));
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/chat') {
      let body;
      try {
        body = JSON.parse((await readBody(req)) || '{}');
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message || 'Invalid JSON' }));
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });

      const controller = new AbortController();
      const runKey = body?.messageId || `req_${Date.now()}`;
      const scopeKey = body?.scopeKey || 'default';
      activeControllers.set(runKey, { controller, scopeKey });
      res.on('close', () => {
        activeControllers.delete(runKey);
        if (!res.writableEnded) controller.abort();
      });

      const emit = (event) => {
        if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(event)}\n`);
        if (event.type === 'accepted' || event.type === 'progress' || event.type === 'done' || event.type === 'error') {
          broadcastLiveEvent({ type: event.type, scopeKey, messageId: runKey, label: event.label || null });
        }
      };

      try {
        await pipelineFor(body?.backend || activeBackend).send(body, emit, controller.signal);
      } catch (err) {
        if (controller.signal.aborted) {
          emit({ type: 'stopped', message: 'Stopped.' });
        } else {
          emit({ type: 'error', message: err?.message || 'Backend error' });
        }
      } finally {
        activeControllers.delete(runKey);
        if (!res.writableEnded) res.end();
      }
      return;
    }

    if (req.method === 'GET') {
      let rel = url.pathname === '/' ? '/demo/index.html' : url.pathname;
      const safe = path.normalize(rel).replaceAll('\\', '/').replace(/^(\.\.(\/|$))+/, '');
      const full = path.join(ROOT, safe);
      if ((safe.startsWith('/demo/') || safe.startsWith('/src/') || safe.startsWith('/docs/')) && fs.existsSync(full) && fs.statSync(full).isFile()) {
        const ext = path.extname(full);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
        fs.createReadStream(full).pipe(res);
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4310);
  const server = createServer({
    commands: [{
      name: '/ping',
      description: 'Check the local HTTP server',
      run: () => 'The local server is responding.',
    }],
  });
  server.listen(port, '127.0.0.1', () => {
    const active = resolveBackend(process.env);
    console.log(`Input Engine demo running at http://127.0.0.1:${port} (backend: ${active})`);
  });
}
