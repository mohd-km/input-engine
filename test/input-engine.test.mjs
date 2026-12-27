import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DELIVERY_STATES,
  buildRequest,
  createCommandRegistry,
  createStore,
  dispatchRequest,
  formatBytes,
  formatRoutingLabel,
  matchCommand,
  memoryStorage,
  normalizeInteractionMode,
  normalizeRouting,
  normalizeScopeKey,
  renderRichText,
  validateAttachment,
} from '../src/core.js';
import { createDemoAdapter, createHttpAdapter, createLiveEventStream } from '../src/adapters.js';
import { createLiveVoiceAdapter } from '../src/live-voice-adapter.js';
import { buildPrompt, resolveBackend, runBackend, runDemoBackend } from '../server/backends.js';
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

const commands = [
  {
    name: '/status',
    description: 'Show the active view',
    run: async (args, ctx) => `${ctx.view}: ${args}`,
  },
  {
    name: '/count',
    description: 'Count words in the argument',
    requiresArgs: true,
    run: (args) => String(args.split(/\s+/).length),
  },
];

test('command matching uses an exact leading name and preserves the argument text', () => {
  const registry = createCommandRegistry(commands);
  const match = matchCommand('  /STATUS\t Show  Draft \n', registry);
  assert.equal(match.command.name, '/status');
  assert.equal(match.args, 'Show  Draft');
  for (const text of ['/status-more', '/status.json', 'Check /status', '//status']) {
    assert.equal(matchCommand(text, registry), null);
  }
  assert.throws(() => createCommandRegistry([...commands, { ...commands[0], name: '/STATUS' }]), /reserved/);
});

test('local commands return the current context with zero tokens and bypass the adapter', async () => {
  const registry = createCommandRegistry(commands);
  const events = [];
  const fallback = () => assert.fail('Adapter called for a registered command');
  await dispatchRequest({ text: '/status draft', context: { view: 'Reports' } },
    (event) => events.push(event), undefined, registry, fallback);

  const [command, done] = events;
  assert.deepEqual(command, { type: 'command', command: '/status', ms: command.ms, tokens: 0 });
  assert.ok(Number.isInteger(command.ms) && command.ms >= 0);
  assert.deepEqual(done, { type: 'done', text: 'Reports: draft' });

  const store = createStore();
  const user = store.addUserMessage({ text: '/status draft' });
  const reply = store.addAgentMessage(user.id);
  for (const event of events) store.applyEvent(user.id, reply.id, event);
  assert.equal(reply.command.tokens, 0);
  assert.equal(reply.streaming, false);
  assert.equal(user.status, 'delivered');
});

test('help lists the registry, and missing arguments stay on the command path', async () => {
  const registry = createCommandRegistry(commands);
  const events = [];
  const fallback = () => assert.fail('Adapter called for help or missing arguments');
  await dispatchRequest({ text: '/help' }, (event) => events.push(event), undefined, registry, fallback);
  assert.equal(events[0].command, '/help');
  assert.match(events[1].text, /\/status.*Show the active view/);
  assert.match(events[1].text, /\/count.*<args>/);
  assert.match(events[1].text, /\/help/);
  assert.equal(createCommandRegistry().size, 0);
  await assert.rejects(dispatchRequest({ text: '/count' }, () => {}, undefined, registry, fallback), /needs an argument/);
});

test('server commands bypass both CLI spawn and API fetch, while unknown commands reach the agent', async () => {
  const request = { text: '/status draft', context: { view: 'Reports' } };
  let apiCalls = 0;
  let cliCalls = 0;
  const opts = {
    commands,
    env: { OPENAI_API_KEY: 'test-key' },
    spawnImpl: () => { cliCalls++; assert.fail('CLI called for a registered command'); },
    fetchImpl: async () => {
      apiCalls++;
      return Response.json({ choices: [{ message: { content: 'Agent reply' } }] });
    },
  };
  for (const backend of ['codex', 'openai']) {
    const events = [];
    await runBackend(request, (event) => events.push(event), undefined, { ...opts, backend });
    assert.equal(events[0].tokens, 0);
    assert.equal(events[1].text, 'Reports: draft');
  }
  assert.equal(cliCalls, 0);
  assert.equal(apiCalls, 0);

  const events = [];
  await runBackend({ text: '/unknown' }, (event) => events.push(event), undefined, { ...opts, backend: 'openai' });
  assert.equal(apiCalls, 1);
  assert.ok(events.some((event) => event.text === 'Agent reply'));
  assert.ok(events.every((event) => event.type !== 'command'));
});

