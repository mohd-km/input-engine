// Browser-side adapters. An adapter is any object with:
//   name: string
//   send(request, emit, signal): Promise<void>
// request includes: threadId, messageId, text, attachments, replyTo, mode, model, effort, context, history.
// emit() takes events: {type:'accepted'} {type:'progress',label,percent} {type:'delta',text}
// {type:'done',meta} {type:'error',message}. Throwing or rejecting also counts as an error.

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new Error('Stopped'));
  const t = setTimeout(resolve, ms);
  signal?.addEventListener?.('abort', () => { clearTimeout(t); reject(new Error('Stopped')); }, { once: true });
});

function defaultReply(request) {
  const files = request.attachments?.length ? ` I can see ${request.attachments.length} attached file${request.attachments.length > 1 ? 's' : ''}: ${request.attachments.map((a) => a.name).join(', ')}.` : '';
  const quote = request.replyTo ? ` You are replying to: "${String(request.replyTo.text).slice(0, 60)}".` : '';
  const route = request.routingLabel && request.routingLabel !== 'Auto' ? ` Route: **${request.routingLabel}**.` : '';
  const mode = request.mode ? ` Mode: **${request.mode}**.` : '';
  const scope = request.scopeKey && request.scopeKey !== 'default' ? ` Scope: \`${request.scopeKey}\`.` : '';
  const ctxKeys = request.context && typeof request.context === 'object' ? Object.keys(request.context) : [];
  const ctxNote = ctxKeys.length ? ` Attached app context (${ctxKeys.join(', ')}).` : '';
  return `This is the local demo adapter, so nothing left your browser.${route}${mode}${scope}${ctxNote}${quote}${files}\n\nYou said: ${request.text || '(no text)'}`;
}

// Simulated agent. Useful for demos, tests and building your UI before wiring a backend.
export function createDemoAdapter({
  reply = defaultReply,
  phases = ['Reading the request', 'Thinking', 'Writing the reply'],
  stepMs = 260,
  chunkMs = 18,
  shouldFail = () => false,
  failMessage = 'The agent did not respond. Try again.',
} = {}) {
  return {
    name: 'demo',
    async send(request, emit, signal) {
      await sleep(Math.round(stepMs * 0.6), signal);
      emit({ type: 'accepted' });
      for (let i = 0; i < phases.length; i += 1) {
        emit({ type: 'progress', label: phases[i], percent: Math.round(((i + 1) / (phases.length + 1)) * 100) });
        await sleep(stepMs, signal);
      }
      if (shouldFail(request)) throw new Error(failMessage);
      const text = String(await reply(request));
      const words = text.split(/(\s+)/);
      for (let i = 0; i < words.length; i += 6) {
        emit({ type: 'delta', text: words.slice(i, i + 6).join('') });
        if (chunkMs) await sleep(chunkMs, signal);
      }
      emit({ type: 'done', meta: { adapter: 'demo' } });
    },
  };
}

// Talks to any backend that accepts POST JSON and streams newline-delimited JSON events back.
// The bundled Node server (server/index.js) speaks this protocol.
export function createHttpAdapter({ endpoint = '/api/chat', headers = {}, fetchImpl = (...a) => fetch(...a) } = {}) {
  return {
    name: 'http',
    async send(request, emit, signal) {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(request),
        signal,
      });
      if (!res.ok) {
        let message = `Server returned ${res.status}`;
        try { const body = await res.json(); if (body?.error) message = body.error; } catch { /* not JSON */ }
        throw new Error(message);
      }
      let finished = false;
      const handle = (line) => {
        if (!line.trim()) return;
        let event;
        try { event = JSON.parse(line); } catch { return; }
        if (event.type === 'error') throw new Error(event.message || 'Backend error');
        if (event.type === 'done') finished = true;
        emit(event);
      };
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop();
          lines.forEach(handle);
        }
        handle(buffer);
      } else {
        (await res.text()).split('\n').forEach(handle);
      }
      if (!finished) emit({ type: 'done' });
    },
  };
}

// SSE live_event stream hook for real-time server/worker progress updates.
export function createLiveEventStream({
  endpoint = '/api/live-events',
  EventSourceImpl = (typeof EventSource !== 'undefined' ? EventSource : null),
  onEvent = null,
  onStatus = null,
  reconnectMs = 2000,
} = {}) {
  let source = null;
  let closed = false;
  let reconnectTimer = null;
  let status = 'idle';
  const recent = [];

  function setStatus(next) {
    status = next;
    onStatus?.(next);
  }

  function handleMessage(rawEvent) {
    const raw = typeof rawEvent === 'string' ? rawEvent : rawEvent?.data;
    if (!raw) return;
    let payload;
    try { payload = JSON.parse(raw); } catch { payload = { type: 'live_event', message: String(raw) }; }
    recent.push(payload);
    if (recent.length > 50) recent.shift();
    onEvent?.(payload);
  }

  function connect() {
    if (closed || !EventSourceImpl) return false;
    setStatus('connecting');
    source = new EventSourceImpl(endpoint);
    source.onopen = () => setStatus('open');
    source.addEventListener?.('live_event', handleMessage);
    source.onmessage = handleMessage;
    source.onerror = () => {
      if (closed) return;
      try { source?.close?.(); } catch { /* ignore */ }
      source = null;
      setStatus('reconnecting');
      if (reconnectMs > 0) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connect, reconnectMs);
      }
    };
    return true;
  }

  function close() {
    closed = true;
    clearTimeout(reconnectTimer);
    if (source) {
      try { source.close?.(); } catch { /* ignore */ }
      source = null;
    }
    setStatus('closed');
  }

  return {
    connect,
    close,
    getStatus: () => status,
    getRecent: () => [...recent],
  };
}
