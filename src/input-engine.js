// Input Engine: a drop-in, zero-dependency chat composer for talking to an AI agent.
// mountInputEngine(container, options) renders the whole experience inside `container`.

import {
  DELIVERY_STATES, DEFAULT_LIMITS, buildRequest, createStore, escapeHtml,
  createCommandRegistry, dispatchRequest, formatBytes, formatRoutingLabel, makeId,
  normalizeInteractionMode, normalizeRouting, normalizeScopeKey, renderRichText, summarize, validateAttachment,
} from './core.js';
import { createDemoAdapter, createLiveEventStream } from './adapters.js';
import { createLiveVoiceAdapter } from './live-voice-adapter.js';
import { createVoiceCallback } from './voice-callback.js';

export { createDemoAdapter, createHttpAdapter, createLiveEventStream } from './adapters.js';
export { createLiveVoiceAdapter, LIVE_VOICE_PROVIDERS } from './live-voice-adapter.js';
export { createStore, formatRoutingLabel, INTERACTION_MODES, normalizeInteractionMode, normalizeRouting, normalizeScopeKey, renderRichText, DELIVERY_STATES } from './core.js';
export {
  MAX_MEETING_VOCAB_TERMS, PREREAD_HEADING, COMMON_WORD_COLLISIONS, DEFAULT_PERSONAL_OS_SNIPPETS,
  buildDictionaryExport, mineDictationCorrections, exportPersonalOsSnippets,
  updateMeetingVocab, extractCommitments, enrichAndSyncMeeting,
  buildDeterministicPreMeetingBrief, runPreMeetingDossiers,
  matchWisprQuery, formatWisprSpokenAnswer, runFastWisprLookup, createWisprSlashCommands,
} from './wispr-flow.js';
export { DEFAULT_COUNCIL_CITIZENS, normalizeCitizenId, createCouncilHook } from './council-hook.js';
export {
  applyViewerLayout, createFastAnswerRegistry, decomposeRequest, resolveViewerContext, tryFastAnswer, withAutoParallel, withFastAnswer,
} from './front-door.js';
export { inboundChannels, normalizeInbound, registerInboundAdapter } from './inbound.js';

const STYLE_ID = 'input-engine-style';

