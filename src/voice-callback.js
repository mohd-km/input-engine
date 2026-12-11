const CONTEXT_FIELDS = ['app', 'surface', 'subjectId'];
const CONTEXT_VALUE = /^(?=[a-z0-9_-]*[a-z])[a-z0-9][a-z0-9_-]{0,79}$/i;

export function createVoiceCallback() {
  const attempts = new Set();

  function available(config) {
    return typeof config?.request === 'function'
      && typeof config.requestId === 'string'
      && /^[a-z0-9_-]{16,96}$/i.test(config.requestId);
  }

  return {
    available,
    used: (config) => attempts.has(config?.requestId),
    async request(config) {
      if (!available(config) || attempts.has(config.requestId)) return false;
      const { requestId, getContext, request } = config;
      attempts.add(requestId);

      const current = await getContext?.();
      const context = {};
      for (const field of CONTEXT_FIELDS) {
        const value = current?.[field];
        if (typeof value === 'string' && CONTEXT_VALUE.test(value)) context[field] = value;
      }
      if (!context.app) throw new Error('Callback needs an app identifier.');
      await request({ requestId, context, noRedial: true });
      return true;
    },
  };
}
