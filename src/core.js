// Input Engine core: framework-free state for a chat-style agent composer.
// No DOM access here, so everything in this file runs (and is tested) in Node.

export const ROUTING_MODES = Object.freeze(['auto', 'fast', 'think']);
export const ROUTING_NODES = Object.freeze(['auto', 'cloud', 'pc']);
export const INTERACTION_MODES = Object.freeze(['ask', 'modify']);

export function normalizeInteractionMode(mode) {
  const clean = String(mode ?? 'ask').trim().toLowerCase();
  return INTERACTION_MODES.includes(clean) ? clean : 'ask';
}

export function normalizeRouting(routing = {}) {
  const modeRaw = String(routing?.routingMode ?? routing?.mode ?? 'auto').trim().toLowerCase();
  const nodeRaw = String(routing?.routingNode ?? routing?.node ?? 'auto').trim().toLowerCase();
  const routingMode = ROUTING_MODES.includes(modeRaw) ? modeRaw : 'auto';
  const routingNode = ROUTING_NODES.includes(nodeRaw) ? nodeRaw : 'auto';
  return { routingMode, routingNode };
}

export function formatRoutingLabel(routing = {}) {
  const { routingMode, routingNode } = normalizeRouting(routing);
  const modeLabel = routingMode === 'fast' ? 'Fast' : routingMode === 'think' ? 'Think' : '';
  const nodeLabel = routingNode === 'pc' ? 'PC' : routingNode === 'cloud' ? 'Cloud' : '';
  if (!modeLabel && !nodeLabel) return 'Auto';
  if (modeLabel && nodeLabel) return `${modeLabel} · ${nodeLabel}`;
  return modeLabel || nodeLabel;
}

export function normalizeScopeKey(scopeKey) {
  const clean = String(scopeKey ?? '').trim();
  return clean || 'default';
}

export const DELIVERY_STATES = Object.freeze({
  sent: { label: 'Sent', icon: 'M3 8.5 6.5 12 13 5' },
  processing: { label: 'Processing', icon: 'M8 4.5V8l2.5 1.5 M14 8a6 6 0 1 1-12 0 6 6 0 0 1 12 0' },
  delivered: { label: 'Delivered', icon: 'M1 8.5 4.5 12 11 5 M7.5 12 14 5' },
  failed: { label: 'Failed', icon: 'M8 3.5v5.5 M8 12.2v.1' },
});

export const DEFAULT_LIMITS = Object.freeze({
  maxAttachments: 6,
  maxAttachmentBytes: 10 * 1024 * 1024,
  maxTextLength: 20000,
});

let counter = 0;
export function makeId(prefix = 'm') {
  counter = (counter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function newThread(now) {
  return { id: makeId('t'), createdAt: now(), updatedAt: now(), messages: [] };
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

// A tiny in-memory stand-in for localStorage, used in tests and SSR.
export function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

export function validateAttachment(file, limits = DEFAULT_LIMITS, currentCount = 0) {
  if (!file || typeof file !== 'object') return 'That file could not be read.';
  if (currentCount >= limits.maxAttachments) return `You can attach up to ${limits.maxAttachments} files.`;
  if (Number(file.size) > limits.maxAttachmentBytes) {
    return `${file.name || 'File'} is larger than ${Math.round(limits.maxAttachmentBytes / 1048576)} MB.`;
  }
  return '';
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${Math.round(n / 1024)} KB`;
  return `${Math.round(n / 1048576)} MB`;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Small, safe Markdown subset: fenced code, inline code, bold, italics, links, line breaks.
export function renderRichText(text) {
  const source = String(text ?? '');
  const parts = source.split(/```/);
  return parts
    .map((chunk, index) => {
      if (index % 2 === 1) {
        const body = chunk.replace(/^[a-zA-Z0-9_-]*\n/, '');
        return `<pre class="ie-code"><code>${escapeHtml(body.replace(/\n$/, ''))}</code></pre>`;
      }
      let html = escapeHtml(chunk);
      html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
      html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
      html = html.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?]|$)/g, '$1<em>$2</em>');
      html = html.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      return html.replace(/\n/g, '<br>');
    })
    .join('');
}

