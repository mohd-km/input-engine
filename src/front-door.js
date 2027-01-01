// Front-door hooks. Each one wraps or feeds a normal adapter, so they compose:
//   mountInputEngine(el, { adapter: withFastAnswer(withAutoParallel(httpAdapter), actions),
//                          getContext: () => resolveViewerContext({ viewer, webContext }) })

const text = (value) => String(value ?? '').trim();
const hash = (value) => {
  let h = 2166136261;
  for (const ch of String(value)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return h.toString(36);
};

// 1. Auto-scoped viewer context.
// Precedence: explicit scopeOverride, then an open document or PDF, then the web page,
// then the screen, then the base scope. An open document also switches to a side-chat split.
export function resolveViewerContext({ baseScope = 'default', scopeOverride, viewer, webContext, screenContext } = {}) {
  const doc = viewer?.open && viewer.current?.url ? viewer.current : null;
  const context = {};
  if (doc) context.document = { title: text(doc.title) || doc.url, url: doc.url, type: doc.type || (/\.pdf($|[?#])/i.test(doc.url) ? 'pdf' : 'doc'), ...(doc.selection ? { selection: text(doc.selection).slice(0, 4000) } : {}) };
  if (webContext?.url) context.web = { url: String(webContext.url), title: text(webContext.title), ...(webContext.selection ? { selection: text(webContext.selection).slice(0, 4000) } : {}) };
  if (screenContext && (screenContext.app || screenContext.summary)) context.screen = { app: text(screenContext.app), summary: text(screenContext.summary).slice(0, 2000) };

  let scopeKey = text(baseScope) || 'default';
  let source = 'base';
  if (text(scopeOverride)) { scopeKey = text(scopeOverride); source = 'override'; }
  else if (doc) { scopeKey = `doc:${doc.id ? text(doc.id) : hash(doc.url)}`; source = 'document'; }
  else if (context.web) { scopeKey = `web:${hash(new URL(context.web.url, 'https://local.invalid').host)}`; source = 'web'; }
  else if (context.screen?.app) { scopeKey = `screen:${context.screen.app.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`; source = 'screen'; }

  return { scopeKey: scopeKey.slice(0, 120), source, layout: doc ? 'split' : 'full', context: Object.keys(context).length ? context : null };
}

// Sets data-layout on a host element so CSS can place the viewer and the side chat.
export function applyViewerLayout(host, resolved) {
  if (!host?.setAttribute) return;
  host.setAttribute('data-layout', resolved?.layout === 'split' ? 'split' : 'full');
}

// 2. Tier-0 fast answers. Deterministic reads and commands resolve with 0 tokens
// before any model is called. Actions are registered by the host app, never by a chat message.
export function createFastAnswerRegistry(actions = []) {
  const list = [];
  for (const action of actions) {
    if (!action || typeof action.id !== 'string' || typeof action.run !== 'function') throw new TypeError('Each fast action needs an id and a run function.');
    if (!(action.match instanceof RegExp) && typeof action.match !== 'function') throw new TypeError(`Fast action ${action.id} needs a RegExp or function match.`);
    if (list.some((item) => item.id === action.id)) throw new TypeError(`Fast action ${action.id} is registered twice.`);
    list.push(action);
  }
  return Object.freeze(list);
}

export async function tryFastAnswer(request, registry) {
  const input = text(request?.text);
  if (!input || input.length > 280) return null;
  for (const action of registry) {
    const match = action.match instanceof RegExp ? action.match.exec(input) : action.match(input, request);
    if (!match) continue;
    const value = await action.run(match, request);
    if (value === null || value === undefined) continue;
    return { action: action.id, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) };
  }
  return null;
}

export function withFastAnswer(adapter, registry, { now = () => performance.now() } = {}) {
  return {
    name: `${adapter.name || 'adapter'}+fast`,
    async send(request, emit, signal) {
      const started = now();
      const hit = await tryFastAnswer(request, registry);
      if (signal?.aborted) return;
      if (!hit) return adapter.send(request, emit, signal);
      emit({ type: 'accepted' });
      emit({ type: 'command', command: hit.action, ms: Math.round(now() - started), tokens: 0 });
      emit({ type: 'done', text: hit.text, meta: { tier: 0, tokens: 0, action: hit.action } });
    },
  };
}

// 3. Auto-parallel decomposition. Only splits clearly disjoint parts: numbered or bulleted
// lists, or separate sentences joined by ";" or "also". Parts that point back at each other
// ("then", "it", "that", "the result") stay as one request so order is kept.
const DEPENDENT = /^(then|after that|afterwards|next|using (it|that|this|the result)|with (it|that|this)|it|that|this|them|those)\b/i;
export function decomposeRequest(input, { maxParts = 4, minLength = 8 } = {}) {
  const source = text(input);
  let parts = [];
  const lines = source.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const listed = lines.filter((line) => /^(\d+[.)]|[-*])\s+/.test(line));
  if (listed.length >= 2 && listed.length === lines.filter((line) => !/:$/.test(line)).length) {
    parts = listed.map((line) => line.replace(/^(\d+[.)]|[-*])\s+/, ''));
  } else if (/;\s+|\.\s+also\s+|\band also\b/i.test(source)) {
    parts = source.split(/;\s+|\.\s+(?=also\s)|\s+and also\s+/i).map((part) => part.replace(/^also\s+/i, '').trim());
  }
  parts = parts.map((part) => part.replace(/[.;]+$/, '').trim()).filter((part) => part.length >= minLength);
  if (parts.length < 2 || parts.length > maxParts || parts.slice(1).some((part) => DEPENDENT.test(part))) {
    return { parallel: false, parts: [source] };
  }
  return { parallel: true, parts };
}

export function withAutoParallel(adapter, { maxParts = 4, decompose = decomposeRequest } = {}) {
  return {
    name: `${adapter.name || 'adapter'}+parallel`,
    async send(request, emit, signal) {
      const plan = decompose(request.text, { maxParts });
      if (!plan.parallel) return adapter.send(request, emit, signal);
      emit({ type: 'accepted' });
      let finished = 0;
      const results = await Promise.all(plan.parts.map(async (part, index) => {
        let out = '';
        let failed = null;
        const sub = { ...request, text: part, messageId: `${request.messageId || 'm'}:${index + 1}`, parentMessageId: request.messageId, subtask: { index: index + 1, of: plan.parts.length } };
        try {
          await adapter.send(sub, (event) => {
            if (event?.type === 'delta') out += String(event.text || '');
            if (event?.type === 'done' && event.text && !out) out = String(event.text);
            if (event?.type === 'error') failed = event.message || 'Failed';
          }, signal);
        } catch (error) {
          failed = error?.message || 'Failed';
        }
        finished += 1;
        emit({ type: 'progress', label: `Finished ${finished} of ${plan.parts.length} parts`, percent: Math.round((finished / plan.parts.length) * 100) });
        return { part, text: failed ? `Could not finish: ${failed}` : out.trim(), ok: !failed };
      }));
      if (signal?.aborted) return;
      const combined = results.map((row, index) => `**${index + 1}. ${row.part}**\n\n${row.text}`).join('\n\n');
      emit({ type: 'done', text: combined, meta: { parallel: true, parts: results.length, failed: results.filter((row) => !row.ok).length } });
    },
  };
}
