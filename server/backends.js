// Server-side pluggable backends for Input Engine.
// Supports local coding CLIs (claude, codex, gemini, agy), LLM APIs
// (OpenAI, Anthropic, Gemini), and a local simulated demo mode.

import { spawn, spawnSync } from 'node:child_process';
import { createCommandRegistry, dispatchRequest, normalizeRouting } from '../src/core.js';

export const SUPPORTED_CLIS = Object.freeze(['claude', 'codex', 'gemini', 'agy']);

export const CLI_SPECS = Object.freeze({
  claude: {
    bin: 'claude',
    args: (prompt, model) => (model ? ['-p', prompt, '--model', model] : ['-p', prompt]),
    label: 'Claude Code CLI',
  },
  codex: {
    bin: 'codex',
    args: (prompt, model) => (model ? ['exec', '--model', model, prompt] : ['exec', prompt]),
    label: 'OpenAI Codex CLI',
  },
  gemini: {
    bin: 'gemini',
    args: (prompt, model) => (model ? ['-p', prompt, '-m', model] : ['-p', prompt]),
    label: 'Gemini CLI',
  },
  agy: {
    bin: 'agy',
    args: (prompt, model) => (model ? ['ask', '--model', model, prompt] : ['ask', prompt]),
    label: 'Antigravity CLI',
  },
});

export function detectAvailableClis(whichImpl = defaultWhich) {
  return SUPPORTED_CLIS.filter((name) => whichImpl(CLI_SPECS[name].bin));
}

function defaultWhich(bin) {
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(cmd, [bin], { stdio: 'ignore' });
  return res.status === 0;
}

export function buildPrompt(request = {}) {
  const lines = [];
  if (request.mode) lines.push(`Mode: ${request.mode}`);
  if (request.effort) lines.push(`Effort: ${request.effort}`);
  if (request.context && typeof request.context === 'object' && Object.keys(request.context).length) {
    lines.push(`App context: ${JSON.stringify(request.context)}`);
  }
  if (request.replyTo?.text) {
    lines.push(`Quoted ${request.replyTo.role || 'message'}: "${String(request.replyTo.text).slice(0, 300)}"`);
  }
  if (Array.isArray(request.attachments) && request.attachments.length) {
    const names = request.attachments.map((a) => `${a.name} (${a.type || 'file'})`).join(', ');
    lines.push(`Attached files: ${names}`);
  }
  if (Array.isArray(request.history) && request.history.length) {
    const recent = request.history.slice(-6);
    lines.push('Recent context:');
    for (const turn of recent) {
      lines.push(`${turn.role === 'user' ? 'User' : 'Assistant'}: ${String(turn.text || '').slice(0, 400)}`);
    }
  }
  lines.push(`User request: ${request.text || ''}`);
  return lines.join('\n');
}

export function resolveBackend(env = process.env, availableClis = null) {
  const requested = String(env.INPUT_ENGINE_BACKEND || 'auto').trim().toLowerCase();
  if (requested && requested !== 'auto') return requested;

  const clis = availableClis ?? detectAvailableClis();
  if (clis.length) return clis[0];
  if (env.OPENAI_API_KEY) return 'openai';
  if (env.ANTHROPIC_API_KEY) return 'anthropic';
  if (env.GEMINI_API_KEY) return 'gemini-api';
  return 'demo';
}

