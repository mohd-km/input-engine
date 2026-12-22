// Sanitized, zero-dependency Wispr Flow Personal Operating System 6-item integration pattern.
// Covers:
// 1. Dictionary sync & 3-row safe CSV export (never writes to live flow.sqlite)
// 2. Nightly 0-token dictation correction miner (word-level diff on formattedText vs editedText)
// 3. Personal OS snippets CSV export (2-column trigger,expansion + 3-row test CSV)
// 4. Post-meeting enrichment + rolling 300-term meeting vocab + contact-timeline commitments
// 5. 20-min pre-meeting dossier writeback (10-25 min window, duplicate guard, 4-bullet fallback)
// 6. Fast 0-token Wispr meeting lookup (intent matcher + spoken/text formatter)

export const MAX_MEETING_VOCAB_TERMS = 300;
export const PREREAD_HEADING = '## Personal OS Pre-Meeting Brief';

export const COMMON_WORD_COLLISIONS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'will', 'your',
  'note', 'notes', 'call', 'meet', 'meeting', 'work', 'plan', 'task', 'tasks',
  'build', 'memory', 'health', 'network', 'research', 'self', 'team', 'user',
  'today', 'tomorrow', 'yesterday', 'email', 'mail', 'chat', 'link', 'file',
]);

export const DEFAULT_PERSONAL_OS_SNIPPETS = Object.freeze([
  { trigger: 'pos brief', expansion: 'Summarize today\'s priorities, open commitments, and next actions in 4 bullets.' },
  { trigger: 'pos council', expansion: 'Convene the Council room on this topic and compare trade-offs across citizens.' },
  { trigger: 'pos prep', expansion: 'Pull the pre-meeting dossier: attendee role, open commitments, and last call notes.' },
  { trigger: 'pos follow', expansion: 'Draft a plain, two-sentence follow-up referencing our last meeting commitments.' },
]);

function csvEscape(value) {
  const s = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function isJunkTerm(raw) {
  const s = String(raw ?? '').trim();
  if (!s || s.length < 3 || s.length > 60) return true;
  if (/[\r\n]/.test(s)) return true;
  if (/@/.test(s)) return true; // emails
  if (/^(?:https?:\/\/|\/|[a-z]:\\)/i.test(s)) return true; // URLs and paths
  if (/^\d+(?:[.,:/-]\d+)*$/.test(s)) return true; // pure numbers
  if (COMMON_WORD_COLLISIONS.has(s.toLowerCase())) return true;
  return false;
}

// ---------------------------------------------------------------------------
// 1. Dictionary sync & 3-row safe CSV export
// ---------------------------------------------------------------------------

export function buildDictionaryExport(sources = {}, { existingTerms = [] } = {}) {
  const existing = new Set(existingTerms.map((t) => String(t ?? '').trim().toLowerCase()).filter(Boolean));
  const seen = new Set();
  const terms = [];
  const skipped = [];

  const buckets = [
    ...(sources.personalSeed || []),
    ...(sources.meetingVocab || []),
    ...(sources.entities || []),
    ...(sources.projects || []),
    ...(sources.tools || []),
  ];

  for (const raw of buckets) {
    const clean = String(raw ?? '').trim().replace(/\s+/g, ' ');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (existing.has(key) || seen.has(key)) {
      skipped.push({ term: clean, reason: 'duplicate' });
      continue;
    }
    if (isJunkTerm(clean)) {
      skipped.push({ term: clean, reason: 'filtered' });
      continue;
    }
    seen.add(key);
    terms.push(clean);
  }

  const rows = terms.map((t) => csvEscape(t));
  return {
    terms,
    skipped,
    testCsv: rows.slice(0, 3).join('\n'),
    fullCsv: rows.join('\n'),
  };
}

// ---------------------------------------------------------------------------
// 2. Nightly 0-token dictation correction miner
// ---------------------------------------------------------------------------

function tokenizeWords(text) {
  return String(text ?? '')
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-zA-Z0-9'-]+|[^a-zA-Z0-9'-]+$/g, ''))
    .filter(Boolean);
}