export function summarize(text, max = 120) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

// Commands are registered by the host, never by a chat request.
export function createCommandRegistry(commands = []) {
  const registry = new Map();
  for (const command of commands || []) {
    if (typeof command?.name !== 'string' || !/^\/[a-z][a-z0-9_-]*$/i.test(command.name) || typeof command?.run !== 'function') {
      throw new TypeError('Each command needs a slash name and a run function.');
    }
    const name = command.name.toLowerCase();
    if (name === '/help' || registry.has(name)) throw new TypeError(`Command name already reserved: ${name}`);
    registry.set(name, { ...command, name });
  }
  if (registry.size) {
    registry.set('/help', {
      name: '/help',
      description: 'List available commands',
      run: () => [...registry.values()].map(({ name, description, requiresArgs }) =>
        `**${name}**${requiresArgs ? ' <args>' : ''}${description ? ` · ${description}` : ''}`).join('\n'),
    });
  }
  return registry;
}

export function matchCommand(text, registry) {
  const source = String(text ?? '').trimStart();
  const match = /^(\/[a-z][a-z0-9_-]*)(?=\s|$)/i.exec(source);
  const command = match && registry.get(match[1].toLowerCase());
  return command ? { command, args: source.slice(match[1].length).trim() } : null;
}

export async function dispatchRequest(request, emit, signal, registry, fallback) {
  if (signal?.aborted) return;
  const match = matchCommand(request.text, registry);
  if (!match) return fallback(request, emit, signal);

  const { command, args } = match;
  if (command.requiresArgs && !args) throw new Error(`${command.name} needs an argument.`);

  const start = performance.now();
  const text = await command.run(args, request.context ?? null);
  if (signal?.aborted) return;
  if (typeof text !== 'string') throw new TypeError(`${command.name} must return text.`);

  emit({ type: 'command', command: command.name, ms: Math.round(performance.now() - start), tokens: 0 });
  emit({ type: 'done', text });
}

// Builds the request object an adapter receives, including optional aggregated app context.
export function buildRequest(thread, userMessage, settings = {}, context = null) {
  const history = [];
  for (const m of thread.messages) {
    if (m.id === userMessage.id) break;
    if (m.status === 'failed' || m.error) continue;
    if (m.text) history.push({ role: m.role === 'user' ? 'user' : 'assistant', text: m.text });
  }
  const normalizedContext = context && typeof context === 'object' ? clone(context) : null;
  const routing = normalizeRouting(userMessage.routing || settings.routing);
  const scopeKey = normalizeScopeKey(userMessage.scopeKey ?? settings.scopeKey ?? thread.scopeKey);
  return {
    threadId: thread.id,
    scopeKey,
    messageId: userMessage.id,
    text: userMessage.text,
    attachments: (userMessage.attachments || []).map((a) => ({ ...a })),
    replyTo: userMessage.replyTo ? { ...userMessage.replyTo } : null,
    mode: userMessage.mode ?? settings.mode ?? null,
    interactionMode: normalizeInteractionMode(userMessage.interactionMode ?? settings.interactionMode),
    model: userMessage.model ?? settings.model ?? null,
    effort: userMessage.effort ?? settings.effort ?? null,
    routing,
    routingLabel: formatRoutingLabel(routing),
    context: normalizedContext,
    history,
  };
}

