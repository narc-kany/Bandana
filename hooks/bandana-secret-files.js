// bandana — which files hold credentials by convention. One list for checkpoints (never saved), the guard
// (never read), Git (never staged), cached reports (never fingerprinted) and Review (left out of the diff).
// Names are exact on purpose: credentials.ts and credentials-manager.js are source, and Review must see them.
// The band cannot import CommonJS: SECRET_GLOBS in hooks/band/metrics.ts is the same list, kept equal by a test.

// Git globs, matched against a file's name in any folder, whatever its case.
const SECRET_GLOBS = [
  '.env', '.env.*', '.envrc', '.npmrc', '.netrc', '.pypirc', '.git-credentials',
  'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519',
  'credentials', '*credentials.json', '*credentials.y*ml', '*credentials.toml', '*credentials.ini', '*credentials.csv',
  'secret.json', 'secrets.json', 'secret.y*ml', 'secrets.y*ml', 'secret.toml', 'secrets.toml', 'secret.env', 'secrets.env',
  '*.pem', '*.key', '*.pfx', '*.p12', '*.keystore', '*.jks', '.kube/config', '.docker/config.json',
];
// Placeholders to copy, not secrets.
const EXAMPLES = ['.env.example', '.env.sample', '.env.template'];

const source = (glob) => glob.replace(/[.]/g, '\\.').replace(/\*/g, '[^/]*');
const SECRET_FILE = new RegExp('(?:^|/)(?!(?:' + EXAMPLES.map(source).join('|') + ')$)(?:' + SECRET_GLOBS.map(source).join('|') + ')$', 'i');

const isSecretFile = (file) => SECRET_FILE.test(String(file).replace(/\\/g, '/'));

module.exports = { EXAMPLES, SECRET_FILE, SECRET_GLOBS, isSecretFile };
