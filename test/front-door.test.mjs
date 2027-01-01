import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  applyViewerLayout, createFastAnswerRegistry, decomposeRequest, resolveViewerContext, tryFastAnswer, withAutoParallel, withFastAnswer,
} from '../src/front-door.js';
import { inboundChannels, normalizeInbound, registerInboundAdapter } from '../src/inbound.js';
import { createServer } from '../server/index.js';

const collect = () => { const events = []; return { events, emit: (e) => events.push(e) }; };

test('viewer context: override beats document beats web beats screen', () => {
  const viewer = { open: true, current: { url: 'https://example.com/spec.pdf', title: 'Spec', selection: 'Section 2' } };
  const doc = resolveViewerContext({ baseScope: 'project:alpha', viewer, webContext: { url: 'https://example.com/page' } });
  assert.equal(doc.source, 'document');
  assert.equal(doc.layout, 'split');
  assert.match(doc.scopeKey, /^doc:/);
  assert.equal(doc.context.document.type, 'pdf');
  assert.equal(doc.context.document.selection, 'Section 2');
  assert.equal(resolveViewerContext({ viewer, scopeOverride: 'project:beta' }).scopeKey, 'project:beta');
  const web = resolveViewerContext({ baseScope: 'x', viewer: { open: false }, webContext: { url: 'https://news.example.org/a' } });
  assert.deepEqual([web.source, web.layout], ['web', 'full']);
  assert.equal(resolveViewerContext({ screenContext: { app: 'Text Editor', summary: 'draft' } }).scopeKey, 'screen:text-editor');
  const base = resolveViewerContext({ baseScope: 'project:alpha' });
  assert.deepEqual([base.scopeKey, base.context], ['project:alpha', null]);
  const same = resolveViewerContext({ viewer });
  assert.equal(same.scopeKey, doc.scopeKey, 'scope is stable for the same document');
  const host = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
  applyViewerLayout(host, doc);
  assert.equal(host.attrs['data-layout'], 'split');
});

test('tier-0 fast answers resolve with 0 tokens and skip the model', async () => {
  let modelCalls = 0;
  const model = { name: 'model', send: async (_r, emit) => { modelCalls += 1; emit({ type: 'done', text: 'model' }); } };
  const registry = createFastAnswerRegistry([
    { id: 'open-tasks', match: /^how many open tasks\??$/i, run: () => 'You have 3 open tasks.' },
    { id: 'skip', match: () => true, run: () => null },
  ]);
  const adapter = withFastAnswer(model, registry);
  const hit = collect();
  await adapter.send({ text: 'How many open tasks?' }, hit.emit);
  assert.equal(modelCalls, 0);
  const done = hit.events.find((e) => e.type === 'done');
  assert.deepEqual([done.text, done.meta.tokens, done.meta.tier], ['You have 3 open tasks.', 0, 0]);
  assert.equal(hit.events.find((e) => e.type === 'command').tokens, 0);
  const miss = collect();
  await adapter.send({ text: 'Write a short poem about rain' }, miss.emit);
  assert.equal(modelCalls, 1);
  assert.equal(await tryFastAnswer({ text: 'x'.repeat(400) }, registry), null);
  assert.throws(() => createFastAnswerRegistry([{ id: 'a', match: 'nope', run: () => '' }]), /RegExp/);
  assert.throws(() => createFastAnswerRegistry([{ id: 'a', match: /a/, run: () => '' }, { id: 'a', match: /b/, run: () => '' }]), /twice/);
});

test('decomposition splits only disjoint parts', () => {
  assert.deepEqual(decomposeRequest('1. Summarise the Q3 report\n2. Draft the agenda for Monday\n3. List open bugs').parts.length, 3);
  assert.equal(decomposeRequest('Check the weather in Pune; book a table for four at 8').parallel, true);
  assert.equal(decomposeRequest('Find the latest invoice and also renew the domain').parallel, true);
  assert.equal(decomposeRequest('Find the latest invoice; then email it to accounts').parallel, false);
  assert.equal(decomposeRequest('Explain how caching works').parallel, false);
  assert.equal(decomposeRequest('- a1 thing here\n- b2 thing here\n- c3 thing here\n- d4 thing here\n- e5 thing here').parallel, false, 'over maxParts stays single');
});