export const INPUT_ENGINE_CSS = `
.ie-root{--ie-bg:#ffffff;--ie-surface:#fafaf9;--ie-ink:#111111;--ie-muted:#5f5f5c;--ie-line:#e5e5e3;--ie-line-strong:#cfcfc9;--ie-accent:#0f6b5e;--ie-accent-ink:#ffffff;--ie-accent-soft:#eef6f4;--ie-user:#e9f4f1;--ie-danger:#b42334;--ie-danger-soft:#fdf2f3;--ie-radius:16px;--ie-shadow:0 1px 2px rgba(17,17,17,.04),0 6px 18px rgba(17,17,17,.05);
  position:relative;display:flex;flex-direction:column;height:100%;min-height:420px;background:var(--ie-bg);color:var(--ie-ink);border:1px solid var(--ie-line);border-radius:var(--ie-radius);overflow:hidden;font:inherit;font-size:14.5px;line-height:1.5;box-sizing:border-box}
.ie-root *,.ie-root *::before,.ie-root *::after{box-sizing:border-box}
.ie-root button,.ie-root textarea,.ie-root select{font:inherit;color:inherit}
.ie-root[data-ie-theme=dark]{--ie-bg:#141417;--ie-surface:#1c1c21;--ie-ink:#f4f4f5;--ie-muted:#a1a1a8;--ie-line:#2e2e36;--ie-line-strong:#45454f;--ie-accent:#3fb5a3;--ie-accent-ink:#06201c;--ie-accent-soft:#183531;--ie-user:#1d3430;--ie-danger:#f0717f;--ie-danger-soft:#3a1d22}
.ie-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px 10px 14px;border-bottom:1px solid var(--ie-line);background:var(--ie-bg)}
.ie-title{display:flex;align-items:center;gap:9px;min-width:0}
.ie-head-avatar{position:relative;width:32px;height:32px;flex:0 0 32px;border-radius:999px;background:var(--ie-accent);color:var(--ie-accent-ink);display:inline-flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;overflow:visible}
.ie-head-avatar img{width:32px;height:32px;border-radius:999px;object-fit:cover;display:block;border:1px solid var(--ie-line)}
.ie-head-avatar .ie-dot{position:absolute;right:-1px;bottom:-1px;width:9px;height:9px;border:2px solid var(--ie-bg);background:#22c55e}
.ie-root[data-busy=true] .ie-head-avatar .ie-dot{background:var(--ie-accent)}
.ie-title-stack{display:flex;flex-direction:column;min-width:0;line-height:1.2}
.ie-title-text{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ie-presence{font-size:11.5px;color:var(--ie-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ie-root[data-busy=true] .ie-presence{color:var(--ie-accent);font-weight:500}
.ie-search-bar{display:flex;align-items:center;gap:8px;padding:7px 12px;border-bottom:1px solid var(--ie-line);background:var(--ie-bg)}
.ie-search-bar[hidden]{display:none}
.ie-search-input{flex:1 1 auto;min-width:0;height:32px;padding:0 11px;border-radius:999px;border:1px solid var(--ie-line);background:var(--ie-surface);font-size:13px;outline:none}
.ie-search-input:focus{border-color:var(--ie-accent)}
.ie-search-count{font-size:11.5px;color:var(--ie-muted);white-space:nowrap}
.ie-date-sep{align-self:center;margin:6px 0 2px;padding:2px 10px;border-radius:999px;background:rgba(17,17,17,.06);color:var(--ie-muted);font-size:11px;font-weight:600}
.ie-root[data-ie-theme=dark] .ie-date-sep{background:rgba(255,255,255,.08)}
.ie-msg-line{display:flex;align-items:flex-end;gap:7px;max-width:100%;min-width:0}
.ie-msg[data-role=user] .ie-msg-line{flex-direction:row-reverse}
.ie-msg[data-grouped=true]{margin-top:-6px}
.ie-avatar{width:24px;height:24px;min-width:24px;border-radius:999px;overflow:hidden;flex:0 0 24px;display:inline-flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:700;background:var(--ie-accent-soft);color:var(--ie-accent);border:1px solid var(--ie-line)}
.ie-msg[data-role=user] .ie-avatar{background:var(--ie-ink);color:var(--ie-bg);border-color:transparent}
.ie-avatar img{width:100%;height:100%;object-fit:cover;display:block}
.ie-avatar-spacer{width:24px;min-width:24px;flex:0 0 24px}
.ie-msg[data-role=agent] .ie-actions{padding-left:31px}
.ie-msg[data-role=user] .ie-actions{padding-right:31px}
.ie-quote[data-ie-jump]{cursor:pointer}
.ie-quote[data-ie-jump]:hover{background:rgba(15,107,94,.13)}
.ie-msg[data-highlight=true] .ie-bubble{box-shadow:0 0 0 2.5px var(--ie-accent)}
.ie-act[data-ie-delete]:hover{color:var(--ie-danger);background:var(--ie-danger-soft)}
.ie-jump{position:absolute;right:14px;bottom:112px;z-index:2;width:34px;height:34px;border-radius:999px;border:1px solid var(--ie-line);background:var(--ie-bg);color:var(--ie-ink);box-shadow:var(--ie-shadow);display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.ie-jump[hidden]{display:none}
.ie-jump:hover{border-color:var(--ie-accent);color:var(--ie-accent)}
.ie-jump svg{width:15px;height:15px}
.ie-toast{position:absolute;left:50%;bottom:110px;transform:translateX(-50%);z-index:4;display:inline-flex;align-items:center;gap:10px;padding:7px 13px;border-radius:999px;background:var(--ie-ink);color:var(--ie-bg);font-size:12.5px;font-weight:600;box-shadow:0 6px 18px rgba(0,0,0,.22)}
.ie-toast[hidden]{display:none}
.ie-toast-undo{border:0;background:transparent;color:#38bdf8;font:inherit;font-weight:700;cursor:pointer;padding:0 2px}
.ie-badge{font-size:11.5px;font-weight:600;color:var(--ie-accent);background:var(--ie-accent-soft);border-radius:999px;padding:2px 8px;white-space:nowrap}
.ie-dot{width:8px;height:8px;border-radius:50%;background:var(--ie-accent);flex:0 0 auto}
.ie-root[data-busy=true] .ie-dot{animation:ie-pulse 1.1s ease-in-out infinite}
.ie-head-actions{display:flex;gap:6px;flex:0 0 auto}
.ie-ghost{min-height:34px;padding:6px 11px;border:1px solid var(--ie-line);border-radius:999px;background:var(--ie-bg);font-size:13px;font-weight:500;cursor:pointer;display:inline-flex;align-items:center;gap:6px;transition:border-color .15s,background-color .15s,color .15s}
.ie-ghost:hover{border-color:var(--ie-line-strong);background:var(--ie-surface)}
.ie-ghost[data-armed=true]{border-color:var(--ie-danger);background:var(--ie-danger-soft);color:var(--ie-danger)}
.ie-ghost svg,.ie-icon-btn svg,.ie-act svg{width:15px;height:15px;flex:0 0 auto}
.ie-stream{flex:1 1 auto;overflow-y:auto;overflow-x:hidden;padding:16px 14px 10px;display:flex;flex-direction:column;gap:10px;background:var(--ie-surface);overscroll-behavior:contain}
.ie-empty{margin:auto;max-width:420px;text-align:center;color:var(--ie-muted);padding:18px 8px}
.ie-empty p{margin:0 0 12px}
.ie-suggestions{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.ie-suggestion{border:1px solid var(--ie-line);background:var(--ie-bg);border-radius:999px;padding:7px 12px;font-size:13px;cursor:pointer}
.ie-suggestion:hover{border-color:var(--ie-accent);color:var(--ie-accent)}
.ie-msg{display:flex;flex-direction:column;max-width:min(86%,640px);touch-action:pan-y;position:relative}
.ie-msg[data-role=user]{align-self:flex-end;align-items:flex-end}
.ie-msg[data-role=agent]{align-self:flex-start;align-items:flex-start}
.ie-bubble{position:relative;padding:9px 12px 7px;border-radius:14px;background:var(--ie-bg);border:1px solid var(--ie-line);box-shadow:0 1px 1px rgba(17,17,17,.03);overflow-wrap:anywhere;transition:transform .18s cubic-bezier(.22,1,.36,1)}
.ie-msg[data-role=user] .ie-bubble{background:var(--ie-user);border-color:transparent;border-bottom-right-radius:5px}
.ie-msg[data-role=agent] .ie-bubble{border-bottom-left-radius:5px}
.ie-msg[data-swiping=true] .ie-bubble{transition:none}
.ie-msg[data-status=failed] .ie-bubble{background:var(--ie-danger-soft)}
.ie-swipe-hint{position:absolute;left:-28px;top:50%;transform:translateY(-50%);opacity:0;color:var(--ie-accent);transition:opacity .15s}
.ie-msg[data-swiping=true] .ie-swipe-hint{opacity:1}
.ie-text code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em;background:rgba(17,17,17,.06);padding:1px 4px;border-radius:5px}
.ie-text a{color:var(--ie-accent)}
.ie-code{margin:6px 0;padding:10px;border-radius:9px;background:#111;color:#f4f4f5;overflow-x:auto;font-size:12.5px;line-height:1.45}
.ie-code code{background:none;padding:0;color:inherit}
.ie-quote{border-left:3px solid var(--ie-accent);background:rgba(15,107,94,.07);border-radius:6px;padding:5px 8px;margin:0 0 6px;font-size:13px;color:var(--ie-muted)}
.ie-quote b{display:block;font-size:12px;color:var(--ie-accent);font-weight:600}
.ie-files{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 6px}
.ie-files img{width:120px;max-width:100%;height:84px;object-fit:cover;border-radius:9px;border:1px solid var(--ie-line);display:block}
.ie-file{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;padding:5px 9px;border-radius:8px;background:var(--ie-bg);border:1px solid var(--ie-line);max-width:220px}
.ie-file span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ie-meta{display:flex;align-items:center;justify-content:flex-end;gap:5px;margin-top:3px;font-size:11.5px;color:var(--ie-muted);font-variant-numeric:tabular-nums;user-select:none}
.ie-tick{display:inline-flex;width:16px;height:16px}
.ie-tick svg{width:16px;height:16px}
.ie-tick[data-state=delivered]{color:var(--ie-accent)}
.ie-tick[data-state=processing] svg{animation:ie-spin 1.6s linear infinite}
.ie-tick[data-state=failed]{color:var(--ie-danger)}
.ie-error{font-size:12.5px;color:var(--ie-danger);margin-top:4px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ie-retry{border:1px solid var(--ie-danger);color:var(--ie-danger);background:var(--ie-bg);border-radius:999px;padding:3px 11px;font-size:12.5px;font-weight:600;cursor:pointer}
.ie-retry:hover{background:var(--ie-danger);color:#fff}
.ie-actions{display:flex;gap:2px;margin-top:2px;opacity:.0;transition:opacity .15s}
.ie-msg:hover .ie-actions,.ie-msg:focus-within .ie-actions{opacity:1}
@media (hover:none){.ie-actions{opacity:.85}}
.ie-act{border:0;background:transparent;color:var(--ie-muted);padding:4px 6px;border-radius:7px;font-size:12px;display:inline-flex;align-items:center;gap:4px;cursor:pointer;min-height:28px}
.ie-act:hover{background:var(--ie-bg);color:var(--ie-ink)}
.ie-typing{display:inline-flex;gap:4px;align-items:center;padding:4px 0}
.ie-typing i{width:6px;height:6px;border-radius:50%;background:var(--ie-muted);animation:ie-bounce 1.2s infinite ease-in-out}
.ie-typing i:nth-child(2){animation-delay:.15s}.ie-typing i:nth-child(3){animation-delay:.3s}
.ie-phase{font-size:12.5px;color:var(--ie-muted);margin-left:8px}
.ie-progress{display:flex;align-items:center;gap:10px;padding:7px 14px;border-top:1px solid var(--ie-line);background:var(--ie-bg);font-size:12.5px;color:var(--ie-muted)}
.ie-progress[hidden]{display:none}
.ie-progress-track{flex:0 0 72px;height:4px;border-radius:999px;background:var(--ie-line);overflow:hidden;position:relative}
.ie-progress-track i{position:absolute;inset:0 auto 0 0;width:30%;background:var(--ie-accent);border-radius:999px;transition:width .3s ease}
.ie-progress-track[data-indeterminate=true] i{animation:ie-slide 1.2s ease-in-out infinite}
.ie-progress-label{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.ie-stop{border:1px solid var(--ie-line);background:var(--ie-bg);border-radius:999px;padding:3px 10px;font-size:12px;cursor:pointer}
.ie-composer{container-type:inline-size;padding:8px 10px 10px;border-top:1px solid var(--ie-line);background:var(--ie-bg);display:flex;flex-direction:column;gap:7px}
.ie-root[data-dragging=true] .ie-composer{background:var(--ie-accent-soft)}
.ie-context{display:flex;align-items:center;gap:8px;padding:6px 8px 6px 10px;border-left:3px solid var(--ie-accent);background:var(--ie-surface);border-radius:8px;font-size:13px}
.ie-context[hidden]{display:none}
.ie-context-body{flex:1 1 auto;min-width:0}
.ie-context-body b{display:block;font-size:12px;color:var(--ie-accent)}
.ie-context-body span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--ie-muted)}
.ie-chips{display:flex;flex-wrap:wrap;gap:6px}
.ie-chips[hidden]{display:none}
.ie-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 4px 4px 6px;border:1px solid var(--ie-line);border-radius:10px;background:var(--ie-surface);font-size:12.5px;max-width:230px}
.ie-chip img{width:28px;height:28px;border-radius:6px;object-fit:cover}
.ie-chip span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ie-chip small{color:var(--ie-muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.ie-x{border:0;background:transparent;width:24px;height:24px;border-radius:7px;cursor:pointer;color:var(--ie-muted);display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto}
.ie-x:hover{background:var(--ie-bg);color:var(--ie-ink)}
.ie-x svg{width:14px;height:14px}
.ie-row{display:flex;align-items:flex-end;gap:7px}
.ie-icon-btn{width:40px;height:40px;flex:0 0 auto;border-radius:999px;border:1px solid var(--ie-line);background:var(--ie-bg);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:border-color .15s,color .15s,background-color .15s}
.ie-icon-btn[hidden]{display:none}
.ie-icon-btn:disabled{opacity:.5;cursor:default}
.ie-voice-status{margin:0;color:var(--ie-muted);font-size:12px}
.ie-icon-btn:hover{border-color:var(--ie-accent);color:var(--ie-accent);background:var(--ie-accent-soft)}
.ie-icon-btn svg{width:18px;height:18px}
.ie-textarea{flex:1 1 auto;min-width:0;min-height:40px;max-height:180px;resize:none;overflow-y:hidden;overflow-x:hidden;box-sizing:border-box;border:1px solid var(--ie-line);border-radius:20px;padding:9px 14px;background:var(--ie-surface);line-height:1.4;outline:none;transition:border-color .15s,box-shadow .15s}
.ie-textarea:focus{border-color:var(--ie-accent);box-shadow:0 0 0 3px rgba(15,107,94,.14);background:var(--ie-bg)}
.ie-input-box{display:flex;align-items:flex-end;flex:1 1 auto;min-width:0;border:1px solid var(--ie-line);border-radius:20px;background:var(--ie-surface)}
.ie-input-box:focus-within{border-color:var(--ie-accent)}
.ie-input-box .ie-textarea{border:0;background:transparent;box-shadow:none}
.ie-input-box .ie-agent-switch{border:0;background:transparent;color:var(--ie-muted);width:36px;margin:0 2px 0 0}
.ie-input-box .ie-agent-switch:hover,.ie-input-box .ie-agent-switch[aria-expanded=true]{background:var(--ie-accent-soft);color:var(--ie-accent)}
.ie-tools:not([hidden]){display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.ie-send{width:40px;height:40px;flex:0 0 auto;border:0;border-radius:999px;background:var(--ie-accent);color:var(--ie-accent-ink);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:opacity .15s,transform .1s}
.ie-send:active{transform:scale(.94)}
.ie-send:disabled{opacity:.38;cursor:not-allowed}
.ie-send svg{width:18px;height:18px}
.ie-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:30px}
.ie-toolbar[hidden]{display:none}
.ie-modes{display:inline-flex;padding:2px;border:1px solid var(--ie-line);border-radius:999px;background:var(--ie-surface)}
.ie-mode{border:0;background:transparent;border-radius:999px;padding:4px 12px;font-size:12.5px;font-weight:500;cursor:pointer;color:var(--ie-muted);min-height:28px}
.ie-mode[aria-checked=true]{background:var(--ie-bg);color:var(--ie-ink);box-shadow:0 1px 2px rgba(17,17,17,.1)}
.ie-mode-toggle{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:64px;min-width:64px;height:28px;min-height:28px;padding:0 8px;margin:0 4px 6px 0;border-radius:999px;border:1px solid color-mix(in srgb,var(--ie-accent,#0f6b5e) 30%,transparent);background:color-mix(in srgb,var(--ie-accent,#0f6b5e) 12%,transparent);color:var(--ie-accent,#0f6b5e);font:inherit;font-size:12px;font-weight:600;line-height:1;white-space:nowrap;flex:0 0 auto;cursor:pointer;transition:background-color 140ms ease,border-color 140ms ease,box-shadow 140ms ease}
.ie-mode-toggle:hover,.ie-mode-toggle.is-modify{background:color-mix(in srgb,var(--ie-accent,#0f6b5e) 22%,transparent);border-color:color-mix(in srgb,var(--ie-accent,#0f6b5e) 42%,transparent)}
.ie-mode-toggle.is-modify{color:#ffffff;background:var(--ie-accent,#0f6b5e);border-color:var(--ie-accent,#0f6b5e)}
.ie-mode-toggle:focus-visible{outline:2px solid var(--ie-accent);outline-offset:2px}
.ie-select{appearance:none;-webkit-appearance:none;border:1px solid var(--ie-line);border-radius:999px;background:var(--ie-bg) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 10 10'%3E%3Cpath d='M2 3.5 5 6.5 8 3.5' fill='none' stroke='%23777' stroke-width='1.4' stroke-linecap='round'/%3E%3C/svg%3E") no-repeat right 9px center;padding:4px 26px 4px 11px;font-size:12.5px;min-height:30px;cursor:pointer;max-width:190px}
.ie-select:focus-visible,.ie-mode:focus-visible,.ie-ghost:focus-visible,.ie-icon-btn:focus-visible,.ie-send:focus-visible,.ie-act:focus-visible{outline:2px solid var(--ie-accent);outline-offset:2px}
.ie-hint{margin-left:auto;font-size:11.5px;color:var(--ie-muted);white-space:nowrap}
.ie-hint[data-flash=true]{color:var(--ie-danger)}
.ie-history{position:fixed;inset:0;z-index:2147483000;background:var(--ie-bg);display:flex;flex-direction:column;color:var(--ie-ink)}
.ie-history[hidden]{display:none}
.ie-root[data-history-scope=container] .ie-history{position:absolute}
.ie-history-head{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--ie-line)}
.ie-history-head h2{margin:0;font-size:17px;flex:1 1 auto}
.ie-history-list{flex:1 1 auto;overflow-y:auto;padding:16px;display:grid;gap:12px;align-content:start;max-width:860px;width:100%;margin:0 auto}
.ie-thread{border:1px solid var(--ie-line);border-radius:12px;background:var(--ie-surface);padding:12px 14px;text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:6px;width:100%}
.ie-thread:hover{border-color:var(--ie-accent)}
.ie-thread[data-current=true]{border-color:var(--ie-accent);box-shadow:inset 0 0 0 1px var(--ie-accent)}
.ie-thread-top{display:flex;justify-content:space-between;gap:10px;font-size:12px;color:var(--ie-muted);font-variant-numeric:tabular-nums}
.ie-thread-title{font-weight:600}
.ie-thread-line{font-size:13px;color:var(--ie-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ie-thread-line b{color:var(--ie-ink);font-weight:600}
.ie-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@keyframes ie-pulse{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes ie-spin{to{transform:rotate(360deg)}}
@keyframes ie-bounce{0%,80%,100%{transform:translateY(0);opacity:.5}40%{transform:translateY(-4px);opacity:1}}
@keyframes ie-slide{0%{left:-30%}100%{left:100%}}
.ie-textarea::placeholder{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ie-input-box{align-items:flex-end;padding-bottom:0}
@container (max-width:480px){.ie-row{flex-wrap:wrap}.ie-row .ie-input-box{flex:1 1 100%;order:-1}.ie-row .ie-send{margin-left:auto}}
@media (prefers-reduced-motion:reduce){.ie-root *{animation:none!important;transition:none!important}}
@media (max-width:520px){.ie-msg{max-width:92%}.ie-hint{display:none}.ie-head{padding-left:12px}}
`;

