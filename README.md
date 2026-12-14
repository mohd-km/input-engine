# Input Engine

A zero-dependency, drop-in conversational input engine that mounts onto any web container and gives users a natural messaging feel when talking to an AI agent.

**Live interactive showcase:** [input.mohammed-km.in](https://input.mohammed-km.in)

![Input Engine desktop interface](docs/screenshot-desktop.png)

## Why this exists

Most web apps bolt on a bare text box for AI features. You type a prompt, the page freezes or shows a generic spinner, and you have no idea whether your message was received, whether the agent is still thinking, or how to quote, edit, or retry a turn.

This repository is the standalone open-source edition adapted from the shared input engine Mohammed KM uses daily across 6 connected web apps ([Memory Hub](https://hub.mohammed-km.in), [Research Desk](https://desk.mohammed-km.in), [Build Pipeline](https://builder.mohammed-km.in), [People Network](https://people.mohammed-km.in), [Health Companion](https://fitness.mohammed-km.in), and [Personal Finance Tracker](https://finance.mohammed-km.in)) alongside 2 messaging channels ([Telegram Agent](https://telegram.mohammed-km.in) and [Discord Agent Desk](https://discord.mohammed-km.in)). Private account layers and internal bridges were stripped out so any developer can mount the core composer in minutes on a single machine with zero build step and zero cross-app dependencies.

## One shared loop across web apps, Telegram, and Discord

Every web app mounts the exact same `mountInputEngine` composer, while Telegram and Discord bots plug into the exact same request contract and context loop. In Discord, the command room and department channels give each conversation the right scope. Whether you send a message from a web dashboard, reply to a Telegram turn, or post in Discord, the agent receives the same structured payload and feels like messaging one teammate.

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

- **1-on-1 DM identity & presence:** Circular agent avatar with live status indicator in the header, speaker-grouped bubbles with circular agent and user avatars, and automatic date dividers (`Today`, `Yesterday`).
- **Deterministic slash commands**: Run common actions against app state and see a 0-token reply in the conversation.
- **Zero-jank streaming & delivery ticks:** In-place DOM patching during token deltas (no full-list flicker), sticky-bottom scroll with a floating jump-to-latest button, and clear sent, processing, delivered, and failed ticks.
- **Pluggable `getContext()` hook:** Automatically aggregates live app or channel state into `request.context` before each dispatch.
- **Individual message delete with 5-second Undo, in-chat search, History drawer, and two-tap Clear:** Delete single messages or replies with instant Undo, filter loaded messages at 0ms, browse archived threads, or tap Clear twice to start fresh.
- **Haptic slide-to-reply & clickable quote jump:** Swipe right on any bubble (with subtle mobile haptic feedback) or click Reply to quote it; tap any quote bar to jump back to and highlight the original message.
- **Edit sent message, one-tap Copy, and Retry:** Revise an earlier prompt to re-run from that point, copy any message or reply in one tap, or retry a failed turn.
- **File and image attachments:** Attach files through the `+` button, clipboard paste, or drag and drop, with client-side size and count validation.
- **Optional mode pill and model/effort selector:** Add app-specific toggles such as `Ask | Modify`, model pickers, and effort selectors in one config object.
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
  import { mountInputEngine, createHttpAdapter } from './src/input-engine.js';

  mountInputEngine(document.getElementById('agent-chat'), {
    title: 'Research Desk',
    modes: ['Ask', 'Synthesize'],
    models: ['auto', 'claude', 'codex', 'gemini'],
    efforts: ['Fast', 'Balanced', 'Deep'],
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

## Ecosystem

[Digital Brain Architecture](https://brain.mohammed-km.in/) maps both workflows.

In the connected system, one tap on the Three-Bar Pulse button in [Input Engine](https://input.mohammed-km.in/) morphs in-place into the [Live Voice Assistant](https://talk.mohammed-km.in/) liquid-silver WebRTC orb with active app context preloaded, while [Call Agent](https://call.mohammed-km.in/) handles three-lane PSTN phone calls with unified call + WhatsApp contact memory.

[Memory Hub](https://hub.mohammed-km.in/), [Research Desk](https://desk.mohammed-km.in/) and [Build Pipeline](https://builder.mohammed-km.in/) share a cross-app Hub and quick-task routing. One Idea Recommendation Engine suggests tasks, projects, research and builds.

Each open-source edition runs independently.

Input Engine is part of a set of standalone open-source tools released alongside their interactive showcases:

| Tool | Interactive Showcase | Source |
|---|---|---|
| Input Engine | [input.mohammed-km.in](https://input.mohammed-km.in) | [mohd-km/input-engine](https://github.com/mohd-km/input-engine) |
| Memory Hub | [hub.mohammed-km.in](https://hub.mohammed-km.in) | [mohd-km/memory-hub](https://github.com/mohd-km/memory-hub) |
| Research Desk | [desk.mohammed-km.in](https://desk.mohammed-km.in) | [mohd-km/research-desk](https://github.com/mohd-km/research-desk) |
| Build Pipeline | [builder.mohammed-km.in](https://builder.mohammed-km.in) | [mohd-km/build-pipeline](https://github.com/mohd-km/build-pipeline) |
| People Network | [people.mohammed-km.in](https://people.mohammed-km.in) | [mohd-km/people-network](https://github.com/mohd-km/people-network) |
| Health Companion | [fitness.mohammed-km.in](https://fitness.mohammed-km.in) | [mohd-km/health-companion](https://github.com/mohd-km/health-companion) |
| Personal Finance Tracker | [finance.mohammed-km.in](https://finance.mohammed-km.in) | [mohd-km/finance-tracker](https://github.com/mohd-km/finance-tracker) |
| Telegram Agent | [telegram.mohammed-km.in](https://telegram.mohammed-km.in) | [mohd-km/telegram-agent](https://github.com/mohd-km/telegram-agent) |
| Discord Agent Desk | [discord.mohammed-km.in](https://discord.mohammed-km.in) | [mohd-km/discord-agent](https://github.com/mohd-km/discord-agent) |

## License

MIT. See [LICENSE](LICENSE).