test('auto-parallel runs parts concurrently and merges one reply', async () => {
  let inFlight = 0;
  let peak = 0;
  const child = { name: 'child', send: async (request, emit) => {
    inFlight += 1; peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 10));
    inFlight -= 1;
    if (request.text.includes('fail')) throw new Error('boom');
    emit({ type: 'delta', text: 'ok:' + request.text });
    emit({ type: 'done' });
  } };
  const out = collect();
  await withAutoParallel(child).send({ text: '1. Summarise the notes\n2. Please fail this part', messageId: 'm1' }, out.emit);
  assert.equal(peak, 2);
  const done = out.events.at(-1);
  assert.equal(done.meta.parts, 2);
  assert.equal(done.meta.failed, 1);
  assert.match(done.text, /ok:Summarise the notes/);
  assert.match(done.text, /Could not finish: boom/);
  assert.equal(out.events.filter((e) => e.type === 'progress').length, 2);
  const single = collect();
  await withAutoParallel(child).send({ text: 'Just one thing' }, single.emit);
  assert.equal(single.events.at(-1).type, 'done');
  assert.equal(single.events[0].text, 'ok:Just one thing');
});

test('normalizeInbound gives every channel the same shape', () => {
  const discord = normalizeInbound('discord', { content: 'hello', author: { id: '42', username: 'sam' }, channel_id: 'c1', timestamp: '2027-01-01T10:00:00Z', attachments: [{ filename: 'a.txt', url: 'https://cdn.example.com/a.txt', size: 3 }] });
  assert.deepEqual(Object.keys(discord).sort(), ['attachments', 'channel', 'receivedAt', 'text', 'threadId', 'user']);
  assert.equal(discord.attachments[0].name, 'a.txt');
  const telegram = normalizeInbound('telegram', { message: { text: 'hi', from: { id: 7, first_name: 'Ana' }, chat: { id: 99 }, date: 1798797600 } });
  assert.deepEqual([telegram.user.id, telegram.user.name, telegram.threadId], ['7', 'Ana', '99']);
  assert.equal(telegram.receivedAt, new Date(1798797600 * 1000).toISOString());
  assert.equal(normalizeInbound('email', { subject: 'Plan', text: 'See notes', from: { address: 'sam@example.com' } }).text, 'Plan\n\nSee notes');
  assert.equal(normalizeInbound('sms', { Body: 'yes', From: '+10000000000' }).threadId, '+10000000000');
  assert.equal(normalizeInbound('voice', { transcript: 'call me back', callId: 'k1' }).threadId, 'k1');
  assert.equal(normalizeInbound('web', { text: 'x', scopeKey: 'project:a' }).threadId, 'project:a');
  assert.throws(() => normalizeInbound('pager', { text: 'x' }), /No inbound adapter/);
  assert.throws(() => normalizeInbound('web', { text: '   ' }), /Empty/);
  registerInboundAdapter('slack', (p) => ({ text: p.event.text, user: { id: p.event.user }, threadId: p.event.channel }));
  assert.ok(inboundChannels().includes('slack'));
  assert.equal(normalizeInbound('slack', { event: { text: 'yo', user: 'U1', channel: 'C1' } }).user.id, 'U1');
});

test('server: fast answers short-circuit /api/chat and /api/inbound normalises', async (t) => {
  const server = createServer({ env: { INPUT_ENGINE_BACKEND: 'demo' }, backend: 'demo', fastActions: [{ id: 'ping', match: /^ping$/i, run: () => 'pong' }] });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const chat = await (await fetch(base + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'ping', messageId: 'a' }) })).text();
  const events = chat.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(events.at(-1), { type: 'done', text: 'pong', meta: { tier: 0, tokens: 0, action: 'ping' } });
  const inbound = await fetch(base + '/api/inbound/discord', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: 'hi', author: { id: '1' }, channel_id: 'c' }) });
  assert.equal(inbound.status, 200);
  assert.equal((await inbound.json()).channel, 'discord');
  assert.equal((await fetch(base + '/api/inbound/pager', { method: 'POST', body: '{"text":"x"}' })).status, 400);
});
