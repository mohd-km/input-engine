import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DELIVERY_STATES,
  buildRequest,
  createStore,
  formatBytes,
  memoryStorage,
  renderRichText,
  validateAttachment,
} from '../src/core.js';
import { createDemoAdapter, createHttpAdapter } from '../src/adapters.js';
import { buildPrompt, resolveBackend, runDemoBackend } from '../server/backends.js';
import { createServer } from '../server/index.js';

test('store transitions through sent, processing, and delivered ticks', () => {
  const store = createStore({ storage: memoryStorage(), storageKey: 't1' });
  const u = store.addUserMessage({ text: 'Check quarterly numbers', mode: 'Ask', model: 'auto', effort: 'Balanced' });
  assert.equal(u.status, 'sent');
  assert.ok(DELIVERY_STATES[u.status]);

  const a = store.addAgentMessage(u.id);
  store.applyEvent(u.id, a.id, { type: 'accepted' });
  assert.equal(store.getMessage(u.id).status, 'processing');

  store.applyEvent(u.id, a.id, { type: 'progress', label: 'Reading tables', percent: 50 });
  assert.equal(store.getMessage(a.id).progress.percent, 50);

  store.applyEvent(u.id, a.id, { type: 'delta', text: 'Revenue grew 14%.' });
  store.applyEvent(u.id, a.id, { type: 'done', meta: { backend: 'demo' } });

  assert.equal(store.getMessage(u.id).status, 'delivered');
  assert.equal(store.getMessage(a.id).streaming, false);
  assert.equal(store.getMessage(a.id).text, 'Revenue grew 14%.');
});

test('store handles error state and one-tap retry cleanly', () => {
  const store = createStore({ storage: memoryStorage(), storageKey: 't2' });
  const u = store.addUserMessage({ text: 'Run build check' });
  const a = store.addAgentMessage(u.id);

  store.applyEvent(u.id, a.id, { type: 'error', message: 'Upstream timeout' });
  assert.equal(store.getMessage(u.id).status, 'failed');
  assert.equal(store.getMessage(u.id).error, 'Upstream timeout');
  assert.equal(store.getMessage(a.id), null);

  const retried = store.prepareRetry(u.id);
  assert.equal(retried.status, 'sent');
  assert.equal(retried.error, undefined);
});

test('editUserMessage updates text, marks edited, and drops downstream turns', () => {
  const store = createStore({ storage: memoryStorage(), storageKey: 't3' });
  const u1 = store.addUserMessage({ text: 'Original prompt' });
  const a1 = store.addAgentMessage(u1.id);
  store.applyEvent(u1.id, a1.id, { type: 'delta', text: 'First answer' });
  store.applyEvent(u1.id, a1.id, { type: 'done' });
  store.addUserMessage({ text: 'Second turn' });
  assert.equal(store.getThread().messages.length, 3);

  const edited = store.editUserMessage(u1.id, 'Revised prompt');
  assert.equal(edited.text, 'Revised prompt');
  assert.equal(edited.edited, true);
  assert.equal(edited.status, 'sent');
  assert.equal(store.getThread().messages.length, 1);
});

test('clear archives thread to history and openThread restores it', () => {
  const store = createStore({ storage: memoryStorage(), storageKey: 't4' });
  store.addUserMessage({ text: 'Thread one message' });
  const firstId = store.getThread().id;

  store.clear();
  assert.equal(store.getThread().messages.length, 0);
  assert.equal(store.getState().archive.length, 1);
  assert.equal(store.getState().archive[0].id, firstId);

  store.addUserMessage({ text: 'Thread two message' });
  const reopened = store.openThread(firstId);
  assert.equal(reopened, true);
  assert.equal(store.getThread().id, firstId);
  assert.equal(store.getState().archive.length, 1);

  store.deleteHistory();
  assert.equal(store.getState().archive.length, 0);
});

test('validateAttachment and formatBytes enforce limits', () => {
  assert.equal(validateAttachment({ name: 'notes.md', size: 1200 }), '');
  assert.match(validateAttachment({ name: 'huge.zip', size: 20 * 1024 * 1024 }), /larger than/);
  assert.match(validateAttachment({ name: 'extra.txt', size: 10 }, undefined, 6), /up to 6/);
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2 KB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3 MB');
});

