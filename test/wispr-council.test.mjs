import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDictionaryExport,
  mineDictationCorrections,
  exportPersonalOsSnippets,
  updateMeetingVocab,
  enrichAndSyncMeeting,
  runPreMeetingDossiers,
  matchWisprQuery,
  runFastWisprLookup,
  createWisprSlashCommands,
} from '../src/wispr-flow.js';
import { createCouncilHook, normalizeCitizenId } from '../src/council-hook.js';
import { createCommandRegistry, dispatchRequest } from '../src/core.js';

test('Wispr item 1: dictionary sync dedupes, filters collisions/junk, and emits 3-row test CSV', () => {
  const res = buildDictionaryExport(
    {
      personalSeed: ['Wispr Flow', 'Caudex', 'meeting', 'rohan@acme.com'],
      meetingVocab: ['Ananya Rao', 'wispr flow', '12345'],
      projects: ['Input Engine', 'Agent Civilization'],
    },
    { existingTerms: ['caudex'] }
  );
  assert.deepEqual(res.terms, ['Wispr Flow', 'Ananya Rao', 'Input Engine', 'Agent Civilization']);
  assert.equal(res.testCsv.split('\n').length, 3);
  assert.equal(res.fullCsv.split('\n').length, 4);
  assert.ok(!res.fullCsv.includes('rohan@acme.com'));
  assert.ok(!res.fullCsv.includes('meeting'));
});

test('Wispr item 2: nightly 0-token correction miner extracts repeated 1-2 word edits and skips rewrites', () => {
  const now = Date.parse('2026-12-22T12:00:00.000Z');
  const history = [
    { formattedText: 'Open whisper glow notes', editedText: 'Open Wispr Flow notes', timestamp: now - 3600_000 },
    { formattedText: 'Check whisper glow summary', editedText: 'Check Wispr Flow summary', timestamp: now - 7200_000 },
    { formattedText: 'Completely different sentence from earlier today', editedText: 'Short rewrite', timestamp: now - 1000_000 },
    { formattedText: 'Old whisper glow edit', editedText: 'Old Wispr Flow edit', timestamp: now - 30 * 86400_000 },
  ];
  const mined = mineDictationCorrections(history, { minCount: 2, days: 14, nowMs: now });
  assert.equal(mined.tokensUsed, 0);
  assert.equal(mined.corrections.length, 1);
  assert.equal(mined.corrections[0].heard, 'whisper glow');
  assert.equal(mined.corrections[0].meant, 'Wispr Flow');
  assert.equal(mined.corrections[0].count, 2);
  assert.equal(mined.csv, 'whisper glow,Wispr Flow');
  assert.equal(mined.lexiconRules[0].pattern, '\\bwhisper glow\\b');
});

test('Wispr item 3: Personal OS snippets export produces 2-column CSV and 3-row test CSV', () => {
  const res = exportPersonalOsSnippets();
  assert.ok(res.snippets.length >= 4);
  assert.equal(res.testCsv.split('\n').length, 3);
  assert.ok(res.fullCsv.includes('pos brief,'));
});

test('Wispr item 4: post-meeting enrichment caps vocab at 300, fails open, and records timeline commitments', () => {
  const initial = Array.from({ length: 299 }, (_, i) => `Term_${i + 1}`);
  const vocab = updateMeetingVocab({ terms: initial }, ['term_1', 'Rohan Mehta', 'Acme Corp', 'rohan@acme.com', 'self', '99999']);
  assert.equal(vocab.terms.length, 300);
  assert.ok(vocab.terms.includes('Rohan Mehta'));
  assert.ok(vocab.terms.includes('Acme Corp'));
  assert.ok(!vocab.terms.includes('rohan@acme.com'));

  const meeting = {
    id: 'mtg_101',
    title: 'Acme Partnership Sync',
    attendees: ['Rohan Mehta'],
    summary: 'Aligned on rollout.\n\n## Next Steps\n- Send revised pricing sheet by Friday.\n- Share API sandbox credentials.',
  };

  // Fail open on MCP error
  const failOpen = enrichAndSyncMeeting(meeting, {
    mcpCall: () => { throw new Error('spoke offline'); },
  });
  assert.equal(failOpen.enriched, false);
  assert.equal(failOpen.synthesis.via, 'deterministic');
  assert.equal(failOpen.synthesis.commitments.length, 2);

  // Enriched success + timeline write
  const written = [];
  const ok = enrichAndSyncMeeting(meeting, {
    mcpCall: (tool) => {
      assert.equal(tool, 'get_meeting_participants_enriched');
      return {
        participants: [
          { name: 'Owner', role: 'self' },
          { name: 'Rohan Mehta', role: 'attendee', company: 'Acme Corp', title: 'VP Product' },
        ],
      };
    },
    recordTimeline: (entry) => {
      written.push(entry);
      return { matched: true, recorded: true };
    },
  });
  assert.equal(ok.enriched, true);
  assert.equal(ok.timeline.matched, 1);
  assert.equal(ok.timeline.recorded, 1);
  assert.equal(written[0].sourceId, 'call:wispr_mtg_101');
});