// Simple LCS-based word alignment to extract local 1-2 word replacements without external deps.
function alignWordReplacements(formattedWords, editedWords) {
  const m = formattedWords.length;
  const n = editedWords.length;
  if (!m || !n || Math.abs(m - n) > 6) return [];

  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (formattedWords[i].toLowerCase() === editedWords[j].toLowerCase()) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && formattedWords[i].toLowerCase() === editedWords[j].toLowerCase()) {
      i += 1;
      j += 1;
      continue;
    }
    const startI = i;
    const startJ = j;
    while (i < m || j < n) {
      if (i < m && j < n && formattedWords[i].toLowerCase() === editedWords[j].toLowerCase()) break;
      if (i < m && (j >= n || dp[i + 1][j] >= dp[i][j + 1])) i += 1;
      else j += 1;
    }
    const heard = formattedWords.slice(startI, i);
    const meant = editedWords.slice(startJ, j);
    if (heard.length >= 1 && heard.length <= 2 && meant.length >= 1 && meant.length <= 2) {
      pairs.push({ heard: heard.join(' '), meant: meant.join(' ') });
    }
  }
  return pairs;
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function mineDictationCorrections(historyRows = [], { minCount = 2, days = 14, nowMs = Date.now() } = {}) {
  const cutoff = nowMs - days * 86400 * 1000;
  const counts = new Map();

  for (const row of historyRows) {
    if (!row || !row.formattedText || !row.editedText) continue;
    if (row.timestamp != null) {
      const ts = typeof row.timestamp === 'number' ? row.timestamp : Date.parse(row.timestamp);
      if (!Number.isNaN(ts) && ts < cutoff) continue;
    }
    const fWords = tokenizeWords(row.formattedText);
    const eWords = tokenizeWords(row.editedText);
    if (!fWords.length || !eWords.length) continue;

    // Skip full rewrites (>3 changed words)
    const pairs = alignWordReplacements(fWords, eWords);
    const changedWords = pairs.reduce((acc, p) => acc + p.heard.split(' ').length, 0);
    if (changedWords > 3) continue;

    for (const { heard, meant } of pairs) {
      if (heard.toLowerCase() === meant.toLowerCase()) continue;
      if (heard.length <= 2 || meant.length <= 1) continue;
      if (isJunkTerm(heard) || /@|https?:\/\/|[\\/]/.test(meant)) continue;
      const key = `${heard.toLowerCase()}->${meant.toLowerCase()}`;
      const existing = counts.get(key) || { heard, meant, count: 0 };
      existing.count += 1;
      existing.meant = meant; // preserve latest casing
      counts.set(key, existing);
    }
  }

  const corrections = [...counts.values()]
    .filter((entry) => entry.count >= minCount)
    .sort((a, b) => b.count - a.count || a.heard.localeCompare(b.heard));

  const csv = corrections.map((c) => `${csvEscape(c.heard)},${csvEscape(c.meant)}`).join('\n');
  const lexiconRules = corrections.map((c) => ({
    pattern: `\\b${escapeRegex(c.heard)}\\b`,
    replace: c.meant,
    count: c.count,
  }));

  return { corrections, csv, lexiconRules, tokensUsed: 0 };
}

// ---------------------------------------------------------------------------
// 3. Personal OS snippets export
// ---------------------------------------------------------------------------

export function exportPersonalOsSnippets(snippets = DEFAULT_PERSONAL_OS_SNIPPETS) {
  const clean = [];
  const seen = new Set();
  for (const item of snippets || []) {
    const trigger = String(item?.trigger ?? '').trim();
    const expansion = String(item?.expansion ?? '').trim();
    if (!trigger || !expansion) continue;
    const key = trigger.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({ trigger, expansion });
  }
  const rows = clean.map((s) => `${csvEscape(s.trigger)},${csvEscape(s.expansion)}`);
  return {
    snippets: clean,
    testCsv: rows.slice(0, 3).join('\n'),
    fullCsv: rows.join('\n'),
  };
}

// ---------------------------------------------------------------------------
// 4. Post-meeting enrichment + rolling vocab + contact-timeline commitments
// ---------------------------------------------------------------------------

