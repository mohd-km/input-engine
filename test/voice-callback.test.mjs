import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceCallback } from '../src/voice-callback.js';

test('voice callback sends only app identifiers and reserves its ID before async work', async () => {
  const voice = createVoiceCallback();
  const calls = [];
  let release;
  const config = {
    requestId: 'test-voice-callback',
    getContext: () => new Promise(resolve => { release = resolve; }),
    request: async payload => { calls.push(payload); },
  };

  const pending = voice.request(config);
  assert.equal(await voice.request(config), false);
  release({
    app: 'memory', surface: 'document', subjectId: 'sample-guide',
    history: ['excluded'], transcript: 'excluded',
  });
  assert.equal(await pending, true);
  assert.deepEqual(calls, [{
    requestId: config.requestId,
    noRedial: true,
    context: { app: 'memory', surface: 'document', subjectId: 'sample-guide' },
  }]);
  assert.equal(await voice.request(config), false);
});

test('an uncertain callback outcome does not unlock the original ID', async () => {
  const voice = createVoiceCallback();
  let calls = 0;
  const config = {
    requestId: 'test-voice-callback',
    getContext: () => ({ app: 'workspace' }),
    request: async () => { calls++; throw new Error('Unknown outcome'); },
  };
  await assert.rejects(voice.request(config), /Unknown outcome/);
  assert.equal(await voice.request(config), false);
  assert.equal(calls, 1);
});
