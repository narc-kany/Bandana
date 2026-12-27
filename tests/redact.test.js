const test = require('node:test');
const assert = require('node:assert/strict');
const { band } = require('./helpers');
const { containsSecret, redact, redactText, redactValue } = require('../hooks/bandana-redact');

// Joined here, so no scanner takes this file for a leak.
const FILL = 'a1B2c3D4e5F6g7H8i9J0'.repeat(5);
const fake = (...parts) => parts.join('');
const STORAGE = fake(FILL.slice(0, 76), '+AS', 't', 'abcdef', '==');
const FORMATS = {
  'GitLab access token': fake('gl', 'pat-', FILL.slice(0, 20)), 'GitLab OAuth secret': fake('gl', 'oas-', FILL.slice(0, 64)),
  'GitLab deploy token': fake('gl', 'dt-', FILL.slice(0, 20)), 'GitLab runner token': fake('gl', 'rt-', FILL.slice(0, 20)),
  'Stripe live key': fake('sk', '_live_', FILL.slice(0, 24)), 'Stripe test key': fake('sk', '_test_', FILL.slice(0, 24)),
  'Stripe restricted key': fake('rk', '_live_', FILL.slice(0, 24)), 'Stripe webhook secret': fake('wh', 'sec_', FILL.slice(0, 32)),
  'npm token': fake('np', 'm_', FILL.slice(0, 36)), 'Hugging Face token': fake('h', 'f_', FILL.slice(0, 34)),
  'SendGrid key': fake('S', 'G.', FILL.slice(0, 22), '.', FILL.slice(0, 43)), 'Azure storage key': STORAGE,
  'Azure AI key': fake(FILL.slice(0, 72), 'AAAB', 'ACOG', 'wXyZ'), 'Entra client secret': fake('aB3', '8Q~', FILL.slice(0, 34)),
};

// [input, the part that must be gone]. Fake values only.
const SECRETS = [
  ...Object.values(FORMATS).flatMap((token) => [['leaked ' + token + ' in a title', token], ['const x = "' + token + '"', token]]),
  ['DefaultEndpointsProtocol=https;AccountName=acme;Account' + 'Key=' + STORAGE + ';EndpointSuffix=core.windows.net', STORAGE.slice(0, 40)],
  ['Endpoint=sb://acme.servicebus.windows.net/;SharedAccess' + 'Key=c2VjcmV0dmFsdWU=', 'c2VjcmV0dmFsdWU'],
  ['https://acme.blob.core.windows.net/c/f.txt?sv=2024-11-04&sp=r&sig=' + 'abcDEF123%2B'.repeat(4) + '%3D', 'abcDEF123'],
  ['AZURE_OPENAI_KEY=0123456789abcdef0123456789abcdef', '0123456789abcdef'],
  ['Ocp-Apim-Subscription-Key: 0123456789abcdef0123456789abcdef', '0123456789abcdef'],
  ['{"speech_key": "0123456789abcdef0123456789abcdef"}', '0123456789abcdef'],
  ['postgres://bob:pa/ss@word@db:5432/x', 'ss@word'],
  ['https://bob:t0k/en@git.example.com/a.git', 't0k/en'],
  ['DB_PASSWORD=hunter2secret', 'hunter2secret'],
  ['AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMIK7MDENGbPxRfiCY', 'wJalrXUtnFEMI'],
  ['OPENAI_API_KEY=abcdef1234567890', 'abcdef1234567890'],
  ['export db_password="two words here"', 'two words'],
  ['{"password": "hunter2secret"}', 'hunter2secret'],
  ["{'api_key': 'k-123456'}", 'k-123456'],
  ['client_secret: "s3cr3tvalue"', 's3cr3tvalue'],
  ['authorization: "Bearer abc.def12345"', 'abc.def12345'],
  ['Authorization: Basic dXNlcjpwYXNz', 'dXNlcjpwYXNz'],
  ['curl -H "Authorization: Token tok_9f8e7d6c5b"', 'tok_9f8e7d6c5b'],
  ['mysql -u root -phunter2secret db', 'hunter2secret'],
  ['tool --password hunter2 run', 'hunter2'],
  ['tool --passwd=hunter2', 'hunter2'],
  ['tool --api-key abc123def --token zzz999', 'abc123def'],
  ['tool --secret "my secret"', 'my secret'],
  ['postgres://bob:p4ssw0rd@db:5432/x', 'p4ssw0rd'],
  ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.SflKxwRJSMeKKF2QT4fw', 'SflKxwRJSMeKKF2QT4fw'],
  ['key sk-abcdefghij1234567890', 'sk-abcdefghij'],
  ['ghp_abcdefghijklmnopqrstuvwx', 'ghp_abcdefghij'],
  ['github_pat_11ABCDEFG0abcdefghijkl', 'github_pat_11'],
  ['AKIAIOSFODNN7EXAMPLE', 'AKIAIOSF'],
  ['ASIAIOSFODNN7EXAMPLE', 'ASIAIOSF'],
  ['xoxb-1234567890-abcdefgh', 'xoxb-1234567890'],
  ['AIzaSyA-abcdefghijklmnopqrstuvwxyz012', 'AIzaSyA'],
  ['ya29.a0AfH6SMBabcdefghijklmnop', 'ya29.a0AfH6'],
  ['-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----', 'MIIEowIBAAKCAQEA'],
];