test('HTTP server registers commands and streams their zero-token event', async () => {
  const server = createServer({ commands, backend: 'openai', env: {} });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const endpoint = `http://127.0.0.1:${server.address().port}/api/chat`;
    const adapter = createHttpAdapter({ endpoint });
    const events = [];
    await adapter.send({ text: '/status draft', context: { view: 'Reports' } }, (event) => events.push(event));
    assert.deepEqual(events.map((event) => event.type), ['command', 'done']);
    assert.equal(events[0].tokens, 0);
    assert.equal(events[1].text, 'Reports: draft');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('deleteMessage removes a single message and restoreMessage puts it back at the exact index', () => {
  const store = createStore({ storage: memoryStorage(), storageKey: 'del-test' });
  const u1 = store.addUserMessage({ text: 'First question' });
  const a1 = store.addAgentMessage(u1.id);
  store.applyEvent(u1.id, a1.id, { type: 'delta', text: 'First reply' });
  store.applyEvent(u1.id, a1.id, { type: 'done' });
  const u2 = store.addUserMessage({ text: 'Second question' });

  const removed = store.deleteMessage(a1.id);
  assert.equal(removed.index, 1);
  assert.equal(removed.message.id, a1.id);
  assert.deepEqual(store.getThread().messages.map((m) => m.id), [u1.id, u2.id]);

  assert.equal(store.restoreMessage(removed.message, removed.index), true);
  assert.deepEqual(store.getThread().messages.map((m) => m.id), [u1.id, a1.id, u2.id]);
});

test('Option A routing formats clean trigger labels for Auto, Fast, Think, PC, and Think · PC', () => {
  assert.equal(formatRoutingLabel(), 'Auto');
  assert.equal(formatRoutingLabel({ routingMode: 'auto', routingNode: 'auto' }), 'Auto');
  assert.equal(formatRoutingLabel({ routingMode: 'fast', routingNode: 'auto' }), 'Fast');
  assert.equal(formatRoutingLabel({ routingMode: 'think', routingNode: 'auto' }), 'Think');
  assert.equal(formatRoutingLabel({ routingMode: 'auto', routingNode: 'pc' }), 'PC');
  assert.equal(formatRoutingLabel({ routingMode: 'think', routingNode: 'pc' }), 'Think · PC');
  assert.equal(formatRoutingLabel({ routingMode: 'fast', routingNode: 'pc' }), 'Fast · PC');
  assert.deepEqual(normalizeRouting({ mode: 'INVALID', node: 'UNKNOWN' }), { routingMode: 'auto', routingNode: 'auto' });
});

test('createStore isolates chats per scopeKey and persists each scope independently', () => {
  const storage = memoryStorage();
  const store = createStore({ storage, storageKey: 'scoped-test', scopeKey: 'project:alpha' });
  store.addUserMessage({ text: 'Alpha message' });
  assert.equal(store.getScope(), 'project:alpha');
  assert.equal(store.getThread().messages.length, 1);

  store.setScope('project:beta');
  assert.equal(store.getScope(), 'project:beta');
  assert.equal(store.getThread().messages.length, 0);
  const betaUser = store.addUserMessage({ text: 'Beta message', routing: { routingMode: 'think', routingNode: 'pc' } });
  const req = buildRequest(store.getThread(), betaUser, { scopeKey: store.getScope() }, { surface: 'build' });
  assert.equal(req.scopeKey, 'project:beta');
  assert.equal(req.routingLabel, 'Think · PC');

  store.setScope('project:alpha');
  assert.equal(store.getThread().messages[0].text, 'Alpha message');
  assert.deepEqual(store.listScopes().sort(), ['project:alpha', 'project:beta']);
  assert.equal(normalizeScopeKey('  '), 'default');
});

test('applyEvent handles universal stopped state cleanly without dropping partial text', () => {
  const store = createStore({ storage: memoryStorage(), storageKey: 'stop-test' });
  const u = store.addUserMessage({ text: 'Long analysis' });
  const a = store.addAgentMessage(u.id);
  store.applyEvent(u.id, a.id, { type: 'delta', text: 'Partial answer' });
  store.applyEvent(u.id, a.id, { type: 'stopped', message: 'Stopped.' });

  assert.equal(store.getMessage(u.id).status, 'delivered');
  assert.equal(store.getMessage(a.id).streaming, false);
  assert.equal(store.getMessage(a.id).stopped, true);
  assert.equal(store.getMessage(a.id).text, 'Partial answer');
});

test('createLiveEventStream subscribes to SSE live_event frames and closes cleanly', () => {
  const received = [];
  const statuses = [];
  let capturedInstance = null;
  class FakeEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      this.closed = false;
      capturedInstance = this;
    }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    emit(type, data) { this.listeners.get(type)?.({ data }); }
    close() { this.closed = true; }
  }

  const stream = createLiveEventStream({
    endpoint: '/api/live-events',
    EventSourceImpl: FakeEventSource,
    onEvent: (ev) => received.push(ev),
    onStatus: (st) => statuses.push(st),
  });
  assert.equal(stream.connect(), true);
  capturedInstance.onopen();
  capturedInstance.emit('live_event', JSON.stringify({ type: 'progress', label: 'Running check' }));
  assert.equal(stream.getStatus(), 'open');
  assert.equal(received.length, 1);
  assert.equal(received[0].label, 'Running check');

  stream.close();
  assert.equal(capturedInstance.closed, true);
  assert.equal(stream.getStatus(), 'closed');
  assert.ok(statuses.includes('open'));
});

