// Provider-agnostic live-voice adapter for Input Engine.
// Supports Gemini Live primary with automatic ElevenLabs fallback,
// scope-keyed context prefetch, and mid-session context switching.

export const LIVE_VOICE_PROVIDERS = Object.freeze(['gemini-live', 'elevenlabs']);

function defaultProvider(name) {
  return {
    name,
    async prefetch({ scopeKey }) {
      return { provider: name, scopeKey, prefetchedAt: Date.now(), tokenReady: true };
    },
    async connect({ scopeKey, context }) {
      return {
        provider: name,
        scopeKey,
        context: context || null,
        async updateContext() {},
        async disconnect() {},
      };
    },
  };
}

export function createLiveVoiceAdapter({
  primary = 'gemini-live',
  fallback = 'elevenlabs',
  providers = {},
  getContext = null,
  onStateChange = null,
} = {}) {
  const registry = {
    'gemini-live': providers['gemini-live'] || defaultProvider('gemini-live'),
    elevenlabs: providers.elevenlabs || defaultProvider('elevenlabs'),
    ...providers,
  };

  let state = {
    status: 'idle', // idle | connecting | live | ended | error
    provider: null,
    primary,
    fallback,
    fallbackUsed: false,
    fallbackReason: '',
    scopeKey: 'default',
    context: null,
    prefetched: new Map(),
  };
  let activeSession = null;

  function emitState(patch = {}) {
    state = { ...state, ...patch };
    onStateChange?.({
      status: state.status,
      provider: state.provider,
      primary: state.primary,
      fallback: state.fallback,
      fallbackUsed: state.fallbackUsed,
      fallbackReason: state.fallbackReason,
      scopeKey: state.scopeKey,
      context: state.context,
    });
  }

  async function prefetch(scopeKey = 'default', contextOverride = null) {
    const key = String(scopeKey || 'default');
    const context = contextOverride ?? (await getContext?.(key)) ?? null;
    const target = registry[primary];
    if (!target || typeof target.prefetch !== 'function') return null;
    const result = await target.prefetch({ scopeKey: key, context });
    state.prefetched.set(key, { ...result, context });
    return result;
  }

  async function start({ scopeKey = 'default', context: contextOverride = null } = {}) {
    if (activeSession) await stop();
    const key = String(scopeKey || 'default');
    const cached = state.prefetched.get(key);
    const context = contextOverride ?? cached?.context ?? (await getContext?.(key)) ?? null;

    emitState({ status: 'connecting', scopeKey: key, context, fallbackUsed: false, fallbackReason: '' });

    const primaryImpl = registry[primary];
    try {
      if (!primaryImpl || typeof primaryImpl.connect !== 'function') {
        throw new Error(`Primary voice provider "${primary}" is not configured.`);
      }
      activeSession = await primaryImpl.connect({ scopeKey: key, context, prefetched: cached || null });
      emitState({ status: 'live', provider: primary, fallbackUsed: false, fallbackReason: '' });
      return { provider: primary, fallbackUsed: false, scopeKey: key, context };
    } catch (primaryErr) {
      const fallbackImpl = fallback && fallback !== primary ? registry[fallback] : null;
      if (!fallbackImpl || typeof fallbackImpl.connect !== 'function') {
        emitState({ status: 'error', provider: null, fallbackReason: primaryErr?.message || 'Voice connect failed' });
        throw primaryErr;
      }
      const reason = primaryErr?.message || `${primary} unavailable`;
      activeSession = await fallbackImpl.connect({ scopeKey: key, context, fallbackReason: reason });
      emitState({ status: 'live', provider: fallback, fallbackUsed: true, fallbackReason: reason });
      return { provider: fallback, fallbackUsed: true, fallbackReason: reason, scopeKey: key, context };
    }
  }

  async function switchContext({ scopeKey = state.scopeKey, context: contextOverride = null, mode = null } = {}) {
    const key = String(scopeKey || 'default');
    const context = contextOverride ?? (await getContext?.(key)) ?? null;
    if (activeSession && typeof activeSession.updateContext === 'function') {
      await activeSession.updateContext({ scopeKey: key, context, mode });
    }
    emitState({ scopeKey: key, context });
    return { scopeKey: key, context, mode, provider: state.provider };
  }

  async function stop() {
    const session = activeSession;
    activeSession = null;
    if (session && typeof session.disconnect === 'function') {
      try { await session.disconnect(); } catch { /* ignore */ }
    }
    emitState({ status: 'ended', provider: null });
  }

  return {
    prefetch,
    start,
    switchContext,
    stop,
    isLive: () => state.status === 'live',
    getState: () => ({
      status: state.status,
      provider: state.provider,
      primary: state.primary,
      fallback: state.fallback,
      fallbackUsed: state.fallbackUsed,
      fallbackReason: state.fallbackReason,
      scopeKey: state.scopeKey,
      context: state.context,
      prefetchedScopes: [...state.prefetched.keys()],
    }),
  };
}
