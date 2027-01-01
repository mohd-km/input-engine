// One inbound contract for every channel. Whatever arrives (web composer, Discord, Telegram,
// email, SMS, voice transcript or a plain API call) leaves as the same shape:
//   { channel, text, user: { id, name }, threadId, replyTo, attachments, receivedAt }
// Register your own channel with registerInboundAdapter(name, fn).

const clip = (value, max) => String(value ?? '').trim().slice(0, max);
const iso = (value) => {
  const date = value === undefined || value === null ? new Date() : new Date(typeof value === 'number' && value < 1e12 ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
};
const files = (list) => (Array.isArray(list) ? list : []).slice(0, 10).map((file) => ({
  name: clip(file?.name || file?.filename || file?.file_name || 'file', 200),
  url: typeof file?.url === 'string' ? file.url : undefined,
  type: clip(file?.type || file?.content_type || file?.mime_type || '', 100) || undefined,
  size: Number.isFinite(file?.size) ? file.size : undefined,
}));

const adapters = new Map(Object.entries({
  web: (p) => ({ text: p.text, user: { id: p.userId || 'local', name: p.userName }, threadId: p.threadId || p.scopeKey, replyTo: p.replyTo?.id || p.replyTo, attachments: p.attachments, receivedAt: p.sentAt }),
  api: (p) => ({ text: p.text ?? p.prompt ?? p.message, user: { id: p.userId || p.user?.id || 'api', name: p.user?.name }, threadId: p.threadId, replyTo: p.replyTo, attachments: p.attachments, receivedAt: p.timestamp }),
  discord: (p) => ({ text: p.content, user: { id: p.author?.id, name: p.author?.global_name || p.author?.username }, threadId: p.channel_id, replyTo: p.message_reference?.message_id, attachments: p.attachments, receivedAt: p.timestamp }),
  telegram: (p) => {
    const m = p.message || p.edited_message || p;
    const sender = m.from || {};
    return { text: m.text ?? m.caption, user: { id: sender.id, name: [sender.first_name, sender.last_name].filter(Boolean).join(' ') || sender.username }, threadId: m.chat?.id, replyTo: m.reply_to_message?.message_id, attachments: m.document ? [m.document] : [], receivedAt: m.date };
  },
  email: (p) => ({ text: [p.subject, p.text || p.body].filter(Boolean).join('\n\n'), user: { id: p.from?.address || p.from, name: p.from?.name }, threadId: p.threadId || p.inReplyTo || p.messageId, replyTo: p.inReplyTo, attachments: p.attachments, receivedAt: p.date }),
  sms: (p) => ({ text: p.Body ?? p.body ?? p.text, user: { id: p.From ?? p.from }, threadId: p.From ?? p.from, attachments: [], receivedAt: p.timestamp }),
  voice: (p) => ({ text: p.transcript ?? p.text, user: { id: p.callerId || p.userId || 'voice', name: p.callerName }, threadId: p.callId || p.sessionId, attachments: [], receivedAt: p.endedAt || p.timestamp }),
}));

export function registerInboundAdapter(channel, fn) {
  const name = clip(channel, 40).toLowerCase();
  if (!/^[a-z][a-z0-9_-]*$/.test(name) || typeof fn !== 'function') throw new TypeError('An inbound adapter needs a lowercase channel name and a function.');
  adapters.set(name, fn);
}

export function inboundChannels() {
  return [...adapters.keys()];
}

export function normalizeInbound(channel, payload = {}) {
  const name = clip(channel, 40).toLowerCase();
  const adapter = adapters.get(name);
  if (!adapter) throw new Error(`No inbound adapter for "${channel}". Known channels: ${inboundChannels().join(', ')}.`);
  const raw = adapter(payload && typeof payload === 'object' ? payload : { text: payload }) || {};
  const textValue = clip(raw.text, 16000);
  const attachments = files(raw.attachments);
  if (!textValue && !attachments.length) throw new Error(`Empty ${name} message.`);
  return {
    channel: name,
    text: textValue,
    user: { id: clip(raw.user?.id ?? 'unknown', 200), ...(raw.user?.name ? { name: clip(raw.user.name, 200) } : {}) },
    threadId: clip(raw.threadId ?? `${name}:default`, 200),
    ...(raw.replyTo !== undefined && raw.replyTo !== null && raw.replyTo !== '' ? { replyTo: clip(raw.replyTo, 200) } : {}),
    attachments,
    receivedAt: iso(raw.receivedAt),
  };
}