export function updateMeetingVocab(existingState = { terms: [] }, newTerms = [], { maxTerms = MAX_MEETING_VOCAB_TERMS, nowIso = new Date().toISOString() } = {}) {
  const ordered = [];
  const indexByKey = new Map();

  const pushTerm = (raw) => {
    const clean = String(raw ?? '').trim().replace(/\s+/g, ' ');
    if (!clean || isJunkTerm(clean)) return;
    const key = clean.toLowerCase();
    if (indexByKey.has(key)) {
      ordered.splice(indexByKey.get(key), 1);
      indexByKey.clear();
      ordered.forEach((t, idx) => indexByKey.set(t.toLowerCase(), idx));
    }
    ordered.push(clean);
    indexByKey.set(key, ordered.length - 1);
  };

  for (const t of existingState?.terms || []) pushTerm(t);
  for (const t of newTerms || []) pushTerm(t);

  const capped = ordered.length > maxTerms ? ordered.slice(ordered.length - maxTerms) : ordered;
  return { updated_at: nowIso, terms: capped };
}

export function extractCommitments(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const out = [];
  let inNextSteps = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^#{1,4}\s*(?:next steps|action items|commitments|follow[- ]?ups)/i.test(line)) {
      inNextSteps = true;
      continue;
    }
    if (/^#{1,4}\s+/.test(line)) {
      inNextSteps = false;
      continue;
    }
    if (/^[-*•]\s+/.test(line) && (inNextSteps || /\b(?:will|send|share|prepare|follow up|review|confirm)\b/i.test(line))) {
      const cleaned = line.replace(/^[-*•]\s+/, '').trim();
      if (cleaned) out.push(cleaned);
    }
  }
  return out;
}

export function enrichAndSyncMeeting(meeting, {
  vocabState = { terms: [] },
  mcpCall = null,
  summarizeFn = null,
  recordTimeline = null,
  dryRun = false,
  nowIso = new Date().toISOString(),
} = {}) {
  const candidateTerms = [...(meeting?.attendees || [])];
  let enriched = false;
  let externalContacts = [];

  if (typeof mcpCall === 'function') {
    try {
      const res = mcpCall('get_meeting_participants_enriched', { meeting_id: meeting?.id });
      const participants = Array.isArray(res?.participants) ? res.participants : [];
      enriched = true;
      for (const p of participants) {
        if (String(p?.role || p?.relationship || '').toLowerCase() === 'self') continue;
        if (p?.name) candidateTerms.push(p.name);
        if (p?.company) candidateTerms.push(p.company);
        externalContacts.push({ name: p?.name || '', company: p?.company || '', title: p?.title || '' });
      }
    } catch {
      enriched = false; // fail open when MCP spoke is unreachable
    }
  }

  const nextVocab = updateMeetingVocab(vocabState, candidateTerms, { nowIso });
  const addedSet = new Set((vocabState?.terms || []).map((t) => String(t).toLowerCase()));
  const vocabTermsAdded = nextVocab.terms.filter((t) => !addedSet.has(t.toLowerCase()));

  let synthesis;
  if (typeof summarizeFn === 'function') {
    try {
      synthesis = summarizeFn(meeting);
    } catch {
      synthesis = null;
    }
  }
  if (!synthesis) {
    const commitments = extractCommitments(`${meeting?.summary || ''}\n${meeting?.content || ''}`);
    synthesis = {
      summary: String(meeting?.summary || meeting?.title || 'Meeting recorded').split(/\r?\n/)[0].trim(),
      commitments,
      via: 'deterministic',
    };
  }

  const timeline = { matched: 0, recorded: 0, skippedReason: null };
  if (dryRun) {
    timeline.skippedReason = 'dry_run';
  } else if (typeof recordTimeline !== 'function') {
    timeline.skippedReason = 'no_timeline_handler';
  } else {
    const targets = externalContacts.length
      ? externalContacts
      : (meeting?.attendees || []).map((name) => ({ name, company: '', title: '' }));
    for (const contact of targets) {
      if (!contact.name) continue;
      const recorded = recordTimeline({
        sourceId: `call:wispr_${meeting?.id || 'meeting'}`,
        meetingTitle: meeting?.title || 'Meeting',
        contact,
        summary: synthesis.summary,
        commitments: synthesis.commitments || [],
      });
      if (recorded?.matched) timeline.matched += 1;
      if (recorded?.recorded) timeline.recorded += 1;
    }
  }

  return { enriched, vocabState: nextVocab, vocabTermsAdded, synthesis, timeline };
}