export async function runDemoBackend(request, emit, signal) {
  const wait = (ms) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Stopped'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener?.('abort', () => { clearTimeout(t); reject(new Error('Stopped')); }, { once: true });
  });

  emit({ type: 'accepted' });
  const phases = ['Reading prompt', 'Checking context', 'Drafting reply'];
  for (let i = 0; i < phases.length; i += 1) {
    emit({ type: 'progress', label: phases[i], percent: Math.round(((i + 1) / (phases.length + 1)) * 100) });
    await wait(120);
  }

  const bits = [];
  if (request.mode) bits.push(`Mode: **${request.mode}**`);
  if (request.model) bits.push(`Model: \`${request.model}\``);
  if (request.effort) bits.push(`Effort: ${request.effort}`);
  const header = bits.length ? `${bits.join(' | ')}\n\n` : '';
  const files = request.attachments?.length
    ? `\n\nAttached: ${request.attachments.map((a) => `\`${a.name}\``).join(', ')}.`
    : '';
  const quote = request.replyTo?.text
    ? `\n\nReplying to: "${String(request.replyTo.text).slice(0, 80)}"`
    : '';
  const ctxKeys = request.context && typeof request.context === 'object' ? Object.keys(request.context) : [];
  const ctxLine = ctxKeys.length ? `\n\nAggregated context keys: ${ctxKeys.join(', ')}.` : '';

  const reply = `${header}Local server demo reply for: ${request.text || '(empty)'}${quote}${files}${ctxLine}`;
  const chunks = reply.split(/(\s+)/);
  for (let i = 0; i < chunks.length; i += 6) {
    emit({ type: 'delta', text: chunks.slice(i, i + 6).join('') });
    await wait(15);
  }
  emit({ type: 'done', meta: { backend: 'demo' } });
}

export async function runCliBackend(cliName, request, emit, signal, { env = process.env, spawnImpl = spawn } = {}) {
  const spec = CLI_SPECS[cliName];
  if (!spec) throw new Error(`Unsupported CLI backend: ${cliName}`);

  const prompt = buildPrompt(request);
  const model = request.model && request.model !== 'auto' ? request.model : (env.INPUT_ENGINE_MODEL || '');
  const args = spec.args(prompt, model);

  emit({ type: 'accepted' });
  emit({ type: 'progress', label: `Running ${spec.label}`, percent: 25 });

  await new Promise((resolve, reject) => {
    const child = spawnImpl(spec.bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env });
    let stderr = '';
    let gotOutput = false;

    const onAbort = () => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      reject(new Error('Stopped'));
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener?.('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (text) {
        gotOutput = true;
        emit({ type: 'delta', text });
      }
    });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', (err) => {
      signal?.removeEventListener?.('abort', onAbort);
      reject(new Error(`Could not start ${spec.bin}: ${err.message}`));
    });
    child.on('close', (code) => {
      signal?.removeEventListener?.('abort', onAbort);
      if (code === 0) {
        if (!gotOutput) emit({ type: 'delta', text: '(No output returned by CLI.)' });
        emit({ type: 'done', meta: { backend: cliName } });
        resolve();
      } else {
        reject(new Error(stderr.trim() || `${spec.bin} exited with code ${code}`));
      }
    });
  });
}

export async function runApiBackend(provider, request, emit, signal, { env = process.env, fetchImpl = fetch } = {}) {
  const prompt = buildPrompt(request);
  emit({ type: 'accepted' });
  emit({ type: 'progress', label: `Calling ${provider}`, percent: 35 });

  if (provider === 'openai') {
    const key = env.OPENAI_API_KEY;
    if (!key) throw new Error('OPENAI_API_KEY is not set.');
    const base = (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
    const model = request.model && request.model !== 'auto' ? request.model : (env.INPUT_ENGINE_MODEL || 'gpt-4o-mini');
    const res = await fetchImpl(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }] }),
      signal,
    });
    if (!res.ok) throw new Error(`OpenAI API returned ${res.status}`);
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content || '';
    emit({ type: 'delta', text });
    emit({ type: 'done', meta: { backend: 'openai', model } });
    return;
  }

  if (provider === 'anthropic') {
    const key = env.ANTHROPIC_API_KEY;
    if (!key) throw new Error('ANTHROPIC_API_KEY is not set.');
    const model = request.model && request.model !== 'auto' ? request.model : (env.INPUT_ENGINE_MODEL || 'claude-3-5-sonnet-latest');
    const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({ model, max_tokens: 1024, messages: [{ role: 'user', content: prompt }] }),
      signal,
    });
    if (!res.ok) throw new Error(`Anthropic API returned ${res.status}`);
    const data = await res.json();
    const text = (data.content || []).map((c) => c.text || '').join('');
    emit({ type: 'delta', text });
    emit({ type: 'done', meta: { backend: 'anthropic', model } });
    return;
  }

  if (provider === 'gemini-api') {
    const key = env.GEMINI_API_KEY;
    if (!key) throw new Error('GEMINI_API_KEY is not set.');
    const model = request.model && request.model !== 'auto' ? request.model : (env.INPUT_ENGINE_MODEL || 'gemini-2.5-flash');
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      signal,
    });
    if (!res.ok) throw new Error(`Gemini API returned ${res.status}`);
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    emit({ type: 'delta', text });
    emit({ type: 'done', meta: { backend: 'gemini-api', model } });
    return;
  }

  throw new Error(`Unsupported API backend: ${provider}`);
}

export function runBackend(request, emit, signal, opts = {}) {
  const commands = opts.commandRegistry ?? createCommandRegistry(opts.commands);
  return dispatchRequest(request, emit, signal, commands, (req, forward, abortSignal) =>
    runAgentBackend(req, forward, abortSignal, opts));
}

async function runWorker(request, emit, signal, opts, node, routingMode) {
  const env = opts.env || process.env;
  const prefix = `INPUT_ENGINE_${node.toUpperCase()}_WORKER`;
  const endpoint = env[`${prefix}_URL`];
  const token = env[`${prefix}_TOKEN`];
  if (!endpoint || !token) throw new Error(`The ${node} worker needs ${prefix}_URL and ${prefix}_TOKEN`);

  emit({ type: 'accepted' });
  emit({ type: 'progress', label: `Waiting for ${node} worker` });
  const response = await (opts.fetcher || fetch)(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: buildPrompt(request), mode: routingMode, engine: 'auto',
      hasContext: Boolean(request.replyTo || request.history?.length || Object.keys(request.context || {}).length),
      scopeKey: request.scopeKey,
    }),
    signal,
  });
  if (!response.ok) throw new Error(`The ${node} worker returned HTTP ${response.status}`);
  const { result } = await response.json();
  if (typeof result !== 'string') throw new Error('Invalid worker result');
  emit({ type: 'delta', text: result });
  emit({ type: 'done', meta: { backend: 'agent-engine', node } });
}

async function runAgentBackend(request, emit, signal, opts) {
  const env = opts.env || process.env;
  const backend = opts.backend || request.backend || resolveBackend(env);
  const { routingMode, routingNode } = normalizeRouting(request.routing);
  const routedRequest = routingMode === 'auto' ? request : { ...request, effort: routingMode };
  if (routingNode !== 'auto' && (backend !== 'demo' || env[`INPUT_ENGINE_${routingNode.toUpperCase()}_WORKER_URL`])) {
    return runWorker(routedRequest, emit, signal, opts, routingNode, routingMode);
  }
  if (backend === 'demo') return runDemoBackend(routedRequest, emit, signal);
  if (SUPPORTED_CLIS.includes(backend)) return runCliBackend(backend, routedRequest, emit, signal, opts);
  if (['openai', 'anthropic', 'gemini-api'].includes(backend)) return runApiBackend(backend, routedRequest, emit, signal, opts);
  throw new Error(`Unknown backend: ${backend}`);
}
