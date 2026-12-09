#!/usr/bin/env node
// Interactive setup wizard for Input Engine.
// Detects local coding CLIs (claude, codex, gemini, agy) or configures an API key / demo mode.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';
import { detectAvailableClis, SUPPORTED_CLIS } from '../server/backends.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT, '.env');

const checkOnly = process.argv.includes('--check');
const clis = detectAvailableClis();

console.log('Input Engine setup');
console.log(`Detected local coding CLIs: ${clis.length ? clis.join(', ') : 'none'}`);

if (checkOnly) {
  console.log(`Supported CLIs: ${SUPPORTED_CLIS.join(', ')}`);
  console.log(`Env file present: ${fs.existsSync(ENV_PATH) ? 'yes' : 'no'}`);
  process.exit(0);
}

const rl = readline.createInterface({ input, output });
try {
  const defaultChoice = clis[0] || 'demo';
  const backend = (await rl.question(`Backend [demo, claude, codex, gemini, agy, openai, anthropic, gemini-api] (${defaultChoice}): `)).trim() || defaultChoice;
  const port = (await rl.question('Local server port (4310): ')).trim() || '4310';

  const lines = [
    `PORT=${port}`,
    `INPUT_ENGINE_BACKEND=${backend}`,
    'INPUT_ENGINE_MODEL=',
  ];

  if (backend === 'openai') {
    const key = (await rl.question('OPENAI_API_KEY: ')).trim();
    lines.push(`OPENAI_API_KEY=${key}`);
  } else if (backend === 'anthropic') {
    const key = (await rl.question('ANTHROPIC_API_KEY: ')).trim();
    lines.push(`ANTHROPIC_API_KEY=${key}`);
  } else if (backend === 'gemini-api') {
    const key = (await rl.question('GEMINI_API_KEY: ')).trim();
    lines.push(`GEMINI_API_KEY=${key}`);
  }

  fs.writeFileSync(ENV_PATH, `${lines.join('\n')}\n`, 'utf8');
  console.log(`Wrote ${ENV_PATH}. Start the demo with: npm run demo`);
} finally {
  rl.close();
}