test('Wispr item 5: 20-min pre-meeting dossier writeback honors 10-25 min window, duplicate guard, and 4-bullet fallback', () => {
  const now = Date.parse('2026-12-22T14:00:00.000Z');
  const events = [
    { calendarId: 'evt_due', title: 'Linear PM Deep Dive', when: now + 15 * 60_000, with: ['Ananya Rao'] },
    { calendarId: 'evt_soon', title: 'Quick Standup', when: now + 5 * 60_000, with: ['Ananya Rao'] },
    { calendarId: 'evt_far', title: 'Evening Sync', when: now + 40 * 60_000, with: ['Ananya Rao'] },
    { calendarId: 'evt_solo', title: 'Focus Block', when: now + 15 * 60_000, with: [] },
    { calendarId: 'evt_dup', title: 'Duplicate Guard Call', when: now + 20 * 60_000, with: ['Ananya Rao'] },
  ];
  const calls = [];
  const mcpCall = (tool, args) => {
    calls.push([tool, args]);
    if (tool === 'get_meeting_by_calendar_id' && args.calendar_id === 'evt_dup') {
      return { content: '## Personal OS Pre-Meeting Brief\n\n- Already written' };
    }
    return { ok: true };
  };
  const res = runPreMeetingDossiers(events, {
    nowMs: now,
    mcpCall,
    contextReader: () => ({ role: 'Hiring Manager', openItems: ['Share roadmap memo'] }),
    summarizer: () => { throw new Error('offline'); },
    dryRun: false,
  });
  assert.equal(res.due, 2);
  assert.equal(res.prepped, 1);
  assert.equal(res.skippedDuplicate, 1);
  const bullets = res.items[0].brief.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(bullets.length, 4);
  assert.equal(calls.filter(([t]) => t === 'add_to_meeting_notes').length, 1);

  // Second pass is idempotent
  const second = runPreMeetingDossiers(events, { nowMs: now, sentIds: res.sentIds, mcpCall });
  assert.equal(second.due, 0);
  assert.equal(second.prepped, 0);
});

test('Wispr item 6: fast 0-token Wispr lookup matches meeting intents and rejects mutating queries', async () => {
  assert.deepEqual(matchWisprQuery('what was my last meeting'), { kind: 'recent', keywords: '' });
  assert.equal(matchWisprQuery('prep for my next meeting')?.kind, 'upcoming_prep');
  assert.equal(matchWisprQuery('what did we agree in the acme call')?.kind, 'discussed');
  assert.equal(matchWisprQuery('schedule a meeting with Rohan tomorrow'), null);

  const lookup = runFastWisprLookup('prep for my next meeting', {
    mcpCall: (tool) => {
      assert.equal(tool, 'list_upcoming_meetings');
      return { meetings: [{ title: 'Linear PM Deep Dive', start: '14:15', brief: 'Review roadmap memo' }] };
    },
  });
  assert.equal(lookup.tier, 0);
  assert.equal(lookup.tokensUsed, 0);
  assert.ok(lookup.answer.includes('Linear PM Deep Dive'));

  const registry = createCommandRegistry(createWisprSlashCommands({
    mcpCall: () => ({ meetings: [{ title: 'Acme Sync', start: '10:00', summary: 'Aligned on Q1 rollout.' }] }),
  }));
  const events = [];
  await dispatchRequest(
    { text: '/meeting what was my last meeting', context: null },
    (ev) => events.push(ev),
    new AbortController().signal,
    registry,
    () => { throw new Error('should not call fallback'); }
  );
  assert.equal(events[0].type, 'command');
  assert.equal(events[0].tokens, 0);
  assert.ok(events[1].text.includes('Acme Sync'));
});

test('Council / citizen composer hook builds room context, debate/tune payloads, and 0-token slash commands', async () => {
  assert.equal(normalizeCitizenId('mkm'), 'orchestrator');
  const actions = [];
  const council = createCouncilHook({
    room: 'build-architecture',
    projectSlug: 'input-engine',
    activeCitizens: ['orchestrator', 'build', 'research'],
    onAction: (ev) => actions.push(ev),
  });

  const ctx = council.getContext();
  assert.equal(ctx.room, 'build-architecture');
  assert.equal(ctx.projectSlug, 'input-engine');
  assert.deepEqual(ctx.activeCitizens, ['orchestrator', 'build', 'research']);

  const debate = council.buildDebatePayload('Compare SSE vs polling for live worker status');
  assert.equal(debate.endpoint, '/api/council/start');
  assert.deepEqual(debate.body.agents, ['orchestrator', 'build', 'research']);

  const tune = council.buildTunePersonaPayload('mkm', 'Keep summaries under 3 bullets');
  assert.equal(tune.body.agent, 'orchestrator');

  const registry = createCommandRegistry(council.getCommands());
  const events = [];
  await dispatchRequest(
    { text: '/council Should we ship a separate mobile app or keep the PWA?', context: { council: ctx } },
    (ev) => events.push(ev),
    new AbortController().signal,
    registry,
    () => { throw new Error('should not call fallback'); }
  );
  assert.equal(events[0].type, 'command');
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'council:start');
});
