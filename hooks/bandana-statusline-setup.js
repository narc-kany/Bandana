// Keeps the status badge working: installs a copy of its script, and offers the setup when there is none.
//
// The plugin folder carries the version in its name and is deleted by an update, so a status line must never
// run the script from there. It runs a copy in the Claude config folder, and every session refreshes that copy.

const fs = require('fs');
const path = require('path');
const { getClaudeDir, getQuietStartup, isShellSafe } = require('./bandana-config');

const WINDOWS = process.platform === 'win32';
const BADGE = 'bandana-statusline';

// The status line command in settings.json: null when none is set. A settings file that cannot be parsed throws.
function configuredCommand(settingsFile) {
  if (!fs.existsSync(settingsFile)) return null;
  const { statusLine } = JSON.parse(fs.readFileSync(settingsFile, 'utf8').replace(/^\uFEFF/, ''));
  return statusLine ? String(statusLine.command || '') : null;
}

// The badge script that command runs, quoted or bare, or ''.
function scriptIn(command) {
  const found = new RegExp('"([^"]*' + BADGE + '\\.(?:sh|ps1))"|(\\S*' + BADGE + '\\.(?:sh|ps1))').exec(command || '');
  return found ? found[1] || found[2] : '';
}

// Whether the script is certainly gone. ~, $HOME and, on Windows, Git Bash paths such as /c/Users only resolve in
// the shell, so they are never called missing. A path with odd characters is not repeated to the model.
function isGone(script) {
  const plain = WINDOWS ? /^(?:[a-z]:[\\/]|\\\\)/i.test(script) : path.isAbsolute(script);
  return plain && isShellSafe(script) && !fs.existsSync(script);
}

// Written beside the target and renamed over it: a link at the target is replaced and not followed, and another
// session never runs half a script.
function install(name, target) {
  const draft = target + '.' + process.pid + '.tmp';
  try {
    fs.copyFileSync(path.join(__dirname, name), draft, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(draft, 0o644);
    fs.renameSync(draft, target);
  } finally {
    fs.rmSync(draft, { force: true });
  }
}

const OFFER = ' Offer to do this for the user in your first reply.';

function brokenNote(settingsFile, gone, target) {
  return 'STATUSLINE BROKEN: the status line in ' + settingsFile + ' runs ' + gone + ', a file that a bandana update removed, so its badge is empty. ' +
    'Point it at ' + target + ' instead, which updates keep, quoted for the shell in use, and leave the rest of the command alone.' + OFFER;
}

function setupNote(settingsFile, target) {
  const intro = 'STATUSLINE SETUP NEEDED: bandana has a status badge that shows the active mode, such as [BANDANA] or [BANDANA:ULTRA], and it is not set up. ';
  if (!isShellSafe(target)) {
    return intro + 'The path of its script has characters that need care in a shell. Add a statusLine of type "command" to ' + settingsFile +
      ' that runs ' + path.basename(target) + ' from ' + path.dirname(target) + ', with the path escaped for the shell in use.' + OFFER;
  }
  const command = (WINDOWS ? 'powershell -ExecutionPolicy Bypass -File' : 'bash') + ' "' + target + '"';
  return intro + 'Add this to ' + settingsFile + ': "statusLine": ' + JSON.stringify({ type: 'command', command }) + '.' + OFFER;
}

// Refreshes the installed script and returns what to tell the model, or ''. Each thing is said once: the marker
// file holds the broken path that was reported, or nothing after the setup offer.
function statuslineNote() {
  const dir = getClaudeDir();
  const settingsFile = path.join(dir, 'settings.json');
  const command = configuredCommand(settingsFile);
  const script = scriptIn(command);
  const gone = script && isGone(script) ? script : '';

  const name = BADGE + ((script ? script.endsWith('.ps1') : WINDOWS) ? '.ps1' : '.sh');
  const target = path.join(dir, name);
  const marker = path.join(dir, '.bandana-statusline-nudged');
  const said = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : null;
  // quietStartup holds back the offer, and leaves it to be made later. It never hides a broken path.
  const speak = gone ? said !== gone : command === null && said === null && !getQuietStartup();

  if (speak || fs.existsSync(target)) install(name, target);
  if (!speak) return '';
  try { fs.writeFileSync(marker, gone); } catch (e) { /* it is said again next time */ }
  return gone ? brokenNote(settingsFile, gone, target) : setupNote(settingsFile, target);
}

module.exports = { statuslineNote };