// ---------------------------------------------------------------------------
// 5. 20-min pre-meeting dossier writeback (10-25 min window + duplicate guard)
// ---------------------------------------------------------------------------

export function buildDeterministicPreMeetingBrief(event, context = {}) {
  const attendee = (event?.with || [])[0] || 'Attendee';
  const roleLine = context.role ? `${attendee} (${context.role})` : attendee;
  const openItems = context.openItems?.length ? context.openItems.join('; ') : 'No open commitments recorded';
  const lastTouch = context.recentNote || 'No recent meeting note on file';
  const goal = `Align on ${event?.title || 'meeting agenda'} and capture next commitments`;
  return [
    PREREAD_HEADING,
    '',
    `- Attendee context: ${roleLine}.`,
    `- Open commitments: ${openItems}.`,
    `- Recent history: ${lastTouch}.`,
    `- Call focus: ${goal}.`,
  ].join('\n');
}

export function runPreMeetingDossiers(events = [], {
  nowMs = Date.now(),
  minLeadMin = 10,
  maxLeadMin = 25,
  sentIds = new Set(),
  mcpCall = null,
  contextReader = null,
  summarizer = null,
  dryRun = false,
} = {}) {
  const sent = sentIds instanceof Set ? sentIds : new Set(sentIds || []);
  const items = [];
  let due = 0;
  let prepped = 0;
  let skippedDuplicate = 0;

  for (const ev of events) {
    const attendees = Array.isArray(ev?.with) ? ev.with.filter(Boolean) : [];
    if (!attendees.length) continue; // skip solo focus blocks
    const startMs = typeof ev.when === 'number' ? ev.when : Date.parse(ev.when);
    if (Number.isNaN(startMs)) continue;
    const leadMin = (startMs - nowMs) / 60000;
    if (leadMin < minLeadMin || leadMin > maxLeadMin) continue;
    if (sent.has(ev.calendarId)) continue;

    due += 1;

    if (typeof mcpCall === 'function') {
      try {
        const existing = mcpCall('get_meeting_by_calendar_id', { calendar_id: ev.calendarId });
        if (String(existing?.content || '').includes(PREREAD_HEADING) || String(existing?.content || '').includes('Pre-Meeting Brief')) {
          skippedDuplicate += 1;
          sent.add(ev.calendarId);
          continue;
        }
      } catch {
        // fail open on read check
      }
    }

    const ctx = typeof contextReader === 'function' ? (contextReader(ev) || {}) : {};
    let brief = '';
    if (typeof summarizer === 'function') {
      try {
        brief = summarizer(ev, ctx);
      } catch {
        brief = '';
      }
    }
    if (!brief) brief = buildDeterministicPreMeetingBrief(ev, ctx);

    if (!dryRun && typeof mcpCall === 'function') {
      mcpCall('add_to_meeting_notes', { calendar_id: ev.calendarId, content: brief });
      sent.add(ev.calendarId);
    }
    prepped += 1;
    items.push({ calendarId: ev.calendarId, title: ev.title, leadMin: Math.round(leadMin), brief });
  }

  return { due, prepped, skippedDuplicate, items, sentIds: sent };
}

// ---------------------------------------------------------------------------
// 6. Fast 0-token Wispr meeting lookup
// ---------------------------------------------------------------------------