const ICONS = {
  wave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4"/></svg>',
  switchAgent: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  bolt: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m13 2-9 12h7l-1 8 10-12h-8l1-8Z"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/></svg>',
  history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg>',
  clear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  reply: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v5"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
  arrowDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><polyline points="19 12 12 19 5 12"/></svg>',
};

function ensureStyle(doc) {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = INPUT_ENGINE_CSS;
  doc.head.appendChild(style);

  const stylesheet = doc.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL(`./input-engine.css${new URL(import.meta.url).search}`, import.meta.url).href;
  doc.head.appendChild(stylesheet);
}

function normalizeOptions(list) {
  if (!Array.isArray(list) || !list.length) return [];
  return list.map((item) => (typeof item === 'string' ? { value: item, label: item } : { value: String(item.value), label: String(item.label ?? item.value) }));
}

function tick(state) {
  const info = DELIVERY_STATES[state];
  if (!info) return '';
  return `<span class="ie-tick" data-state="${state}" role="img" aria-label="${info.label}" title="${info.label}"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${info.icon}"/></svg></span>`;
}

function clock(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function readFile(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

const callbackAttemptsByDocument = new WeakMap();

function callbackAttempts(doc) {
  if (!callbackAttemptsByDocument.has(doc)) callbackAttemptsByDocument.set(doc, new Set());
  const attempts = callbackAttemptsByDocument.get(doc);
  const key = id => 'input-engine.voice-attempt:' + id;
  return {
    has(id) {
      if (attempts.has(id)) return true;
      try { return doc.defaultView?.sessionStorage.getItem(key(id)) === '1'; }
      catch { return false; }
    },
    add(id) {
      attempts.add(id);
      try { doc.defaultView?.sessionStorage.setItem(key(id), '1'); } catch {}
    },
  };
}

export function mountInputEngine(container, options = {}) {
  if (!container) throw new Error('mountInputEngine needs a container element');
  const doc = container.ownerDocument || document;
  ensureStyle(doc);

  const opts = {
    title: 'Agent',
    badge: '',
    agentAvatar: '',
    userAvatar: '',
    userLabel: 'You',
    placeholder: 'Message the agent',
    welcome: 'Ask anything. Attach a file with +, swipe a message to quote it.',
    suggestions: [],
    modes: null,
    models: null,
    efforts: null,
    storageKey: 'input-engine',
    scopeKey: 'default',
    historyScope: 'viewport',
    theme: 'light',
    accept: 'image/*,.pdf,.txt,.md,.csv,.json,.log,.js,.ts,.py,.html,.css',
    limits: {},
    routing: null,
    enableOptionARouting: true,
    enableModeToggle: false,
    interactionMode: 'ask',
    onModeChange: null,
    getContext: null,
    council: null,
    voiceCallback: null,
    liveVoice: null,
    liveEvents: null,
    liveEventEndpoint: '',
    onLiveEvent: null,
    onStop: null,
    onEvent: null,
    onSend: null,
    ...options,
  };
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  let adapter = opts.adapter || createDemoAdapter();
  let commands = createCommandRegistry(opts.commands);
  const voice = createVoiceCallback(callbackAttempts(doc));
  const liveVoice = opts.liveVoice || null;
  let voicePending = false;
  let liveVoiceActive = false;

  let storage = null;
  if (opts.storageKey) { try { storage = window.localStorage; } catch { storage = null; } }
  const store = createStore({ storage, storageKey: opts.storageKey || null, scopeKey: opts.scopeKey });

  let modes = normalizeOptions(opts.modes);
  let models = normalizeOptions(opts.models);
  let efforts = normalizeOptions(opts.efforts);
  const settings = {
    mode: opts.mode ?? modes[0]?.value ?? null,
    interactionMode: normalizeInteractionMode(opts.interactionMode),
    model: opts.model ?? models[0]?.value ?? null,
    effort: opts.effort ?? efforts[0]?.value ?? null,
    routing: normalizeRouting(opts.routing),
    scopeKey: normalizeScopeKey(opts.scopeKey),
  };
  let attachments = [];
  let replyTarget = null;
  let editingId = null;
  let flashTimer = null;
  let toastTimer = null;
  let searchQuery = '';
  let liveStream = null;
  let confirmResolver = null;
  const controllers = new Map();

  const root = doc.createElement('div');
  root.className = 'ie-root';
  root.dataset.ieTheme = opts.theme;
  root.dataset.historyScope = opts.historyScope;
  root.innerHTML = `
    <div class="ie-head">
      <div class="ie-title">
        <span class="ie-head-avatar" data-ie="head-avatar" aria-hidden="true"><span class="ie-dot"></span></span>
        <div class="ie-title-stack">
          <span class="ie-title-text"></span>
          <span class="ie-presence" data-ie="presence">Ready</span>
        </div>
        <span class="ie-badge" hidden></span>
      </div>
      <div class="ie-head-actions">
        <button type="button" class="ie-ghost" data-ie="search" aria-label="Search messages" title="Search messages">${ICONS.search}</button>
        <button type="button" class="ie-ghost" data-ie="history" aria-haspopup="dialog">${ICONS.history}<span>History</span></button>
        <button type="button" class="ie-ghost" data-ie="clear">${ICONS.clear}<span>Clear</span></button>
      </div>
    </div>
    <div class="ie-search-bar" data-ie="search-bar" hidden>
      <input type="search" class="ie-search-input" data-ie="search-input" placeholder="Search this conversation..." aria-label="Search conversation">
      <span class="ie-search-count" data-ie="search-count"></span>
    </div>
    <div class="ie-stream" role="log" aria-live="polite" aria-relevant="additions text"></div>
    <button type="button" class="ie-jump" data-ie="jump" aria-label="Jump to latest" title="Jump to latest" hidden>${ICONS.arrowDown}</button>
    <div class="ie-toast" data-ie="toast" role="status" hidden></div>
    <div class="ie-progress" hidden role="status"><span class="ie-progress-track"><i></i></span><span class="ie-progress-label"></span><button type="button" class="ie-stop" data-ie="stop">Stop</button></div>
    <form class="ie-composer" novalidate>
      <div class="ie-context" hidden><div class="ie-context-body"><b></b><span></span></div><button type="button" class="ie-x" data-ie="cancel-context" aria-label="Cancel">${ICONS.close}</button></div>
      <div class="ie-chips" hidden></div>
      <div class="ie-row">
        <button type="button" class="ie-icon-btn" data-ie="attach" aria-label="Attach files" title="Attach files">${ICONS.plus}</button>
        <div class="ie-input-box">
          <label class="ie-sr" for="">Message</label>
          <textarea class="ie-textarea" rows="1" enterkeyhint="send"></textarea>
          <button type="button" class="ie-mode-toggle" data-ie="mode-toggle" aria-pressed="false" aria-label="Mode: Ask. Click to switch to Modify" title="Switch to Modify" hidden>Ask</button>
          <button type="button" class="ie-route-trigger" data-ie="routing-toggle" aria-label="Routing options" aria-expanded="false" hidden>Auto</button>
          <button type="button" class="ie-icon-btn ie-agent-switch" data-ie="switch-agent" aria-label="Switch agent" aria-expanded="false" title="Switch agent" hidden>${ICONS.switchAgent}</button>
        </div>
        <button type="button" class="ie-icon-btn ie-command-toggle" data-ie="commands" aria-label="Slash commands" aria-expanded="false" title="Slash commands" hidden>${ICONS.bolt}</button>
        <button type="button" class="ie-icon-btn" data-ie="voice-callback" aria-label="Live Voice" title="Live Voice" hidden>${ICONS.wave}</button>
        <button type="submit" class="ie-send" aria-label="Send" title="Send">${ICONS.send}</button>
      </div>
      <div class="ie-routing-menu" data-ie="routing-menu" role="dialog" aria-label="Option A routing" hidden>
        <button type="button" class="ie-route-auto" data-ie-route-auto="true" aria-pressed="true">Auto <span>Balanced cloud routing</span></button>
        <div class="ie-route-group">
          <span class="ie-route-group-label">Mode</span>
          <div class="ie-route-pills" role="group" aria-label="Routing mode">
            <button type="button" class="ie-route-pill" data-ie-route-mode="fast" aria-pressed="false">Fast</button>
            <button type="button" class="ie-route-pill" data-ie-route-mode="think" aria-pressed="false">Think</button>
          </div>
        </div>
        <div class="ie-route-group">
          <span class="ie-route-group-label">Node</span>
          <div class="ie-route-pills" role="group" aria-label="Routing node">
            <button type="button" class="ie-route-pill" data-ie-route-node="cloud" aria-pressed="false">Cloud</button>
            <button type="button" class="ie-route-pill" data-ie-route-node="pc" aria-pressed="false">PC</button>
          </div>
        </div>
      </div>
      <p class="ie-voice-status" data-ie="voice-status" role="status" hidden></p>
      <div class="ie-toolbar"><div class="ie-tools" role="group" aria-label="Agent settings" hidden></div><span class="ie-hint">Enter to send, Shift+Enter for a new line</span></div>
      <div class="ie-command-picker" role="group" aria-label="Slash commands" hidden></div>
      <input type="file" hidden multiple>
    </form>
    <div class="ie-history" hidden role="dialog" aria-modal="true" aria-label="Conversation history">
      <div class="ie-history-head"><h2>History</h2><button type="button" class="ie-ghost" data-ie="delete-history">${ICONS.clear}<span>Delete all</span></button><button type="button" class="ie-ghost" data-ie="close-history">${ICONS.close}<span>Close</span></button></div>
      <div class="ie-history-list"></div>
    </div>
    <div class="ie-confirm-backdrop" data-ie="confirm-modal" hidden role="dialog" aria-modal="true" aria-labelledby="ie-confirm-title">
      <div class="ie-confirm-card">
        <h3 class="ie-confirm-title" id="ie-confirm-title" data-ie="confirm-title">Confirm</h3>
        <p class="ie-confirm-msg" data-ie="confirm-msg"></p>
        <div class="ie-confirm-actions">
          <button type="button" class="ie-ghost" data-ie="confirm-cancel">Cancel</button>
          <button type="button" class="ie-confirm-ok" data-ie="confirm-ok">Confirm</button>
        </div>
      </div>
    </div>`;
  container.innerHTML = '';
  container.appendChild(root);

  const $ = (sel) => root.querySelector(sel);
  const el = {
    headAvatar: $('[data-ie=head-avatar]'), presence: $('[data-ie=presence]'),
    title: $('.ie-title-text'), badge: $('.ie-badge'), stream: $('.ie-stream'), progress: $('.ie-progress'),
    searchBar: $('[data-ie=search-bar]'), searchInput: $('[data-ie=search-input]'), searchCount: $('[data-ie=search-count]'),
    jump: $('[data-ie=jump]'), toast: $('[data-ie=toast]'),
    progressTrack: $('.ie-progress-track'), progressBar: $('.ie-progress-track i'), progressLabel: $('.ie-progress-label'),
    form: $('.ie-composer'), context: $('.ie-context'), contextTitle: $('.ie-context-body b'), contextText: $('.ie-context-body span'),
    chips: $('.ie-chips'), textarea: $('.ie-textarea'), send: $('.ie-send'), tools: $('.ie-tools'), toolbar: $('.ie-toolbar'),
    hint: $('.ie-hint'), file: $('input[type=file]'), history: $('.ie-history'), historyList: $('.ie-history-list'),
    commandToggle: $('.ie-command-toggle'), commandPicker: $('.ie-command-picker'),
    modeToggle: $('[data-ie=mode-toggle]'),
    switchAgent: $('[data-ie=switch-agent]'),
    routingToggle: $('[data-ie=routing-toggle]'), routingMenu: $('[data-ie=routing-menu]'),
    confirmModal: $('[data-ie=confirm-modal]'), confirmTitle: $('[data-ie=confirm-title]'),
    confirmMsg: $('[data-ie=confirm-msg]'), confirmOk: $('[data-ie=confirm-ok]'), confirmCancel: $('[data-ie=confirm-cancel]'),
    voice: $('[data-ie=voice-callback]'), voiceStatus: $('[data-ie=voice-status]'),
    clear: $('[data-ie=clear]'), deleteHistory: $('[data-ie=delete-history]'),
  };
  const inputId = makeId('ie-input');
  el.textarea.id = inputId;
  el.tools.id = `${inputId}-agent-settings`;
  el.switchAgent.setAttribute('aria-controls', el.tools.id);
  el.commandPicker.id = `${inputId}-commands`;
  el.commandToggle.setAttribute('aria-controls', el.commandPicker.id);
  root.querySelector('label.ie-sr').setAttribute('for', inputId);
  const defaultHint = el.hint.textContent;

  function avatarInitial(label, fallback = 'A') {
    const clean = String(label || '').trim();
    return (clean[0] || fallback).toUpperCase();
  }

  function formatDateSep(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const key = (x) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
    if (key(d) === key(now)) return 'Today';
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    if (key(d) === key(yest)) return 'Yesterday';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  function showToast(text, { undoLabel = '', onUndo = null, durationMs = 5000 } = {}) {
    if (!el.toast) return;
    clearTimeout(toastTimer);
    el.toast.innerHTML = `<span>${escapeHtml(text)}</span>${undoLabel && onUndo ? `<button type="button" class="ie-toast-undo" data-ie="toast-undo">${escapeHtml(undoLabel)}</button>` : ''}`;
    el.toast.hidden = false;
    const btn = el.toast.querySelector('[data-ie=toast-undo]');
    if (btn && onUndo) {
      btn.addEventListener('click', () => { clearTimeout(toastTimer); el.toast.hidden = true; onUndo(); });
    }
    toastTimer = setTimeout(() => { el.toast.hidden = true; }, Math.max(1200, durationMs));
  }

  function syncVoiceButton() {
    const hasLive = Boolean(liveVoice);
    const hasCallback = voice.available(opts.voiceCallback);
    el.voice.hidden = !(hasLive || hasCallback);
    el.voice.disabled = !hasLive && (voicePending || voice.used(opts.voiceCallback));
    el.voice.setAttribute('aria-pressed', String(liveVoiceActive));
    el.voice.dataset.live = liveVoiceActive ? 'true' : 'false';
  }

  async function requestVoiceCallback() {
    if (liveVoice) {
      if (liveVoiceActive) {
        await liveVoice.stop();
        liveVoiceActive = false;
        el.voiceStatus.hidden = false;
        el.voiceStatus.textContent = 'Live voice ended.';
        syncVoiceButton();
        return;
      }
      el.voiceStatus.hidden = false;
      el.voiceStatus.textContent = 'Connecting live voice...';
      try {
        const ctx = await resolveContext(null);
        const res = await liveVoice.start({ scopeKey: store.getScope(), context: ctx });
        liveVoiceActive = true;
        el.voiceStatus.textContent = res.fallbackUsed
          ? `Live voice active via ${res.provider} (fallback).`
          : `Live voice active via ${res.provider}.`;
      } catch (err) {
        liveVoiceActive = false;
        el.voiceStatus.textContent = err?.message || 'Could not start live voice.';
      }
      syncVoiceButton();
      return;
    }
    if (voicePending || !voice.available(opts.voiceCallback) || voice.used(opts.voiceCallback)) return;
    voicePending = true;
    const pending = voice.request(opts.voiceCallback);
    syncVoiceButton();
    el.voiceStatus.hidden = false;
    el.voiceStatus.textContent = 'Requesting voice callback…';
    try {
      await pending;
      el.voiceStatus.textContent = 'Voice callback requested.';
    } catch {
      el.voiceStatus.textContent = 'Could not confirm the voice callback. Check its status.';
    } finally {
      voicePending = false;
      syncVoiceButton();
    }
  }

  function renderRoutingMenu() {
    if (!el.routingToggle || !el.routingMenu) return;
    el.routingToggle.hidden = !opts.enableOptionARouting;
    const label = formatRoutingLabel(settings.routing);
    el.routingToggle.textContent = label;
    el.routingToggle.dataset.custom = label !== 'Auto' ? 'true' : 'false';
    const isAuto = settings.routing.routingMode === 'auto' && settings.routing.routingNode === 'auto';
    el.routingMenu.querySelector('[data-ie-route-auto]')?.setAttribute('aria-pressed', String(isAuto));
    el.routingMenu.querySelectorAll('[data-ie-route-mode]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.ieRouteMode === settings.routing.routingMode));
    });
    el.routingMenu.querySelectorAll('[data-ie-route-node]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.ieRouteNode === settings.routing.routingNode));
    });
  }

  function showRoutingMenu(open) {
    if (!el.routingMenu || !el.routingToggle) return;
    el.routingMenu.hidden = !open;
    el.routingToggle.setAttribute('aria-expanded', String(open));
  }

  function confirmAction({ title = 'Confirm action', message = 'Are you sure?', confirmLabel = 'Confirm', cancelLabel = 'Cancel', tone = 'danger' } = {}) {
    return new Promise((resolve) => {
      if (confirmResolver) confirmResolver(false);
      confirmResolver = resolve;
      el.confirmTitle.textContent = title;
      el.confirmMsg.textContent = message;
      el.confirmOk.textContent = confirmLabel;
      el.confirmCancel.textContent = cancelLabel;
      el.confirmOk.dataset.tone = tone;
      el.confirmModal.hidden = false;
      el.confirmOk.focus();
    });
  }

  function closeConfirm(result) {
    if (!el.confirmModal) return;
    el.confirmModal.hidden = true;
    const fn = confirmResolver;
    confirmResolver = null;
    fn?.(Boolean(result));
  }

  function applyChrome() {
    syncVoiceButton();
    el.commandToggle.hidden = !commands.size;
    el.title.textContent = opts.title;
    if (el.headAvatar) {
      el.headAvatar.innerHTML = `${opts.agentAvatar ? `<img src="${escapeHtml(opts.agentAvatar)}" alt="">` : escapeHtml(avatarInitial(opts.title, 'A'))}<span class="ie-dot" aria-hidden="true"></span>`;
    }
    el.badge.hidden = !opts.badge;
    el.badge.textContent = opts.badge || '';
    el.textarea.placeholder = opts.placeholder;
    el.textarea.setAttribute('aria-label', opts.placeholder);
    fitPlaceholder();
    el.file.accept = opts.accept;
    renderModeToggle();
    renderRoutingMenu();
    renderTools();
  }

  function renderTools() {
    const parts = [];
    if (modes.length) {
      parts.push(`<span class="ie-modes" role="radiogroup" aria-label="Mode">${modes.map((m) => `<button type="button" class="ie-mode" role="radio" data-ie-mode="${escapeHtml(m.value)}" aria-checked="${m.value === settings.mode}">${escapeHtml(m.label)}</button>`).join('')}</span>`);
    }
    if (models.length) {
      parts.push(`<select class="ie-select" data-ie-setting="model" aria-label="Model">${models.map((m) => `<option value="${escapeHtml(m.value)}"${m.value === settings.model ? ' selected' : ''}>${escapeHtml(m.label)}</option>`).join('')}</select>`);
    }
    if (efforts.length) {
      parts.push(`<select class="ie-select" data-ie-setting="effort" aria-label="Effort">${efforts.map((m) => `<option value="${escapeHtml(m.value)}"${m.value === settings.effort ? ' selected' : ''}>${escapeHtml(m.label)}</option>`).join('')}</select>`);
    }
    el.tools.innerHTML = parts.join('');
    el.switchAgent.hidden = !parts.length;
    if (!parts.length) showAgentSettings(false);
  }

  function showAgentSettings(open) {
    el.tools.hidden = !open;
    el.switchAgent.setAttribute('aria-expanded', String(open));
  }

  function flash(text) {
    el.hint.textContent = text;
    el.hint.dataset.flash = 'true';
    el.hint.style.display = 'inline';
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { el.hint.textContent = defaultHint; el.hint.dataset.flash = 'false'; el.hint.style.display = ''; }, 2600);
  }

  function messageHtml(m, { grouped = false, showAvatar = true } = {}) {
    const isUser = m.role === 'user';
    const quote = m.replyTo ? `<div class="ie-quote"${m.replyTo.id ? ` data-ie-jump="${escapeHtml(m.replyTo.id)}" title="Jump to message"` : ''}><b>${m.replyTo.role === 'user' ? escapeHtml(opts.userLabel) : escapeHtml(opts.title)}</b>${escapeHtml(summarize(m.replyTo.text, 140))}</div>` : '';
    const files = (m.attachments || []).length ? `<div class="ie-files">${m.attachments.map((a) => (a.dataUrl && /^image\//.test(a.type) ? `<img src="${escapeHtml(a.dataUrl)}" alt="${escapeHtml(a.name)}">` : `<span class="ie-file">${ICONS.file}<span>${escapeHtml(a.name)}</span></span>`)).join('')}</div>` : '';
    let body;
    if (!isUser && m.streaming && !m.text) {
      body = `<span class="ie-typing" aria-label="Agent is typing"><i></i><i></i><i></i></span>${m.progress ? `<span class="ie-phase">${escapeHtml(m.progress.label)}</span>` : ''}`;
    } else {
      body = `<div class="ie-text">${renderRichText(m.text)}</div>`;
    }
    const badge = m.command?.tokens === 0 && !m.streaming ? '<span class="ie-command-badge">0 tokens · Instant</span>' : '';
    const meta = `<div class="ie-meta">${badge}${m.edited ? '<span>edited</span>' : ''}<span>${clock(m.createdAt)}</span>${isUser ? tick(m.status) : ''}</div>`;
    const error = isUser && m.status === 'failed' ? `<div class="ie-error"><span>${escapeHtml(m.error || 'Not delivered')}</span><button type="button" class="ie-retry" data-ie-retry="${m.id}">Retry</button></div>` : '';
    const busy = store.isBusy();
    const actions = [];
    if (!(m.streaming && !m.text)) actions.push(`<button type="button" class="ie-act" data-ie-reply="${m.id}" aria-label="Reply to this message">${ICONS.reply}<span>Reply</span></button>`);
    if (m.text && !m.streaming) actions.push(`<button type="button" class="ie-act" data-ie-copy="${m.id}" aria-label="Copy message">${ICONS.copy}<span>Copy</span></button>`);
    if (isUser && !busy) actions.push(`<button type="button" class="ie-act" data-ie-edit="${m.id}" aria-label="Edit this message">${ICONS.edit}<span>Edit</span></button>`);
    if (!m.streaming) actions.push(`<button type="button" class="ie-act" data-ie-delete="${m.id}" aria-label="Delete message">${ICONS.clear}<span>Delete</span></button>`);
    const avatarSrc = isUser ? opts.userAvatar : opts.agentAvatar;
    const avatarHtml = showAvatar
      ? `<span class="ie-avatar" aria-hidden="true">${avatarSrc ? `<img src="${escapeHtml(avatarSrc)}" alt="">` : escapeHtml(avatarInitial(isUser ? opts.userLabel : opts.title, isUser ? 'Y' : 'A'))}</span>`
      : '<span class="ie-avatar-spacer" aria-hidden="true"></span>';
    return `<div class="ie-msg" data-id="${m.id}" data-role="${isUser ? 'user' : 'agent'}" data-grouped="${grouped ? 'true' : 'false'}" data-status="${isUser ? m.status : (m.streaming ? 'streaming' : 'done')}">
      <span class="ie-swipe-hint" aria-hidden="true">${ICONS.reply}</span>
      <div class="ie-msg-line">${avatarHtml}<div class="ie-bubble">${quote}${files}${body}${meta}</div></div>${error}
      <div class="ie-actions">${actions.join('')}</div></div>`;
  }

  function syncJumpButton() {
    if (!el.jump) return;
    const dist = el.stream.scrollHeight - el.stream.scrollTop - el.stream.clientHeight;
    el.jump.hidden = !(dist > 140);
  }

  function patchStreaming(meta) {
    if (!meta || (meta.type !== 'delta' && meta.type !== 'progress') || searchQuery.trim()) return false;
    const m = store.getMessage(meta.agentId);
    if (!m) return false;
    const row = el.stream.querySelector(`.ie-msg[data-id="${m.id}"]`);
    if (!row) return false;
    const nearBottom = el.stream.scrollHeight - el.stream.scrollTop - el.stream.clientHeight < 80;
    const textEl = row.querySelector('.ie-text');
    if (m.text && textEl) {
      textEl.innerHTML = renderRichText(m.text);
      if (nearBottom) el.stream.scrollTop = el.stream.scrollHeight;
      syncJumpButton();
      return true;
    }
    if (!m.text && m.progress) {
      const phaseEl = row.querySelector('.ie-phase');
      if (phaseEl) {
        phaseEl.textContent = m.progress.label;
        return true;
      }
    }
    return false;
  }

  function renderStream() {
    const thread = store.getThread();
    const nearBottom = el.stream.scrollHeight - el.stream.scrollTop - el.stream.clientHeight < 80;
    const q = searchQuery.trim().toLowerCase();
    const visible = q ? thread.messages.filter((m) => String(m.text || '').toLowerCase().includes(q)) : thread.messages;
    if (el.searchCount) el.searchCount.textContent = q ? `${visible.length} found` : '';
    if (!visible.length) {
      el.stream.innerHTML = q
        ? '<div class="ie-empty"><p>No matching messages.</p></div>'
        : `<div class="ie-empty"><p>${escapeHtml(opts.welcome)}</p>${opts.suggestions?.length ? `<div class="ie-suggestions">${opts.suggestions.map((s) => `<button type="button" class="ie-suggestion" data-ie-suggest="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join('')}</div>` : ''}</div>`;
    } else {
      let prevDay = '';
      el.stream.innerHTML = visible.map((m, idx) => {
        const day = formatDateSep(m.createdAt);
        const showDay = Boolean(day && day !== prevDay);
        if (day) prevDay = day;
        const prev = idx > 0 ? visible[idx - 1] : null;
        const next = idx < visible.length - 1 ? visible[idx + 1] : null;
        const grouped = Boolean(prev && !showDay && prev.role === m.role);
        const showAvatar = !(next && next.role === m.role && formatDateSep(next.createdAt) === day);
        return `${showDay ? `<div class="ie-date-sep" role="separator">${escapeHtml(day)}</div>` : ''}${messageHtml(m, { grouped, showAvatar })}`;
      }).join('');
    }
    if (nearBottom || forceScroll) el.stream.scrollTop = el.stream.scrollHeight;
    forceScroll = false;
    syncJumpButton();
  }
  let forceScroll = true;

  function renderProgress() {
    const running = store.getThread().messages.find((m) => m.role === 'agent' && m.streaming);
    root.dataset.busy = running ? 'true' : 'false';
    el.progress.hidden = !running;
    if (el.presence) {
      el.presence.textContent = running
        ? (running.progress?.label || (running.text ? 'Typing...' : 'Thinking...'))
        : 'Ready';
    }
    if (running) {
      const p = running.progress;
      el.progressLabel.textContent = p ? `${p.label}${Number.isFinite(p.percent) ? ` · ${p.percent}%` : ''}` : (running.text ? 'Replying' : 'Waiting for the agent');
      const determinate = p && Number.isFinite(p.percent);
      el.progressTrack.dataset.indeterminate = determinate ? 'false' : 'true';
      el.progressBar.style.width = determinate ? `${Math.max(8, p.percent)}%` : '30%';
    }
    updateSendState();
  }

  function renderComposerExtras() {
    if (editingId) {
      el.context.hidden = false;
      el.contextTitle.textContent = 'Editing message';
      el.contextText.textContent = 'Send to replace it. The agent answers the new version.';
    } else if (replyTarget) {
      el.context.hidden = false;
      el.contextTitle.textContent = `Replying to ${replyTarget.role === 'user' ? 'yourself' : opts.title}`;
      el.contextText.textContent = summarize(replyTarget.text, 160);
    } else {
      el.context.hidden = true;
    }
    el.chips.hidden = !attachments.length;
    el.chips.innerHTML = attachments.map((a) => `<span class="ie-chip">${a.dataUrl && /^image\//.test(a.type) ? `<img src="${escapeHtml(a.dataUrl)}" alt="">` : ICONS.file}<span>${escapeHtml(a.name)}</span><small>${formatBytes(a.size)}</small><button type="button" class="ie-x" data-ie-remove="${a.id}" aria-label="Remove ${escapeHtml(a.name)}">${ICONS.close}</button></span>`).join('');
    updateSendState();
  }

  function updateSendState() {
    const hasContent = el.textarea.value.trim().length > 0 || attachments.length > 0;
    el.send.disabled = !hasContent || store.isBusy();
    el.commandToggle.disabled = store.isBusy();
  }

  function showCommands(prefix = '') {
    const matches = [...commands.values()].filter(({ name }) => name.startsWith(prefix));
    if (store.isBusy() || !matches.length) return closeCommands();

    el.commandPicker.innerHTML = matches.map(({ name, description, requiresArgs }) => `
      <button type="button" class="ie-command-option" data-ie-command="${escapeHtml(name)}">
        <code>${escapeHtml(name)}${requiresArgs ? ' &lt;args&gt;' : ''}</code>
        <span class="ie-command-badge">0 tokens</span>
        ${description ? `<span class="ie-command-description">${escapeHtml(description)}</span>` : ''}
      </button>`).join('');
    el.commandPicker.hidden = false;
    el.commandToggle.setAttribute('aria-expanded', 'true');
  }

  function closeCommands() {
    el.commandPicker.hidden = true;
    el.commandToggle.setAttribute('aria-expanded', 'false');
  }

  function selectCommand(name) {
    const command = commands.get(name);
    if (!command || store.isBusy()) return;
    if (command.requiresArgs) {
      el.textarea.value = `${name} `;
      closeCommands();
      autoGrow();
      updateSendState();
    } else {
      submit(name);
    }
    el.textarea.focus();
  }

  let phObserver = null;
  function fitPlaceholder() {
    const ta = el.textarea;
    const full = opts.placeholder || '';
    if (!ta || !full) return;
    if (!phObserver && typeof ResizeObserver !== 'undefined') {
      phObserver = new ResizeObserver(() => fitPlaceholder());
      phObserver.observe(ta);
    }
    const cs = getComputedStyle(ta);
    const avail = ta.clientWidth - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0);
    if (!(avail > 40)) return;
    const ctx = (fitPlaceholder.canvas ||= document.createElement('canvas')).getContext('2d');
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    let text = full;
    if (ctx.measureText(text).width > avail) {
      const words = full.split(' ');
      while (words.length > 1 && ctx.measureText(`${words.join(' ')}\u2026`).width > avail) words.pop();
      text = `${words.join(' ').replace(/[,.;:]+$/, '')}\u2026`;
    }
    if (ta.placeholder !== text) ta.placeholder = text;
  }

  function autoGrow() {
    el.textarea.style.height = 'auto';
    const h = Math.min(el.textarea.scrollHeight + 2, 180);
    el.textarea.style.height = `${h}px`;
    el.textarea.style.overflowY = el.textarea.scrollHeight + 2 > 180 ? 'auto' : 'hidden';
  }

  function renderHistory() {
    const { current, archive } = store.getState();
    const threads = [current, ...archive].filter((t) => t.messages.length);
    if (!threads.length) {
      el.historyList.innerHTML = '<p class="ie-empty">No conversations yet.</p>';
      return;
    }
    el.historyList.innerHTML = threads.map((t) => {
      const first = t.messages.find((m) => m.role === 'user');
      const lines = t.messages.slice(-4).map((m) => `<div class="ie-thread-line"><b>${m.role === 'user' ? 'You' : escapeHtml(opts.title)}:</b> ${escapeHtml(summarize(m.text || (m.attachments?.length ? `${m.attachments.length} file(s)` : '...'), 110))}</div>`).join('');
      const d = new Date(t.updatedAt);
      return `<button type="button" class="ie-thread" data-ie-thread="${t.id}" data-current="${t === current}">
        <span class="ie-thread-top"><span>${t === current ? 'Current conversation' : `${t.messages.length} messages`}</span><span>${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${clock(t.updatedAt)}</span></span>
        <span class="ie-thread-title">${escapeHtml(summarize(first?.text || 'Untitled', 80))}</span>${lines}</button>`;
    }).join('');
  }

  function renderAll(_state, meta) {
    if (!patchStreaming(meta)) renderStream();
    renderProgress();
    if (!el.history.hidden) renderHistory();
  }

  function deleteMessage(id) {
    const removed = store.deleteMessage(id);
    if (!removed) return null;
    if (replyTarget?.id === id) { replyTarget = null; renderComposerExtras(); }
    if (editingId === id) { editingId = null; el.textarea.value = ''; renderComposerExtras(); }
    showToast('Message deleted', {
      undoLabel: 'Undo',
      durationMs: 5000,
      onUndo: () => { store.restoreMessage(removed.message, removed.index); },
    });
    return removed;
  }

  store.subscribe(renderAll);

  async function resolveContext(user) {
    let base = null;
    if (opts.getContext) {
      try {
        const value = typeof opts.getContext === 'function'
          ? await opts.getContext({ thread: store.getThread(), message: user, settings: { ...settings } })
          : opts.getContext;
        if (value && typeof value === 'object') base = value;
      } catch {
        base = null;
      }
    }
    if (opts.council && typeof opts.council.getContext === 'function') {
      try {
        const councilCtx = opts.council.getContext();
        if (councilCtx && typeof councilCtx === 'object') {
          base = base ? { ...base, council: base.council || councilCtx } : { council: councilCtx };
        }
      } catch {
        // ignore failing council hook
      }
    }
    return base;
  }

  async function run(user) {
    const agent = store.addAgentMessage(user.id);
    const ctrl = new AbortController();
    let lastRequest = null;
    controllers.set(user.id, { ctrl, user, agent, getRequest: () => lastRequest });
    ctrl.signal.addEventListener('abort', () => {
      if (store.getMessage(agent.id)?.streaming) {
        store.applyEvent(user.id, agent.id, { type: 'stopped', message: 'Stopped.' });
      }
      opts.onStop?.({ messageId: user.id, scopeKey: store.getScope(), request: lastRequest });
    }, { once: true });
    try {
      const context = await resolveContext(user);
      if (ctrl.signal.aborted) return;
      const request = buildRequest(store.getThread(), user, { ...settings, scopeKey: store.getScope() }, context);
      lastRequest = request;
      const emit = (event) => {
        if (ctrl.signal.aborted || !event) return;
        store.applyEvent(user.id, agent.id, event);
        opts.onEvent?.(event, request);
      };
      await dispatchRequest(request, emit, ctrl.signal, commands, (req, forward, signal) =>
        adapter.send(req, forward, signal));
      if (!ctrl.signal.aborted && store.getMessage(agent.id)?.streaming) {
        store.applyEvent(user.id, agent.id, { type: 'done' });
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        store.applyEvent(user.id, agent.id, { type: 'error', message: err?.message || 'Something went wrong' });
      }
    } finally {
      if (controllers.get(user.id)?.ctrl === ctrl) controllers.delete(user.id);
    }
  }

  function resetComposer() {
    closeCommands();
    el.textarea.value = '';
    attachments = [];
    replyTarget = null;
    editingId = null;
    autoGrow();
    renderComposerExtras();
  }

  function submit(textOverride) {
    const text = (textOverride ?? el.textarea.value).trim();
    if (!text && !attachments.length) return null;
    if (store.isBusy()) { flash('The agent is still replying. Press Stop or wait.'); return null; }
    let message;
    if (editingId) {
      message = store.editUserMessage(editingId, text);
    } else {
      store.setDraft('');
      message = store.addUserMessage({ text, attachments, replyTo: replyTarget, ...settings });
    }
    resetComposer();
    forceScroll = true;
    renderAll();
    opts.onSend?.(message);
    if (message) run(message);
    return message;
  }

  async function addFiles(fileList) {
    for (const file of Array.from(fileList || [])) {
      const problem = validateAttachment(file, limits, attachments.length);
      if (problem) { flash(problem); continue; }
      const dataUrl = file.dataUrl || (typeof FileReader !== 'undefined' && file instanceof Blob ? await readFile(file) : '');
      attachments.push({ id: makeId('f'), name: file.name || 'pasted-image.png', type: file.type || 'application/octet-stream', size: Number(file.size) || 0, dataUrl });
    }
    renderComposerExtras();
  }

  function startReply(id) {
    const m = store.getMessage(id);
    if (!m) return;
    editingId = null;
    replyTarget = { id: m.id, role: m.role, text: m.text || (m.attachments?.length ? `${m.attachments.length} attached file(s)` : '') };
    renderComposerExtras();
    el.textarea.focus();
  }

  function startEdit(id) {
    const m = store.getMessage(id);
    if (!m || m.role !== 'user') return;
    if (store.isBusy()) { flash('Wait for the reply before editing.'); return; }
    editingId = id;
    replyTarget = null;
    el.textarea.value = m.text;
    autoGrow();
    renderComposerExtras();
    el.textarea.focus();
  }

  function retry(id) {
    if (store.isBusy()) { flash('Wait for the current reply first.'); return; }
    const m = store.prepareRetry(id);
    if (m) run(m);
  }

  function stopAll() {
    for (const entry of controllers.values()) entry.ctrl.abort();
  }

  function clearConversation() {
    stopAll();
    store.setDraft('');
    store.clear();
    resetComposer();
  }

  function renderModeToggle() {
    if (!el.modeToggle) return;
    el.modeToggle.hidden = !opts.enableModeToggle;
    if (!opts.enableModeToggle) return;
    const isModify = settings.interactionMode === 'modify';
    const label = isModify ? 'Modify' : 'Ask';
    const nextLabel = isModify ? 'Ask' : 'Modify';
    el.modeToggle.textContent = label;
    el.modeToggle.classList.toggle('is-modify', isModify);
    el.modeToggle.setAttribute('aria-pressed', String(isModify));
    el.modeToggle.setAttribute('aria-label', `Mode: ${label}. Click to switch to ${nextLabel}`);
    el.modeToggle.title = `Switch to ${nextLabel}`;
  }

  function setMode(nextMode) {
    settings.interactionMode = normalizeInteractionMode(nextMode);
    renderModeToggle();
    opts.onModeChange?.({ interactionMode: settings.interactionMode, scopeKey: store.getScope() });
    return settings.interactionMode;
  }

  function setScope(nextScopeKey) {
    stopAll();
    if (el.textarea && !editingId) store.setDraft(el.textarea.value);
    const normalized = normalizeScopeKey(nextScopeKey);
    settings.scopeKey = normalized;
    store.setScope(normalized);
    resetComposer();
    const savedDraft = store.getDraft(normalized);
    if (el.textarea && savedDraft) {
      el.textarea.value = savedDraft;
      autoGrow();
      updateSendState();
    }
    forceScroll = true;
    renderAll();
    if (liveVoice && liveVoiceActive) {
      resolveContext(null).then((ctx) => liveVoice.switchContext({ scopeKey: normalized, context: ctx }));
    }
    return normalized;
  }

  function openHistory() {
    renderHistory();
    el.history.hidden = false;
    el.history.querySelector('[data-ie=close-history]').focus();
  }

  function closeHistory() {
    el.history.hidden = true;
  }

  // Event wiring
  root.addEventListener('click', (e) => {
    const jumpQuote = e.target.closest?.('[data-ie-jump]');
    if (jumpQuote && root.contains(jumpQuote)) {
      const targetRow = el.stream.querySelector(`.ie-msg[data-id="${jumpQuote.dataset.ieJump}"]`);
      if (targetRow) {
        targetRow.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        targetRow.dataset.highlight = 'true';
        setTimeout(() => { delete targetRow.dataset.highlight; }, 1300);
      }
      return;
    }
    const t = e.target.closest('button');
    if (!t || !root.contains(t)) return;
    const action = t.dataset.ie;
    if (action === 'attach') el.file.click();
    else if (action === 'search') {
      const opening = el.searchBar.hidden;
      el.searchBar.hidden = !opening;
      if (opening) el.searchInput.focus();
      else if (searchQuery) { searchQuery = ''; el.searchInput.value = ''; renderStream(); }
    } else if (action === 'jump') {
      el.stream.scrollTo?.({ top: el.stream.scrollHeight, behavior: 'smooth' });
      el.jump.hidden = true;
    } else if (action === 'commands') {
      if (el.commandPicker.hidden) {
        showCommands();
        el.commandPicker.querySelector('button')?.focus();
      } else {
        closeCommands();
      }
    } else if (t.dataset.ieCommand) selectCommand(t.dataset.ieCommand);
    else if (action === 'history') openHistory();
    else if (action === 'close-history') closeHistory();
    else if (action === 'stop') stopAll();
    else if (action === 'cancel-context') { if (editingId) el.textarea.value = ''; editingId = null; replyTarget = null; autoGrow(); renderComposerExtras(); }
    else if (action === 'routing-toggle') { showRoutingMenu(el.routingMenu.hidden); }
    else if (t.dataset.ieRouteAuto) {
      settings.routing = normalizeRouting({ routingMode: 'auto', routingNode: 'auto' });
      renderRoutingMenu();
      showRoutingMenu(false);
    } else if (t.dataset.ieRouteMode) {
      const next = t.dataset.ieRouteMode;
      settings.routing = normalizeRouting({
        routingMode: settings.routing.routingMode === next ? 'auto' : next,
        routingNode: settings.routing.routingNode,
      });
      renderRoutingMenu();
    } else if (t.dataset.ieRouteNode) {
      const next = t.dataset.ieRouteNode;
      settings.routing = normalizeRouting({
        routingMode: settings.routing.routingMode,
        routingNode: settings.routing.routingNode === next ? 'auto' : next,
      });
      renderRoutingMenu();
    } else if (action === 'confirm-ok') closeConfirm(true);
    else if (action === 'confirm-cancel') closeConfirm(false);
    else if (action === 'clear') {
      confirmAction({
        title: 'Clear conversation',
        message: 'Archive this thread to History and start a fresh conversation?',
        confirmLabel: 'Clear',
        cancelLabel: 'Keep',
      }).then((ok) => { if (ok) clearConversation(); });
    } else if (action === 'delete-history') {
      confirmAction({
        title: 'Delete all history',
        message: 'Permanently delete all archived conversations in this scope?',
        confirmLabel: 'Delete all',
        cancelLabel: 'Cancel',
      }).then((ok) => { if (ok) { store.deleteHistory(); closeHistory(); } });
    } else if (action === 'mode-toggle') {
      setMode(settings.interactionMode === 'modify' ? 'ask' : 'modify');
    } else if (t.dataset.ieMode) { settings.mode = t.dataset.ieMode; renderTools(); }
    else if (t.dataset.ieReply) startReply(t.dataset.ieReply);
    else if (t.dataset.ieEdit) startEdit(t.dataset.ieEdit);
    else if (t.dataset.ieDelete) deleteMessage(t.dataset.ieDelete);
    else if (t.dataset.ieRetry) retry(t.dataset.ieRetry);
    else if (t.dataset.ieRemove) { attachments = attachments.filter((a) => a.id !== t.dataset.ieRemove); renderComposerExtras(); }
    else if (t.dataset.ieSuggest) submit(t.dataset.ieSuggest);
    else if (t.dataset.ieThread) { store.openThread(t.dataset.ieThread); closeHistory(); forceScroll = true; renderAll(); }
    else if (t.dataset.ieCopy) {
      const m = store.getMessage(t.dataset.ieCopy);
      navigator.clipboard?.writeText(m?.text || '').then(() => flash('Copied'), () => flash('Copy is blocked here'));
    }
  });

  root.addEventListener('change', (e) => {
    const setting = e.target.dataset?.ieSetting;
    if (setting) settings[setting] = e.target.value;
    if (e.target === el.file) { addFiles(el.file.files); el.file.value = ''; }
  });

  el.stream.addEventListener('scroll', syncJumpButton, { passive: true });
  el.searchInput?.addEventListener('input', () => {
    searchQuery = el.searchInput.value;
    renderStream();
  });
  el.switchAgent.addEventListener('click', () => showAgentSettings(el.tools.hidden));
  el.voice.addEventListener('pointerdown', () => {
    if (liveVoice && !liveVoiceActive) liveVoice.prefetch(store.getScope()).catch(() => {});
  });
  el.voice.addEventListener('click', requestVoiceCallback);
  el.form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  el.textarea.addEventListener('input', () => {
    if (!editingId) store.setDraft(el.textarea.value);
    autoGrow();
    updateSendState();
    if (/^\/[a-z0-9_-]*$/i.test(el.textarea.value)) showCommands(el.textarea.value.toLowerCase());
    else closeCommands();
  });
  el.textarea.addEventListener('keydown', (e) => {
    if (!el.commandPicker.hidden && e.key === 'ArrowDown') {
      e.preventDefault();
      el.commandPicker.querySelector('button')?.focus();
    }
    if (e.key === 'Escape' && !el.commandPicker.hidden) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
    if (e.key === 'Escape' && (editingId || replyTarget)) { editingId = null; replyTarget = null; renderComposerExtras(); }
  });
  el.textarea.addEventListener('paste', (e) => {
    const files = Array.from(e.clipboardData?.files || []);
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
  root.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); root.dataset.dragging = 'true'; } });
  root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) root.dataset.dragging = 'false'; });
  root.addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); root.dataset.dragging = 'false'; addFiles(e.dataTransfer.files); } });
  el.commandPicker.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const direction = e.key === 'ArrowDown' ? 1 : -1;
    const buttons = [...el.commandPicker.querySelectorAll('button')];
    const index = buttons.indexOf(e.target);
    e.preventDefault();
    buttons[(index + direction + buttons.length) % buttons.length]?.focus();
  });
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    if (!el.confirmModal.hidden) {
      closeConfirm(false);
    } else if (!el.routingMenu.hidden) {
      showRoutingMenu(false);
      el.routingToggle.focus();
    } else if (!el.commandPicker.hidden) {
      const restoreFocus = el.commandPicker.contains(doc.activeElement);
      closeCommands();
      if (restoreFocus) el.commandToggle.focus();
    } else if (!el.history.hidden) {
      closeHistory();
    } else if (!el.tools.hidden && root.contains(doc.activeElement)) {
      showAgentSettings(false);
      el.switchAgent.focus();
    }
  };
  const dismissCommands = (e) => {
    if (!el.commandPicker.contains(e.target) && e.target !== el.textarea && !el.commandToggle.contains(e.target)) {
      closeCommands();
    }
    if (!el.routingMenu.hidden && !el.routingMenu.contains(e.target) && !el.routingToggle.contains(e.target)) {
      showRoutingMenu(false);
    }
  };
  doc.addEventListener('keydown', onKey);
  doc.addEventListener('pointerdown', dismissCommands);
  doc.addEventListener('focusin', dismissCommands);

  // Swipe right on any message to quote it.
  let swipe = null;
  el.stream.addEventListener('pointerdown', (e) => {
    const msg = e.target.closest('.ie-msg');
    if (!msg || e.target.closest('button,a') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    swipe = { id: msg.dataset.id, x: e.clientX, y: e.clientY, dx: 0, active: false, pointer: e.pointerId };
  });
  el.stream.addEventListener('pointermove', (e) => {
    if (!swipe || e.pointerId !== swipe.pointer) return;
    const dx = e.clientX - swipe.x;
    const dy = e.clientY - swipe.y;
    if (!swipe.active) {
      if (Math.abs(dy) > 12) { swipe = null; return; }
      if (dx > 10 && Math.abs(dx) > Math.abs(dy)) swipe.active = true; else return;
    }
    const prevDx = swipe.dx;
    swipe.dx = Math.max(0, Math.min(dx, 90));
    if (swipe.dx >= 56 && prevDx < 56 && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(10); } catch {}
    }
    const msg = el.stream.querySelector(`.ie-msg[data-id="${swipe.id}"]`);
    if (msg) { msg.dataset.swiping = 'true'; msg.querySelector('.ie-bubble').style.transform = `translateX(${swipe.dx}px)`; }
  });
  const endSwipe = () => {
    if (!swipe) return;
    const msg = el.stream.querySelector(`.ie-msg[data-id="${swipe.id}"]`);
    if (msg) { msg.dataset.swiping = 'false'; msg.querySelector('.ie-bubble').style.transform = ''; }
    if (swipe.active && swipe.dx >= 56) startReply(swipe.id);
    swipe = null;
  };
  el.stream.addEventListener('pointerup', endSwipe);
  el.stream.addEventListener('pointercancel', endSwipe);
  el.stream.addEventListener('pointerleave', endSwipe);

  applyChrome();
  renderAll();
  renderComposerExtras();

  if (opts.liveEvents || opts.liveEventEndpoint) {
    liveStream = opts.liveEvents || createLiveEventStream({
      endpoint: opts.liveEventEndpoint,
      onEvent: (ev) => {
        if (ev?.label && el.presence && !store.isBusy()) el.presence.textContent = String(ev.label);
        opts.onLiveEvent?.(ev);
      },
    });
    liveStream.connect?.();
  }

  return {
    element: root,
    store,
    send: (text) => submit(String(text ?? '')),
    addAttachment: (file) => addFiles([file]),
    replyTo: startReply,
    edit: startEdit,
    deleteMessage,
    retry,
    stop: stopAll,
    clear: clearConversation,
    confirm: confirmAction,
    setScope,
    getScope: () => store.getScope(),
    listScopes: () => store.listScopes(),
    getDraft: (scopeKey) => store.getDraft(scopeKey),
    getMode: () => settings.interactionMode,
    setMode,
    getCouncil: () => opts.council || null,
    setRouting(nextRouting) {
      settings.routing = normalizeRouting(nextRouting);
      renderRoutingMenu();
      return { ...settings.routing, label: formatRoutingLabel(settings.routing) };
    },
    getRouting: () => ({ ...settings.routing, label: formatRoutingLabel(settings.routing) }),
    openHistory,
    closeHistory,
    getState: () => store.getState(),
    getSettings: () => ({ ...settings, routing: { ...settings.routing } }),
    setAdapter(next) { adapter = next || createDemoAdapter(); },
    update(next = {}) {
      Object.assign(opts, next);
      if ('scopeKey' in next) setScope(next.scopeKey);
      if ('routing' in next) settings.routing = normalizeRouting(next.routing);
      if ('modes' in next) { modes = normalizeOptions(next.modes); settings.mode = next.mode ?? modes[0]?.value ?? null; }
      if ('models' in next) { models = normalizeOptions(next.models); settings.model = next.model ?? models[0]?.value ?? null; }
      if ('efforts' in next) { efforts = normalizeOptions(next.efforts); settings.effort = next.effort ?? efforts[0]?.value ?? null; }
      if ('commands' in next) { commands = createCommandRegistry(next.commands); closeCommands(); }
      if ('adapter' in next) adapter = next.adapter || createDemoAdapter();
      if ('theme' in next) root.dataset.ieTheme = next.theme;
      applyChrome();
      renderAll();
    },
    destroy() {
      stopAll();
      liveStream?.close?.();
      if (liveVoice && liveVoiceActive) liveVoice.stop().catch(() => {});
      closeConfirm(false);
      doc.removeEventListener('keydown', onKey);
      doc.removeEventListener('pointerdown', dismissCommands);
      doc.removeEventListener('focusin', dismissCommands);
      container.innerHTML = '';
    },
  };
}
