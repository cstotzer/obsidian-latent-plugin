// Redaction patterns (diagnostics-logging "Tokens and credentials never reach the log").
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { redactText, redactValue, REDACTED } = loadSource('core/diagnostics/redact.ts');

const classic = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const fineGrained = 'github_pat_' + '11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz';

test('GitHub tokens are replaced, the rest of the text stays', () => {
  assert.equal(redactText(`Request failed with ${classic} (401)`), `Request failed with ${REDACTED} (401)`);
  assert.equal(redactText(`see ${fineGrained} here`), `see ${REDACTED} here`);
  for (const prefix of ['gho_', 'ghu_', 'ghs_', 'ghr_']) {
    assert.ok(!redactText(prefix + 'x'.repeat(36)).includes('x'.repeat(36)));
  }
});

test('a short ghp_ word is not a token', () => {
  assert.equal(redactText('see ghp_docs for help'), 'see ghp_docs for help');
});

test('Authorization header values are replaced, in text and in JSON', () => {
  assert.equal(redactText('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig'), `Authorization: ${REDACTED}`);
  assert.equal(redactText('{"authorization":"token abc123def456"}'), `{"authorization":"${REDACTED}"}`);
});

test('Bearer and Basic values are replaced, the scheme stays', () => {
  assert.equal(redactText('sent Bearer abcdefghijklmnop to the server'), `sent Bearer ${REDACTED} to the server`);
  assert.equal(redactText('Basic dXNlcjpwYXNzd29yZA=='), `Basic ${REDACTED}`);
  assert.equal(redactText('a basic understanding of tokens'), 'a basic understanding of tokens');
});

test('secret-named assignments are replaced, other variables stay', () => {
  assert.equal(redactText('env GITHUB_TOKEN=abc123 PATH=/usr/bin:/bin'), `env GITHUB_TOKEN=${REDACTED} PATH=/usr/bin:/bin`);
  assert.equal(redactText('https://api.example.com/x?access_token=s3cr3t&page=2'), `https://api.example.com/x?access_token=${REDACTED}&page=2`);
  assert.equal(redactText('{"apiKey": "k-123", "model": "gpt-x"}'), `{"apiKey": "${REDACTED}", "model": "gpt-x"}`);
  assert.equal(redactText('MY_PASSWORD: hunter2'), `MY_PASSWORD: ${REDACTED}`);
});

test('words that only contain a secret name are not touched', () => {
  const text = 'The author used a tokenizer; model claude-sonnet-5-5 answered with 12 tokens.';
  assert.equal(redactText(text), text);
});

test('passwords in URLs are replaced, user and host stay', () => {
  assert.equal(redactText('proxy https://me:p4ss@proxy.local:8080/'), `proxy https://me:${REDACTED}@proxy.local:8080/`);
  assert.equal(redactText('see https://example.com:8080/path'), 'see https://example.com:8080/path');
});

test('registered secret values are replaced wherever they appear; short ones are ignored', () => {
  assert.equal(redactText('mcp said: xyz-very-secret-1 failed', ['xyz-very-secret-1']), `mcp said: ${REDACTED} failed`);
  assert.equal(redactText('value abc', ['abc']), 'value abc');
});

test('structural: secret-named keys are replaced at any depth, others stay', () => {
  const env = { GITHUB_TOKEN: 'abc', PATH: '/bin', PWD: '/home/me', nested: { apiKey: 'k', name: 'n', clientSecret: 's' } };
  assert.deepEqual(redactValue(env), {
    GITHUB_TOKEN: REDACTED,
    PATH: '/bin',
    PWD: '/home/me',
    nested: { apiKey: REDACTED, name: 'n', clientSecret: REDACTED },
  });
  assert.equal(env.GITHUB_TOKEN, 'abc', 'the original is not changed');
});

test('structural: the value under a note-content key becomes its length, at any depth and letter case', () => {
  const details = {
    path: 'Notes/a.md',
    text: 'my private note',
    Body: { n: 1 },
    results: [{ path: 'b.md', snippet: 'secret words', score: 0.5 }, { QUERY: 'what is in my diary', Excerpt: 'x' }],
    nested: { deeper: { markdown: '# heading', chunk: 'abc', passage: '', content: 'c', query: 'q' } },
  };
  assert.deepEqual(redactValue(details), {
    path: 'Notes/a.md',
    text: '[content: 15 chars]',
    Body: '[content]',
    results: [
      { path: 'b.md', snippet: '[content: 12 chars]', score: 0.5 },
      { QUERY: '[content: 19 chars]', Excerpt: '[content: 1 chars]' },
    ],
    nested: { deeper: { markdown: '[content: 9 chars]', chunk: '[content: 3 chars]', passage: '[content: 0 chars]', content: '[content: 1 chars]', query: '[content: 1 chars]' } },
  });
  assert.equal(details.text, 'my private note', 'the original is not changed');
});

test('structural: keys that only contain a content word stay as they are', () => {
  const details = { contentLength: 120, textLength: 4, queryMs: 12, bodyParts: 2, subcontent: 'visible' };
  assert.deepEqual(redactValue(details), details);
});

test('structural: an undefined value under a content key stays undefined', () => {
  assert.deepEqual(redactValue({ text: undefined }), { text: undefined });
});

test('structural: cycles, functions, depth and errors give safe values', () => {
  const cyclic = { a: 1 };
  cyclic.self = cyclic;
  assert.deepEqual(redactValue(cyclic), { a: 1, self: '[Circular]' });
  assert.deepEqual(redactValue({ f() {} }), { f: '[Function]' });
  const deep = { l1: { l2: { l3: { l4: { l5: { l6: { l7: 1 } } } } } } };
  assert.deepEqual(redactValue(deep), { l1: { l2: { l3: { l4: { l5: { l6: '[Object]' } } } } } });
  assert.deepEqual(redactValue({ error: new TypeError('bad') }), { error: { name: 'TypeError', message: 'bad' } });
  const shared = { x: 1 };
  assert.deepEqual(redactValue([shared, shared]), [{ x: 1 }, { x: 1 }], 'a repeated object is not a cycle');
});
