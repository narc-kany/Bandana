// bandana — finds a program on PATH, and nowhere else. On Windows a bare name is looked for in the working
// folder first, so a cloned repository holding a git.exe would be run. Every git call goes through here.
// The band cannot import CommonJS: programPaths in hooks/band/metrics.ts is the same rule.

const fs = require('node:fs');
const path = require('node:path');

const same = (dir) => {
  let full = path.resolve(dir);
  try { full = fs.realpathSync.native(full); } catch (e) { /* gone: compare as written */ }
  return process.platform === 'win32' ? full.toLowerCase() : full;
};
const isFile = (file) => { try { return fs.statSync(file).isFile(); } catch (e) { return false; } };
const found = new Map();

// The program's full path, or null. Entries that are empty, relative (`.`), the working folder or one of
// `avoid` (the repository) are skipped. Only .exe on Windows: a .cmd or .bat would need a shell.
function which(name, ...avoid) {
  const PATH = String(process.env.PATH || process.env.Path || '');
  const banned = new Set([process.cwd(), ...avoid.filter(Boolean)].map(same));
  const key = [name, PATH, ...banned].join('\0');
  if (found.has(key)) return found.get(key);
  let hit = null;
  for (const entry of PATH.split(path.delimiter)) {
    const dir = entry.trim().replace(/^"(.*)"$/, '$1');
    if (!path.isAbsolute(dir) || banned.has(same(dir))) continue;
    const file = path.join(dir, process.platform === 'win32' ? name + '.exe' : name);
    if (isFile(file)) { hit = file; break; }
  }
  if (hit) found.set(key, hit); // a miss is not kept: the program may be installed later
  return hit;
}

// git for a repository: its full path, or an ENOENT error. Never the bare name.
function resolveGitBin(root) {
  const git = which('git', root);
  if (!git) throw Object.assign(new Error('git is not on PATH'), { code: 'ENOENT' });
  return git;
}

module.exports = { resolveGitBin, which };
