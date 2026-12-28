# Input Engine

A zero-dependency, drop-in conversational input engine that mounts onto any web container and gives users a natural messaging feel when talking to an AI agent.

**Live interactive showcase:** [input.mohammed-km.in](https://input.mohammed-km.in)

![Input Engine desktop interface](docs/screenshot-desktop.png)

## Why this exists

Most web apps bolt on a bare text box for AI features. You type a prompt, the page freezes or shows a generic spinner, and you have no idea whether your message was received, whether the agent is still thinking, or how to quote, edit, or retry a turn.

This is a standalone composer and chat server. The examples below show web apps using the same routing and context concepts, including [Memory Hub](https://hub.mohammed-km.in), [Research Desk](https://desk.mohammed-km.in), [Build Pipeline](https://builder.mohammed-km.in), [People Network](https://people.mohammed-km.in), [Health Companion](https://fitness.mohammed-km.in), and [Personal Finance Tracker](https://finance.mohammed-km.in), and two optional messaging clients ([Telegram Agent](https://telegram.mohammed-km.in) and [Discord Agent Desk](https://discord.mohammed-km.in)). Private account layers and internal bridges were stripped out so any developer can mount the core composer in minutes on a single machine with zero build step and zero cross-app dependencies.

## One shared loop across web apps, Telegram, and Discord

Web apps can mount `mountInputEngine`. Telegram Agent and Discord Agent can opt into the same NDJSON chat endpoint by setting `LLM_PROVIDER=input-engine` or `AGENT_RUNNER=input-engine`, respectively. Set `INPUT_ENGINE_URL` (for example `http://127.0.0.1:4310/api/chat`) on each bot. For server-side calls that require authentication, set `INPUT_ENGINE_API_TOKEN` on the server and bots. Serve remote calls over a private HTTPS endpoint.

Discord sends one scope per department or project room. Telegram sends a chat scope and includes only explicitly referenced prior turns. Each client owns its history. Sharing an endpoint shares the backend and run events. An app that needs a common transcript must integrate its own shared store.

## Per-app context aggregation (`getContext`)

Each host surface passes a pluggable `getContext()` hook into `mountInputEngine`. Right before a turn dispatches to your local CLI agent or LLM API key, Input Engine calls `getContext()` (sync or async) and attaches the returned object as `request.context`.

| Surface | Example Aggregated Context | Live Showcase |
|---|---|---|
| Memory Hub | Live queue count, pending approvals, active task focus | [hub.mohammed-km.in](https://hub.mohammed-km.in) |
| Research Desk | Active report title, open section, cited sources | [desk.mohammed-km.in](https://desk.mohammed-km.in) |
| Build Pipeline | Active project repo, branch, latest build status | [builder.mohammed-km.in](https://builder.mohammed-km.in) |
| People Network | Active person profile, recent thread, open follow-up | [people.mohammed-km.in](https://people.mohammed-km.in) |
| Health Companion | Today's workout log, sleep metrics, recovery status | [fitness.mohammed-km.in](https://fitness.mohammed-km.in) |
| Personal Finance Tracker | Active month budget, spend totals, selected category | [finance.mohammed-km.in](https://finance.mohammed-km.in) |
| Telegram Agent | Active chat thread, reply-to message ID, quick command | [telegram.mohammed-km.in](https://telegram.mohammed-km.in) |
| Discord Agent Desk | Command room and department channels | [discord.mohammed-km.in](https://discord.mohammed-km.in) |

## What it ships with

- **Adaptive routing UX:** Clean `Auto` default at the top plus 2-tap opt-in `Mode` (`Fast` | `Think`) and `Node` (`Cloud` | `PC`), showing concise trigger labels (`Auto`, `Fast`, `Think`, `PC`, `Think · PC`).
- **First-class `scopeKey` chat isolation & per-context drafts:** Every project, document, or person gets an isolated thread, history, and saved unsent draft via `scopeKey` (`setScope(scopeKey)`), persisted separately and sent in every request payload.
- **Curved Ask / Modify mode toggle:** Pass `enableModeToggle: true` to show a compact rounded **Ask / Modify** pill inside the composer box. **Ask** marks the turn read-only (`interactionMode: 'ask'`) while **Modify** signals an edit turn (`interactionMode: 'modify'`), keeping unsent drafts intact when switching contexts.
- **Universal in-flight Stop/abort hook:** Cancel any streaming turn from the progress bar or via `engine.stop()` / `POST /api/stop`, preserving partial output cleanly and triggering `onStop`.
- **SSE `live_event` stream hook:** Plug in `createLiveEventStream({ endpoint: '/api/live-events' })` or `liveEventEndpoint` to stream real-time worker/server status updates into the composer presence bar.
- **Custom in-app confirmation modals:** Accessible in-app `role="dialog"` confirmations for Clear and Delete All History (zero native `window.confirm` or `window.alert` dialogs), plus `engine.confirm(...)`.
- **Provider-agnostic live-voice adapter:** `createLiveVoiceAdapter` supports Gemini Live primary with automatic ElevenLabs fallback, `pointerdown` scope-keyed prefetch, and mid-call context switching.
- **1-on-1 DM identity & presence:** Circular agent avatar with live status indicator in the header, speaker-grouped bubbles with circular agent and user avatars, and automatic date dividers (`Today`, `Yesterday`).
- **Deterministic slash commands**: Run common actions against app state and see a 0-token reply in the conversation.
- **Zero-jank streaming & delivery ticks:** In-place DOM patching during token deltas (no full-list flicker), sticky-bottom scroll with a floating jump-to-latest button, and clear sent, processing, delivered, and failed ticks.
- **Pluggable `getContext()` hook & Council/citizen composer hook:** Automatically aggregates live app or channel state into `request.context` before each dispatch, and accepts an optional `council: createCouncilHook(...)` hook to attach active Council room scope, citizen worldviews/lessons, debate triggers, and persona tuning (`/citizens`, `/council`, `/tune`) aligned with [Agent Council](https://council.mohammed-km.in).
- **Wispr Flow Digital Brain 6-item integration pattern (`src/wispr-flow.js`):** Portable, zero-dependency helpers for read-only dictionary CSV sync, nightly 0-token dictation correction mining, Personal OS snippets export, post-meeting enrichment with rolling 300-term meeting vocabulary and contact-timeline commitments, 20-minute pre-meeting dossier writeback, and fast 0-token Wispr meeting lookup (`/meeting`, `/snippets`).
- **Individual message delete with 5-second Undo, in-chat search, and History drawer:** Delete single messages or replies with instant Undo, filter loaded messages at 0ms, and browse archived threads per scope.
- **Haptic slide-to-reply, clickable quote jump, Edit, Copy, Retry, and file attachments:** Full messaging ergonomics out of the box with zero runtime dependencies.
- **Pluggable backends:** Works out of the box with local coding CLIs (`claude`, `codex`, `gemini`, `agy`), standard LLM API keys (OpenAI, Anthropic, Gemini), or a browser-only simulated demo adapter.

## Architecture

```mermaid
flowchart LR
  Web[6 Connected Web Apps\nHub · Desk · Build · People · Health · Finance] --> UI[mountInputEngine\nsrc/input-engine.js]
  Chat[2 Messaging Channels\nTelegram · Discord] --> Adapter
  UI --> Ctx[getContext Hook\nPer-App Context Aggregation]
  Ctx --> Core[State & Delivery Store\nsrc/core.js]
  Core --> Adapter[Pluggable Adapter\nsrc/adapters.js]
  Adapter -->|Browser Demo| Demo[createDemoAdapter]
  Adapter -->|NDJSON Stream| Server[Node Bridge\nserver/index.js]
  Server --> CLI[Local Coding CLIs\nclaude / codex / gemini / agy]
  Server --> API[LLM APIs\nOpenAI / Anthropic / Gemini]
```

## Quick start

Requires Node.js 18 or newer. No `npm install` is needed because there are zero runtime dependencies.

```bash
git clone https://github.com/mohd-km/input-engine.git
cd input-engine
npm run setup
npm run demo
```

Open `http://127.0.0.1:4310` in your browser. If you have `claude`, `codex`, `gemini`, or `agy` installed on your PATH, `INPUT_ENGINE_BACKEND=auto` picks it up automatically. Otherwise it falls back to local demo mode so you can test every interaction right away.

Run the test suite:

```bash
npm test
```

## Drop-in usage in your web app

Import `mountInputEngine` directly as an ES module, attach it to any container element, and pass `getContext()` so every prompt carries live app state:

```html
<div id="agent-chat" style="height: 600px;"></div>
<script type="module">
  import { mountInputEngine, createHttpAdapter, createLiveVoiceAdapter } from './src/input-engine.js';

  const engine = mountInputEngine(document.getElementById('agent-chat'), {
    title: 'Research Desk',
    scopeKey: 'report:battery-thermal',
    enableOptionARouting: true,
    liveEventEndpoint: '/api/live-events',
    liveVoice: createLiveVoiceAdapter({
      primary: 'gemini-live',
      fallback: 'elevenlabs',
      getContext: (scopeKey) => ({ scopeKey, surface: 'research-desk' }),
    }),
    onStop: ({ messageId, scopeKey }) => {
      fetch('/api/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId, scopeKey }),
      }).catch(() => {});
    },
    getContext: () => ({
      surface: 'research-desk',
      activeReport: 'LFP vs NMC Thermal Aging',
      activeSection: 'Fleet Cycle Data',
      citedSources: 6,
    }),
    commands: [{
      name: '/status',
      description: 'Show the active report',
      run: (_args, ctx) => `Open report: ${ctx.activeReport}`,
    }],
    adapter: createHttpAdapter({ endpoint: '/api/chat' }),
  });

  // Switch isolated chat scope when the user opens another document or project:
  // engine.setScope('project:memory-hub');
</script>
```

You can also pass your own adapter object implementing `async send(request, emit, signal)` where `request.context` holds the aggregated context object, and emit `{ type: 'accepted' }`, `{ type: 'progress', label, percent }`, `{ type: 'delta', text }`, `{ type: 'done' }`, or `{ type: 'error', message }`.

## One-tap voice callback

Set `voiceCallback` to add the Live Voice waveform button. Pass a server-issued `requestId`, a
`getContext()` hook that identifies the current app view or selected item, and
an async `request(payload)` function that hands the request to your own server.
The payload includes `requestId`, `noRedial: true`, and the approved context
fields `app`, `surface`, and `subjectId`. The app identifier is required.
Use short identifiers for these fields. Your server can look up the selected
item after authenticating the request.

Composers in the same browser tab submit a request ID once, including after a reload when browser storage is available.
Have your server reserve that ID before dialing and refuse duplicate requests
across tabs and reloads. Supply a fresh ID for a new intentional call after the
previous request is resolved. The local demo simulates accepting a callback.

Use the Switch agent button inside the message box to open mode, model and
effort controls. The button appears when the host supplies those options.

## Deterministic slash commands

Type `/` at the start of the message or click the lightning button next to Send. The picker runs a command as soon as you select it. Set `requiresArgs: true` to fill in the command and leave the cursor ready for arguments. Registering any commands adds `/help` automatically.

Each entry takes a unique `name`, a short `description`, and `run(args, ctx)`. Names are case-insensitive. The handler receives the remaining text as a trimmed string and the same app context object that `getContext()` provides (or `null`). Return a string or a promise of a string. An unregistered command goes through the normal adapter. If a registered handler fails, the composer shows the error and offers Retry.

The reply shows `0 tokens · Instant`. Use `onEvent(event, request)` to check for `{ type: 'command', command: '/status', ms: 0, tokens: 0 }`. The `ms` field measures the handler's elapsed time in milliseconds. Use local, model-free code in both the handler and the context hook to keep the whole turn at zero model tokens.

The Node bridge can register its own commands for HTTP clients and bots. Its registry runs before CLI or API dispatch and sends the same `command` event over NDJSON, followed by `done` with the reply. The browser picker lists the browser's registry.

```js
import { createServer } from './server/index.js';

createServer({
  commands: [{
    name: '/ping',
    description: 'Check whether the server is responding',
    run: () => 'Server is ready.',
  }],
}).listen(4310, '127.0.0.1');
```

With `npm run demo`, try `/status` and `/wordcount local commands` in the browser picker. With HTTP Bridge selected, type `/ping` to try the server registry.

## Optional cloud VPS node

Input Engine runs locally on one PC with zero cloud setup. If you want to reach your local CLI agent from a phone, Telegram bot, Discord bot, or another laptop, run `node server/index.js` on a private VPS or home server behind Tailscale Serve or an HTTPS reverse proxy, and point `createHttpAdapter({ endpoint })` at that URL.

## Wispr Flow Digital Brain integration (6-item pattern)

Import the portable helpers from `./src/wispr-flow.js` (or `input-engine/wispr-flow`) to connect desktop dictation and meeting notes (for example on a local machine and a cloud worker) to your Digital Brain without ever writing directly to Wispr Flow's live SQLite database:

1. **Dictionary sync & 3-row safe CSV export (`buildDictionaryExport`)**: Collects vocabulary from entities, projects, tools, and rolling meeting vocabulary, filters common-word collisions, emails, URLs, and numbers, and outputs a 3-row test CSV alongside the full headerless CSV.
2. **Nightly 0-token correction miner (`mineDictationCorrections`)**: Runs a deterministic word-level diff on read-only dictation history (`formattedText` vs `editedText`), skips full rewrites (>3 changed words) and collisions, and emits 2-column `heard,meant` CSV rows plus regex-escaped lexicon rules at zero model tokens.
3. **Personal OS snippets (`exportPersonalOsSnippets`)**: Exports curated `[trigger, expansion]` snippet packs (with a 3-row test CSV) for recurring Digital Brain briefs, Council prompts, and follow-ups.
4. **Post-meeting enrichment + contact-timeline commitments (`enrichAndSyncMeeting`, `updateMeetingVocab`)**: Calls `get_meeting_participants_enriched` (failing open on error), caps rolling meeting vocabulary at the 300 most recent terms, extracts deterministic next-step commitments, and records matched external contacts to a contact timeline.
5. **20-min pre-meeting dossier writeback (`runPreMeetingDossiers`)**: Checks upcoming multi-attendee meetings in a 10-to-25-minute window, skips solo blocks and already-noted meetings via `get_meeting_by_calendar_id`, builds a 4-bullet pre-meeting brief with deterministic fallback, and writes once via `add_to_meeting_notes`.
6. **Fast 0-token Wispr lookup (`matchWisprQuery`, `runFastWisprLookup`, `createWisprSlashCommands`)**: Matches `recent`, `discussed`, and `upcoming_prep` meeting questions while rejecting mutating verbs, and returns concise spoken/text answers via `/meeting` and `/snippets`.

## Council / citizen composer hook

Connect any mounted Input Engine composer to a multi-citizen Council room (as explored in [Agent Council](https://council.mohammed-km.in)) by passing `council: createCouncilHook({ room, projectSlug })` into `mountInputEngine`. Every dispatched turn automatically includes `request.context.council` (room, project slug, active citizens, and available actions), and `council.getCommands()` registers 0-token `/citizens`, `/council`, and `/tune` commands for inspecting worldviews and lessons, queueing room-scoped debates, and staging persona updates.

## Interconnections across the ecosystem

[Digital Brain Architecture](https://brain.mohammed-km.in/) maps how every standalone tool plugs into the same input and context loop, alongside [Agent Council](https://council.mohammed-km.in) for multi-citizen Council rooms and persona governance. Every repo runs independently on a single machine, and you can connect any subset by pointing `createHttpAdapter({ endpoint })`, `liveEventEndpoint`, `scopeKey`, `council`, and `liveVoice` at your chosen sibling tools:

| Connected Tool | How It Connects with Input Engine | Interactive Showcase | Source |
|---|---|---|---|
| **Agent Council** | Supplies multi-citizen Council rooms, worldviews, lessons, and persona tuning via `createCouncilHook` | [council.mohammed-km.in](https://council.mohammed-km.in) | [mohd-km/agent-council](https://github.com/mohd-km/agent-council) |
| **Memory Hub** | Implements scoped chat, live events and Stop through its own app server | [hub.mohammed-km.in](https://hub.mohammed-km.in) | [mohd-km/memory-hub](https://github.com/mohd-km/memory-hub) |
| **Research Desk** | Implements report-specific Ask and Modify threads in its own app server | [desk.mohammed-km.in](https://desk.mohammed-km.in) | [mohd-km/research-desk](https://github.com/mohd-km/research-desk) |
| **Build Pipeline** | Uses adaptive routing (`Auto` / `Fast` / `Think` / `PC` / `Think · PC`) to route code diffs to Cloud or PC workers | [builder.mohammed-km.in](https://builder.mohammed-km.in) | [mohd-km/build-pipeline](https://github.com/mohd-km/build-pipeline) |
| **People Network** | Implements separate Personal and project chats with adaptive routing | [people.mohammed-km.in](https://people.mohammed-km.in) | [mohd-km/people-network](https://github.com/mohd-km/people-network) |
| **Personal Finance Tracker** | Attaches active month budget, spend totals, and category focus via `getContext()` with zero-token `/budget` commands | [finance.mohammed-km.in](https://finance.mohammed-km.in) | [mohd-km/finance-tracker](https://github.com/mohd-km/finance-tracker) |
| **Health Companion** | Uses an embedded composer with an app-specific health chat endpoint | [fitness.mohammed-km.in](https://fitness.mohammed-km.in) | [mohd-km/health-companion](https://github.com/mohd-km/health-companion) |
| **Live Voice Assistant** | One tap on the Three-Bar Pulse button hands off active `scopeKey` context into Gemini Live primary with ElevenLabs fallback | [talk.mohammed-km.in](https://talk.mohammed-km.in) | [mohd-km/live-voice-assistant](https://github.com/mohd-km/live-voice-assistant) |
| **Telegram Agent** | Optional NDJSON runner with reply context and cancellation | [telegram.mohammed-km.in](https://telegram.mohammed-km.in) | [mohd-km/telegram-agent](https://github.com/mohd-km/telegram-agent) |
| **Discord Agent Desk** | Optional NDJSON runner with scoped department and project turns | [discord.mohammed-km.in](https://discord.mohammed-km.in) | [mohd-km/discord-agent](https://github.com/mohd-km/discord-agent) |

## License

MIT. See [LICENSE](LICENSE).

### Opt-in Cloud and PC workers

Set `INPUT_ENGINE_CLOUD_WORKER_URL` or `INPUT_ENGINE_PC_WORKER_URL` to an [Agent Engine](https://github.com/mohd-km/agent-engine) worker’s private `/run` URL and set the matching `_WORKER_TOKEN` to that worker’s token. Auto node selection still uses the local backend. A selected worker receives the effort mode, selected scope and prompt context. Local slash commands still run before routing. Stop cancels Input Engine’s wait for the worker result. Agent Engine owns execution and may finish that job after the client disconnects.