test('renderRichText escapes HTML while rendering safe Markdown', () => {
  const html = renderRichText('**Bold** and `code` and <script>alert(1)</script>');
  assert.match(html, /<strong>Bold<\/strong>/);
  assert.match(html, /<code>code<\/code>/);
  assert.doesNotMatch(html, /<script>/);
});

test('buildRequest includes quote, mode, attachments, and skips failed turns', () => {
  const store = createStore({ storage: memoryStorage(), storageKey: 't5' });
  const u1 = store.addUserMessage({ text: 'Failed ask' });
  const a1 = store.addAgentMessage(u1.id);
  store.applyEvent(u1.id, a1.id, { type: 'error', message: 'boom' });

  const u2 = store.addUserMessage({
    text: 'Follow up',
    mode: 'Modify',
    model: 'claude',
    effort: 'Deep',
    replyTo: { id: 'x', role: 'agent', text: 'Previous note' },
    attachments: [{ name: 'chart.png', type: 'image/png', size: 4200 }],
  });

  const req = buildRequest(store.getThread(), u2, {}, { surface: 'research-desk', activeReport: 'battery-thermal' });
  assert.equal(req.history.length, 0);
  assert.equal(req.mode, 'Modify');
  assert.equal(req.replyTo.text, 'Previous note');
  assert.equal(req.attachments[0].name, 'chart.png');
  assert.deepEqual(req.context, { surface: 'research-desk', activeReport: 'battery-thermal' });
});

test('createDemoAdapter emits lifecycle events and supports simulated failures', async () => {
  const events = [];
  const adapter = createDemoAdapter({ stepMs: 5, chunkMs: 0 });
  await adapter.send({ text: 'Hello' }, (ev) => events.push(ev));
  assert.ok(events.some((e) => e.type === 'accepted'));
  assert.ok(events.some((e) => e.type === 'progress'));
  assert.ok(events.some((e) => e.type === 'delta'));
  assert.ok(events.some((e) => e.type === 'done'));

  const failing = createDemoAdapter({ stepMs: 5, chunkMs: 0, shouldFail: () => true, failMessage: 'offline' });
  await assert.rejects(() => failing.send({ text: 'Hello' }, () => {}), /offline/);
});

test('resolveBackend and buildPrompt handle CLI, API, and demo selection', async () => {
  assert.equal(resolveBackend({ INPUT_ENGINE_BACKEND: 'auto' }, ['claude']), 'claude');
  assert.equal(resolveBackend({ INPUT_ENGINE_BACKEND: 'auto', OPENAI_API_KEY: 'sk-test' }, []), 'openai');
  assert.equal(resolveBackend({ INPUT_ENGINE_BACKEND: 'auto' }, []), 'demo');
  assert.equal(resolveBackend({ INPUT_ENGINE_BACKEND: 'codex' }, []), 'codex');

  const prompt = buildPrompt({
    text: 'Update the chart',
    mode: 'Modify',
    context: { surface: 'build-pipeline', activeProject: 'input-engine', buildStatus: 'green' },
    replyTo: { role: 'agent', text: 'Use green bars' },
    attachments: [{ name: 'data.csv', type: 'text/csv' }],
  });
  assert.match(prompt, /Mode: Modify/);
  assert.match(prompt, /App context:.*"surface":"build-pipeline"/);
  assert.match(prompt, /Use green bars/);
  assert.match(prompt, /data\.csv/);

  const events = [];
  await runDemoBackend({ text: 'Ping' }, (ev) => events.push(ev));
  assert.equal(events.at(-1).type, 'done');
});

test('HTTP server streams NDJSON events and works with createHttpAdapter', async () => {
  const server = createServer({ backend: 'demo' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.backend, 'demo');

    const adapter = createHttpAdapter({ endpoint: `${baseUrl}/api/chat` });
    const received = [];
    await adapter.send({ text: 'Test stream', mode: 'Ask' }, (ev) => received.push(ev));
    assert.ok(received.some((e) => e.type === 'accepted'));
    assert.ok(received.some((e) => e.type === 'delta'));
    assert.equal(received.at(-1).type, 'done');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