const HARMLESS = [
  'Basic authentication is used here', 'max_tokens: 4000', 'src/token.js: fix expiry', 'the password field is required',
  'https://example.com/docs?page=2', 'git log --oneline', 'const secret = null',
  'npm_config_registry_with_a_long_underscored_name', 'hf_hub_download(repo_id)', 'http://localhost:3000/users/@me', 'AZURE_KEY_VAULT_NAME=acme',
  'commit 0123456789abcdef0123456789abcdef01234567', 'const sig=sign(body)', 'glpat- tokens and sk_live_ keys are redacted',
];

test('every secret shape is removed, and redacting twice changes nothing', () => {
  for (const [input, secret] of SECRETS) {
    const { text, count } = redactText(input);
    assert.ok(!text.includes(secret), input + ' -> ' + text);
    assert.ok(text.includes('[REDACTED]') && count > 0, input);
    assert.equal(redact(text), text, 'not idempotent: ' + text);
    assert.equal(containsSecret(input), true);
  }
});

test('ordinary text is left alone', () => {
  for (const input of HARMLESS) assert.deepEqual(redactText(input), { text: input, count: 0 });
});

test('long unbroken input is handled quickly', () => {
  const started = Date.now();
  for (const input of ['a'.repeat(200000), 'password'.repeat(25000), 'a.'.repeat(100000), 'eyJ-'.repeat(50000),
    'mysql '.repeat(20000), 'a://b:'.repeat(20000), 'azure'.repeat(30000), 'A'.repeat(100000), 'sig='.repeat(30000)]) redact(input);
  assert.ok(Date.now() - started < 3000);
});

test('redactValue walks objects and drops values under secret names', () => {
  const out = redactValue({ password: 'x1', nested: [{ apiKey: 'y2', note: 'DB_PASSWORD=z3' }], max_tokens: 5, deep: { a: { b: {} } } }, 3);
  assert.equal(out.password, '[REDACTED]');
  assert.equal(out.nested[0].apiKey, '[REDACTED]');
  assert.equal(out.nested[0].note, 'DB_PASSWORD=[REDACTED]');
  assert.equal(out.max_tokens, 5);
  assert.equal(out.deep.a.b, '[TRUNCATED]');
});

test('the band copy redacts exactly like the hooks copy', async () => {
  const mirror = await band('redact');
  for (const input of [...SECRETS.map((s) => s[0]), ...HARMLESS]) assert.equal(mirror.redact(input), redact(input), input);
});

test('the saved page hides keys that an older ledger or history file still holds', async () => {
  const board = await band('board');
  const tokens = Object.values(FORMATS);
  const cell = (text) => '"' + text.replace(/"/g, '""') + '"';
  const csv = 'key,started,project,name\n' + tokens.map((token, i) => `k${i},2026-12-01 10:00,app,${cell('use ' + token)}`).join('\n') + '\n';
  const history = JSON.stringify({ sessions: [{ id: 's', title: tokens.join(' ') }], checkpoints: [] });
  const html = board.boardHtml(board.tasksFrom(csv), Date.now(), '', history);
  for (const [name, token] of Object.entries(FORMATS)) assert.ok(!html.includes(token), name);
});
