// Reads the one JSON payload a hook gets on stdin. Shared by every hook script.
//
// A host may leave the pipe open, or a shell wrapper may eat the payload. The hook then answers after
// WAIT_MS with whatever arrived. That timer keeps the process alive on purpose: an unref'd one may never fire.

const WAIT_MS = 1000;

function parsePayload(text) {
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, '')); // Windows shells may add a byte order mark
    return value && typeof value === 'object' ? value : null;
  } catch (e) {
    return null;
  }
}

// Calls answer(payload) once, with null when no usable JSON came, then ends the process with status 0.
// An error inside answer() is dropped: a hook never costs the person their turn.
function runHook(answer) {
  const chunks = [];
  let answered = false;
  const settle = () => {
    if (answered) return;
    answered = true;
    try { answer(parsePayload(Buffer.concat(chunks).toString('utf8'))); } catch (e) { /* fail open */ }
    process.exit(0);
  };
  process.stdin.on('data', (chunk) => chunks.push(chunk));
  for (const event of ['end', 'error']) process.stdin.on(event, settle);
  setTimeout(settle, WAIT_MS);
}

// True when the file was started as a hook, by path or by `node -e "require(...)"`, and false when required.
const startedAsHook = (mod) => require.main === mod || Boolean(mod.parent && mod.parent.id === '[eval]');

module.exports = { parsePayload, runHook, startedAsHook };