const MUTATING_VERB_RE = /\b(add|create|book|schedule|cancel|move|reschedule|delete|update|edit|send|email|message)\b/i;
const STOP_WORDS = new Set([
  'what', 'was', 'were', 'my', 'the', 'in', 'on', 'of', 'to', 'a', 'an', 'we', 'did',
  'about', 'for', 'with', 'last', 'recent', 'previous', 'meeting', 'meetings', 'call',
  'calls', 'agree', 'agreed', 'discuss', 'discussed', 'decide', 'decided', 'say', 'said',
  'prep', 'prepare', 'brief', 'dossier', 'upcoming', 'next', 'summary', 'summarize',
]);

export function matchWisprQuery(query) {
  const raw = String(query ?? '').trim();
  const q = raw.toLowerCase();
  if (!q || q.length > 160) return null;
  if (MUTATING_VERB_RE.test(q)) return null;

  if (/\b(?:prep|prepare|brief|dossier|upcoming|next)\b.*\b(?:meeting|call)\b|\b(?:meeting|call)\b.*\b(?:prep|brief|dossier)\b/.test(q)) {
    return { kind: 'upcoming_prep', keywords: '' };
  }
  if (/\b(?:last|recent|previous)\s+(?:meeting|meetings|call|calls)\b/.test(q)) {
    return { kind: 'recent', keywords: '' };
  }
  if (/\b(?:agree|agreed|discuss|discussed|decide|decided|commitments|action items|summary|summarize)\b.*\b(?:meeting|call|sync)\b|\b(?:in|from)\s+(?:the\s+)?[a-z0-9-]+\s+(?:meeting|call|sync)\b/.test(q)) {
    const tokens = q.replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP_WORDS.has(w));
    return { kind: 'discussed', keywords: tokens.join(' ') };
  }
  return null;
}

export function formatWisprSpokenAnswer(intent, data) {
  if (intent?.kind === 'upcoming_prep') {
    const list = Array.isArray(data?.meetings) ? data.meetings : (Array.isArray(data?.events) ? data.events : []);
    if (!list.length) return 'No upcoming meetings found in Wispr Flow for the next 24 hours.';
    const top = list[0];
    return `Next up: ${top.title || 'Untitled meeting'}${top.start ? ` (${top.start})` : ''}${top.brief ? ` — ${top.brief}` : ''}`;
  }
  const meeting = data?.meeting || (Array.isArray(data?.meetings) ? data.meetings[0] : data) || {};
  const title = meeting.title || 'Meeting';
  const when = meeting.start || meeting.date || '';
  const summary = String(meeting.summary || meeting.content || 'No summary saved yet.').split(/\r?\n/)[0].trim();
  return `${title}${when ? ` (${when})` : ''}: ${summary}`;
}

export function runFastWisprLookup(query, { mcpCall } = {}) {
  const intent = matchWisprQuery(query);
  if (!intent || typeof mcpCall !== 'function') return null;
  if (intent.kind === 'upcoming_prep') {
    const res = mcpCall('list_upcoming_meetings', { window_hours: 24, limit: 5 });
    return { tier: 0, tokensUsed: 0, intent, answer: formatWisprSpokenAnswer(intent, res) };
  }
  const searchRes = mcpCall('search_meetings', { query: intent.keywords || '', limit: 3 });
  const first = Array.isArray(searchRes?.meetings) ? searchRes.meetings[0] : null;
  const detail = first?.id ? mcpCall('get_meeting', { meeting_id: first.id }) : first;
  return { tier: 0, tokensUsed: 0, intent, answer: formatWisprSpokenAnswer(intent, detail || {}) };
}

export function createWisprSlashCommands({ mcpCall = null, snippets = DEFAULT_PERSONAL_OS_SNIPPETS } = {}) {
  return [
    {
      name: '/meeting',
      description: 'Fast 0-token Wispr Flow meeting lookup',
      requiresArgs: true,
      run: (args) => {
        const res = runFastWisprLookup(args, { mcpCall });
        if (!res) return 'No matching Wispr Flow meeting query. Try: /meeting prep for my next meeting';
        return res.answer;
      },
    },
    {
      name: '/snippets',
      description: 'List Personal Operating System Wispr snippets',
      run: () => exportPersonalOsSnippets(snippets).snippets
        .map((s) => `**${s.trigger}** · ${s.expansion}`)
        .join('\n'),
    },
  ];
}