export function createStore({ storage = null, storageKey = 'input-engine', scopeKey = 'default', now = () => Date.now(), maxThreads = 30 } = {}) {
  let activeScope = normalizeScopeKey(scopeKey);
  const scopes = new Map();
  const listeners = new Set();

  function scopeStorageKey(scope) {
    if (!storageKey) return null;
    return scope === 'default' ? storageKey : `${storageKey}::${scope}`;
  }

  function loadScope(scope) {
    const normalized = normalizeScopeKey(scope);
    if (scopes.has(normalized)) return scopes.get(normalized);
    let loaded = { current: { ...newThread(now), scopeKey: normalized }, archive: [], draft: '' };
    const key = scopeStorageKey(normalized);
    if (storage && key) {
      try {
        const saved = JSON.parse(storage.getItem(key) || 'null');
        if (saved && saved.current && Array.isArray(saved.current.messages)) {
          for (const m of saved.current.messages) {
            if (m.role === 'user' && (m.status === 'sent' || m.status === 'processing')) m.status = 'failed';
            if (m.role === 'agent' && m.streaming) { m.streaming = false; m.error = m.error || 'Interrupted'; }
          }
          loaded = {
            current: { ...saved.current, scopeKey: normalized },
            archive: Array.isArray(saved.archive) ? saved.archive : [],
            draft: typeof saved.draft === 'string' ? saved.draft : '',
          };
        }
      } catch { /* corrupted storage: start clean */ }
    }
    scopes.set(normalized, loaded);
    return loaded;
  }

  let state = loadScope(activeScope);

  function persist() {
    const key = scopeStorageKey(activeScope);
    if (!storage || !key) return;
    try {
      const strip = (t) => ({ ...t, scopeKey: activeScope, messages: t.messages.map((m) => ({ ...m, attachments: (m.attachments || []).map(({ dataUrl, ...rest }) => (String(dataUrl || '').length < 200000 ? { dataUrl, ...rest } : rest)) })) });
      storage.setItem(key, JSON.stringify({ current: strip(state.current), archive: state.archive.map(strip), draft: state.draft || '' }));
    } catch { /* quota: keep running in memory */ }
  }

  function emit(meta = null) {
    state.current.updatedAt = now();
    persist();
    for (const fn of listeners) fn(state, meta);
  }

  const find = (id) => state.current.messages.find((m) => m.id === id) || null;
  const indexOf = (id) => state.current.messages.findIndex((m) => m.id === id);

  return {
    getState: () => state,
    getThread: () => state.current,
    getScope: () => activeScope,
    listScopes: () => [...scopes.keys()],
    getDraft: (scope = activeScope) => loadScope(scope).draft || '',
    setDraft(text, scope = activeScope) {
      const target = loadScope(scope);
      const next = String(text ?? '');
      if (target.draft === next) return next;
      target.draft = next;
      if (normalizeScopeKey(scope) === activeScope) persist();
      return next;
    },
    setScope(nextScopeKey) {
      const normalized = normalizeScopeKey(nextScopeKey);
      if (normalized === activeScope) return state;
      persist();
      activeScope = normalized;
      state = loadScope(activeScope);
      for (const fn of listeners) fn(state, { type: 'scope', scopeKey: activeScope });
      return state;
    },
    getMessage: find,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    addUserMessage({ text = '', attachments = [], replyTo = null, mode = null, interactionMode = null, model = null, effort = null, routing = null } = {}) {
      const message = {
        id: makeId('u'), role: 'user', text: String(text).slice(0, DEFAULT_LIMITS.maxTextLength),
        attachments: clone(attachments) || [], replyTo: replyTo ? clone(replyTo) : null,
        mode, interactionMode: normalizeInteractionMode(interactionMode), model, effort, routing: normalizeRouting(routing), scopeKey: activeScope,
        status: 'sent', createdAt: now(), edited: false,
      };
      state.current.messages.push(message);
      emit();
      return message;
    },

    addAgentMessage(forId) {
      const message = { id: makeId('a'), role: 'agent', forId, text: '', progress: null, streaming: true, error: '', createdAt: now() };
      const at = indexOf(forId);
      if (at === -1) state.current.messages.push(message);
      else state.current.messages.splice(at + 1, 0, message);
      emit();
      return message;
    },

    // Applies one adapter event to the user message and its agent reply.
    applyEvent(userId, agentId, event = {}) {
      const user = find(userId);
      const agent = find(agentId);
      if (!user) return;
      switch (event.type) {
        case 'accepted':
          if (user.status === 'sent') user.status = 'processing';
          break;
        case 'progress':
          if (user.status === 'sent') user.status = 'processing';
          if (agent) agent.progress = { label: String(event.label || 'Working'), percent: Number.isFinite(event.percent) ? Math.max(0, Math.min(100, event.percent)) : null };
          break;
        case 'delta':
          if (user.status === 'sent') user.status = 'processing';
          if (agent) agent.text += String(event.text || '');
          break;
        case 'command':
          if (agent) agent.command = { command: event.command, ms: event.ms, tokens: event.tokens };
          break;
        case 'done':
          user.status = 'delivered';
          if (agent) {
            if (typeof event.text === 'string' && event.text && !agent.text) agent.text = event.text;
            agent.streaming = false;
            agent.progress = null;
            agent.meta = event.meta ? clone(event.meta) : agent.meta;
          }
          break;
        case 'stopped':
          user.status = 'delivered';
          if (agent) {
            agent.streaming = false;
            agent.progress = null;
            agent.stopped = true;
            if (!agent.text) agent.text = String(event.message || 'Stopped.');
          }
          break;
        case 'error':
          user.status = 'failed';
          user.error = String(event.message || 'Something went wrong');
          if (agent) state.current.messages.splice(indexOf(agentId), 1);
          break;
        default:
          return;
      }
      emit({ type: event.type, userId, agentId });
    },

    // Removes a single message or reply and returns its snapshot + index for instant Undo.
    deleteMessage(id) {
      const at = indexOf(id);
      if (at === -1) return null;
      const [removed] = state.current.messages.splice(at, 1);
      emit({ type: 'delete', id });
      return { message: removed, index: at };
    },

    restoreMessage(message, index = -1) {
      if (!message || find(message.id)) return false;
      const at = Number.isInteger(index) && index >= 0 && index <= state.current.messages.length
        ? index
        : state.current.messages.length;
      state.current.messages.splice(at, 0, message);
      emit({ type: 'restore', id: message.id });
      return true;
    },

    // Replaces a sent message's text and drops everything after it, so the agent answers the new version.
    editUserMessage(id, text) {
      const at = indexOf(id);
      const message = state.current.messages[at];
      if (!message || message.role !== 'user') return null;
      message.text = String(text).slice(0, DEFAULT_LIMITS.maxTextLength);
      message.edited = true;
      message.status = 'sent';
      delete message.error;
      state.current.messages.splice(at + 1);
      emit();
      return message;
    },

    prepareRetry(id) {
      const at = indexOf(id);
      const message = state.current.messages[at];
      if (!message || message.role !== 'user') return null;
      message.status = 'sent';
      delete message.error;
      const next = state.current.messages[at + 1];
      if (next && next.role === 'agent' && next.forId === id) state.current.messages.splice(at + 1, 1);
      emit();
      return message;
    },

    // Archives the conversation into History and starts a fresh one.
    clear() {
      if (state.current.messages.length) state.archive = [state.current, ...state.archive].slice(0, maxThreads);
      state.current = newThread(now);
      emit();
    },

    openThread(id) {
      const at = state.archive.findIndex((t) => t.id === id);
      if (at === -1) return false;
      const [thread] = state.archive.splice(at, 1);
      if (state.current.messages.length) state.archive.unshift(state.current);
      state.current = thread;
      emit();
      return true;
    },

    deleteHistory() {
      state.archive = [];
      emit();
    },

    isBusy() {
      return state.current.messages.some((m) => m.role === 'agent' && m.streaming);
    },
  };
}
