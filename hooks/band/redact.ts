// The band's copy of hooks/bandana-redact.js: band modules are ES modules and cannot import
// CommonJS. tests/redact.test.js runs every sample through both, so change them together.

const MARK = '[REDACTED]';

// A name that says its value is a secret: DB_PASSWORD, AWS_SECRET_ACCESS_KEY, "api_key", authToken.
const KEY_WORD = '(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|account[_-]?key|subscription[_-]?key|' +
  '(?:openai|cognitive|speech|storage)(?:[_-]?services?)?[_-]?key|azure[a-z0-9_.-]{0,40}key(?![a-z0-9_.-])|credentials?|authorization)';
const KEY_RE = new RegExp(KEY_WORD, 'i');
const FILE_NAME = /\.(?:[cm]?[jt]sx?|py|go|rs|rb|java|kt|php|swift|cs|md|json|ya?ml|toml|sh|ps1|txt)$/i;

// One start per run of name characters, so a long unbroken line (base64, minified code) stays linear.
const ASSIGNMENT = new RegExp(
  '(["\']?)(?<![A-Za-z0-9_.-])(?=[A-Za-z0-9_.-]*' + KEY_WORD + ')([A-Za-z0-9_.-]+)\\1(\\s*(?::=|=>|=|:)\\s*)' +
  '("(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'|[^\\s,;{}\\]&"\'<>]+)', 'gi');

const RULES: [RegExp, (...groups: string[]) => string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, () => MARK],
  // A password may hold / and @, so it runs to the last @. A bare port before a path is no password.
  [/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:)([^\s"'`<>]{1,256})(?=@)/gi, (m, head, pass) =>
    (pass === MARK || (/^(?:https?|wss?):/i.test(head) && /^\d{1,5}\//.test(pass)) ? m : head + MARK)],
  [/(\bauthorization["']?\s*[:=]\s*["']?(?:bearer|basic|token)\s+)([^\s"',;]+)/gi, (m, head, value) => (value.startsWith(MARK) ? m : head + MARK)],
  // Without the header name, only something that looks like a credential: prose says "Basic authentication".
  [/(\b(?:Bearer|Basic|Token|bearer)\s+)([A-Za-z0-9._~+/=-]{8,})/g, (m, head, value) =>
    (/[0-9+/=_~]/.test(value) || /[a-z][A-Z]/.test(value) ? head + MARK : m)],
  [/(?<![\w-])eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, () => MARK],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, () => MARK],
  [/\b(?:ghp|gho|ghs|ghu|ghr|github_pat)_[A-Za-z0-9_]{20,}/g, () => MARK],
  [/\bgl(?:pat|oas|dt|rt|cbt|ptt|ft|soat|agent|imt|ffct)-[A-Za-z0-9_.=-]{16,}/g, () => MARK], // GitLab
  [/\b(?:(?:sk|rk)_(?:live|test|prod)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9+/=]{16,})/g, () => MARK], // Stripe
  // npm and Hugging Face: a long body without _, so npm_config_registry and hf_hub_download stay.
  [/\b(?:npm|hf)_[A-Za-z0-9]{30,}/g, () => MARK],
  [/\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, () => MARK], // SendGrid
  // Azure: storage and AI keys by the marks inside them, Entra client secrets, the signature of a SAS link.
  // An older 32-digit AI key looks like any hash, so it is caught by its name only.
  [/(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{76}\+ASt[A-Za-z0-9+/]{5,6}(?:==)?/g, () => MARK],
  [/\b[A-Za-z0-9]{60,76}AAA[A-Z]ACOG[A-Za-z0-9]{2,8}\b/g, () => MARK],
  [/(?<![A-Za-z0-9_~.-])[A-Za-z0-9_~.]{3}\dQ~[A-Za-z0-9_~.-]{31,}/g, () => MARK],
  [/((?<![\w.-])sig=)([A-Za-z0-9%+/_-]{40,}={0,2})/gi, (m, head) => head + MARK],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, () => MARK],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, () => MARK],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, () => MARK],
  [/\bya29\.[0-9A-Za-z_-]{20,}/g, () => MARK],
  [ASSIGNMENT, (m, quote, key, sep, value) => {
    const q = /^["']/.test(value) ? value[0] : '';
    const inner = q ? value.slice(1, -1) : value;
    if (!inner || inner.startsWith('[REDACTED') || /^(?:bearer|basic|token)$/i.test(inner)) return m;
    if (/^(?:true|false|null|none|undefined)$/i.test(inner)) return m;
    if (/token/i.test(key) && /^\d+$/.test(inner)) return m; // max_tokens: 4000 is a count
    if (!quote && !q && FILE_NAME.test(key)) return m; // token.js: fix is a file, not a key
    return quote + key + quote + sep + q + MARK + q;
  }],
  // Command-line flags: --password x, --token=x, mysql -px, sshpass -p x.
  [/(--(?:password|passwd|pwd|token|api[_-]?key|secret|client[_-]secret|access[_-]key)(?:=|[ \t]+))("[^"\n]*"|'[^'\n]*'|[^\s"'-][^\s"']*)/gi,
    (m, head, value) => (value.includes('[REDACTED') ? m : head + MARK)],
  [/(\b(?:mysql|mariadb|mysqldump|mysqladmin|mysqlimport)\b[^\n|;&]{0,200}?[ \t]-p)("[^"\n]*"|'[^'\n]*'|[^\s"'-][^\s"']*)/g,
    (m, head, value) => (value.includes('[REDACTED') ? m : head + MARK)],
  [/(\bsshpass[ \t]+-p[ \t]*)("[^"\n]*"|'[^'\n]*'|[^\s"'-][^\s"']*)/g,
    (m, head, value) => (value.includes('[REDACTED') ? m : head + MARK)],
];

function redactText(input: unknown): { text: string; count: number } {
  let count = 0;
  let text = String(input);
  for (const [re, replace] of RULES) {
    text = text.replace(re, (...args: string[]) => {
      const out = replace(...args);
      if (out !== args[0]) count++;
      return out;
    });
  }
  return { text, count };
}

export const redact = (input: unknown): string => redactText(input).text;
