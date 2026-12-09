# Input Engine

A zero-dependency, drop-in conversational input engine that mounts onto any web container and gives users a natural messaging feel when talking to an AI agent.

**Live interactive showcase:** [input.mohammed-km.in](https://input.mohammed-km.in)

![Input Engine desktop interface](docs/screenshot-desktop.png)

## Why this exists

Most web apps bolt on a bare text box for AI features. You type a prompt, the page freezes or shows a generic spinner, and you have no idea whether your message was received, whether the agent is still thinking, or how to quote, edit, or retry a turn.

This repository is the standalone open-source edition adapted from the shared input engine Mohammed KM uses daily across his personal apps (Memory Hub, Build Pipeline, Research Desk, People Network, Health Companion, and Finance Tracker). Private account layers and internal bridges were stripped out so any developer can mount the core composer in minutes on a single machine with zero build step.

## What it ships with

- **Delivery ticks and live progress strip:** Clear sent, processing, delivered, and failed states on every user message, plus a live progress bar with a Stop button while the agent works.
- **Full-screen History drawer and two-tap Clear:** Browse archived threads, reopen any conversation, or tap Clear twice to start fresh without losing past work.
- **Swipe or button quoted replies:** Swipe right on any bubble (or click Reply) to quote a specific turn in your next prompt.
- **Edit sent message and one-tap Retry:** Revise an earlier prompt to re-run from that point, or retry a failed turn with one click.
- **File and image attachments:** Attach files through the `+` button, clipboard paste, or drag and drop, with client-side size and count validation.
- **Optional mode pill and model/effort selector:** Add app-specific toggles such as `Ask | Modify`, model pickers, and effort selectors in one config object.
- **Pluggable backends:** Works out of the box with local coding CLIs (`claude`, `codex`, `gemini`, `agy`), standard LLM API keys (OpenAI, Anthropic, Gemini), or a browser-only simulated demo adapter.

## Architecture

```mermaid
flowchart LR
  Host[Host Web App Container] --> UI[mountInputEngine\nsrc/input-engine.js]
  UI --> Core[State & Delivery Store\nsrc/core.js]
  UI --> Adapter[Pluggable Adapter\nsrc/adapters.js]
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

Import `mountInputEngine` directly as an ES module and attach it to any container element:

```html
<div id="agent-chat" style="height: 600px;"></div>
<script type="module">
  import { mountInputEngine, createHttpAdapter } from './src/input-engine.js';

  mountInputEngine(document.getElementById('agent-chat'), {
    title: 'Research Desk',
    modes: ['Ask', 'Modify'],
    models: ['auto', 'claude', 'codex', 'gemini'],
    efforts: ['Fast', 'Balanced', 'Deep'],
    adapter: createHttpAdapter({ endpoint: '/api/chat' }),
  });
</script>
```

You can also pass your own adapter object implementing `async send(request, emit, signal)` and emit `{ type: 'accepted' }`, `{ type: 'progress', label, percent }`, `{ type: 'delta', text }`, `{ type: 'done' }`, or `{ type: 'error', message }`.

## Optional cloud VPS node

Input Engine runs locally on one PC with zero cloud setup. If you want to reach your local CLI agent from a phone or another laptop, run `node server/index.js` on a private VPS or home server behind Tailscale Serve or HTTPS reverse proxy, and point `createHttpAdapter({ endpoint })` at that URL.

## Ecosystem

Input Engine is part of a set of standalone open-source tools released alongside their interactive showcases:

| Tool | Interactive Showcase | Source |
|---|---|---|
| Input Engine | [input.mohammed-km.in](https://input.mohammed-km.in) | [mohd-km/input-engine](https://github.com/mohd-km/input-engine) |
| Memory Hub | [hub.mohammed-km.in](https://hub.mohammed-km.in) | [mohd-km/memory-hub](https://github.com/mohd-km/memory-hub) |
| Build Pipeline | [builder.mohammed-km.in](https://builder.mohammed-km.in) | [mohd-km/build-pipeline](https://github.com/mohd-km/build-pipeline) |
| Research Desk | [desk.mohammed-km.in](https://desk.mohammed-km.in) | [mohd-km/research-desk](https://github.com/mohd-km/research-desk) |
| People Network | [people.mohammed-km.in](https://people.mohammed-km.in) | [mohd-km/people-network](https://github.com/mohd-km/people-network) |
| Health Companion | [fitness.mohammed-km.in](https://fitness.mohammed-km.in) | [mohd-km/health-companion](https://github.com/mohd-km/health-companion) |
| Finance Tracker | [finance.mohammed-km.in](https://finance.mohammed-km.in) | [mohd-km/finance-tracker](https://github.com/mohd-km/finance-tracker) |

## License

MIT. See [LICENSE](LICENSE).