test('HTTP server exposes /api/live-events SSE and /api/stop endpoint', async () => {
  const server = createServer({ backend: 'demo' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const stopRes = await fetch(`${baseUrl}/api/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scopeKey: 'project:alpha' }),
    });
    assert.equal(stopRes.status, 200);
    const stopJson = await stopRes.json();
    assert.equal(stopJson.ok, true);
    assert.equal(stopJson.stopped, 0);

    const sseCtrl = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/live-events`, { signal: sseCtrl.signal });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
    const reader = sseRes.body.getReader();
    const first = await reader.read();
    const text = new TextDecoder().decode(first.value);
    assert.match(text, /event: live_event/);
    assert.match(text, /"type":"connected"/);
    sseCtrl.abort();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('createLiveVoiceAdapter connects Gemini Live primary and falls back to ElevenLabs cleanly', async () => {
  const transitions = [];
  const adapter = createLiveVoiceAdapter({
    primary: 'gemini-live',
    fallback: 'elevenlabs',
    getContext: (scopeKey) => ({ scopeKey, app: 'memory-hub' }),
    onStateChange: (st) => transitions.push(`${st.status}:${st.provider || 'none'}`),
    providers: {
      'gemini-live': {
        async prefetch({ scopeKey }) { return { token: 'ephemeral-1', scopeKey }; },
        async connect() { throw new Error('Gemini Live WebSocket unavailable'); },
      },
      elevenlabs: {
        async connect({ scopeKey, context }) {
          return {
            scopeKey,
            context,
            updated: null,
            async updateContext(next) { this.updated = next; },
            async disconnect() {},
          };
        },
      },
    },
  });

  const prefetched = await adapter.prefetch('project:hub');
  assert.equal(prefetched.token, 'ephemeral-1');

  const started = await adapter.start({ scopeKey: 'project:hub' });
  assert.equal(started.provider, 'elevenlabs');
  assert.equal(started.fallbackUsed, true);
  assert.match(started.fallbackReason, /unavailable/);
  assert.equal(adapter.isLive(), true);

  const switched = await adapter.switchContext({ scopeKey: 'project:research', mode: 'think' });
  assert.equal(switched.scopeKey, 'project:research');
  assert.equal(switched.mode, 'think');

  await adapter.stop();
  assert.equal(adapter.isLive(), false);
  assert.ok(transitions.includes('live:elevenlabs'));
  assert.ok(transitions.includes('ended:none'));
});

test('a configured node receives the scoped request with the selected effort and worker token', async () => {
  const events = [];
  await runBackend({
    text: 'Review the brief', scopeKey: 'build:example', routing: { node: 'pc', mode: 'think' },
    context: { project: 'example' },
  }, event => events.push(event), undefined, {
    backend: 'demo',
    env: { INPUT_ENGINE_PC_WORKER_URL: 'https://worker.example.test/run', INPUT_ENGINE_PC_WORKER_TOKEN: 'test-token' },
    fetcher: async (url, options) => {
      assert.equal(url, 'https://worker.example.test/run');
      assert.equal(options.headers.Authorization, 'Bearer test-token');
      const job = JSON.parse(options.body);
      assert.equal(job.scopeKey, 'build:example');
      assert.equal(job.mode, 'think');
      assert.equal(job.engine, 'auto');
      assert.equal(job.hasContext, true);
      assert.match(job.prompt, /Review the brief/);
      return Response.json({ result: 'Reviewed' });
    },
  });
  assert.equal(events.find(event => event.type === 'delta').text, 'Reviewed');
  assert.equal(events.at(-1).meta.node, 'pc');
  await assert.rejects(runBackend({ text: 'Review', routing: { node: 'cloud' } },
    () => {}, undefined, { backend: 'codex', env: {} }), /CLOUD_WORKER_TOKEN/);
});

test('normalizeInteractionMode defaults to ask and buildRequest carries interactionMode', () => {
  assert.equal(normalizeInteractionMode(undefined), 'ask');
  assert.equal(normalizeInteractionMode('ASK'), 'ask');
  assert.equal(normalizeInteractionMode('modify'), 'modify');
  assert.equal(normalizeInteractionMode('unknown'), 'ask');

  const store = createStore({ storage: memoryStorage(), storageKey: 'mode-test', scopeKey: 'report:alpha' });
  const msg = store.addUserMessage({ text: 'Summarize the findings', interactionMode: 'ask' });
  const askReq = buildRequest(store.getThread(), msg, { scopeKey: 'report:alpha', interactionMode: 'ask' }, null);
  assert.equal(askReq.interactionMode, 'ask');
  assert.equal(askReq.scopeKey, 'report:alpha');

  const modMsg = store.addUserMessage({ text: 'Tighten the intro paragraph', interactionMode: 'modify' });
  const modReq = buildRequest(store.getThread(), modMsg, { scopeKey: 'report:alpha', interactionMode: 'modify' }, null);
  assert.equal(modReq.interactionMode, 'modify');
});

test('createStore preserves unsent drafts independently per scopeKey across switches', () => {
  const storage = memoryStorage();
  const store = createStore({ storage, storageKey: 'draft-test', scopeKey: 'report:one' });
  store.setDraft('Draft question for report one');
  assert.equal(store.getDraft(), 'Draft question for report one');

  store.setScope('budget:may');
  assert.equal(store.getDraft(), '');
  store.setDraft('Compare dining spend against April');

  store.setScope('report:one');
  assert.equal(store.getDraft(), 'Draft question for report one');

  store.setScope('budget:may');
  assert.equal(store.getDraft(), 'Compare dining spend against April');

  // Re-opening from storage preserves the saved draft
  const reloaded = createStore({ storage, storageKey: 'draft-test', scopeKey: 'budget:may' });
  assert.equal(reloaded.getDraft(), 'Compare dining spend against April');
});
