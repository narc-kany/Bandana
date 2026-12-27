const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { HOOKS, sandbox, node, hook, everything } = require('./helpers');

const SESSION = 'sess-1';
const cli = (box, ...args) => {
  const result = node(box, [path.join(HOOKS, 'bandana-mem.js'), '--project', box.project, '--session', SESSION, ...args]);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};
// What the user types, through the real prompt hook.
const say = (box, prompt, env) => hook(box, 'bandana-mode-tracker.js', { prompt, session_id: SESSION }, { env });

test('the seven older verbs still work, in both spellings', () => {
  const box = sandbox();
  assert.match(say(box, '/bandana remember The pool wrapper is in DB.js'), /saved as #1/);
  assert.match(say(box, '/bandana mem remember second Note'), /saved as #\d/);
  assert.match(say(box, '/bandana recall pool wrapper'), /The pool wrapper is in DB\.js/);
  assert.match(say(box, '/bandana-mem super recall pool'), /SUPER RECALL "pool"/);
  assert.match(say(box, '@bandana timeline 1'), /TIMELINE around #1/);
  assert.match(say(box, '/bandana:bandana expand #1'), /EXPAND #1/);
  assert.match(say(box, '/bandana supersede 1 pool wrapper moved'), /superseded by #/);
  assert.match(say(box, '/bandana forget 1'), /#1 forgotten/);
});

test('status, list, show, pin, link, neighbors, compact and errors', () => {
  const box = sandbox();
  assert.match(say(box, '/bandana mem'), /STATUS[\s\S]*nothing saved/);
  say(box, '/bandana remember alpha note');
  say(box, '/bandana remember beta note');
  assert.match(say(box, '/bandana mem status'), /nodes: memory 2[\s\S]*skipped lines: 0/);
  assert.match(say(box, '/bandana mem pin 1'), /pinned/);
  assert.match(say(box, '/bandana mem list --pinned'), /alpha note.*\[pinned\]/);
  assert.match(say(box, '/bandana mem list --type memory --limit 1'), /1 of 2/);
  assert.match(say(box, '/bandana mem unpin 1'), /unpinned/);
  assert.match(say(box, '/bandana mem link 2 SUPERSEDES 1'), /linked/);
  assert.match(say(box, '/bandana mem link 1 SUPERSEDES 2'), /cycle/);
  assert.match(say(box, '/bandana mem show 1'), /replaced by: #2/);
  assert.ok(!say(box, '/bandana recall alpha').includes('alpha note'), 'superseded notes leave recall');
  assert.match(say(box, '/bandana mem unlink 2 SUPERSEDES 1'), /unlinked/);
  assert.match(say(box, '/bandana recall alpha'), /alpha note/);
  say(box, '/bandana mem link 1 RELATED_TO 2');
  assert.match(say(box, '/bandana mem neighbors 1 --depth 2'), /beta note/);
  assert.match(say(box, '/bandana mem neighbors 1 --depth 3'), /usage/);
  assert.match(say(box, '/bandana mem compact'), /compacted: 0/);
  assert.match(say(box, '/bandana mem show'), /usage \/bandana mem show <id>/);
  assert.match(say(box, '/bandana mem frobnicate'), /unknown command "frobnicate"/);
  assert.match(say(box, '/bandana mem list --nope'), /usage/);
});

test('on and off are answered even while memory is off', () => {
  const box = sandbox({ BANDANA_MEMORY: '' });
  assert.match(say(box, '/bandana mem off'), /turned off/);
  assert.match(say(box, '/bandana remember x'), /is off/);
  assert.match(say(box, '/bandana mem status'), /memory: off/);
  assert.match(say(box, '/bandana mem on'), /turned on/);
  assert.match(say(box, '/bandana remember x marks the spot'), /saved/);
});

test('export refuses to overwrite without --force; purge without --confirm deletes nothing', () => {
  const box = sandbox();
  say(box, '/bandana remember DB_PASSWORD=hunter2secret is set in .env');
  assert.match(say(box, '/bandana mem export'), /"nodes"/);
  assert.match(say(box, '/bandana mem export --out notes.json'), /exported/);
  const file = path.join(box.project, 'notes.json');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('hunter2secret'));
  fs.writeFileSync(file, 'mine');
  assert.match(say(box, '/bandana mem export --out notes.json'), /exists\. Nothing was written/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'mine');
  assert.match(say(box, '/bandana mem export --format md --out notes.json --force'), /exported/);
  assert.match(fs.readFileSync(file, 'utf8'), /^# Bandana memory/);

  const memDir = path.join(box.configDir, 'mem');
  fs.writeFileSync(path.join(memDir, 'unrelated.txt'), 'keep me');
  const before = everything(box.configDir);
  assert.match(say(box, '/bandana mem purge --project'), /dry run[\s\S]*\.jsonl/);
  assert.match(say(box, '/bandana mem purge'), /usage/);
  assert.equal(everything(box.configDir), before);
  assert.match(say(box, '/bandana mem purge --all --confirm'), /deleted 1 files/);
  assert.deepEqual(fs.readdirSync(memDir), ['unrelated.txt']);
});

test('plan, push, pop fail, pop done, refine, tree and context', () => {
  const box = sandbox();
  assert.match(cli(box, 'plan', 'Fix the login bug', '--steps', 'reproduce|patch|test', '--think', 'token refresh'), /RECAP PLAN[\s\S]*Now \(S\[0\]\): #s2 reproduce/);
  assert.match(cli(box, 'push', 'read the auth code', '--steps', 'open file|trace call'), /RECAP DOWN \(depth 2\/5\)/);
  const failed = cli(box, 'pop', '--outcome', 'fail', '--obs', 'TypeError: x is undefined at line 42 password=hunter2secret');
  assert.match(failed, /RECAP FAILURE[\s\S]*Recorded as failure #1/);
  assert.ok(!failed.includes('hunter2secret'));
  assert.match(cli(box, 'pop', '--obs', 'fixed the import', '--resolve-for', '1'), /RECAP JUDGE[\s\S]*fix for #1/);
  assert.match(cli(box, 'context'), /Active plan[\s\S]*fixed by/);
  assert.match(cli(box, 'refine', 's3', '--steps', 'edit|verify'), /refined #s3\. Now: #s\d+ edit/);
  assert.match(cli(box, 'tree'), /\[>\] #s1 Fix the login bug[\s\S]*\[>\] #s\d+ edit/);
  assert.match(cli(box, 'pop'), /RECAP BACKTRACK[\s\S]*Now: #s\d+ verify/);
  assert.match(cli(box, 'pop'), /RECAP JUDGE/);
  assert.match(cli(box, 'pop'), /RECAP RETURN/);
  // The same error again brings the recorded fix back.
  cli(box, 'refine', 's1', '--steps', 'again');
  assert.match(cli(box, 'pop', '--outcome', 'fail', '--obs', 'TypeError: x is undefined at line 7 password=other'), /Fixed before by: .*fixed the import/);
  assert.ok(!everything(box.configDir).includes('hunter2secret'));
  assert.match(cli(box, 'pop'), /Plan closed/);
  assert.match(cli(box, 'pop'), /no plan is active/);
});

test('the CLI refuses what only the user may run', () => {
  const box = sandbox();
  for (const verb of ['purge', 'forget', 'on', 'off', 'export', 'migrate-sqlite']) assert.match(cli(box, verb), /only run by the user/);
  assert.match(cli(box, 'remember', 'free', 'text', 'with', 'words'), /saved as #1/);
});

test('the plan reminder comes every remindEvery prompts, only while a plan runs', () => {
  const box = sandbox({ BANDANA_MEM_REMIND_EVERY: '2' });
  assert.equal(say(box, 'hello'), '');
  cli(box, 'plan', 'Ship it', '--steps', 'a|b');
  assert.equal(say(box, 'one'), '');
  assert.match(say(box, 'two'), /RECAP REMINDER\nRoot goal: Ship it/);
  assert.equal(say(box, 'three'), '');
});

test('context never exceeds budgetChars', () => {
  const box = sandbox();
  cli(box, 'plan', 'A goal ' + 'g'.repeat(150), '--steps', Array.from({ length: 10 }, (_, i) => 'step ' + i + ' ' + 's'.repeat(100)).join('|'));
  for (const budget of [80, 250, 600]) {
    const out = cli(box, 'context', '--budget', String(budget)).trimEnd();
    assert.ok(out.length <= budget || /no plan/.test(out), budget + ': ' + out.length);
  }
  assert.match(cli(box, 'context', '--budget', '600'), /Active plan/);
});

test('tradeoff, shortcut and bandana comments are captured once and linked to the current step', () => {
  const box = sandbox();
  cli(box, 'plan', 'Cache it', '--steps', 'write cache');
  fs.writeFileSync(path.join(box.project, 'cache.js'), [
    '// tradeoff: in memory only, move to disk past 1000 keys', '// shortcut: no eviction yet', '// Bandana: UTC only for now',
    "const url = 'https://bandana: not a marker';", '',
  ].join('\n'));
  fs.writeFileSync(path.join(box.project, 'README.md'), '# Bandana: a title, not a marker\n');
  const transcript = path.join(box.root, 't.jsonl');
  const edit = (id, file) => ({ type: 'tool_use', id, name: 'Write', input: { file_path: path.join(box.project, file) } });
  const record = () => fs.appendFileSync(transcript, JSON.stringify({ type: 'assistant', message: { content: [edit('a', 'cache.js'), edit('b', 'README.md')] } }) + '\n');
  const stop = () => hook(box, 'bandana-mem-capture.js', { session_id: SESSION, transcript_path: transcript, cwd: box.project });
  record(); stop(); record(); stop();
  const out = say(box, '/bandana mem list --type tradeoff');
  assert.match(out, /3 of 3/);
  assert.ok(!out.includes('not a marker') && !out.includes('a title'));
  const id = out.match(/#(\d+) tradeoff/)[1];
  assert.match(say(box, '/bandana mem show ' + id), new RegExp('#' + id + ' INFORMS #s2'));
});
