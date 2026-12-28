// The Dashboard page, built from the band's ledgers and the hooks' memory summary into one HTML file.
// Styles, drawings and script are all inline, so it also opens from disk, without a server or a network.

import { AGENTS, AGENTS_CSS, AGENTS_TAB } from './agents'
import { CHARTS } from './charts'
import { CURVES } from './curves'
import { GIT, GIT_CSS, GIT_TAB } from './git'
import { INVOICES, INVOICES_CSS, INVOICES_TAB } from './invoices'
import { KG, KG_CSS, KG_TAB } from './kg'
import { LOGO_PATHS, LOGO_VIEWBOX } from './logo'
import { PANELS } from './panels'
import { redact } from './redact'
import { PIPELINE, PIPELINE_CSS } from './pipeline'
import { SESSIONS } from './sessions'
import { VISUALS } from './visuals'

// Minutes as "45m" or "2h 5m".
export function duration(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`
}

// Agent time: seconds are shown up to an hour.
export function elapsed(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds >= 3600) return duration(Math.round(seconds / 60))
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`
}

export function fmtTokens(count: number): string {
  const [size, unit] = count >= 1e6 ? [1e6, 'M'] : [1000, 'k']
  return count < 1000 ? String(count) : `${Number((count / size).toFixed(1))}${unit}`
}

// Local time as "2026-01-31 09:05", the way the ledger writes it.
export const stamp = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', ' ')

// One row of a ledger, as the page works with it.
export type Task = {
  key: string // the session, and when the task began
  started: string
  project: string
  name: string
  level: string
  model: string
  tests: string
  turns: number
  agentMinutes: number
  cost: number
  unpriced: boolean // the model's price is not known, so there is no cost to show or add up
  tokens: number
  tokensOut: number
  reuse: number | null
  callersOpen: number
}

// A cell without the quote mark the writers put before formula-like text.
export const plain = (cell: string) => cell.replace(/^'(?=[=+\-@\t\r])/, '')

// One cell and what ends it. Quotes, as RFC 4180 has them, may hold commas, line breaks and doubled quotes.
const CELL = /((?:[^",\r\n]|"[^"]*(?:""[^"]*)*(?:"|$))*)(,|\r\n|\r|\n|$)/g
const QUOTED = /"([^"]*(?:""[^"]*)*)(?:"|$)/g

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]]
  for (const [, cell = '', end] of text.matchAll(CELL)) {
    rows.at(-1)!.push(cell.includes('"') ? cell.replace(QUOTED, (_, inner: string) => inner.replace(/""/g, '"')) : cell)
    if (end !== ',') rows.push([])
  }
  return rows.filter(row => row.some(Boolean)) // no blank lines
}

export function tasksFrom(text: string): Task[] {
  const [columns = [], ...rows] = parseCsv(text)
  return columns.includes('key') ? rows.map(row => taskOf(column => row[columns.indexOf(column)] ?? '')) : []
}

function taskOf(cell: (column: string) => string): Task {
  const words = (column: string) => plain(cell(column))
  const number = (column: string) => Number(cell(column)) || 0
  return {
    key: words('key'),
    project: words('project'),
    name: redact(words('name')), // again here: an older row may predate a key format
    started: cell('started'),
    level: cell('level'),
    model: cell('model'),
    tests: cell('tests'),
    turns: number('turns'),
    agentMinutes: number('agent_minutes'),
    cost: number('cost_usd'),
    unpriced: cell('cost_usd') === 'unpriced',
    tokens: number('tokens_total'),
    tokensOut: number('tokens_output'),
    reuse: cell('reuse_pct') ? number('reuse_pct') : null,
    callersOpen: number('callers_open'),
  }
}

// Openings that are a tool's or the harness's words, not a name for the work. Kept short: stored names are cut at 60.
const BOILERPLATE = /^(?:below is a conversation log|this session is being continued|caveat: the messages below|analy[sz]e the following conversation|summari[sz]e (?:this|the following) conversation|you are a helpful|\[request interrupted|\[pasted|<|\/)/i

export const meaningfulTitle = (text: string) => !BOILERPLATE.test(text.trim()) && /\p{L}{2}/u.test(text)

// The first of these worth reading, best first (the user's rename, Claude Code's title, the first prompt), else project and session.
export function cleanTitle(candidates: (string | null | undefined)[], project: string, session: string): string {
  for (const candidate of candidates) {
    const line = redact(String(candidate ?? '').trim().split('\n').find(l => meaningfulTitle(l)) ?? '').trim()
    if (line) return line
  }
  return `${project || 'session'} · ${session.slice(0, 8)}`
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const esc = (text: string) => text.replace(/[&<>"]/g, char => ENTITIES[char]!)
const day = (ms: number) => stamp(ms).slice(0, 10)

// Project colours in first-seen order (the dataviz reference palette); the share card carries a gradient for each.
const PALETTE = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']

const DARK = 'color-scheme:dark;--bg:#0b0e14;--card:#141a25;--lip:#0d1219;--face:linear-gradient(rgba(255,255,255,.035),rgba(0,0,0,.06));--well:inset 0 1px 3px rgba(0,0,0,.5);--shadow-btn:var(--sheen),0 1px 2px rgba(0,0,0,.4);--shadow-lift:var(--sheen),0 3px 6px rgba(0,0,0,.45);--raise:#182031;--pop:#1f2a3d;--sheen:inset 0 1px 0 rgba(255,255,255,.075);--thumb-rest:rgba(226,232,240,.16);--thumb-on:rgba(226,232,240,.42);--edge:rgba(0,0,0,.5);--line:#212b3c;--line2:#34425a;--text:#eef1f6;--muted:#b6c2d6;--faint:#93a3bc;--track:#1a2333;--head:#f1f5f9;--h0:#1e293b;--h1:#a7f3d0;--h2:#34d399;--h3:#059669;--h4:#22f58a;--h5:#f2c94c;--total:#64748b;--ok:#5fd47a;--okbg:#14301c;--bad:#ff7a70;--badbg:#3a1a1a;--info:#7cc4fb;--infobg:#12304a;--warn:#f1c96b;--warnbg:#35290f;--s1:#338ced;--s2:#e76624;--s3:#00a888;--s4:#d28e05;--s5:#e24d8b;--s6:#0aac23;--s7:#9887ef;--s8:#eb6263;--shadow-sm:var(--sheen),0 1px 2px rgba(0,0,0,.3);--shadow-card:var(--sheen),0 2px 4px rgba(0,0,0,.45),0 8px 18px -6px rgba(0,0,0,.5);--shadow-elevated:var(--sheen),0 4px 12px rgba(0,0,0,.4),0 16px 38px rgba(0,0,0,.45);--bg-subtle:#161e2c;--bg-hover:#182131;--focus:#4ade80;--coral:#ff9a86;--coralbg:#43231d;--caret:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2712%27 height=%2712%27 fill=%27none%27 stroke=%27%2393a3bc%27 stroke-width=%271.8%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27%3E%3Cpath d=%27m3 4.5 3 3 3-3%27/%3E%3C/svg%3E")'
const MONO_CSS = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace'

// Light is the default; dark (chosen, or the system's when "system" is chosen) keeps the same layout.
// The sidebar is a rail of icons that opens under the pointer or the keyboard, or stays open when pinned (data-rail on
// the root). The page beside it narrows by the same amount. A press with the mouse alone does not hold it open.
const OPEN = ':is(.sidebar:hover,.sidebar:has(:focus-visible),[data-rail=pinned] .sidebar)'

// Boxes that scroll up and down: a quiet thumb, and a shadow on the edge that has more.
const PANES = ':is(.table-wrap.tall,#s-list,.column,.s-log-text,#s-dialog-body,.kg-side,#kg-slice,.ag-preview,.ag-rail,.pl-pre)'

const CSS = `:root{color-scheme:light;--gap:10px;--card-pad:12px;--rail-w:58px;--menu-w:212px;--slide:240ms cubic-bezier(.22,1,.36,1);--lip:#c8ced8;--face:linear-gradient(rgba(255,255,255,.03),rgba(15,23,42,.03));--well:inset 0 1px 2px rgba(15,23,42,.08);--shadow-btn:var(--sheen),0 1px 2px rgba(15,23,42,.08);--shadow-lift:var(--sheen),0 3px 6px rgba(15,23,42,.12);--bg:#f2f4f7;--card:#fff;--raise:#fff;--pop:#141c2b;--sheen:inset 0 1px 0 rgba(255,255,255,.95);--thumb-rest:rgba(15,23,42,.17);--thumb-on:rgba(15,23,42,.42);--edge:rgba(15,23,42,.13);--line:#e3e6ec;--line2:#cbd2dc;--text:#1e2430;--muted:#4d5a6e;--faint:#5f6e83;--track:#eef1f5;--head:#1c2636;--navy:#0a0f18;--navy2:#151d2b;--green:#15803d;--accent:#22c55e;--ok:#167a32;--okbg:#e6f6ea;--bad:#a71d2a;--badbg:#fdebec;--info:#0b63a5;--infobg:#e5f2fd;--warn:#8a5200;--warnbg:#fff4e0;--s1:#257de0;--s2:#f47230;--s3:#00b894;--s4:#f2a600;--s5:#ee7fac;--s6:#008a17;--s7:#6a4ce2;--s8:#ec4647;--h0:#dde3ea;--h1:#bbf7d0;--h2:#6ee7b7;--h3:#10b981;--h4:#047857;--h5:#b7791f;--total:#334155;--bg-canvas:var(--bg);--bg-card:var(--card);--bg-subtle:#f2f4f8;--bg-hover:#f7f9fb;--shadow-sm:0 1px 2px rgba(15,23,42,.06);--shadow-card:var(--sheen),0 1px 2px rgba(15,23,42,.06),0 4px 10px -2px rgba(15,23,42,.045);--shadow-elevated:0 1px 2px rgba(15,23,42,.05),0 6px 14px rgba(15,23,42,.08),0 18px 40px rgba(15,23,42,.12);--ctl:28px;--ctl-s:26px;--radius:8px;--ease:160ms cubic-bezier(.2,0,0,1);--glide:180ms cubic-bezier(.22,1,.36,1);--focus:#15803d;--coral:#b4391f;--coralbg:#ffe9e3;--caret:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2712%27 height=%2712%27 fill=%27none%27 stroke=%27%235f6e83%27 stroke-width=%271.8%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27%3E%3Cpath d=%27m3 4.5 3 3 3-3%27/%3E%3C/svg%3E")}
:root[data-theme=dark]{${DARK}}
@media (prefers-color-scheme:dark){:root[data-theme=system]{${DARK}}}
*{box-sizing:border-box}html,body{margin:0}html{scrollbar-gutter:stable;background:var(--bg)}body{background:var(--navy);color:var(--text);font:14px/1.5 "Segoe UI Variable Text",system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
[hidden]{display:none!important}.num,table,.pager{font-variant-numeric:tabular-nums}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.btn,.chip,.pill,.ticket,.card,.s-item,.seg button,.ag-subtabs button,.nav-item,.pin,#nav-tabs button,select,input,textarea,summary,.pages button,.sort,.sw,td{transition:background-color var(--ease),border-color var(--ease),color var(--ease),box-shadow var(--ease),transform var(--ease),opacity var(--ease)}
.sprite{position:absolute;width:0;height:0;overflow:hidden}
.site-wrap{min-height:100vh}
.sidebar{background:var(--navy);color:#d7dfeb;z-index:40;--focus:#4ade80}
.sidebar button{font:inherit;color:inherit;background:transparent;border:0;cursor:pointer;text-align:left;white-space:nowrap}
.brand{position:relative;display:flex;align-items:center;gap:9px;height:50px;padding:0 10px 0 15px}
.logo{width:28px;height:28px;flex:none}.logo svg{width:100%;height:100%;display:block}.brand.lit::after{content:"";position:absolute;left:37px;top:9px;width:8px;height:8px;border:1.5px solid var(--navy);border-radius:50%;background:var(--accent)}
.words{display:flex;flex:1;flex-direction:column;min-width:0;white-space:nowrap}.words b{font-size:12.5px;font-weight:700;letter-spacing:.07em;line-height:1.25;color:#fff}.words small{font-size:10.5px;line-height:1.3;color:#86c7a0;overflow:hidden;text-overflow:ellipsis}
.sidebar .bell{position:relative;padding:6px;border-radius:8px;line-height:0;color:#9fb0c6}.sidebar .bell:hover{background:var(--navy2);color:#fff}.bell svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2}
.bell i{position:absolute;top:4px;right:4px;width:7px;height:7px;border-radius:50%;background:#64748b;border:1px solid var(--navy)}.bell.lit i{background:var(--accent)}
.sidebar nav{position:relative}
.sidebar nav::before{content:"";position:absolute;left:8px;top:0;width:196px;height:var(--sh,0);border-radius:8px;background:#1a2434;box-shadow:inset 0 1px 0 rgba(255,255,255,.07),0 1px 2px rgba(0,0,0,.4);opacity:0;transform:translateY(var(--sy,0));transition:width var(--slide)}
.sidebar nav::after{content:"";position:absolute;left:0;top:8px;width:3px;height:calc(var(--sh,16px) - 16px);border-radius:0 3px 3px 0;background:var(--accent);opacity:0;transform:translateY(var(--sy,0))}
.sidebar nav.marked::before,.sidebar nav.marked::after{opacity:1}.sidebar nav.glide::before{transition:transform var(--glide),width var(--slide)}.sidebar nav.glide::after{transition:transform var(--glide)}
.sidebar .nav-item{position:relative;z-index:1;display:flex;align-items:center;width:196px;height:31px;margin:0 8px;padding:0 8px 0 0;border-radius:8px;font-size:13px;color:#aab8cb}
.sidebar .nav-item:hover{color:#fff}.sidebar .nav-item:not(.on):hover{background:rgba(255,255,255,.045)}.sidebar .nav-item.on{color:#fff;font-weight:600}
.sidebar nav:not(.marked) .nav-item.on{background:#1a2434}
.nav-item svg,.pin svg{width:16px;height:16px;flex:none;margin:0 13px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}.nav-item.on svg{color:#4ade80}
.sidebar .nav-item em{margin-left:auto;font-style:normal;font-size:11px;font-weight:500;font-variant-numeric:tabular-nums;line-height:17px;padding:0 6px;border-radius:999px;background:rgba(255,255,255,.07);color:#a9b8cb}.nav-item em:empty{display:none}
.sect{position:relative;display:flex;align-items:center;height:24px;padding:4px 0 0 21px}.sect b{font-size:10px;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:#8293aa}
.subnav{display:grid;grid-template-rows:0fr;margin:0 8px 0 29px;visibility:hidden}.subnav>div{display:flex;flex-direction:column;min-height:0;overflow:hidden;padding-left:16px;border-left:1px solid rgba(255,255,255,.1)}${OPEN} .nav-item.on+.subnav.open{grid-template-rows:1fr;visibility:visible;transition:grid-template-rows .18s ease}.sidebar .subnav button{font-size:12px;line-height:18px;color:#93a4ba;padding:2px 0;border-radius:5px}.sidebar .subnav button:hover{color:#fff}
.side-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;height:44px;padding:0 11px;border-top:1px solid rgba(255,255,255,.08)}
.sidebar .pin{flex-shrink:0;width:28px;height:28px;padding:0;border:1px solid rgba(255,255,255,.1);border-radius:8px;background:rgba(255,255,255,.05);color:rgba(255,255,255,.65)}.sidebar .pin:hover{background:rgba(255,255,255,.11);color:#fff}.pin svg{display:block;margin:0 auto}.sidebar .pin[aria-pressed=true]{background:rgba(16,185,129,.16);border-color:rgba(16,185,129,.45);color:#34d399}.pin[aria-pressed=true] svg path{fill:currentColor}
/* The sliding knob is in whole pixels, or rounding makes it oval. */
.switch{--switch-primary:#f59e0b;--switch-trans-dur:.6s;--switch-trans-timing:cubic-bezier(.65,0,.35,1);position:relative;display:block;flex-shrink:0;width:2.75em;height:1.5em;margin:0;font-size:13px;line-height:1;cursor:pointer;-webkit-tap-highlight-color:transparent}
.switch__input{appearance:none;display:block;width:2.75em;height:1.5em;margin:0;border:0;border-radius:.75em;background-color:rgba(255,255,255,.09);box-shadow:inset 0 1px 2px rgba(0,0,0,.45),0 0 0 1px rgba(255,255,255,.13);font:inherit;cursor:pointer;transition:background-color var(--switch-trans-dur) var(--switch-trans-timing)}.switch__input:checked{background-color:rgba(0,0,0,.38);box-shadow:inset 0 1px 2px rgba(0,0,0,.45),0 0 0 1px rgba(255,255,255,.14)}.switch__input:focus-visible{outline:2px solid transparent;box-shadow:0 0 0 2px rgba(16,185,129,.75)}
.switch__inner,.switch__inner-icons{position:absolute;top:1.75px;left:1.875px;display:block;width:32px;height:16px;border-radius:8px;overflow:hidden;pointer-events:none}.switch__inner:before,.switch__inner-icons{transform:translateX(-16px);transition:transform var(--switch-trans-dur) var(--switch-trans-timing)}.switch__inner:before{content:"";display:block;width:100%;height:100%;border-radius:inherit;background-color:var(--switch-primary);transition:transform var(--switch-trans-dur) var(--switch-trans-timing),background-color var(--switch-trans-dur) var(--switch-trans-timing)}.switch:has(:checked){--switch-primary:#10b981}
.switch__icon{position:absolute;top:.375em;left:.375em;width:.75em;height:.75em;color:rgba(255,255,255,.45);pointer-events:none;transition:transform var(--switch-trans-dur) var(--switch-trans-timing)}.switch__icon:nth-of-type(2){right:.375em;left:auto}
.switch__inner-icons .switch__icon{top:3.125px;left:3.125px;color:#fff;transform:translateX(16px)}.switch__inner-icons .switch__icon:nth-of-type(2){right:3.125px;left:auto}
.switch__input:checked~.switch__inner:before,.switch__input:checked~.switch__inner-icons{transform:translateX(16px)}.switch__input:not(:checked)~.switch__icon:first-of-type,.switch__input:checked~.switch__icon:nth-of-type(2){transform:rotate(360deg)}.switch__input:checked~.switch__inner-icons .switch__icon:first-of-type{transform:translateX(-16px) rotate(-360deg)}.switch__input:checked~.switch__inner-icons .switch__icon:nth-of-type(2){transform:translateX(-16px) rotate(360deg)}
.switch__sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media (min-width:641px){.sidebar{position:fixed;left:0;top:0;bottom:0;width:var(--rail-w);display:flex;flex-direction:column;overflow:hidden;transition:width var(--slide)}.sidebar>*{flex:none;width:var(--menu-w)}.side-foot{margin-top:auto}.right{margin-left:var(--rail-w);transition:margin-left var(--slide)}${OPEN}{width:var(--menu-w)}${OPEN}+.right{margin-left:var(--menu-w)}
.sidebar nav::before{width:42px}${OPEN} nav::before{width:196px}.sect::before{content:"";position:absolute;left:19px;top:13px;width:20px;height:1px;background:rgba(255,255,255,.12);transition:opacity .18s ease}.sect:first-child::before,${OPEN} .sect::before{opacity:0}
.sidebar :is(.words,.bell,.nav-item span,.nav-item em,.sect b,.subnav){opacity:0;transform:translateX(-4px);transition:opacity .18s ease,transform .18s ease}${OPEN} :is(.words,.bell,.nav-item span,.nav-item em,.sect b,.subnav){opacity:1;transform:none}
.sidebar .pin{opacity:0;pointer-events:none;transform:translateX(-4px);transition:opacity .18s ease,transform .18s ease,background-color var(--ease),border-color var(--ease),color var(--ease)}${OPEN} .pin{opacity:1;pointer-events:auto;transform:none}}
@media (max-height:599px) and (min-width:641px){.sidebar{overflow-y:auto;scrollbar-width:none}}
main{min-width:0;min-height:100vh;display:flex;flex-direction:column;background:var(--bg);border-radius:14px 0 0 0}
.top{container-type:inline-size;position:sticky;top:0;z-index:10;--ctl:30px;background:color-mix(in srgb,var(--card) 94%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--line);border-radius:14px 0 0 0;padding:0 20px;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.head-row{display:flex;justify-content:space-between;align-items:center;gap:8px 14px;min-height:50px}
.lead{display:flex;align-items:center;gap:9px;min-width:0}.lead>*{flex:none}h1{margin:0;font-size:16.5px;line-height:1.3;font-weight:600;color:var(--head);letter-spacing:-.02em;white-space:nowrap}.vr{width:1px;height:16px;background:var(--line2)}.lead p{flex:0 1 auto;min-width:0;margin:0;color:var(--faint);font-size:12px;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lead .chip{padding:1px 9px}
.crumb{border:0;padding:2px 4px;border-radius:5px;background:transparent;color:var(--info);font:inherit;font-size:12px;cursor:pointer}.crumb:hover{background:var(--bg-hover);text-decoration:underline;text-underline-offset:3px}
.status{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 9px;border:1px solid var(--line);border-bottom-color:var(--lip);border-radius:999px;background:var(--card) var(--face);color:var(--muted);font:inherit;font-size:11.5px;font-weight:500;white-space:nowrap;cursor:pointer;box-shadow:var(--shadow-btn)}.status:hover{color:var(--head);border-color:var(--line2)}.status i{width:7px;height:7px;border-radius:50%;background:var(--s4)}.status.ok i{background:var(--accent)}
.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.head-row .actions{flex:none;flex-wrap:nowrap;max-width:100%}#projects{width:168px}.caret{width:7px;height:7px;margin:0 0 3px 8px;border:solid currentColor;border-width:0 1.6px 1.6px 0;transform:rotate(45deg)}
#nav-tabs{position:relative;display:flex;gap:2px;height:34px;overflow-x:auto;scrollbar-width:none}#nav-tabs::-webkit-scrollbar{display:none}
#nav-tabs button{display:flex;gap:6px;align-items:center;border:0;background:transparent;color:var(--muted);font:inherit;font-size:12.5px;padding:0 10px;cursor:pointer;white-space:nowrap}#nav-tabs button:first-child{padding-left:2px}#nav-tabs button:hover{color:var(--head)}#nav-tabs button span{font-size:11.5px;color:var(--faint);font-variant-numeric:tabular-nums}
@container (max-width:900px){.head-row{flex-wrap:wrap;padding:9px 0 5px}}@container (max-width:560px){.lead,.head-row .actions{flex-wrap:wrap}}
#nav-tabs button.on{color:var(--head);font-weight:600}#nav-tabs::after,.ag-subtabs::after{content:"";position:absolute;left:0;bottom:0;width:var(--sw,0);height:2px;border-radius:2px;background:var(--accent);opacity:0;transform:translateX(var(--sx,0))}#nav-tabs.marked::after,.ag-subtabs.marked::after{opacity:1}#nav-tabs.glide::after,.ag-subtabs.glide::after{transition:transform var(--glide)}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.ttl{display:flex;align-items:center;gap:6px;min-width:0}.i{position:relative;flex:none;width:15px;height:15px;padding:0;border:1px solid var(--line2);border-radius:50%;background:var(--card);color:var(--faint);font:italic 600 10px/13px Georgia,serif;text-align:center;cursor:pointer}.i::after{content:"";position:absolute;inset:0;transform:scale(1.7)}.i:hover{border-color:var(--faint);color:var(--head)}
[popover]{position:fixed;inset:auto;margin:0;padding:12px 14px;border:1px solid var(--line2);border-bottom-color:var(--lip);border-radius:11px;background:var(--card);color:var(--text);font-size:12.5px;line-height:1.55;box-shadow:var(--shadow-elevated)}[popover]:popover-open{animation:pop .12s ease-out}
#note{width:320px;max-width:calc(100vw - 16px);max-height:60vh;overflow-y:auto;overflow-wrap:anywhere}#note b{display:block;font-size:12.5px;font-weight:600;color:var(--head)}#note p{margin:4px 0 0;color:var(--muted)}#note p.next{margin-top:8px;padding-top:8px;border-top:1px solid var(--line);color:var(--text);font-weight:600}
#status-card{width:290px;max-width:calc(100vw - 16px)}#status-card .fact:first-child{border-top:0}#status-card .btn{width:100%;margin-top:8px}
#export-menu{width:180px;padding:5px}#export-menu>*{display:flex;width:100%;padding:6px 9px;border:0;border-radius:7px;background:transparent;color:var(--text);font:inherit;text-align:left;text-decoration:none;cursor:pointer}#export-menu>:hover{background:var(--track)}
.tab{padding:12px 20px}.stack{display:flex;flex-direction:column;gap:var(--gap)}
select,input[type=text],input[type=number],input[type=date],input[type=email],input[type=tel],input[type=password]{font:inherit;font-size:13px;height:var(--ctl);padding:0 10px;border:1px solid var(--line2);border-radius:var(--radius);background-color:var(--card);color:var(--text);max-width:100%;box-shadow:var(--well)}
textarea{font:inherit;font-size:13px;padding:7px 10px;border:1px solid var(--line2);border-radius:var(--radius);background:var(--card);color:var(--text);resize:vertical}
select{appearance:none;padding-right:28px;border-bottom-color:var(--lip);background-image:var(--caret),var(--face);background-repeat:no-repeat;background-position:right 9px center,0 0;box-shadow:var(--shadow-btn);text-overflow:ellipsis;cursor:pointer}
select:hover,input:hover,textarea:hover{border-color:var(--faint)}:is(input,select,textarea):focus-visible{outline-offset:0;border-color:var(--focus)}::placeholder{color:var(--faint);opacity:1}:is(input,select,textarea):disabled{opacity:.65;cursor:default}input[type=checkbox]{accent-color:var(--green)}
.find{position:relative;display:inline-flex;max-width:100%}.find .search{padding-right:28px}.clear{display:none;position:absolute;right:4px;top:50%;width:22px;height:22px;transform:translateY(-50%);border:0;border-radius:50%;background:transparent;color:var(--faint);font:16px/1 system-ui,sans-serif;padding:0;cursor:pointer}.clear:hover{background:var(--track);color:var(--text)}.search:not(:placeholder-shown)+.clear{display:block}.find::after{content:"/";position:absolute;right:8px;top:50%;width:18px;height:18px;transform:translateY(-50%);border:1px solid var(--line2);border-radius:5px;background:var(--bg-subtle);color:var(--faint);font:11px/16px ${MONO_CSS};text-align:center;pointer-events:none}.find:has(.search:not(:placeholder-shown),.search:focus)::after{display:none}
.seg{position:relative;display:inline-flex;flex-wrap:wrap;background:var(--track);border:1px solid var(--line);border-radius:9px;padding:2px;box-shadow:var(--well)}.seg::before{content:"";position:absolute;left:0;top:0;width:var(--sw,0);height:var(--sh,0);border-radius:7px;background:var(--raise);box-shadow:0 0 0 1px var(--line2),var(--shadow-btn);opacity:0;transform:translate(var(--sx,0),var(--sy,0))}.seg.marked::before{opacity:1}.seg.glide::before{transition:transform var(--glide)}
.seg button:hover{color:var(--text)}.seg button{position:relative;border:0;background:transparent;color:var(--muted);font:inherit;font-size:12.5px;font-weight:500;min-height:calc(var(--ctl) - 6px);padding:0 11px;border-radius:7px;cursor:pointer}.seg button:active{transform:scale(.97)}
.seg button.on{color:var(--head);font-weight:600}.seg:not(.marked) button.on{background:var(--raise);box-shadow:0 0 0 1px var(--line2),var(--shadow-btn)}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:var(--ctl);border:1px solid var(--line2);border-bottom-color:var(--lip);background:var(--card) var(--face);color:var(--text);font:inherit;font-size:13px;font-weight:550;line-height:1.3;padding:0 13px;border-radius:var(--radius);cursor:pointer;text-decoration:none;white-space:nowrap;box-shadow:var(--shadow-btn)}.btn:hover{background-color:var(--bg-hover);border-color:var(--faint)}.btn:hover:not(:disabled){transform:translateY(-1px);box-shadow:var(--shadow-lift)}.btn.primary{--sheen:inset 0 1px 0 rgba(255,255,255,.16);background-color:var(--green);border-color:var(--green);border-bottom-color:#0e5227;color:#fff;box-shadow:var(--sheen),0 1px 2px rgba(15,23,42,.2)}.btn.primary:hover{background-color:#116932;border-color:#116932}.btn.small{font-size:12px;min-height:var(--ctl-s);padding:0 10px}
.btn:active:not(:disabled),.chip:active,.pages button:active:not(:disabled),.inv-actions button:active:not(:disabled){transform:translateY(1px);box-shadow:var(--well)}
.busy::before{content:"";flex:none;width:12px;height:12px;margin-right:7px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:spin .7s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
.card{background:var(--card);border:1px solid var(--line);border-bottom-color:var(--lip);border-radius:12px;min-width:0;box-shadow:var(--shadow-card)}.pad{padding:var(--card-pad)}
.card-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:8px;flex-wrap:wrap}#custom-head .card-head{margin:0}.grow{flex:1}
h3{margin:0;font-size:13.5px;font-weight:600;letter-spacing:-.01em;color:var(--head)}h3 .n{color:var(--faint);font-weight:400;margin-left:6px;font-variant-numeric:tabular-nums}.sub{font-size:12px;color:var(--faint)}
.kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--gap)}
.kpi{position:relative;display:flex;flex-direction:column;gap:7px;min-width:0;padding:10px 13px 9px;border:1px solid var(--line);border-bottom-color:var(--lip);border-radius:12px;background:var(--card);box-shadow:var(--shadow-card);color:var(--text);font:inherit;text-align:left;cursor:pointer}.kpi:hover{transform:translateY(-2px);border-color:var(--line2);box-shadow:var(--shadow-elevated)}.kpi:active{transform:scale(.99)}
.kpi-head{display:flex;align-items:center;gap:8px;min-width:0;font-size:12.5px;font-weight:600;color:var(--muted)}.kpi-ico{display:grid;place-items:center;flex:none;width:24px;height:24px;border-radius:7px;background:color-mix(in srgb,var(--c) 14%,transparent);color:var(--c)}.kpi-ico svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.kpi-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.when{flex:none;padding:0 6px;border:1px solid var(--line);border-radius:5px;font-size:11px;font-weight:500;line-height:16px;color:var(--faint)}.kpi-head .pill{flex:none;margin-left:auto;font-size:11px;font-variant-numeric:tabular-nums}
.kpi-hero{display:flex;align-items:baseline;gap:7px;min-width:0}.kpi-hero b{flex:none;font-size:23px;font-weight:650;line-height:1.1;letter-spacing:-.025em;color:var(--head)}.kpi-hero span{min-width:0;font-size:12px;color:var(--faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kpi-vis{display:flex;flex-direction:column;justify-content:flex-end;min-height:34px;color:var(--c)}.spark-box{position:relative;height:30px}.spark-box svg{display:block;width:100%;height:100%;overflow:visible}.spark-box path{fill:none;stroke:currentColor;stroke-width:1.75;stroke-linejoin:round}.spark-box .fill{stroke:none}.spark-box i{position:absolute;right:-3px;width:7px;height:7px;border:2px solid var(--card);border-radius:50%;background:currentColor;box-shadow:0 0 0 1px currentColor;transform:translateY(-50%)}.kpi-vis .quiet{align-self:stretch;padding:10px 0;border-top:1px dashed var(--line2);font-size:11px;color:var(--faint)}
.split{display:flex;flex:none;gap:2px;height:8px;border-radius:999px;overflow:hidden;background:var(--track);box-shadow:var(--well)}.split i{min-width:2px;background:var(--c)}.split i:hover{opacity:.75}.split-key{display:flex;flex-wrap:wrap;gap:2px 9px;margin-top:7px;font-size:11px;line-height:16px;color:var(--muted);font-variant-numeric:tabular-nums}.split-key span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}.split-key i{width:7px;height:7px;border-radius:2px;background:var(--c)}
.kpi-foot{display:grid;grid-template-columns:repeat(3,minmax(0,auto));justify-content:space-between;gap:10px;margin-top:auto;padding-top:6px;border-top:1px solid var(--line)}.kpi-foot span{min-width:0;font-size:11px;line-height:1.4;color:var(--faint)}.kpi-foot b{display:block;font:600 12.5px/1.5 ${MONO_CSS};letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.deep>summary{display:flex;align-items:center;gap:10px;padding:8px 13px;cursor:pointer;list-style:none;border-radius:12px}.deep>summary::-webkit-details-marker{display:none}.deep>summary::after{content:"";width:7px;height:7px;margin-left:auto;border:solid var(--faint);border-width:0 1.8px 1.8px 0;transform:rotate(45deg);transition:transform var(--glide)}.deep[open]>summary::after{transform:rotate(225deg)}.deep>summary b{font-size:14px;font-weight:600;color:var(--head)}.deep>summary:hover{background:var(--bg-hover)}
.deep-grid{display:grid;grid-template-columns:1.1fr 1fr 1fr 1fr;border-top:1px solid var(--line)}.deep-grid>div{min-width:0;padding:12px var(--card-pad) 14px;border-right:1px solid var(--line)}.deep-grid>div:last-child{border-right:0}.deep h4{margin:0 0 8px;font-size:12px;font-weight:600;color:var(--muted)}.deep .split-key{margin-bottom:10px}
.deep-row{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:9px;align-items:center;padding:4px 0;font-size:12.5px}.deep-row>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.deep-row .btn{min-height:24px;padding:0 9px}.deep-row.two{grid-template-columns:minmax(0,1fr) auto}
.grid2,.grid3,.grid-lead{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--gap)}
.grid2.solo{grid-template-columns:minmax(0,1fr)}.grid3{grid-template-columns:repeat(3,minmax(0,1fr))}.grid-lead{grid-template-columns:minmax(0,1.4fr) minmax(0,1fr)}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:var(--gap)}
.signals{padding:10px var(--card-pad)}.signals .insight{margin:0}
.insight{min-width:0;margin:0 0 8px}.say{display:flex;align-items:center;gap:8px;width:100%;min-width:0;padding:2px 0;border:0;border-radius:6px;background:transparent;color:var(--muted);font:inherit;font-size:12px;line-height:1.5;text-align:left;cursor:pointer}.say-text{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hint{flex:none;padding:0 7px;border:1px solid var(--line);border-bottom-color:var(--lip);border-radius:5px;font-size:11px;font-style:normal;line-height:16px;color:var(--faint)}.say:hover .hint{border-color:var(--faint);color:var(--head)}.insight.pulse{animation:pulse .6s ease-out}
.signal{flex:none;line-height:1.5;font-size:10.5px;letter-spacing:.05em;padding:2px 8px;border-radius:999px;background:var(--track);color:var(--muted);white-space:nowrap}
.signal.good{background:var(--okbg);color:var(--ok)}.signal.info{background:var(--infobg);color:var(--info)}.signal.warn{background:var(--warnbg);color:var(--warn)}.signal.risk,.signal.spike{background:var(--badbg);color:var(--bad)}
@keyframes pulse{0%{opacity:.35}100%{opacity:1}}
.proj{border:1px solid var(--line);border-top:3px solid var(--c);text-align:left;font:inherit;color:inherit;cursor:pointer;padding:12px 16px}.proj:hover,.inv-card:hover{transform:translateY(-2px);box-shadow:0 0 0 1px var(--line2),var(--shadow-elevated)}.proj b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.strip{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));text-align:center}.strip div{padding:8px;border-right:1px solid var(--line)}.strip div:last-child{border-right:0}.strip b{display:block;font-size:18px;letter-spacing:-.025em;color:var(--head)}
.prog{margin-top:10px}.prog div{display:flex;justify-content:space-between;gap:10px;font-size:12px}.prog span:last-child{color:var(--faint);white-space:nowrap}.track{height:8px;background:var(--track);border-radius:999px;margin-top:4px;box-shadow:var(--well)}.track i{display:block;height:100%;border-radius:999px;background:var(--s1)}
.chart-wrap{position:relative;margin-top:6px}#curve{display:block;width:100%;height:290px;cursor:crosshair}
.curve-tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.curve-tools .pill{white-space:normal}.grid-dot{fill:var(--line2);opacity:.55}
.btn svg{width:12px;height:12px;margin-right:4px;vertical-align:-1px;fill:none;stroke:currentColor;stroke-width:2.4}
.layer{transition:opacity .3s}.layer.off{opacity:0;pointer-events:none}.layer path{stroke-width:2}.col-hit rect{fill:var(--text);opacity:0}.col-hit path{stroke:var(--text);stroke-opacity:.45;opacity:0}.col-hit:hover rect{opacity:.05}.col-hit:hover path{opacity:1}.layer .edge{fill:none}
.raise{transform-origin:0 250px;animation:raise .9s cubic-bezier(.3,.7,.3,1) both}.raise.l1{animation-delay:.1s}.raise.l2{animation-delay:.2s}
@keyframes raise{0%{transform:scaleY(.01)}70%{transform:scaleY(1.06)}100%{transform:scaleY(1)}}
.cross{transition:opacity .15s;opacity:0;pointer-events:none}.cross.on{opacity:1}.cross circle{stroke:var(--card);stroke-width:2}
.peak-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(170px,.85fr);gap:10px;align-items:center}
.stage{position:relative;height:290px;perspective:900px;perspective-origin:50% 64%;min-width:0}
.scene{position:absolute;left:50%;top:64%;width:0;height:0;transform-style:preserve-3d;transform:rotateX(45deg)}
.ground{position:absolute;border-radius:50%;background:var(--track);border:1px solid var(--line2);transform:translate(-50%,-50%)}
.slice{position:absolute;left:0;top:0;width:0;height:0;transform-style:preserve-3d;transition:transform .35s cubic-bezier(.3,.7,.3,1)}
.face{position:absolute;left:0;top:0;width:100px;height:100px;transform-origin:0 0;clip-path:polygon(0 0,100% 0,0 100%);background-color:var(--c);transition:opacity .35s;cursor:pointer}.face.shade{background-image:linear-gradient(rgba(15,23,42,.3),rgba(15,23,42,.3))}
.has-on .slice:not(.on) .face,.has-on .flat:not(.on),.has-on .call:not(.on){opacity:.3}.flat,.call{transition:opacity .35s;cursor:pointer}
.calls{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.call line{stroke:var(--faint)}.call text{font-weight:600}
.peak-list{display:flex;flex-direction:column;gap:2px;min-width:0}.peak-list button{display:grid;grid-template-columns:10px minmax(0,1fr) auto 32px;gap:8px;align-items:center;text-align:left;font:inherit;font-size:12px;color:inherit;background:transparent;border:0;border-radius:6px;padding:4px 6px;cursor:pointer}.peak-list button.on{background:var(--track)}
.peak-list i{width:10px;height:10px;border-radius:3px;background:var(--c)}.peak-list span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.peak-list small{color:var(--faint);font-size:11px;text-align:right}.peaks .actions select{max-width:112px}.peaks{display:flex;flex-direction:column}.peaks .peak-row{flex:1}
.axis{fill:var(--faint);font:11px ${MONO_CSS}}.value{fill:var(--text)}.base{stroke:var(--line2)}.grid{stroke:var(--line2);stroke-dasharray:3 4;stroke-opacity:.7}.empty-chart{fill:var(--faint);font-size:13px}.mark{stroke:var(--card);stroke-width:2}
.hover-line{stroke:var(--text);stroke-opacity:.5}
.tip,#float{pointer-events:none;background:var(--pop);color:#fff;border:1px solid rgba(255,255,255,.09);border-radius:9px;padding:7px 11px;font-size:12px;line-height:1.55;font-variant-numeric:tabular-nums;z-index:70}
.tip,#float{box-shadow:var(--shadow-elevated);white-space:pre-line}.tip{position:absolute;transform:translate(-50%,calc(-100% - 12px));white-space:nowrap}#float{position:fixed;max-width:320px;animation:pop .12s ease-out}@keyframes pop{from{opacity:0;transform:translateY(3px)}}
.tip-date{opacity:.7}.tip-value{font-weight:600}.tip-row{display:flex;justify-content:space-between;gap:14px}.tip-row i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:6px;background:var(--c)}
.plot{display:block;width:100%;height:auto}.donut{max-width:220px;margin:0 auto}.donut .axis{font-size:14px;fill:var(--text)}
.heat-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--gap)}
.heat-row>.card{display:flex;flex-direction:column}.heat-box{overflow-x:auto;margin:auto 0}.honey{display:block;width:100%;height:auto;margin:0 auto}.heat-key{display:block;width:150px;height:16px;margin:4px 4% 0 auto}
.rail,.rail>:first-child{display:flex;flex:1;flex-direction:column;min-width:0}.tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));flex:none;margin-bottom:8px;overflow:hidden;border:solid var(--line);border-width:1px 0}.tile{min-width:0;padding:6px 10px;box-shadow:-1px -1px 0 var(--line)}.tile b{display:block;font-size:14.5px;line-height:1.3;letter-spacing:-.02em;color:var(--head)}.tile span{display:block;font-size:11px;line-height:1.35;color:var(--faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.corr-row{display:grid;grid-template-columns:minmax(300px,42fr) minmax(340px,58fr);gap:20px;align-items:center;max-width:1180px;margin:0 auto}.corr-row>div{min-width:0}.corr-key{display:block;width:100%;max-width:300px;height:auto;margin:2px auto 0}#corr-scatter .plot{max-height:256px}
.stats{display:flex;flex-wrap:wrap;gap:4px 14px;margin:6px 0 0;font-size:12px;color:var(--faint)}.stats b{margin-left:5px;color:var(--head)}#corr-scatter .legend{margin-top:4px}.trend{stroke:var(--text);stroke-width:1.5;stroke-dasharray:6 4;stroke-opacity:.7}
.day{fill:var(--faint);font:11px ${MONO_CSS}}
.h0{fill:var(--h0)}.h1{fill:var(--h1)}.h2{fill:var(--h2)}.h3{fill:var(--h3)}.h4{fill:var(--h4)}.h5{fill:var(--h5)}
.hex{cursor:pointer;transform-box:fill-box;transform-origin:center;transition:transform .12s}.hex:hover{transform:scale(1.14);filter:drop-shadow(0 1px 1.5px rgba(15,23,42,.35))}.hex.today{stroke:var(--text);stroke-width:1.5}.hex.picked{stroke:#2563eb;stroke-width:3}
.week-box{flex:1;min-height:170px}.week{display:block;width:100%;height:auto}.week .bar-day{fill:var(--h3)}.week .hit{fill:transparent}.week g:hover .hit{fill:var(--bg-hover)}.week g:hover .bar-day{filter:drop-shadow(0 1px 1.5px rgba(15,23,42,.35))}
.wf-recorded{fill:#10b981}.wf-estimated{fill:url(#hatch)}.wf-saving{fill:#34d399}.wf-total{fill:var(--total)}.connector{stroke:var(--faint);stroke-dasharray:4 3}.axis.est{fill:var(--warn)}
.pill.hatched{background:repeating-linear-gradient(45deg,#fcd34d 0 4px,#fde68a 4px 8px);color:#5b3300}
.notes{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:center}
.matrix{display:block;width:100%;height:auto;margin:0 auto}.matrix-box{overflow-x:auto}.matrix .cell{fill:none;stroke:var(--line)}.matrix .axis{font:10.5px system-ui,-apple-system,"Segoe UI",sans-serif}.bubble{stroke:var(--card);stroke-width:1;cursor:pointer;transform-box:fill-box;transform-origin:center;transition:transform .12s}.bubble:hover,.dotp:hover{transform:scale(1.1);filter:drop-shadow(0 1px 1.5px rgba(15,23,42,.35))}.wf{transition:transform .12s}.wf:hover{transform:translateY(-1px);filter:drop-shadow(0 1px 1.5px rgba(15,23,42,.35))}.bubble:hover,.bubble.picked{stroke:var(--text);stroke-width:2;stroke-opacity:.45}.size-key{fill:var(--faint)}
.dotp{stroke:var(--card);stroke-width:1.5;transform-box:fill-box;transform-origin:center}
#kanban{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;align-items:stretch}
.column{background-color:var(--card);border:1px solid var(--line);border-top:3px solid var(--c);border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:8px;min-width:0;min-height:150px;max-height:520px;overflow-y:auto;box-shadow:var(--shadow-card)}.column .empty-box{margin:auto}
.col-open{--c:#50aaee}.col-active{--c:#d56ec7}.col-blocked{--c:#e37e55}.col-done{--c:#ebbd41}
.ticket{display:flex;flex-direction:column;align-items:flex-start;gap:2px;flex:none;width:100%;text-align:left;font:inherit;color:inherit;background:var(--bg-subtle);border:1px solid var(--line);border-radius:8px;padding:5px 8px;cursor:pointer}.ticket:hover{background:var(--card);border-color:var(--line2);box-shadow:var(--shadow-sm)}.ticket code{font-size:11px;color:var(--faint)}.task-title{overflow-wrap:anywhere;font-size:13px}
.legend{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;font-size:12px}.legend .chip{transition:opacity .3s}
.chip,.key{display:inline-flex;align-items:center;gap:6px;color:var(--text)}.chip{padding:4px 11px;border-radius:999px;background:var(--card);border:1px solid var(--line2);font:inherit;font-size:12px;cursor:pointer}.chip:hover{border-color:var(--faint);background:var(--bg-hover)}.chip[aria-pressed=false]{opacity:.45}
.dot,.key i{width:9px;height:9px;border-radius:2px;flex:none;background:var(--c)}
.data{font-size:12px;color:var(--faint);margin-top:8px}.data table{margin-top:6px}
.builder{border:1px dashed var(--line2)}.fields{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:8px 0 12px}.fields label{display:flex;flex-direction:column;gap:4px;font-size:11px;text-transform:uppercase;color:var(--faint)}
.search{width:220px;max-width:100%}
.table-wrap{overflow-x:auto}.table-wrap.tall{max-height:min(72vh,780px);overflow:auto}.tall th{position:sticky;top:0;z-index:1;background:color-mix(in srgb,var(--card) 88%,transparent);backdrop-filter:blur(8px);box-shadow:0 1px 0 var(--line)}tbody tr:hover>td{background:var(--bg-hover)}table{width:100%;border-collapse:collapse;font-size:12.5px}
th{text-align:left;font-weight:600;color:var(--faint);font-size:11px;letter-spacing:.03em;text-transform:uppercase;padding:6px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:5px 12px;border-top:1px solid var(--line);white-space:nowrap;vertical-align:middle}th.r,td.r{text-align:right}
.sort{display:inline-flex;gap:4px;align-items:center;border:0;background:transparent;padding:0;font:inherit;color:inherit;text-transform:inherit;letter-spacing:inherit;cursor:pointer}.sort:hover,.sort.on{color:var(--text)}.arrow{width:9px;font-size:8px;opacity:.9}.sort:not(.on):hover .arrow::after{content:"\\25B2";opacity:.45}
td.name{white-space:normal;min-width:160px;width:100%;max-width:0}.task{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.row-open{display:block;max-width:100%;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}.open-row{cursor:pointer}.open-row:hover .row-open{text-decoration:underline;text-underline-offset:3px}
.tab.mounting{position:relative}.tab.mounting::before{content:'';position:absolute;top:0;left:0;z-index:1;width:30%;height:2px;border-radius:2px;background:var(--accent);animation:slide .9s ease-in-out infinite}@keyframes slide{to{transform:translateX(233%)}}
.s-log-text{margin:2px 0 8px;max-height:260px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.55 ${MONO_CSS};background-color:var(--bg-subtle);border:1px solid var(--line);border-radius:8px;padding:8px 10px}
.bar{height:4px;border-radius:999px;margin-top:3px;background:var(--bg-subtle);overflow:hidden}.bar i{display:block;height:100%;border-radius:999px;background:var(--c)}.fresh .bar i{transform-origin:0 0;animation:grow .4s cubic-bezier(.2,0,0,1)}@keyframes grow{from{transform:scaleX(0)}}
.pill{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--track);color:var(--muted);white-space:nowrap}
.pill i{width:6px;height:6px;border-radius:50%;background:currentColor}.pill.ok{background:var(--okbg);color:var(--ok)}.pill.bad{background:var(--badbg);color:var(--bad)}.pill.warn{background:var(--warnbg);color:var(--warn)}
.pager{display:flex;justify-content:space-between;align-items:center;gap:6px 12px;flex-wrap:wrap;padding:9px 14px;border-top:1px solid var(--line);font-size:12px;color:var(--faint)}.pad>.pager,.data .pager{padding:9px 0 0}.pages{display:inline-flex;gap:3px;flex-wrap:wrap;align-items:center}
.pages button{min-width:28px;height:28px;padding:0 8px;border:1px solid transparent;border-radius:999px;background:transparent;color:var(--muted);font:inherit;font-weight:600;cursor:pointer}.pages button:hover:not(:disabled){background:var(--track);color:var(--text)}.pages button[aria-current]{background:var(--raise);border-color:var(--line2);color:var(--head);box-shadow:var(--shadow-sm)}.pages button:disabled{opacity:.45;cursor:default}
.rows{display:contents}#s-list .pager,.column .pager{position:sticky;bottom:-3px;padding:8px 4px 5px;background:var(--bg)}.column .pager{bottom:-10px;padding-bottom:10px;background:var(--card);margin-top:auto}.ag-cards .pager,.inv-cards .pager{grid-column:1/-1}
#toasts{position:fixed;right:20px;bottom:76px;z-index:60;display:flex;flex-direction:column;gap:8px;align-items:flex-end;pointer-events:none;max-width:min(380px,calc(100vw - 40px))}
.toast{position:relative;overflow:hidden;pointer-events:auto;display:flex;gap:10px;align-items:flex-start;padding:10px 8px 10px 14px;border:1px solid var(--line);border-radius:12px;background:var(--raise);color:var(--text);font-size:13px;box-shadow:var(--shadow-elevated);overflow-wrap:anywhere;animation:toast .2s cubic-bezier(.2,0,0,1)}.toast::after{content:"";position:absolute;left:0;bottom:0;width:100%;height:2px;background:var(--accent);transform-origin:0 0;animation:drain var(--life,4.5s) linear forwards}.toast:hover::after{animation:none}.toast.bad{--life:9s}.toast.bad::after{background:var(--bad)}@keyframes drain{to{transform:scaleX(0)}}.toast button{flex:none;width:22px;height:22px;border:0;border-radius:6px;background:transparent;color:var(--faint);font:16px/1 system-ui,sans-serif;padding:0;cursor:pointer}.toast button:hover{background:var(--track);color:var(--text)}@keyframes toast{from{opacity:0;transform:translateX(24px)}}
#to-top{position:fixed;right:20px;bottom:20px;z-index:40;display:inline-flex;align-items:center;gap:5px;height:30px;padding:0 12px 0 9px;border:1px solid var(--line2);border-radius:999px;background:var(--raise);color:var(--text);font:inherit;font-size:12px;font-weight:600;cursor:pointer;box-shadow:var(--shadow-elevated);opacity:0;visibility:hidden;transform:translateY(8px);transition:opacity var(--ease),transform var(--ease),visibility var(--ease)}#to-top.on{opacity:1;visibility:visible;transform:none}#to-top:hover{background:var(--track)}#to-top svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
.up{color:var(--ok)}.down{color:var(--bad)}.zero{color:var(--faint)}
td.empty{text-align:center;color:var(--faint);padding:28px}.empty-box{display:flex;flex-direction:column;align-items:center;gap:8px;padding:22px 14px;text-align:center;font-size:13px;color:var(--faint);white-space:normal}.empty-box svg{width:64px;height:48px;fill:none;stroke:var(--line2);stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}.empty-box svg .lit{stroke:var(--accent)}
.skel{position:relative;overflow:hidden;height:12px;margin:9px 0;border-radius:6px;background:var(--track)}.skel:nth-child(3n+2){width:72%}.skel:nth-child(3n){width:46%}.skel::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--faint) 22%,transparent),transparent);transform:translateX(-100%);animation:shimmer 1.2s ease-in-out infinite}@keyframes shimmer{to{transform:translateX(100%)}}
.copy{display:inline-flex;align-items:center;max-width:100%;padding:0 6px;border:1px solid var(--line);border-radius:6px;background:var(--bg-subtle);color:var(--muted);font:12px/20px ${MONO_CSS};overflow-wrap:anywhere;text-align:left;cursor:pointer}.copy:hover{border-color:var(--line2);color:var(--head)}
@property --thumb{syntax:"<color>";inherits:true;initial-value:rgba(0,0,0,0)}
::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}::-webkit-scrollbar-thumb{border:2px solid transparent;border-radius:9999px;background:var(--thumb) content-box}::-webkit-scrollbar-thumb:is(:hover,:active){background-color:var(--thumb-on)}
@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;scrollbar-color:var(--thumb-rest) transparent}}
:root{--thumb:var(--thumb-rest)}${PANES}{--thumb:var(--thumb-rest);transition:--thumb .2s}${PANES}:hover{--thumb:var(--thumb-on)}#s-list,.table-wrap.tall,#s-dialog-body{scrollbar-gutter:stable}
${PANES}{--pane:var(--card);background-image:linear-gradient(var(--pane) 40%,transparent),linear-gradient(transparent,var(--pane) 60%),linear-gradient(var(--edge),transparent),linear-gradient(transparent,var(--edge));background-position:0 0,0 100%,0 0,0 100%;background-repeat:no-repeat;background-size:100% 30px,100% 30px,100% 9px,100% 9px;background-attachment:local,local,scroll,scroll}
.table-wrap:not(.tall),.diff,.pl-scroll,.tree,.heat-box,.matrix-box{--pane:var(--card);background-image:linear-gradient(to right,var(--pane) 40%,transparent),linear-gradient(to right,transparent,var(--pane) 60%),linear-gradient(to right,var(--edge),transparent),linear-gradient(to right,transparent,var(--edge));background-position:0 0,100% 0,0 0,100% 0;background-repeat:no-repeat;background-size:30px 100%,30px 100%,9px 100%,9px 100%;background-attachment:local,local,scroll,scroll}
#s-list,.column{background-image:none}.s-log-text,#kg-slice{--pane:var(--bg-subtle)}.ag-preview,.pl-pre,.diff,.tree{--pane:var(--track)}.none{color:var(--faint);margin:8px 0}
.step{display:flex;gap:8px;padding:3px 0;border-top:1px solid var(--line);font-size:13px}.step code{font-family:${MONO_CSS};flex:none}
.tree{font:12px/1.7 ${MONO_CSS};background-color:var(--track);border-radius:6px;padding:12px 14px;overflow-x:auto;white-space:pre;margin:10px 0 0}
.fact{display:flex;justify-content:space-between;gap:12px;padding:3px 0;border-top:1px solid var(--line);color:var(--muted);font-size:12.5px}.fact>span:last-child{color:var(--text);text-align:right;overflow-wrap:anywhere}
footer{margin-top:auto;background:var(--card);border-top:1px solid var(--line);color:var(--faint);font-size:12px;padding:12px 24px}
dialog{border:1px solid var(--line2);border-radius:14px;padding:0;background:var(--card);color:var(--text);width:min(840px,92vw);box-shadow:var(--shadow-elevated)}dialog[open]{animation:pop .16s ease-out}dialog::backdrop{background:rgba(6,10,18,.55)}
.dlg-head{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid var(--line)}.dlg-actions{display:flex;gap:8px}.dlg-body{padding:18px}#share-dialog .dlg-body svg{width:100%;height:auto;display:block;border-radius:8px}
#drawer{margin:0 0 0 auto;height:100vh;max-height:100vh;width:min(380px,92vw);border-radius:12px 0 0 12px}#drawer-body{display:flex;flex-direction:column;gap:8px;overflow-wrap:anywhere}
.s-tools{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.s-tools .btn{margin-left:auto}.check{display:inline-flex;gap:5px;align-items:center;font-size:12px;color:var(--muted)}.tick{position:relative;gap:7px;min-height:var(--ctl-s);padding:0 11px;border:1px solid var(--line2);border-radius:999px;background:var(--card);cursor:pointer;transition:background-color var(--ease),border-color var(--ease),color var(--ease)}.tick:hover{background:var(--bg-hover);border-color:var(--faint)}.tick input{position:absolute;inset:0;margin:0;opacity:0;cursor:pointer}.tick i{width:7px;height:7px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--faint)}.tick em{font-style:normal;font-size:11px;font-variant-numeric:tabular-nums;color:var(--faint)}.tick:has(:checked){border-color:var(--accent);background:var(--okbg);color:var(--head)}.tick:has(:checked) i{background:var(--accent);box-shadow:none}.tick:has(:focus-visible){outline:2px solid var(--focus);outline-offset:2px}
.s-status{margin:0;padding:8px 12px;border:1px solid var(--line2);border-radius:6px;background:var(--card);overflow-wrap:anywhere}
.s-split{display:grid;grid-template-columns:minmax(240px,320px) minmax(0,1fr);gap:16px;align-items:start}
#s-list{display:flex;flex-direction:column;gap:8px;max-height:calc(100vh - 190px);overflow-y:auto;padding:3px}#s-detail,.s-main-col{min-width:0}
.s-item:hover{transform:translateY(-1px);border-color:var(--line2);box-shadow:var(--shadow-elevated)}.s-item{display:flex;flex-direction:column;gap:3px;box-shadow:var(--shadow-sm);flex:none;width:100%;text-align:left;font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:7px 10px;cursor:pointer}.s-item.on{border-color:var(--accent);box-shadow:inset 3px 0 0 var(--accent),var(--shadow-card)}
.s-title{display:flex;gap:8px;align-items:flex-start;justify-content:space-between}.s-title b{min-width:0;overflow-wrap:anywhere;font-weight:600}
.meters{display:flex;flex-wrap:wrap;gap:0 10px}.meter{display:inline-flex;gap:4px;align-items:center;font-size:11px;color:var(--faint)}.meter .track{display:none}
.cp{display:flex;gap:12px;padding:7px 0;border-top:1px solid var(--line)}.cp-body{min-width:0;display:flex;flex-direction:column;gap:6px;overflow-wrap:anywhere}.cp-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.shot-button{flex:none;width:132px;align-self:flex-start;border:1px solid var(--line);border-radius:6px;padding:0;background:var(--track);cursor:zoom-in}.shot{display:block;width:100%;border-radius:6px}.full{display:block;width:100%;height:auto;margin-top:8px;border:1px solid var(--line)}
.event{display:grid;grid-template-columns:118px 112px minmax(0,1fr) auto;gap:10px;align-items:start;padding:3px 0;border-top:1px solid var(--line);font-size:13px;overflow-wrap:anywhere}.event .pill{justify-self:start}
.tl{position:relative;grid-template-columns:20px minmax(0,1fr) auto;gap:10px;border-top:0;padding:3px 0}.tl::before{content:"";position:absolute;left:9px;top:20px;bottom:-8px;width:1px;background:var(--line2)}.tl:last-child::before{display:none}.tl-dot{position:relative;width:9px;height:9px;margin:6px 0 0 5px;border-radius:50%;background:var(--c,var(--faint));box-shadow:0 0 0 3px var(--card)}.tl-top{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center}.tl-title{margin:3px 0;overflow-wrap:anywhere}.tl-title.code{font:12px/1.6 ${MONO_CSS}}
.tool{display:inline-flex;align-items:center;padding:0 7px;border-radius:5px;background:color-mix(in srgb,var(--c,var(--faint)) 15%,transparent);color:color-mix(in srgb,var(--c,var(--faint)) 45%,var(--head));font:600 11px/19px ${MONO_CSS}}.t-edit{--c:var(--s3)}.t-read{--c:var(--s1)}.t-bash{--c:var(--s4)}.t-agent{--c:var(--s7)}.t-guard{--c:var(--s8)}.t-prompt{--c:var(--accent)}.t-compact{--c:var(--s5)}
.delta{padding:0 6px;border:1px solid var(--line);border-radius:5px;background:var(--bg-subtle);font:11px/18px ${MONO_CSS};font-variant-numeric:tabular-nums;color:var(--muted);white-space:nowrap}.data[open]>:not(summary){animation:pop .18s ease-out}.data summary{width:max-content;max-width:100%;cursor:pointer;border-radius:5px}.data summary:hover{color:var(--text)}
.s-file{font:12px/1.7 ${MONO_CSS};overflow-wrap:anywhere}
.btn.danger,.btn.danger:hover{background:var(--badbg);border-color:var(--bad);color:var(--bad)}.btn:disabled{opacity:.55;cursor:default;box-shadow:none}.btn:disabled:not(.primary):hover{background:var(--card);border-color:var(--line2)}.btn.primary:disabled:hover{background:var(--green)}
dialog.wide{width:min(1100px,95vw)}#s-dialog-body{max-height:75vh;overflow:auto;display:flex;flex-direction:column;gap:10px}#s-dialog-body>p{margin:0}#s-dialog-body>*{flex:none}
.field{display:flex;flex-direction:column;gap:4px}.field input[type=checkbox]{align-self:flex-start}
.diff-file{border:1px solid var(--line);border-radius:6px;padding:8px 10px}.diff-file summary{cursor:pointer;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.diff{font:12px/1.6 ${MONO_CSS};overflow-x:auto;margin-top:8px;background-color:var(--track);border-radius:8px}.dl{white-space:pre;padding:0 8px;min-width:max-content}.dl.hunk{color:var(--faint)}.plus{background:var(--okbg);color:var(--ok)}.minus{background:var(--badbg);color:var(--bad)}
.dl.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);min-width:0;padding:0}.dl.split span{white-space:pre-wrap;overflow-wrap:anywhere;padding:0 8px;border-right:1px solid var(--line)}
@media print{#toasts,#to-top,.pager{display:none!important}.table-wrap.tall{max-height:none}}
@media (max-width:1100px){.kpis,.deep-grid,.fields,#kanban{grid-template-columns:repeat(2,minmax(0,1fr))}.grid3{grid-template-columns:minmax(0,1fr)}}
@media (max-width:960px){.grid2,.grid-lead,.heat-row,.corr-row{grid-template-columns:minmax(0,1fr)}}
@media (max-width:980px){.s-split{grid-template-columns:minmax(0,1fr)}#s-list{max-height:320px}.event{grid-template-columns:minmax(0,1fr) auto}.event>div{grid-column:1/-1}}
@media (max-width:760px){.top{padding:0 14px}.tab{padding:12px 14px}.strip{grid-template-columns:1fr 1fr}.kpis,.deep-grid{grid-template-columns:minmax(0,1fr)}.deep-grid>div{border-right:0;border-bottom:1px solid var(--line)}}
@media (max-width:640px){.sidebar{position:relative}.brand{padding-right:130px}.brand .bell{display:none}.sidebar nav{display:flex;flex-wrap:wrap;gap:2px;padding:2px 10px 8px}.sidebar nav::before,.sidebar nav::after,.sect,.subnav,#pin{display:none!important}.sidebar .nav-item{width:auto;margin:0;padding:5px 9px}.sidebar .nav-item.on{background:#1a2434}.sidebar :is(.nav-item svg,.nav-item em){display:none}.side-foot{position:absolute;top:12px;right:6px;height:auto;padding:2px;border:0;overflow:hidden}main,.top{border-radius:0}.top{position:static}}
@media (max-width:520px){.peak-row{grid-template-columns:minmax(0,1fr)}.fields,#kanban{grid-template-columns:minmax(0,1fr)}.search{width:100%}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important;scroll-behavior:auto!important}}`

// What a drawing says and what to do next: { signal, tone, text, decision }, plain strings that the page puts in as text.
// Pure, and only ever told what is on screen, so the tests run it in Node. ctx.fmt writes the chart's own figures.
export const INSIGHT = String.raw`function evaluateChartInsight(chartId, data, ctx) {
  function num(v) { return typeof v === 'number' && isFinite(v) }
  function sum(list) { return list.reduce(function (a, v) { return a + (num(v) ? v : 0) }, 0) }
  function pct(part, whole) {
    if (!(whole > 0) || !(part > 0)) return '0%'
    var p = part / whole * 100
    return p < .1 ? '<0.1%' : p < 10 ? +p.toFixed(1) + '%' : p < 100 && p > 99 ? '>99%' : Math.round(p) + '%'
  }
  function median(list) {
    var v = list.filter(function (n) { return num(n) && n > 0 }).sort(function (a, b) { return a - b }), m = v.length >> 1
    return !v.length ? 0 : v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2
  }
  function count(n, word) { return n + ' ' + word + (n === 1 ? '' : 's') }
  function signed(r) { return (r < 0 ? '\u2212' : '+') + Math.abs(r).toFixed(2) }
  // Session titles run long; the tooltip and the lists have the whole of them.
  function brief(s) { s = String(s); return s.length > 30 ? s.slice(0, 29) + '\u2026' : s }
  function say(signal, tone, text, decision) { return { signal: signal, tone: tone, text: text, decision: decision } }
  function top(items) { return items.reduce(function (m, i) { return num(i.value) && (!m || i.value > m.value) ? i : m }, null) }
  // How much of what would have been read the output filter kept out: the filter's own estimate.
  function shrink(saved, tokens) {
    var p = saved > 0 ? saved / (saved + tokens) * 100 : 0
    return { tier: p >= 25 ? 'HIGH' : p >= 10 ? 'MODERATE' : 'LOW', share: pct(saved, saved + tokens) + ' est.' }
  }
  var fmt = ctx.fmt || String, COLLECT = 'Collect 3+ sessions across multiple days before acting on this.', KEEP = 'Clean run: keep the current Guard tier.'

  if (chartId === 'kpis') {
    var rows = data.rows, priced = rows.filter(function (r) { return num(r.cost) })
    if (!rows.length) return say('WEAK SAMPLE', 'weak', 'No sessions in view.', 'Widen the period or choose another project.')
    var spend = sum(priced.map(function (r) { return r.cost })), dear = top(priced.map(function (r) { return { label: r.label, value: r.cost } })), loops = sum(rows.map(function (r) { return r.loops })) + (data.blocked || 0)
    var est = priced.filter(function (r) { return r.estimated }).length, bare = rows.length - priced.length, kept = shrink(sum(rows.map(function (r) { return r.shrunk })), sum(rows.map(function (r) { return r.tokens })))
    var words = priced.length ? ctx.money(spend) + ' over ' + count(priced.length, 'priced session') + ', average ' + ctx.money(spend / priced.length) + ', largest ' + ctx.money(dear.value) + ' (' + pct(dear.value, spend) + ').' : 'No priced session.'
    if (bare) words += ' ' + pct(bare, rows.length) + ' of sessions unpriced.'
    if (est) words += ' ' + pct(est, priced.length) + ' of priced sessions estimated.'
    words += ' ' + (loops ? count(loops, 'loop or blocked step') + '.' : '0 loops: CLEAN / LOW RISK.') + ' Shrink ' + kept.tier + ' (' + kept.share + ' of all tokens).'
    if (loops) return say(loops >= 3 ? 'HIGH' : 'ELEVATED', 'risk', words, 'Open Sessions and inspect the checkpoint before the loop.')
    if (rows.length < 3) return say('WEAK SAMPLE', 'weak', words, COLLECT)
    if (dear && spend > 0 && dear.value / spend >= .5) return say('CONCENTRATED', 'warn', words, 'Open Sessions to inspect the largest one; run /compact sooner in long chats.')
    return say('STEADY', 'info', words, KEEP)
  }

  if (chartId === 'activity') {
    var used = data.days.filter(function (d) { return d.sessions > 0 }), whole = sum(data.days.map(function (d) { return d.value })), hit = data.days.filter(function (d) { return d.key === data.picked })[0]
    if (hit) {
      if (!hit.sessions) return say('NONE', 'weak', hit.label + ': 0 sessions.', 'Clear the day filter, or pick a coloured day.')
      if (!(hit.value > 0)) return say('LOW', 'low', hit.label + ': ' + count(hit.sessions, 'session') + ', no ' + data.metric + ' recorded.', 'Choose another metric for this day.')
      var part = hit.value / whole, mark = part >= .6 ? 'SPIKE' : part >= .25 ? 'HIGH' : part >= .1 ? 'MODERATE' : 'LOW'
      return say(mark, mark === 'SPIKE' ? 'spike' : mark === 'HIGH' ? 'warn' : 'info', hit.label + ': ' + pct(hit.value, whole) + ' of 12-week ' + data.metric + ' (' + fmt(hit.value) + ', ' + count(hit.sessions, 'session') + ').', part >= .6 ? 'Open the longest session of that day and check its checkpoints.' : 'Compare it with another day, or clear the filter.')
    }
    if (!used.length) return say('WEAK SAMPLE', 'weak', 'No active day in 12 weeks.', 'Start a session; the band records it after the first turn.')
    var best = top(data.days), rate = used.length / data.days.length, level = rate < .1 ? 'LOW' : rate < .4 ? 'MODERATE' : 'HIGH'
    return say(level, level === 'HIGH' ? 'good' : level === 'LOW' ? 'low' : 'info', used.length + '/' + data.days.length + ' days active, ' + (rate * 100).toFixed(1) + '%.' + (whole > 0 ? ' Peak ' + best.label + ': ' + fmt(best.value) + ', ' + pct(best.value, whole) + ' of ' + data.metric + '.' : ' No ' + data.metric + ' recorded.'),
      used.length < 2 ? 'One active day is a weak sample: work across several days to see a pattern.' : 'Click the peak day to filter every chart to it.')
  }

  // Points over time: {label, value}, data.unit is day, session or hour.
  if (chartId === 'series') {
    var values = data.points.map(function (p) { return p.value }), all = sum(values), peak = top(data.points), mid = median(values), note = data.auto ? ' Auto-zoomed to ' + (data.unit === 'hour' ? 'hours' : 'sessions') + ': ' + count(data.days, 'active day') + '.' : ''
    if (!(all > 0)) return say('WEAK SAMPLE', 'weak', 'Nothing recorded for ' + data.name + ' here.' + note, 'Widen the period or choose another project.')
    var facts = data.name + ' peak ' + fmt(peak.value) + ' at ' + peak.label + ', ' + pct(peak.value, all) + ' of the total' + (peak.value > mid ? ', ' + (peak.value > 100 * mid ? '>100' : +(peak.value / mid).toFixed(1)) + '\u00d7 the median ' + data.unit : '') + '.' + note
    if (data.sessions < 3) return say('WEAK SAMPLE', 'weak', facts, COLLECT)
    if (data.unit === 'day' && (peak.value / all >= .6 || peak.value > 2.5 * mid)) return say('SPIKE', 'spike', facts, data.days < 2 ? 'Switch to By session: one active day hides the shape.' : 'Click the peak day and inspect its largest session.')
    var third = Math.max(1, Math.floor(values.length / 3)), before = sum(values.slice(0, third)), after = sum(values.slice(-third)), mean = all / values.length
    var spread = Math.sqrt(sum(values.map(function (v) { return (v - mean) * (v - mean) })) / values.length) / mean
    if (spread > 1) return say('VOLATILE', 'warn', facts, 'Open the peak ' + data.unit + ' and check what made it larger.')
    if (after > before * 1.25) return say('RISING', 'warn', facts, 'Run /compact between tasks, or try the Strict tier.')
    if (after < before * .75) return say('FALLING', 'good', facts, 'Lower at the end than at the start: check whether you did less work or the same work for less.')
    return say('FLAT', 'info', facts, 'No trend to act on: compare the peak ' + data.unit + ' with a usual one.')
  }

  // slices: {label, value, tag}, largest first, none of them zero.
  if (chartId === 'peak') {
    var s = data.slices, total = sum(s.map(function (i) { return i.value }))
    if (!(total > 0)) return say('WEAK SAMPLE', 'weak', 'Nothing recorded for ' + data.metric + ' by ' + data.by + '.', 'Choose another metric or a wider period.')
    var lead = s[0], low = s.reduce(function (a, i) { return i.value < a.value ? i : a }), one = s[data.focus]
    if (one) lead = one
    var line = brief(lead.label) + ': ' + fmt(lead.value) + ', ' + pct(lead.value, total) + ' of ' + data.metric + ' (' + lead.tag + ').' + (one || s.length < 2 ? '' : ' Lowest: ' + brief(low.label) + ', ' + fmt(low.value) + '.')
    if (data.sessions < 3) return say('WEAK SAMPLE', 'weak', line, COLLECT)
    if (one) { var own = one.value / total; return say(own >= .5 ? 'CONCENTRATED' : own >= 1 / s.length ? 'ELEVATED' : 'LOW', own >= .5 ? 'warn' : own >= 1 / s.length ? 'info' : 'low', line, data.by === 'session' && one.id ? 'Click to open it in Sessions.' : data.by === 'project' && one.id ? 'Click to filter the board to it.' : 'Compare it with the other slices.') }
    if (s.length < 2) return say('CONCENTRATED', 'warn', line, 'Only one ' + data.by + ' here: group by sessions for detail.')
    if (lead.value / total >= .5) return say('CONCENTRATED', 'warn', line, data.by === 'session' ? 'Open this session and inspect its checkpoints first.' : 'Focus on ' + brief(lead.label) + ' before the rest.')
    if (lead.value / total <= 1.5 / s.length) return say('BALANCED', 'good', line, 'Spread evenly: no single ' + data.by + ' to chase.')
    return say('MODERATE', 'info', line, 'Hover the top slices to see what sets them apart.')
  }

  // steps as Visuals.costSteps gives them, without the total.
  if (chartId === 'cost') {
    var bill = sum(data.steps.map(function (i) { return i.value })), big = top(data.steps), guess = sum(data.steps.filter(function (i) { return i.kind === 'estimated' }).map(function (i) { return i.value }))
    var out = data.unpriced ? ' ' + count(data.unpriced, 'unpriced session') + ' excluded.' : ''
    if (!(bill > 0)) return say('WEAK SAMPLE', 'weak', 'No priced spend in this period.' + out, 'Widen the period or choose another project.')
    var told = 'Biggest driver: ' + brief(big.label) + ', ' + fmt(big.value) + ' (' + pct(big.value, bill) + '). ' + pct(bill - guess, bill) + ' recorded, ' + pct(guess, bill) + ' estimated.' + out
    if (data.sessions < 3) return say('WEAK SAMPLE', 'weak', told, COLLECT)
    if (data.steps.length < 2) return say('CONCENTRATED', 'warn', told, 'One bar explains nothing: switch to By session.')
    if (big.value / bill >= .5) return say('CONCENTRATED', 'warn', told, 'Inspect ' + brief(big.label) + ' first; /compact or the Strict tier trims long runs.')
    return say(big.value / bill <= 1.5 / data.steps.length ? 'BALANCED' : 'MODERATE', big.value / bill <= 1.5 / data.steps.length ? 'good' : 'info', told, 'No bar holds half of the spend: compare the top two before changing anything.')
  }

  if (chartId === 'saving') {
    var t = shrink(data.saved, data.tokens)
    if (!(data.saved > 0)) return say('LOW', 'low', 'No shrink savings recorded here.', 'The output filter runs in Light, Guard and Strict; check that shrink was not turned off.')
    return say(t.tier, t.tier === 'HIGH' ? 'good' : t.tier === 'MODERATE' ? 'info' : 'low', 'The output filter kept ' + ctx.tok(data.saved) + ' tokens out, ' + t.share + ' of the unfiltered volume.', t.tier === 'LOW' ? 'Try the Strict tier if tool output is long; otherwise no change needed.' : 'The filter is doing its job: leave shrink on.')
  }

  if (chartId === 'corr') {
    var name = data.y + ' \u00d7 ' + data.x
    if (data.n < 3) return say('WEAK SAMPLE', 'weak', name + ': ' + count(data.n, 'session') + ' with both values; r needs 3.', COLLECT)
    if (!num(data.r)) return say('WEAK SAMPLE', 'weak', name + ': one of the two never changes, so there is no r.', 'Pick a pair where both values vary.')
    var size = Math.abs(data.r), power = size >= .7 ? 'HIGH' : size >= .4 ? 'MODERATE' : 'LOW', o = data.out
    var told2 = name + ': ' + (power === 'HIGH' ? 'strong' : power === 'MODERATE' ? 'moderate' : 'weak') + ' ' + (size < .1 ? 'near-zero' : data.r < 0 ? 'negative' : 'positive') + ' link, r ' + signed(data.r) + ', n ' + data.n + '.'
    // Half the variance in one session is a warning even when r happens to hold without it.
    if (o && o.skewed && num(o.r) && Math.abs(data.r - o.r) < .2) return say(power, 'warn', told2 + ' ' + brief(o.label) + ' alone holds ' + pct(o.share, 1) + ' of the variance; without it r is ' + signed(o.r) + '.', 'The link holds, but on few points: collect more sessions before acting.')
    if (o && o.skewed) return say(power, 'risk', told2 + ' Outlier-driven: dropping ' + brief(o.label) + ' ' + (num(o.r) ? 'changes r from ' + signed(data.r) + ' to ' + signed(o.r) : 'leaves no variation to measure') + '; it holds ' + pct(o.share, 1) + ' of the variance.', 'Do not act on this r yet: inspect that session, then collect more.')
    if (!o) told2 += ' Too few sessions to test for an outlier.'
    if (data.n < 5) return say(power, 'low', told2, COLLECT)
    return say(power, power === 'LOW' ? 'low' : 'info', told2, power === 'LOW' ? 'No useful link here: look at a larger bubble.' : data.r < 0 ? 'One falls as the other rises: check which one you want to keep.' : 'They rise together, which does not show that one causes the other: compare two sessions before acting.')
  }

  // custom: any saved chart, items {label, value}, data.sample rows behind them.
  var items = data.items.filter(function (i) { return num(i.value) }), max = top(items), min = items.reduce(function (m, i) { return !m || i.value < m.value ? i : m }, null)
  if (!items.length) return say('WEAK SAMPLE', 'weak', 'No data in this period.', 'Widen the period or edit the chart.')
  // How far the lowest group is below the highest, as a share of the larger of the two.
  var gap = max.value - min.value, apart = gap > 0 ? gap / Math.max(Math.abs(max.value), Math.abs(min.value)) : 0
  var told3 = 'MAX ' + brief(max.label) + ' ' + fmt(max.value) + ' \u00b7 MIN ' + brief(min.label) + ' ' + fmt(min.value) + ' \u00b7 SPREAD ' + fmt(gap) + '.'
  if (data.sample < 3) return say('WEAK SAMPLE', 'weak', told3, 'Collect 3+ records before reading a pattern into this.')
  if (items.length < 2) return say('LOW', 'low', told3, 'One group only: choose another X field to compare.')
  if (apart >= .5) return say('HIGH', 'warn', told3, 'Look into ' + brief(max.label) + ' first.')
  if (apart > .2) return say('MODERATE', 'info', told3, 'Compare ' + brief(max.label) + ' with ' + brief(min.label) + ' to see what differs.')
  return say('LOW', 'good', told3, 'Highest and lowest are within 20%: no single one to chase.')
}`

// The pieces every list and button of the page shares. String.raw, so a backslash here is the page's own.
// Pages, sort order and scrolling belong to the page only: exports and invoices always carry every row.
const UI = String.raw`
  var PAGE = 20, pagers = {}
  // The page a list is on, kept by id, so drawing the list again stays put. A new key (search, filter, project or
  // order) starts at page 1; a list that got shorter falls back to its last page.
  function createPaginator(id) {
    var p = pagers[id] || (pagers[id] = { id: id, key: null, page: 1, total: 0 })
    p.slice = function (list, key) {
      key = String(key === undefined ? '' : key)
      if (key !== p.key) { p.key = key; p.page = 1 }
      p.total = list.length
      p.page = Math.max(1, Math.min(p.page, Math.ceil(list.length / PAGE)))
      return list.slice((p.page - 1) * PAGE, p.page * PAGE)
    }
    // Opens the page that holds one row, for a link that points at it.
    p.reveal = function (index, key) { p.key = String(key); p.page = Math.floor(Math.max(0, index) / PAGE) + 1 }
    return p
  }
  // 1 2 3 ... 8: the ends, the page itself and its neighbours.
  function pageNumbers(page, pages) {
    var out = [], last = 0
    for (var n = 1; n <= pages; n++) {
      if (pages > 7 && n > 1 && n < pages && Math.abs(n - page) > 1 && !(page < 3 && n < 4) && !(page > pages - 2 && n > pages - 3)) continue
      if (n - last === 2) out.push(n - 1); else if (n - last > 2) out.push('...')
      out.push(n); last = n
    }
    return out
  }
  function calm() { return !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }
  // Back to the first row: inside a list that scrolls, and of the page when the list starts above the sticky header.
  function toTop(box) {
    if (box.scrollTo) box.scrollTo({ top: 0, behavior: calm() })
    var head = document.querySelector('.top'), under = head && head.getBoundingClientRect().bottom > 0 ? head.offsetHeight : 0, gap = box.getBoundingClientRect().top - under - 8
    if (gap < 0) window.scrollTo({ top: window.scrollY + gap, behavior: calm() })
  }
  // Null when everything fits on one page. draw puts the new page on screen, bar included; box is what scrolls.
  function renderPaginationBar(pager, draw, box, note) {
    if (pager.total <= PAGE) return null
    var pages = Math.ceil(pager.total / PAGE), bar = h('nav', 'pager'), row = h('span', 'pages')
    bar.setAttribute('aria-label', 'Pages'); bar.setAttribute('data-pager', pager.id)
    function step(text, page, off, label) {
      var b = h('button', '', text); b.type = 'button'; b.disabled = off
      b.setAttribute('aria-label', label)
      b.addEventListener('click', function () {
        pager.page = page; draw()
        // The bar was drawn again: the keyboard stays on the button that was pressed, or on the page if that is off now.
        var now = Array.from(document.querySelectorAll('.pager')).filter(function (x) { return x.getAttribute('data-pager') === pager.id })[0]
        var all = now ? Array.from(now.querySelectorAll('button')) : []
        var to = all.filter(function (x) { return x.getAttribute('aria-label') === label && !x.disabled })[0] || all.filter(function (x) { return x.getAttribute('aria-current') })[0]
        if (to) to.focus({ preventScroll: true })
        toTop(box)
      })
      row.append(b); return b
    }
    step('Prev', pager.page - 1, pager.page === 1, 'Previous page')
    pageNumbers(pager.page, pages).forEach(function (n) {
      if (n === '...') return row.append(h('span', '', n))
      var b = step(String(n), n, false, 'Page ' + n); if (n === pager.page) b.setAttribute('aria-current', 'page')
    })
    step('Next', pager.page + 1, pager.page === pages, 'Next page')
    bar.append(h('span', 'num', 'Showing ' + ((pager.page - 1) * PAGE + 1) + '-' + Math.min(pager.page * PAGE, pager.total) + ' of ' + pager.total + (note ? ' ' + note : '')), row)
    return bar
  }
  // A list that draws only itself again when its page changes. row(item) gives the node of one item.
  function pagedList(box, id, list, key, row, note) {
    var pager = createPaginator(id), body = h('div', 'rows'), foot = h('div', 'rows')
    function draw() {
      body.textContent = ''; foot.textContent = ''
      pager.slice(list, key).forEach(function (item) { body.append(row(item)) })
      var bar = renderPaginationBar(pager, draw, box, note); if (bar) foot.append(bar)
    }
    box.append(body, foot); draw()
  }

  // What was never recorded goes last in both directions.
  function compare(a, b, dir) {
    var no = function (v) { return v === null || v === undefined }
    if (no(a) || no(b)) return no(a) - no(b)
    return (typeof a === 'string' ? a.localeCompare(b, undefined, { numeric: true }) : a - b) * dir
  }
  // Makes a heading sort its list: once, the other way round, then back to the usual order. sort is { key, dir, base }.
  function sortHead(cell, key, sort, draw, down) {
    var first = down ? -1 : 1, b = cell.sorter, on = sort.key === key
    if (!b) {
      b = cell.sorter = h('button', 'sort', cell.textContent); b.type = 'button'; b.append(h('span', 'arrow'))
      cell.textContent = ''; cell.append(b)
      b.addEventListener('click', function () {
        if (sort.key !== key) { sort.key = key; sort.dir = first } else if (sort.dir === first) sort.dir = -first; else { sort.key = sort.base || ''; sort.dir = -1 }
        sort.pressed = key; draw()
      })
    }
    b.className = 'sort' + (on ? ' on' : ''); b.children[0].textContent = on ? (sort.dir > 0 ? '\u25B2' : '\u25BC') : ''
    b.title = on ? 'Sorted ' + (sort.dir > 0 ? 'ascending' : 'descending') : 'Sort'
    if (cell.tagName === 'TH') cell.setAttribute('aria-sort', on ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none')
    else b.setAttribute('aria-pressed', String(on))
    if (sort.pressed === key) { sort.pressed = ''; b.focus({ preventScroll: true }) }
  }

  // A short confirmation. An open dialog covers the page, so the stack moves into it and back out when it closes.
  function toast(text, bad) {
    var stack = byId('toasts'), over = Array.from(document.querySelectorAll('dialog')).filter(function (d) { return d.open }).pop(), timer
    var item = h('div', 'toast' + (bad ? ' bad' : '')), x = h('button', '', '\u00d7')
    if (over && stack.parentNode !== over) { over.append(stack); over.addEventListener('close', function () { document.body.append(stack) }, { once: true }) }
    x.type = 'button'; x.setAttribute('aria-label', 'Dismiss'); x.addEventListener('click', function () { clearTimeout(timer); leave() })
    function leave() {
      if (!item.animate || calm() === 'auto') return item.remove()
      item.animate({ opacity: 0, transform: 'translateX(24px)' }, { duration: 160, easing: 'ease-in', fill: 'forwards' }).onfinish = function () { item.remove() }
    }
    function wait() { timer = setTimeout(leave, bad ? 9000 : 4500) }
    item.addEventListener('mouseenter', function () { clearTimeout(timer) }); item.addEventListener('mouseleave', wait)
    item.append(h('span', '', text), x); stack.append(item); wait()
    while (stack.children.length > 4) stack.children[0].remove()
  }
  function copyText(b, text, done, failed) {
    failed = failed || function () { toast('Copy failed: clipboard blocked', true) }
    if (!navigator.clipboard) return failed()
    navigator.clipboard.writeText(text).then(function () {
      if (b) {
        // Pressed again while it says so: the first label is the one to go back to.
        if (b.was === undefined) { b.was = b.textContent; b.style.minWidth = b.offsetWidth + 'px' }
        b.textContent = 'Copied \u2713'; clearTimeout(b.back)
        b.back = setTimeout(function () { b.textContent = b.was; b.was = undefined; b.style.minWidth = '' }, 1500)
      }
      toast(done || 'Copied')
    }, failed)
  }
  // Waiting for the server. Never touches the label: some buttons read their own to know they were confirmed.
  // keep leaves the button off, for a change whose result is still unknown.
  function busy(b, on, keep) {
    if (!b) return
    b.classList.toggle('busy', on); b.disabled = Boolean(on || keep)
    if (on) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy')
  }
  // The x in a search field; the stylesheet shows it only while there is text.
  function clearButton(input) {
    var b = h('button', 'clear', '\u00d7'); b.type = 'button'; b.setAttribute('aria-label', 'Clear search')
    b.addEventListener('click', function () { clearSearch(input); input.focus() })
    return b
  }
  function clearSearch(input) { input.value = ''; ['input', 'change'].forEach(function (type) { input.dispatchEvent(new Event(type)) }) }
  // The pill under the chosen button of a group: a pseudo element of the box that lasts, moved by variables. Reads first,
  // then writes. The first time it only appears; after that it slides.
  function slide() {
    Array.from(document.querySelectorAll('.sidebar nav, .seg, #nav-tabs, .ag-subtabs')).map(function (box) {
      var on = Array.from(box.children).filter(function (b) { return b.classList.contains('on') || b.getAttribute('aria-selected') === 'true' })[0]
      return [box, on && on.offsetWidth ? [on.offsetLeft, on.offsetTop, on.offsetWidth, on.offsetHeight] : null]
    }).forEach(function (found) {
      var box = found[0], at = found[1]
      box.classList.toggle('glide', Boolean(at) && box.classList.contains('marked')); box.classList.toggle('marked', Boolean(at))
      if (at) ['--sx', '--sy', '--sw', '--sh'].forEach(function (name, i) { box.style.setProperty(name, at[i] + 'px') })
    })
  }
  // A list with nothing in it. act, when given, is [label, what it does].
  function blank(text, act) {
    var box = h('div', 'empty-box'), art = svg('svg', { viewBox: '0 0 64 48', 'aria-hidden': 'true' }, box)
    svg('path', { d: 'M8 14h30M8 24h20M8 34h14M4 4h44v14M4 4v40h26' }, art); svg('path', { 'class': 'lit', d: 'M52 40l8 6M34 31a10 10 0 1 0 20 0 10 10 0 1 0-20 0' }, art)
    box.append(h('span', '', text))
    if (act) { var b = h('button', 'btn small', act[0]); b.type = 'button'; b.addEventListener('click', act[1]); box.append(b) }
    return box
  }
  function skeleton(lines) {
    var box = h('div', 'skels'); box.setAttribute('aria-hidden', 'true')
    for (var i = 0; i < lines; i++) box.append(h('div', 'skel'))
    return box
  }
  // An id, a path or a commit that copies itself. It may sit in a row that opens something, so the press stops here.
  function copyBadge(shown, text, what) {
    var b = h('button', 'copy', shown); b.type = 'button'; b.title = 'Copy ' + what; b.setAttribute('aria-label', 'Copy ' + what + ' ' + shown)
    b.addEventListener('click', function (e) { e.stopPropagation(); copyText(b, text, 'Copied ' + what) })
    return b
  }
  // A title without its Markdown bullet, heading and bold marks. For display: the stored title stays as it is.
  function plainTitle(s) {
    s = String(s === null || s === undefined ? '' : s)
    var cut = s.replace(/^\s*(?:[*+-]|#{1,6}|>)\s+/, ''), out = cut.replace(/(^|[\s(])\*\*(\S(?:.*?\S)?)\*\*(?=$|[\s.,:;!?)])/g, '$1$2')
    if (cut !== s) out = out.replace(/^\*\*(?=\S)/, '')
    out = out.replace(/(^|[\s(])\x60([^\x60]+)\x60(?=$|[\s.,:;!?)])/g, '$1$2')
    return out.trim() || s
  }
  function diffStat(added, deleted) {
    if (added === null || added === undefined) return null
    var box = h('span', 'num')
    box.append(h('span', added ? 'up' : 'zero', '+' + added), h('span', '', ' '), h('span', deleted ? 'down' : 'zero', '-' + deleted))
    return box
  }
`

// The page's own script. It draws everything from the JSON block, so another project, period or tab needs no
// reload. Text from a ledger is only ever set as textContent, so none of it can become markup.
const APP = `(function () {
  var D = JSON.parse(byId('board-data').textContent), tasks = D.tasks, memory = D.memory, now = D.now
  // Every list and chart names a session from here.
  tasks.forEach(function (t) { t.name = plainTitle(t.name) })
  memory.tree.forEach(function (n) { n.title = plainTitle(n.title) })
  // day: one day picked on any chart. It narrows every figure on the page until it is cleared.
  var state = { tab: 'overview', project: '', q: '', period: 30, day: '', back: '' }
  // '' is the usual order: newest first.
  var order = { key: '', dir: -1 }
  var DAY = 24 * 60 * 60 * 1000, PALETTE = ${JSON.stringify(PALETTE)}

  // ---- elements ----

  function byId(id) { return document.getElementById(id) }
  function h(tag, cls, text) {
    var node = document.createElement(tag)
    if (cls) node.className = cls
    if (text !== undefined && text !== null) node.textContent = text
    return node
  }
  function svg(tag, attributes, parent) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag)
    Object.keys(attributes || {}).forEach(function (name) { node.setAttribute(name, attributes[name]) })
    if (parent) parent.append(node)
    return node
  }

  // ---- dates and figures as text ----

  var MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')
  function two(n) { return String(n).padStart(2, '0') }
  function dayKey(ms) { var at = new Date(ms); return [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())].join('-') }
  function shortDate(key) { return MONTHS[key.slice(5, 7) - 1] + ' ' + Number(key.slice(8, 10)) }
  function hours(minutes) { return minutes < 60 ? minutes + 'm' : Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm' }
  function time(ms) {
    var seconds = Math.round(ms / 1000)
    if (seconds >= 3600) return hours(Math.round(seconds / 60))
    return (seconds >= 60 ? Math.floor(seconds / 60) + 'm ' : '') + seconds % 60 + 's'
  }
  function tok(n) {
    if (n < 1000) return String(Math.round(n))
    return n < 1e6 ? Number((n / 1000).toFixed(1)) + 'k' : Number((n / 1e6).toFixed(1)) + 'M'
  }
  function money(n) { return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }
  function plural(count, noun) { return count + ' ' + (count === 1 ? noun : noun + 's') }
  // claude-opus-5-5 reads as Opus 5.5. A part of three digits or more is a release date, not a version.
  function modelName(id) {
    var parts = id.replace(/^claude-/, '').split('-'), family = parts.shift()
    var version = parts.filter(function (part) { return part.length < 3 }).join('.')
    return family.charAt(0).toUpperCase() + family.slice(1) + (version ? '\\u00a0' + version : '')
  }
${UI}
  // ---- which sessions ----

  var METRICS = {
    cost: { pick: function (t) { return t.cost } },
    time: { pick: function (t) { return t.agentMinutes * 60000 } },
    tokens: { pick: function (t) { return t.tokens } },
    sessions: { pick: function () { return 1 } }
  }
  function total(list, pick) { return list.reduce(function (sum, item) { return sum + pick(item) }, 0) }
  function ofProject(name) { return function (t) { return t.project === name } }
  function starts(list) { return list.map(function (t) { return t.started }).filter(Boolean).sort() }
  function first(list) { return starts(list)[0] || '' }
  function latest(name) { return starts(tasks.filter(ofProject(name))).pop() || '' }
  // Projects, the one worked on last at the front. Its place in the list gives a project its colour.
  var names = Array.from(new Set(tasks.map(function (t) { return t.project }))).sort(function (a, b) { return latest(b).localeCompare(latest(a)) })
  function colorOf(name) { return PALETTE[names.indexOf(name) % PALETTE.length] }
  function scope() { return state.project ? tasks.filter(ofProject(state.project)) : tasks }
  // How many days are on screen. "All" goes back to the first session, and at least a week.
  function span() {
    var since = first(scope())
    if (state.period || !since) return state.period || 30
    var midnight = new Date(since.slice(0, 10) + 'T00:00').getTime()
    return Math.max(7, 1 + Math.round((now - midnight) / DAY))
  }
  function days(count) { return Array.from({ length: count }, function (_, i) { return dayKey(now - (count - 1 - i) * DAY) }) }
  function perDay(list, keys, pick) {
    var sums = {}
    list.forEach(function (t) { var key = t.started.slice(0, 10); sums[key] = (sums[key] || 0) + pick(t) })
    return keys.map(function (key) { return sums[key] || 0 })
  }

  // ---- the top of the page ----

  // The ledger can hold more than one row for a session: the first 8 characters of a key name the session.
  function distinct(list) { return new Set(list.map(function (t) { return t.key.slice(0, 8) })).size }
  function picker() {
    var select = byId('projects')
    function option(value, label, list) { var node = h('option', '', label + ' (' + distinct(list) + ')'); node.value = value; select.append(node) }
    select.textContent = ''
    option('', 'All projects', tasks)
    names.forEach(function (name) { option(name, name, tasks.filter(ofProject(name))) })
    select.value = state.project
  }
  function choose(name) { state.project = name; render() }

  function header() {
    var list = scope(), since = first(list)
    byId('title').textContent = TABS[state.tab]
    // A way back, only from inside something: a session opened from another tab, or one project.
    var crumb = byId('crumb'), up = state.back ? TABS[state.back] : state.project && !byId('actions').hidden ? 'All projects' : ''
    crumb.hidden = !up; crumb.textContent = '\u2039 ' + up
    // Only the first tab of a page is underlined: two of them lead to the same one.
    var lit = false
    document.querySelectorAll('[data-goto]').forEach(function (b) { var on = !lit && b.getAttribute('data-goto') === state.tab; lit = lit || on; b.classList.toggle('on', on) })
    var line = byId('subtitle'), many = plural(distinct(list), 'session'), whose = state.project || 'All projects'
    line.textContent = (state.project ? whose + ' \u00b7 ' : '') + many + (since ? ' \u00b7 ' + shortDate(since) + '+' : '')
    line.title = whose + ' \u00b7 ' + many + (since ? ' since ' + shortDate(since) + ', ' + since.slice(0, 4) : '')
    var chip = byId('day-chip'); chip.hidden = !state.day
    if (state.day) chip.textContent = 'Only ' + shortDate(state.day) + ' \u00d7'
  }

  // Picking the day that is picked clears it.
  function setDay(key) { state.day = state.day === key ? '' : key; render() }

  // The words behind an (i) or an insight: on the button itself, or in the hidden text it points at.
  function words(at) { return at.getAttribute('data-tip') || (byId(at.getAttribute('data-about')) || { textContent: '' }).textContent }
  // A heading whose explanation waits behind an (i).
  function about(title, text) {
    var box = h('div', 'ttl'), b = h('button', 'i', 'i'); b.type = 'button'
    b.setAttribute('popovertarget', 'note'); b.setAttribute('data-tip', text); b.setAttribute('aria-label', 'About ' + title); b.setAttribute('aria-description', text)
    box.append(h('h3', '', title), b); return box
  }

  // The signal of a chart on one line; the decision opens from it. It is rewritten in place, and pulses when what it says changes.
  var said = {}
  function insight(box, id, chart, data, ctx) {
    var r = evaluateChartInsight(chart, data, Object.assign({ money: money, tok: tok }, ctx)), all = r.signal + r.text + r.decision
    if (!box.firstChild) {
      var b = h('button', 'say'), hint = h('i', 'hint', 'Insight'); b.type = 'button'; b.setAttribute('popovertarget', 'note'); hint.setAttribute('aria-hidden', 'true')
      b.append(h('b', ''), h('span', 'say-text'), h('span', 'vh'), hint); box.append(b)
    }
    var line = box.children[0], parts = line.children
    parts[0].className = 'signal ' + r.tone; parts[0].textContent = r.signal; parts[1].textContent = r.text; parts[2].textContent = ' \u2192 Decision: ' + r.decision
    line.setAttribute('data-title', r.signal); line.setAttribute('data-tip', r.text + '\\n\u2192 Decision: ' + r.decision)
    if (said[id] !== undefined && said[id] !== all) { box.classList.remove('pulse'); void box.offsetWidth; box.classList.add('pulse') }
    said[id] = all
  }

  // The floating cards open and close by the browser's own popover. This only says where, and fills the shared one.
  var note = byId('note')
  function popped() { return document.querySelector('[popover]:popover-open') }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[popovertarget]')
    if (!b) return
    var pop = byId(b.getAttribute('popovertarget')), r = b.getBoundingClientRect(), wide = { note: 320, 'status-card': 290, 'export-menu': 180 }[pop.id], low = r.bottom > window.innerHeight * .6
    if (pop === note) {
      // Open for another button already: it moves here instead of closing.
      if (note.from !== b && note.matches(':popover-open')) e.preventDefault()
      note.from = b; note.textContent = ''; note.append(h('b', '', b.getAttribute('data-title') || String(b.getAttribute('aria-label')).replace(/^About /, '')))
      words(b).split('\\n').filter(Boolean).forEach(function (l) { note.append(h('p', l.charAt(0) === '\u2192' ? 'next' : '', l)) })
    }
    pop.style.left = Math.max(8, Math.min(window.innerWidth - wide - 16, r.left)) + 'px'
    pop.style.top = low ? 'auto' : r.bottom + 6 + 'px'; pop.style.bottom = low ? window.innerHeight - r.top + 6 + 'px' : 'auto'
  })
  function shut() { var open = popped(); if (open && open.hidePopover) open.hidePopover() }

  // An imported session has no test record, which is not the same as tests that were not run.
  function testsOf(t) { return t.tests || (t.level === 'import' ? 'no record' : 'not run') }
  var TONES = [['passed', 'ok'], ['failed', 'bad'], ['stale', 'warn']]
  function pill(result) {
    var text = result || 'not run'
    var known = TONES.filter(function (tone) { return text.indexOf(tone[0]) >= 0 })[0]
    var node = h('span', 'pill ' + (known ? known[1] : ''))
    node.append(h('i'), text)
    return node
  }

  // One card per project, with its invoice one press away. Each card holds two buttons and is not one itself.
  function projectCards() {
    var box = byId('inv-projcards'); box.textContent = ''
    pagedList(box, 'projcards', names.filter(function (name) { return !state.project || name === state.project }), state.project, function (name) {
      var list = inPeriod(tasks.filter(function (t) { return t.project === name })), card = h('div', 'card inv-card'), row = h('div', 'actions')
      card.style.setProperty('--c', colorOf(name))
      var open = h('button', 'btn small', state.project === name ? 'All projects' : 'Sessions'); open.type = 'button'
      open.addEventListener('click', function () { choose(state.project === name ? '' : name) })
      var bill = h('button', 'btn small primary', 'Invoice'); bill.type = 'button'; bill.setAttribute('aria-label', 'Invoice ' + name)
      bill.addEventListener('click', function () { go('invoices?project=' + encodeURIComponent(name)) })
      row.append(open, bill)
      card.append(h('b', '', name), h('div', 'sub num', plural(distinct(list), 'session') + ' \u00b7 ' + money(total(priced(list), METRICS.cost.pick))), row)
      return card
    })
  }

  // The sortable columns, in the order of the headings. An unpriced session has no cost to sort by.
  var COLUMNS = [
    ['name', function (t) { return t.name }], ['time', function (t) { return t.agentMinutes }, true], ['cost', function (t) { return t.unpriced ? null : t.cost }, true],
    ['tokens', function (t) { return t.tokens }, true], ['turns', function (t) { return t.turns }, true], ['tests', testsOf]
  ]
  // fresh: the bars grow in when the tab or its figures change, not on every letter typed or page turned.
  function table(fresh) {
    var body = byId('rows'), foot = byId('rows-pager'), q = state.q.trim().toLowerCase(); body.textContent = ''; foot.textContent = ''
    body.className = fresh ? 'fresh' : ''
    COLUMNS.forEach(function (c, i) { sortHead(byId('rows-head').children[i], c[0], order, table, c[2]) })
    var by = COLUMNS.filter(function (c) { return c[0] === order.key })[0]
    var list = inPeriod(scope()).filter(function (t) { return !q || (t.name + ' ' + t.project + ' ' + modelName(t.model)).toLowerCase().indexOf(q) >= 0 })
      .sort(function (a, b) { return (by ? compare(by[1](a), by[1](b), order.dir) : 0) || b.started.localeCompare(a.started) })
    byId('count').textContent = String(list.length)
    if (!list.length) {
      var line = h('tr'), why = h('td', 'empty')
      why.append(blank(q ? 'No session matches.' : tasks.length ? 'No sessions in this period.' : 'No sessions yet. The band records a session after its first turn.', q ? ['Clear search', function () { clearSearch(byId('q')) }] : null))
      why.colSpan = COLUMNS.length
      line.append(why); body.append(line)
      return
    }
    var longest = Math.max.apply(null, list.map(function (t) { return t.agentMinutes })) || 1
    var pager = createPaginator('projects')
    pager.slice(list, JSON.stringify([state.project, q, state.period, state.day, order.key, order.dir])).forEach(function (t) { body.append(sessionRow(t, longest)) })
    var bar = renderPaginationBar(pager, table, byId('rows-box')); if (bar) foot.append(bar)
  }
  // One line of the table. The bar under the name is its agent time against the longest in the list.
  function sessionRow(t, longest) {
    var row = h('tr'), name = h('td', 'name'), title = h('button', 'task row-open', t.name || 'Untitled session'), bar = h('div', 'bar'), fill = h('i'), tests = h('td')
    title.type = 'button'; title.title = 'Open the task log of ' + (t.name || 'this session')
    row.className = 'open-row'
    row.addEventListener('click', function () { window.bandana.openSession(t.key.slice(0, 8)) })
    fill.style.setProperty('--c', colorOf(t.project))
    fill.style.width = Math.max(4, 100 * t.agentMinutes / longest) + '%'
    bar.append(fill)
    var about = [state.project ? '' : t.project, shortDate(t.started) + ', ' + t.started.slice(11), modelName(t.model)]
    var line = h('div', 'sub', about.filter(Boolean).join(' · ')), graph = h('button', 'kg-jump', 'Graph'); graph.type = 'button'
    graph.setAttribute('aria-label', 'Knowledge graph of ' + (t.name || 'this session'))
    graph.addEventListener('click', function (e) { e.stopPropagation(); go('kg?session=' + encodeURIComponent(t.key.slice(0, 8))) })
    line.append(graph); name.append(title, line, bar)
    // Imported sessions say nothing about tests, so they get a dash.
    tests.append(t.tests || t.level !== 'import' ? pill(t.tests) : h('span', 'sub', '–'))
    row.append(name)
    ;[time(t.agentMinutes * 60000), t.unpriced ? 'unpriced' : money(t.cost), tok(t.tokens), String(t.turns)].forEach(function (figure) { row.append(h('td', 'r num', figure)) })
    row.append(tests)
    return row
  }

  // ---- the share card ----

  // Its figures and its stream show what the page shows.
  function card() {
    var list = inPeriod(scope()), keys = days(span())
    var projects = names.filter(function (name) { return list.some(ofProject(name)) })
    var period = state.day ? shortDate(state.day) : state.period ? 'last ' + keys.length + ' days' : 'all time'
    var figures = {
      scope: (state.project || plural(projects.length, 'project')) + ' · ' + period,
      time: time(total(list, METRICS.time.pick)),
      cost: money(total(list, METRICS.cost.pick)),
      tokens: tok(total(list, METRICS.tokens.pick)),
      sessions: String(list.length)
    }
    Object.keys(figures).forEach(function (name) { byId('c-' + name).textContent = figures[name] })
    stream(byId('c-stream'), projects, list, keys)
  }
  // Agent time per day along the foot of the card, each project stacked on the ones before it.
  function stream(box, projects, list, keys) {
    var WIDTH = 1200, FOOT = 600, HEIGHT = 220
    var sums = keys.map(function () { return 0 })
    var layers = projects.map(function (name) {
      var worked = perDay(list.filter(ofProject(name)), keys, METRICS.time.pick), below = sums
      sums = below.map(function (sum, i) { return sum + worked[i] })
      return { name: name, below: below, above: sums }
    })
    var peak = Math.max.apply(null, sums)
    box.textContent = ''
    if (!(peak > 0)) return
    function edge(values) {
      return values.map(function (value, i) { return [keys.length > 1 ? WIDTH * i / (keys.length - 1) : WIDTH / 2, FOOT - HEIGHT * value / peak] })
    }
    svg('path', { d: Visuals.smooth(edge(sums)) + 'L' + WIDTH + ',' + FOOT + 'H0Z', fill: '#22a447', opacity: .18, filter: 'url(#cglow)' }, box)
    layers.forEach(function (layer) {
      var back = Visuals.smooth(edge(layer.below).reverse())
      svg('path', { d: Visuals.smooth(edge(layer.above)) + back.replace('M', 'L') + 'Z', fill: 'url(#cf' + PALETTE.indexOf(colorOf(layer.name)) + ')' }, box)
    })
  }

  function inPeriod(list) {
    var keys = new Set(state.day ? [state.day] : days(span()))
    return list.filter(function (t) { return keys.has(t.started.slice(0, 10)) })
  }
  function priced(list) { return list.filter(function (t) { return !t.unpriced }) }
  function newest(list) { return list.slice().sort(function (a, b) { return b.started.localeCompare(a.started) }) }
  var GLYPH = { active: '[>]', open: '[ ]', done: '[x]', blocked: '[!]', failed: '[!]', superseded: '[-]' }

  function overview() {
    var saved = D.history || { sessions: [], checkpoints: [] }
    var cards = byId('projcards'); cards.textContent = ''
    names.filter(function (name) { return inPeriod(tasks.filter(function (t) { return t.project === name })).length }).slice(0, 4).forEach(function (name) {
      var list = inPeriod(tasks.filter(function (t) { return t.project === name })), b = h('button', 'card proj'), free = list.length - priced(list).length
      b.type = 'button'; b.style.setProperty('--c', colorOf(name)); b.title = name
      b.append(h('b', '', name), h('div', 'sub', plural(distinct(list), 'session') + ' \u00b7 last ' + shortDate(latest(name).slice(0, 10))),
        h('div', 'num', money(total(priced(list), METRICS.cost.pick)) + (free ? ' \u00b7 ' + free + ' unpriced' : '')),
        h('div', 'sub', time(total(list, METRICS.time.pick)) + ' agent time'))
      b.addEventListener('click', function () { choose(state.project === name ? '' : name) })
      cards.append(b)
    })
    var body = byId('recent'); body.textContent = ''
    newest(inPeriod(scope())).slice(0, 5).forEach(function (t) {
      var tr = h('tr'), name = h('td', 'name'), tests = h('td')
      name.append(h('div', 'task', t.name || 'Untitled session'), h('div', 'sub', t.project + ' \u00b7 ' + shortDate(t.started.slice(0, 10))))
      var ran = saved.sessions.filter(function (s) { return s.shortId === t.key.slice(0, 8) })[0]
      if (ran && window.bandana.agentStack) { var agents = window.bandana.agentStack(ran.agents, ran.id); if (agents) name.append(agents) }
      tests.append(pill(testsOf(t))); tr.append(name, tests, h('td', 'r num', t.unpriced ? 'unpriced' : money(t.cost))); body.append(tr)
    })
    if (!body.firstChild) { var tr = h('tr'), td = h('td', 'empty'); td.append(blank('No sessions in this period.')); td.colSpan = 3; tr.append(td); body.append(tr) }
    // Where the latest session stands: turns toward the next ten, and its last checkpoint.
    var line = byId('turnline')
    var latestRun = saved.sessions.filter(function (s) { return !state.project || s.project === state.project })[0]
    line.textContent = ''
    if (latestRun) {
      var turns = latestRun.turns || 0, goal = (Math.floor(turns / 10) + 1) * 10, filled = Math.min(6, Math.round(turns / goal * 6))
      var cp = saved.checkpoints.filter(function (c) { return c.sessionId === latestRun.id }).reduce(function (m, c) { return c.ts > m ? c.ts : m }, 0)
      var mins = Math.max(0, Math.floor((now - cp) / 60000))
      line.textContent = '[' + '#'.repeat(filled) + '-'.repeat(6 - filled) + '] turn ' + turns + '/' + goal + ' \u00b7 ' +
        (cp ? 'checkpoint ' + (mins < 1 ? 'now' : mins < 60 ? mins + 'm ago' : mins < 1440 ? Math.floor(mins / 60) + 'h ago' : Math.floor(mins / 1440) + 'd ago') : 'no checkpoint')
    }
    var plan = byId('plan'); plan.textContent = ''
    memory.tree.slice(0, 8).forEach(function (n) {
      var row = h('div', 'step'); row.style.paddingLeft = n.depth * 16 + 'px'
      row.append(h('code', '', GLYPH[n.status] || '[ ]'), h('span', '', n.title)); plan.append(row)
    })
    if (!memory.tree.length) plan.append(h('p', 'none', 'No open ReCAP plan.'))
  }

  function bars(id, list, key, pick, fmt) {
    var wrap = byId(id), sums = new Map(); wrap.textContent = ''
    list.forEach(function (t) { var k = key(t); sums.set(k, (sums.get(k) || 0) + pick(t)) })
    var entries = Array.from(sums).sort(function (a, b) { return b[1] - a[1] }).slice(0, 8), all = total(entries, function (e) { return e[1] })
    entries.forEach(function (e) {
      var row = h('div', 'prog'), head = h('div'), track = h('div', 'track'), fill = h('i')
      head.append(h('span', '', e[0]), h('span', 'num', fmt(e[1]) + (all ? ' \u00b7 ' + Math.round(e[1] / all * 100) + '%' : '')))
      fill.style.width = (all ? e[1] / all * 100 : 0) + '%'; track.append(fill); row.append(head, track); wrap.append(row)
    })
    if (!entries.length) wrap.append(h('p', 'none', 'Nothing in this period.'))
  }

  function performance() {
    var list = inPeriod(scope()), reuse = list.filter(function (t) { return t.reuse !== null }), tokens = total(list, METRICS.tokens.pick)
    var strip = byId('strip'); strip.textContent = ''
    ;[[String(distinct(list)), 'Sessions'],
      [reuse.length ? Math.round(total(reuse, function (t) { return t.reuse }) / reuse.length) + '%' : '–', 'Average reuse'],
      [tokens ? Math.round(total(list, function (t) { return t.tokensOut }) / tokens * 100) + '%' : '–', 'Output share of tokens'],
      [String(total(list, function (t) { return t.callersOpen })), 'Callers left open']].forEach(function (s) {
      var d = h('div'); d.append(h('b', 'num', s[0]), h('span', 'sub', s[1])); strip.append(d)
    })
    bars('by-model', priced(list), function (t) { return modelName(t.model) || 'unknown' }, METRICS.cost.pick, money)
    bars('by-level', list, function (t) { return t.level || 'unknown' }, METRICS.sessions.pick, String)
    bars('by-tests', list, function (t) { return /passed/.test(t.tests) ? 'passed' : /failed/.test(t.tests) ? 'failed' : /stale/.test(t.tests) ? 'stale' : testsOf(t) }, METRICS.sessions.pick, String)
  }

  var TABS = { overview: 'Overview', performance: 'Performance', analytics: 'Analytics & charts', projects: 'Projects', memory: 'Memory & ReCAP', sessions: 'Sessions', agents: 'Agents', kg: 'Knowledge Graph', invoices: 'Invoices' }
  var shown = []
  var redraw = []
  var views = {}, late = { overview: [overview], analytics: [] }, drawing = 0
  var queued = 0
  // Only the tab on screen is drawn, on the next frame, once its size is known.
  function render() { if (!queued) queued = requestAnimationFrame(draw) }
  function draw() {
    queued = 0
    picker(); header()
    if (state.tab === 'performance') performance()
    if (state.tab === 'analytics') redraw.forEach(function (f) { f() })
    if (state.tab === 'projects') { projectCards(); table(true) }
    var tab = state.tab, box = byId('tab-' + tab), turn = ++drawing
    if (views[tab]) views[tab]()
    box.classList.remove('mounting')
    slide()
    // A long tab paints its first screen before the cards under it are drawn.
    if (!late[tab]) return
    box.setAttribute('aria-busy', 'true')
    requestAnimationFrame(function () { requestAnimationFrame(function () {
      if (turn !== drawing) return
      late[tab].forEach(function (f) { f() }); box.removeAttribute('aria-busy'); slide()
    }) })
  }
  // A drawing from visuals.ts: [tag, attributes, ...children]; a string child is text.
  function tree(t, parent) {
    if (typeof t === 'string') { parent.append(t); return }
    var node = svg(t[0], t[1], parent)
    for (var i = 2; i < t.length; i++) tree(t[i], node)
    return node
  }
  // inside: one session is opened from the tab on screen, so there is a way back to it.
  function go(tab, inside) { try { history.replaceState(null, '', '#' + tab) } catch (e) {} show(tab, inside); window.scrollTo(0, 0) }
  // What follows "?" in the tab's address, e.g. #invoices?project=name.
  var query = ''

  // Big drawings a tab builds again each time it is shown. They are dropped when it is left; filters and figures stay.
  var HEAVY = {
    overview: ['kpis', 'deep-body', 'heat-ov', 'rail-ov', 'wf-mini', 'peak-stage-ov', 'peak-list-ov'], performance: ['heat-perf', 'rail-perf'],
    analytics: ['curve', 'peak-stage-an', 'peak-list-an', 'daily', 'wf-cost', 'wf-save', 'corr', 'corr-scatter', 'custom'], projects: ['inv-projcards', 'rows'],
    agents: ['ag-kpis', 'ag-roster', 'ag-lanes', 'ag-runs', 'ag-cache', 'ag-library', 'ag-rail']
  }

  function show(hash, inside) {
    var was = state.tab
    // The strip opens the pipeline by its own name; it lives in the Sessions tab.
    if (hash === 'pr-pipeline') hash = 'sessions?view=pipeline'
    var cut = hash.indexOf('?'), tab = cut < 0 ? hash : hash.slice(0, cut)
    query = cut < 0 ? '' : hash.slice(cut + 1)
    state.tab = TABS[tab] ? tab : 'overview'
    Object.keys(TABS).forEach(function (t) { byId('tab-' + t).hidden = t !== state.tab })
    document.querySelectorAll('[data-tab]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === state.tab) })
    // The Sessions tab has its own filters.
    if (was !== state.tab) {
      state.back = inside ? was : ''
      ;(HEAVY[was] || []).forEach(function (id) { byId(id).textContent = '' })
      byId('tab-' + was).classList.remove('mounting')
      byId('tab-' + state.tab).classList.add('mounting')
    }
    byId('actions').hidden = state.tab === 'sessions' || state.tab === 'agents' || state.tab === 'kg' || state.tab === 'invoices'
    // Drawn in the same frame the tab appears in. A pending redraw is this one.
    if (!queued) queued = requestAnimationFrame(draw)
    shown.forEach(function (f) { f(state.tab) })
  }

  function download(blob, name) {
    var link = h('a'), url = URL.createObjectURL(blob)
    link.download = name; link.href = url
    link.click()
    setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
  }
  // The card as a file of its own, so it needs its own copy of the page's logo.
  function cardText() {
    var copy = byId('card').cloneNode(true)
    copy.querySelector('defs').append(byId('band-logo').cloneNode(true))
    return new XMLSerializer().serializeToString(copy)
  }
  function saveCard(blob, type) { download(blob, 'bandana-card.' + type); toast('Share card downloaded') }
  function saveSvg() { saveCard(new Blob([cardText()], { type: 'image/svg+xml' }), 'svg') }
  // Drawn on a canvas first. A browser that will not do that gives the SVG instead.
  function savePng() {
    var picture = new Image()
    picture.onerror = saveSvg
    picture.onload = function () {
      var canvas = h('canvas')
      canvas.width = 1200; canvas.height = 630
      try {
        canvas.getContext('2d').drawImage(picture, 0, 0)
        canvas.toBlob(function (blob) { if (blob) saveCard(blob, 'png'); else saveSvg() })
      } catch (e) { saveSvg() }
    }
    picture.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(cardText())
  }

  // ---- what a press does ----

  byId('day-chip').addEventListener('click', function () { setDay('') })
  byId('q').addEventListener('input', function () { state.q = byId('q').value; table() })
  var periods = Array.from(document.querySelectorAll('[data-period]'))
  periods.forEach(function (button) {
    button.addEventListener('click', function () {
      periods.forEach(function (other) { other.classList.toggle('on', other === button) })
      state.period = Number(button.getAttribute('data-period'))
      state.day = ''
      render()
    })
  })
  // Charts measure their width: draw again when the window changes. The sidebar only scales them, so passing over it
  // never redraws a tab, moves its lists or takes the focus out of it.
  var resizing, width = -1
  // The first report is the size the page was just drawn at.
  function resized(w) { if (width < 0) width = w; else if (w !== width) { width = w; clearTimeout(resizing); resizing = setTimeout(render, 150) } }
  if (window.ResizeObserver) new ResizeObserver(function (entries) { resized(Math.round(entries[0].contentRect.width)) }).observe(byId('shell'))
  else window.addEventListener('resize', function () { resized(window.innerWidth) })
  byId('projects').addEventListener('change', function (e) { choose(e.target.value) })
  document.querySelectorAll('[data-tab]').forEach(function (b) {
    b.addEventListener('click', function () { go(b.getAttribute('data-tab')) })
  })
  // The sidebar opens by itself; the pin keeps it open, remembered like the theme.
  function applyPin(on) {
    var b = byId('pin'), label = on ? 'Unpin sidebar' : 'Pin sidebar'
    document.documentElement.setAttribute('data-rail', on ? 'pinned' : 'auto')
    b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', String(!!on)); b.title = label
  }
  var pinned = ''
  try { pinned = localStorage.getItem('bandana-board-pin') } catch (e) {}
  applyPin(pinned === 'on')
  byId('pin').addEventListener('click', function () {
    var on = document.documentElement.getAttribute('data-rail') !== 'pinned'
    applyPin(on)
    try { localStorage.setItem('bandana-board-pin', on ? 'on' : 'off') } catch (e) {}
  })
  // The links under the tab on screen open when it is reached, and stay until the menu closes, so nothing moves under the pointer.
  var side = byId('side')
  ;['pointerover', 'focusin', 'click'].forEach(function (type) {
    side.addEventListener(type, function (e) {
      var on = e.target.closest('.nav-item.on'), links = on && on.nextElementSibling
      if (links && links.classList.contains('subnav')) links.classList.add('open')
    })
  })
  function fold() { if (!side.matches(':hover') && !side.querySelector(':focus-visible')) side.querySelectorAll('.subnav').forEach(function (n) { n.classList.remove('open') }) }
  side.addEventListener('pointerleave', fold); side.addEventListener('focusout', function () { requestAnimationFrame(fold) })
  byId('crumb').addEventListener('click', function () { if (state.back) go(state.back); else choose('') })
  // A group draws its buttons again on a press: its pill follows on the next frame.
  document.addEventListener('click', function () { if (!queued) requestAnimationFrame(slide) })
  window.addEventListener('hashchange', function () { show(location.hash.slice(1)) })
  byId('share').addEventListener('click', function () { card(); byId('share-dialog').showModal() })
  // The latest session in view as Markdown, for a note or a pull request.
  byId('copy-sum').addEventListener('click', function () {
    var b = byId('copy-sum'), t = newest(inPeriod(scope()))[0]
    if (!t) return toast('No session in view', true)
    var text = ['## ' + (t.name || 'Untitled session'), '', '- Project: ' + t.project, '- Cost: ' + (t.unpriced ? 'unpriced' : money(t.cost)),
      '- Turns: ' + t.turns, '- Tokens: ' + tok(t.tokens), '- Agent time: ' + time(t.agentMinutes * 60000), '- Tests: ' + testsOf(t), ''].join('\\n')
    copyText(b, text, 'Copied summary')
  })
  // A download of this page without its token; a saved copy has no server to ask.
  byId('saved-html').hidden = !window.BANDANA_API_TOKEN
  // Offered only on the served page: the offline copy cannot take one.
  byId('new-cp').hidden = !window.BANDANA_API_TOKEN
  byId('new-cp').addEventListener('click', function () { go('sessions'); byId('s-create').click() })
  ;['copy-sum', 'saved-html', 'share'].forEach(function (id) { byId(id).addEventListener('click', shut) })
  byId('share-close').addEventListener('click', function () { byId('share-dialog').close() })
  byId('save-svg').addEventListener('click', saveSvg)
  byId('save-png').addEventListener('click', savePng)

  // The switch is the theme: on is dark. "system", kept from an earlier version, is followed until the switch is used.
  var THEME_KEY = 'bandana-board-theme', dark = byId('theme'), night = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)')
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme)
    dark.checked = theme === 'dark' || (theme === 'system' && Boolean(night && night.matches))
  }
  var remembered = ''
  try { remembered = localStorage.getItem(THEME_KEY) } catch (e) {}
  applyTheme(remembered === 'dark' || remembered === 'system' ? remembered : 'light')
  if (night) night.addEventListener('change', function () { applyTheme(document.documentElement.getAttribute('data-theme')) })
  dark.addEventListener('change', function () {
    var theme = dark.checked ? 'dark' : 'light'
    applyTheme(theme)
    try { localStorage.setItem(THEME_KEY, theme) } catch (e) {}
  })
  ;['q', 's-q', 'ag-q', 'kg-q'].forEach(function (id) { byId(id).parentNode.append(clearButton(byId(id))) })

  // The page scrolls, and so do the long lists in it: the pill answers for the one that is far down.
  var lift = byId('to-top'), far = []
  document.addEventListener('scroll', function (e) {
    var box = e.target === document ? window : e.target
    if (box === window) shut()
    far = far.filter(function (x) { return x !== box && (x === window || x.isConnected) })
    if ((box === window ? window.scrollY : box.scrollTop) > 400) far.push(box)
    lift.classList.toggle('on', far.length > 0)
  }, { passive: true, capture: true })
  lift.addEventListener('click', function () { far.forEach(function (box) { box.scrollTo({ top: 0, behavior: calm() }) }) })
  // "/" goes to the search of the tab on screen and Escape empties it. An open dialog closes on Escape by itself.
  document.addEventListener('keydown', function (e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.key !== '/' && e.key !== 'Escape')) return
    if (popped() || Array.from(document.querySelectorAll('dialog')).some(function (d) { return d.open })) return
    var search = Array.from(byId('tab-' + state.tab).querySelectorAll('.search')).filter(function (i) { return i.offsetParent })
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'checkbox'
    if (e.key === '/' && !typing && search[0]) { e.preventDefault(); search[0].focus(); search[0].select() }
    if (e.key === 'Escape') (typing ? search.filter(function (i) { return i === e.target }) : search).forEach(function (i) { if (i.value) clearSearch(i) })
  })

  window.bandana = { h: h, svg: svg, tree: tree, byId: byId, data: D, money: money, tok: tok, time: time, plural: plural, modelName: modelName, dayKey: dayKey, shortDate: shortDate, days: days, span: span, scope: scope, project: function () { return state.project }, views: views, late: late, render: render, go: go, query: function () { return query }, inPeriod: inPeriod, testsOf: testsOf, periodDays: function () { return state.day ? [state.day] : days(span()) }, day: function () { return state.day }, setDay: setDay, choose: choose, insight: insight, colorOf: colorOf, sessions: function () { return inPeriod(scope()) }, download: download, redraw: redraw, shown: shown,
    createPaginator: createPaginator, renderPaginationBar: renderPaginationBar, pagedList: pagedList, compare: compare, sortHead: sortHead, toast: toast, copy: copyText, busy: busy, clearButton: clearButton, plainTitle: plainTitle, diffStat: diffStat, slide: slide, blank: blank, skeleton: skeleton, copyBadge: copyBadge, about: about, words: words, popped: popped, period: function () { return state.period } }
  show(location.hash.slice(1))
})()`

// The share card is a picture for a post, so it has one fixed dark look. The page fills in the figures and the
// stream, and puts the logo inside when the card is saved.
const SANS = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
const MONO = "'JetBrains Mono', ui-monospace, Menlo, monospace"
const INKS = { bright: '#f3f2ee', dim: '#8d8b84', faint: '#5e5c55', green: '#5fe08a' }
type Line = { at: [number, number]; size: number; ink?: keyof typeof INKS; id?: string; text?: string; right?: boolean; mono?: boolean; more?: string }
const line = ({ at: [x, y], size, ink = 'dim', id, text = '', right, mono, more = '' }: Line) =>
  `<text x="${x}" y="${y}"${id ? ` id="${id}"` : ''} fill="${INKS[ink]}" font-size="${size}"${mono ? ` font-family="${MONO}"` : ''}${right ? ' text-anchor="end"' : ''}${more}>${text}</text>`
const figure = (label: string, y: number) =>
  line({ at: [760, y], size: 20, text: label }) + line({ at: [1128, y], size: 30, ink: 'bright', id: `c-${label.toLowerCase()}`, mono: true, right: true })
const fade = (color: string, i: number) =>
  `<linearGradient id="cf${i}" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".95"/><stop offset="1" stop-color="${color}" stop-opacity=".55"/></linearGradient>`
const CARD = [
  `<svg id="card" xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="${SANS}"><defs>`,
  ...PALETTE.map(fade),
  '<filter id="cglow" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="12"/></filter>',
  `<radialGradient id="chalo" cx=".62" cy=".8" r=".6"><stop stop-color="${INKS.green}" stop-opacity=".16"/><stop offset="1" stop-color="${INKS.green}" stop-opacity="0"/></radialGradient></defs>`,
  '<path d="M0 0h1200v630H0z" fill="#070707"/><path d="M0 0h1200v630H0z" fill="url(#chalo)"/>',
  '<g id="c-stream"></g><path d="M0 600h1200v30H0z" fill="#070707"/>',
  '<use href="#band-logo" x="72" y="62" width="48" height="55"/>',
  line({ at: [134, 98], size: 28, ink: 'bright', text: 'bandana', mono: true, more: ' font-weight="600"' }),
  line({ at: [1128, 98], size: 20, id: 'c-scope', right: true }),
  line({ at: [72, 196], size: 22, text: 'Agent time' }),
  line({ at: [66, 292], size: 104, ink: 'bright', id: 'c-time', mono: true, more: ' font-weight="600" letter-spacing="-5"' }),
  ...['Cost', 'Tokens', 'Sessions'].map((label, i) => figure(label, 172 + 56 * i)),
  line({ at: [72, 621], size: 15, ink: 'faint', text: 'measured in Claude Code', mono: true }),
  line({ at: [1128, 621], size: 15, ink: 'green', text: 'github.com/narc-kany/Bandana', mono: true, right: true }),
  '</svg>',
].join('\n')

// For a script block: with "<" escaped no name can close it, and the two line separators are escaped for old parsers.
const json = (value: unknown) => JSON.stringify(value).replace(/[<\u2028\u2029]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)

// Its two icons, drawn once at the top of the page. On is dark.
const THEME_ICONS = '<svg display="none" aria-hidden="true"><symbol id="light" viewBox="0 0 24 24"><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="17" x2="12" y2="20" transform="rotate(0,12,12)"/><line x1="12" y1="17" x2="12" y2="20" transform="rotate(45,12,12)"/><line x1="12" y1="17" x2="12" y2="20" transform="rotate(90,12,12)"/><line x1="12" y1="17" x2="12" y2="20" transform="rotate(135,12,12)"/><line x1="12" y1="17" x2="12" y2="20" transform="rotate(180,12,12)"/><line x1="12" y1="17" x2="12" y2="20" transform="rotate(225,12,12)"/><line x1="12" y1="17" x2="12" y2="20" transform="rotate(270,12,12)"/><line x1="12" y1="17" x2="12" y2="20" transform="rotate(315,12,12)"/></g><circle fill="currentColor" cx="12" cy="12" r="5"/></symbol><symbol id="dark" viewBox="0 0 24 24"><path fill="currentColor" d="M15.1,14.9c-3-0.5-5.5-3-6-6C8.8,7.1,9.1,5.4,9.9,4c0.4-0.8-0.4-1.7-1.2-1.4C4.6,4,1.8,7.9,2,12.5c0.2,5.1,4.4,9.3,9.5,9.5c4.5,0.2,8.5-2.6,9.9-6.6c0.3-0.8-0.6-1.7-1.4-1.2C18.6,14.9,16.9,15.2,15.1,14.9z"/></symbol></svg>'
const THEME_SWITCH = '<label class="switch" title="Toggle dark mode"><input class="switch__input" type="checkbox" role="switch" name="dark" id="theme"><svg class="switch__icon" width="24px" height="24px" aria-hidden="true"><use href="#light"/></svg><svg class="switch__icon" width="24px" height="24px" aria-hidden="true"><use href="#dark"/></svg><span class="switch__inner"></span><span class="switch__inner-icons"><svg class="switch__icon" width="24px" height="24px" aria-hidden="true"><use href="#light"/></svg><svg class="switch__icon" width="24px" height="24px" aria-hidden="true"><use href="#dark"/></svg></span><span class="switch__sr">Dark Mode</span></label>'
// Runs before the first paint, so a dark page never opens light. The server allows it by its hash, like the page's script.
const THEME_FIRST = `<script type="text/javascript">try{var t=localStorage.getItem('bandana-board-theme');if(t==='dark'||t==='system')document.documentElement.setAttribute('data-theme',t)}catch(e){}</script>`

// The tab icon: the same 96px mark, as the PNG it is (smaller than the bytes percent-encoded inside an SVG).
const FAVICON = /data:image\/png;base64,[A-Za-z0-9+/=]+/.exec(LOGO_PATHS)?.[0] ?? ''

type Note = { type: string; status: string; scope: string; marker: string; date: string; title: string; pinned: boolean }
type Step = { depth: number; status: string; title: string }
type State = Record<string, unknown> | null

const redactAll = (value: unknown): unknown => (value === null ? null : JSON.parse(JSON.stringify(value), (_, v) => (typeof v === 'string' ? redact(v) : v)))

const parseState = (state: string): State => {
  try {
    const s: unknown = JSON.parse(state)
    return s && typeof s === 'object' ? (s as Record<string, unknown>) : null
  } catch {
    return null
  }
}

// Every string from state.json passes through here: redacted again, and capped.
const word = (v: unknown) => (typeof v === 'string' ? redact(v).slice(0, 200) : '')
const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 40).filter(x => x && typeof x === 'object') : []) as Record<string, unknown>[]

export function memoryData(state: string): { tree: Step[]; nodes: Note[] } {
  const s = parseState(state)
  return {
    tree: list(s?.tree).map(n => ({ depth: Math.max(0, Math.min(8, Number(n.depth) || 0)), status: word(n.status), title: word(n.title) })),
    nodes: list(s?.nodes).map(n => ({ type: word(n.type), status: word(n.status), scope: word(n.scope), marker: word(n.marker), date: word(n.date), title: word(n.title), pinned: n.pinned === true })),
  }
}

const GLYPHS: Record<string, string> = { active: '[>]', open: '[ ]', done: '[x]', blocked: '[!]', failed: '[!]', superseded: '[-]' }

// Read-only memory and persona tab from the hooks' state.json. Static HTML, every string redacted
// and escaped; nothing to say, or a file that does not parse, shows no panel.
export function memoryPanel(state: string): string {
  const s = parseState(state)
  if (!s) return ''
  const text = (v: unknown) => esc(word(v))
  const pills = (...values: string[]) => values.filter(Boolean).map(v => `<span class="pill">${v}</span>`).join(' ')
  const row = (label: string, value: string) => (value === '' ? '' : `<div class="fact"><span>${label}</span><span>${value}</span></div>`)
  const counts = Object.entries((s.counts ?? {}) as Record<string, unknown>).map(([type, n]) => `<span class="pill">${text(type)} ${Number(n) || 0}</span>`).join(' ')
  const depth = typeof s.depth === 'number' ? s.depth : null
  const remaining = Array.isArray(s.remaining) ? s.remaining.map(text).filter(Boolean) : []
  const { tree, nodes } = memoryData(state)
  const steps = tree.map(n => `${'  '.repeat(n.depth)}${GLYPHS[n.status] ?? '[ ]'} ${esc(n.title)}`).join('\n')
  const notes = nodes
    .map(n => `<tr><td><span class="pill">${esc(n.type)}</span>${n.marker === '' ? '' : ` <span class="pill warn">${esc(n.marker)}</span>`}</td><td class="name">${esc(n.title)}${n.pinned ? ' <span class="pill ok">pinned</span>' : ''}</td><td>${esc(n.scope)}</td><td>${esc(n.status)}</td></tr>`)
    .join('')
  return `<div class="stack" id="memory"><div class="grid2"><section class="card pad">${titled('State', 'about-state', `Read-only, that project only, as of the last prompt${text(s.session) === '' ? '' : ` in session ${text(s.session).slice(0, 8)}`}`)}${
    row('Persona', text(s.persona) === '' ? 'none' : `${text(s.persona)} · ${text(s.personaSource)}`) +
    row('Memory', pills(text(s.memory), text(s.reason))) +
    row('Backend', pills(text(s.backend))) +
    row('Nodes', counts) +
    row('Recorded fixes', String(Number(s.fixes) || 0)) +
    (depth === null ? '' : row('Goal', text(s.goal)) + row('Depth', String(depth)) + row('Now', text(s.current)) + row('Remaining', remaining.join('<br>')))
  }</section><section class="card pad"><h3>ReCAP plan</h3>${steps === '' ? '<p class="none">No open plan.</p>' : `<pre class="tree">${steps}</pre>`}</section></div>${
    notes === '' ? '' : `<section class="card"><div class="pad">${titled('Newest notes', 'about-notes', 'Redacted labels, up to 40')}</div><div class="table-wrap tall" id="notes-box"><table><thead><tr><th>Type</th><th>Note</th><th>Scope</th><th>Status</th></tr></thead><tbody id="notes">${notes}</tbody></table></div><div id="notes-pager"></div></section>`
  }</div>`
}

const icon = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`
const NAV: [string, string, string][] = [
  ['overview', 'Overview', '<path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/>'],
  ['performance', 'Performance', '<circle cx="12" cy="13" r="8"/><path d="m12 13 4-4M12 5V3"/>'],
  ['analytics', 'Analytics &amp; charts', '<path d="M3 3v18h18M7 15l4-4 3 3 5-6"/>'],
  ['projects', 'Projects', '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>'],
  ['memory', 'Memory &amp; ReCAP', '<circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="12" cy="18" r="3"/><path d="M9 6h6M7.5 8.6l3 6.8M16.5 8.6l-3 6.8"/>'],
  ['sessions', 'Sessions', '<path d="M12 7v5l3 2M3.5 9a9 9 0 1 1 0 6M3 4v5h5"/>'],
  ['agents', 'Agents', '<rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M2 12v3M22 12v3"/>'],
  ['kg', 'Knowledge Graph', '<circle cx="5" cy="12" r="2.5"/><circle cx="18" cy="5" r="2.5"/><circle cx="18" cy="19" r="2.5"/><circle cx="12.5" cy="12" r="1.5"/><path d="M7.5 12H11M13.6 10.9l2.8-3.8M13.6 13.1l2.8 3.8"/>'],
  ['invoices', 'Invoices', '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>'],
]
const SESSIONS_TAB = `<div class="tab stack" id="tab-sessions" hidden>
<div class="s-tools"><span class="find"><input type="text" class="search" id="s-q" placeholder="Search sessions" aria-label="Search sessions"></span><select id="s-project" aria-label="Project"></select>
<select id="s-days" aria-label="Date range"><option value="0">Any time</option><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select>
${[['checkpoints', 'Has checkpoints'], ['screenshot', 'Has screenshot'], ['active', 'Active']].map(([id, label]) => `<label class="check tick"><input type="checkbox" id="s-has-${id}"><i></i>${label}<em id="s-n-${id}"></em></label>`).join('')}
<button type="button" class="btn primary" id="s-create">+ Create Checkpoint</button></div>
<p class="s-status" id="s-offline" hidden></p><p class="s-status" id="s-status" role="status" hidden></p>
<div class="s-split"><div id="s-list"></div><div class="stack s-main-col"><div class="seg g-switch" id="s-view" role="tablist" aria-label="Session view"><button type="button" id="s-view-session" class="on" role="tab" aria-selected="true">Session</button><button type="button" id="s-view-git" role="tab" aria-selected="false">Git &amp; Issues</button></div>
<div class="stack" id="s-detail"></div>
${GIT_TAB}</div></div></div>
<dialog id="s-dialog" aria-labelledby="s-dialog-title"><div class="dlg-head"><b id="s-dialog-title"></b><button type="button" class="btn" id="s-dialog-close">Close</button></div><div class="dlg-body" id="s-dialog-body"></div></dialog>`
const field = (id: string, label: string, control: string) => `<label for="cb-${id}">${label}${control}</label>`
const select = (id: string, label: string) => field(id, label, `<select id="cb-${id}"></select>`)
// A heading with its explanation behind an (i); the page may rewrite the text by its id.
const titled = (title: string, id: string, text = '') => `<div class="ttl"><h3>${title}</h3><button type="button" class="i" popovertarget="note" data-about="${id}" aria-label="About ${title}" aria-describedby="${id}">i</button><div class="sub vh" id="${id}">${text}</div></div>`
const insightBar = (id: string) => `<div class="insight" id="ins-${id}"></div>`
const heatCard = (where: string) => `<div class="heat-row"><section class="card pad"><div class="card-head">${titled('Activity', 'about-heat-' + where, 'Last 12 weeks. Click a day to filter every chart to it. A bright day holds more of the chosen figure.')}<div class="actions"><button type="button" class="chip" id="clear-${where}" hidden>Clear day filter ×</button><div class="seg" id="metric-${where}" role="group" aria-label="Heatmap metric"></div></div></div>${insightBar('heat-' + where)}<div class="heat-box" id="heat-${where}"></div></section><section class="card pad"><div class="card-head">${titled('Rhythm', 'about-rail-' + where, 'Active days, streak and busiest day cover the last 12 weeks. The other figures follow the project and period above. Click a day in Activity for its sessions.')}</div><div class="rail"><div id="rail-${where}"></div><div id="day-${where}"></div></div></section></div>`
const peakCard = (where: string) => `<section class="card pad peaks" id="peak-${where}"><div class="card-head">${titled('Peaks', 'peak-sub-' + where)}<div class="actions"><select id="peak-by-${where}" aria-label="Group peaks by"></select><select id="peak-metric-${where}" aria-label="Peak metric"></select><div class="seg" id="peak-view-${where}" role="group" aria-label="Peak view"></div><button type="button" class="btn small" id="peak-tour-${where}" aria-pressed="false">Tour</button></div></div>${insightBar('peak-' + where)}<div class="peak-row"><div class="stage" id="peak-stage-${where}"></div><div class="peak-list" id="peak-list-${where}"></div></div></section>`
const bars = (id: string, title: string, sub: string) => `<section class="card pad">${titled(title, 'about-' + id, sub)}<div id="${id}"></div></section>`

// history = sessions.json (summaries and checkpoint metadata): what the Sessions tab shows without a server.
// Redacted again when it comes from the file, which may predate a key format.
const parseHistory = (history: unknown) => {
  const h = (typeof history === 'string' ? redactAll(parseState(history)) : history) as { sessions?: unknown; checkpoints?: unknown } | null
  return h && Array.isArray(h.sessions) && Array.isArray(h.checkpoints) ? h : null
}

// kg.json (hooks/bandana-kg.js): the latest session's graph, for a page without a server.
const parseGraph = (graph: unknown) => {
  const g = (typeof graph === 'string' ? redactAll(parseState(graph)) : null) as { nodes?: unknown; edges?: unknown } | null
  return g && Array.isArray(g.nodes) && Array.isArray(g.edges) ? g : null
}

// Bytes the output filter saw and passed on, by kind of output, over every session on file.
const KINDS: [string, string][] = [['test', 'Test runs'], ['diff', 'Diffs'], ['git', 'Git status'], ['json', 'JSON'], ['log', 'Logs and other']]
const shrinkKinds = (history: ReturnType<typeof parseHistory>) => {
  const sessions = (history?.sessions ?? []) as { shrunk?: { kinds?: Record<string, { calls?: unknown; before?: unknown; after?: unknown }> } | null }[]
  const rows = KINDS.map(([kind, label]) => {
    const all = sessions.map(s => s?.shrunk?.kinds?.[kind]).filter(k => !!k)
    const sum = (key: 'calls' | 'before' | 'after') => all.reduce((n, k) => n + (Number(k![key]) || 0), 0)
    return { label, calls: sum('calls'), before: sum('before'), after: sum('after') }
  }).filter(r => r.calls > 0)
  if (!rows.length) return ''
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`
  return `<section class="card pad" id="shrink-kinds">${titled('Output filter by kind', 'about-kinds', 'Measured bytes of shell output, all sessions on file. Full logs are kept for 24 h.')}<table><thead><tr><th>Kind</th><th>Calls</th><th>Before</th><th>After</th><th>Cut</th></tr></thead><tbody>${
    rows.map(r => `<tr><td>${r.label}</td><td>${r.calls}</td><td>${kb(r.before)}</td><td>${kb(r.after)}</td><td>${r.before > 0 ? Math.round((1 - r.after / r.before) * 100) : 0}%</td></tr>`).join('')
  }</tbody></table></section>`
}

export function boardHtml(ledger: Task[], now: number, state = '', history: unknown = null, live = false, graph: unknown = null): string {
  const tasks = ledger.map(t => (meaningfulTitle(t.name) ? t : { ...t, name: cleanTitle([t.name], t.project, t.key) }))
  const imported = tasks.filter(t => !t.unpriced && t.level === 'import').length
  const unpriced = tasks.filter(t => t.unpriced).length
  const seg = (attr: string, choices: [string, string][], chosen: string) => choices.map(([value, label]) =>
    `<button data-${attr}="${value}" type="button"${value === chosen ? ' class="on"' : ''}>${label}</button>`).join('')
  const panel = memoryPanel(state)
  const summary = parseState(state)
  const digest = { persona: word(summary?.persona), backend: word(summary?.backend), memory: word(summary?.memory), reason: word(summary?.reason) }
  const subnav = (tab: string, items: [string, string][]) => `<div class="subnav"><div>${items.map(([id, label]) => `<button type="button" data-jump="${id}" data-tab-of="${tab}">${label}</button>`).join('')}</div></div>`
  const counts: Record<string, number> = { projects: new Set(tasks.map(t => t.project)).size, sessions: (parseHistory(history)?.sessions as unknown[] | undefined)?.length ?? 0 }
  const sections: Record<string, string> = { overview: 'Core', memory: 'Insights', invoices: 'Billing' }
  const nav = NAV.map(([id, label, path]) => (id in sections ? `<div class="sect"><b>${sections[id]}</b></div>` : '') + `<button type="button" class="nav-item" data-tab="${id}">${icon(path)}<span>${label}</span>${id === 'agents' ? '<em id="agents-badge"></em>' : id in counts ? `<em>${counts[id] || ''}</em>` : ''}</button>` +
    (id === 'analytics' ? subnav(id, [['wf-card', 'Waterfalls'], ['corr-card', 'Correlation'], ['custom-head', 'Your charts']]) : id === 'sessions' ? subnav(id, [['s-list', 'Session list'], ['s-detail', 'Session detail']]) : '')).join('')
  return `<!doctype html><html lang="en" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>bandana board</title>${THEME_FIRST}<link rel="icon" type="image/png" href="${FAVICON}"><style>${CSS}${AGENTS_CSS}${INVOICES_CSS}${KG_CSS}${GIT_CSS}${PIPELINE_CSS}</style></head>
<body>${THEME_ICONS}<svg class="sprite" aria-hidden="true" focusable="false"><symbol id="band-logo" viewBox="${LOGO_VIEWBOX}">${LOGO_PATHS}</symbol><defs><pattern id="hatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)"><rect width="6" height="6" fill="#fcd34d"/><rect width="3" height="6" fill="#b45309"/></pattern></defs></svg>
<div class="site-wrap" id="shell">
<aside class="sidebar" id="side"><div class="brand"><span class="logo"><svg viewBox="${LOGO_VIEWBOX}" aria-label="Bandana"><use href="#band-logo"/></svg></span><span class="words"><b>BANDANA</b><small id="tier">CODE SHIELD</small></span><button type="button" class="bell" id="bell" aria-label="Alerts">${icon('<path d="M6 9a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 21h4"/>')}<i></i></button></div>
<nav>${nav}</nav>
<div class="side-foot">${THEME_SWITCH}<button type="button" class="pin" id="pin" aria-pressed="false" aria-label="Pin sidebar" title="Pin sidebar">${icon('<path d="M9 3h6l-1 7 4 4H6l4-4zM12 14v7"/>')}</button></div></aside>
<main id="main" class="right">
<header class="top"><div class="head-row"><div class="lead"><button type="button" class="crumb" id="crumb" hidden></button><h1 id="title">Overview</h1><i class="vr"></i><p id="subtitle"></p><button type="button" class="chip" id="day-chip" title="Clear the day filter" hidden></button><button type="button" class="status" id="status" popovertarget="status-card"></button></div>
<div class="actions" id="actions"><select id="projects" aria-label="Project"></select><div class="seg" role="group" aria-label="Period">${seg('period', [['7', '7d'], ['30', '30d'], ['90', '90d'], ['0', 'All']], '30')}</div><button type="button" class="btn" id="export" popovertarget="export-menu">Export<i class="caret"></i></button><button type="button" class="btn primary" id="new-cp" hidden>+ Checkpoint</button></div></div>
<div id="nav-tabs"></div></header>
<div id="status-card" popover aria-label="System status"><div id="digest"></div><button type="button" class="btn small" id="digest-open"></button></div>
<div id="export-menu" popover aria-label="Export"><button type="button" id="copy-sum">Copy summary</button><a id="saved-html" href="/board.html" download="bandana-board.html" hidden>Saved HTML</a><button type="button" id="share">Share card</button></div>
<div id="note" popover role="note"></div>

<div class="tab stack" id="tab-overview"><section class="kpis" id="kpis"></section><section class="card signals">${insightBar('kpis')}</section>
<details class="card deep" id="deep" open><summary title="Model mix, largest sessions and projects, live health"><b>Deep breakdown</b><span class="vh">Model mix, largest sessions and projects, live health</span></summary><div class="deep-grid" id="deep-body"></div></details>${heatCard('ov')}
<div class="grid2"><section class="card pad"><div class="card-head">${titled('Where the spend went', 'wf-mini-sub')}</div>${insightBar('wf-mini')}<div id="wf-mini"></div><div class="notes" id="wf-mini-note"></div></section>
${peakCard('ov')}</div>
<div class="grid2"><section class="card"><div class="pad"><h3>Recent sessions</h3></div><div class="table-wrap"><table><tbody id="recent"></tbody></table></div></section>
<div class="stack"><section class="cards" id="projcards"></section><section class="card pad grow">${titled('ReCAP plan', 'about-plan', 'Active plan from the latest session')}<div class="sub num" id="turnline"></div><div id="plan"></div></section></div></div></div>

<div class="tab stack" id="tab-performance" hidden><section class="card strip" id="strip"></section>
<div class="grid3">${bars('by-model', 'Cost by model', 'Priced sessions only')}${bars('by-level', 'Sessions by level', 'Level at the last turn')}${bars('by-tests', 'Sessions by test result', 'Last recorded state')}</div>
${heatCard('perf')}${shrinkKinds(parseHistory(history))}</div>

<div class="tab stack" id="tab-analytics" hidden><div class="grid-lead"><section class="card pad"><div class="card-head">${titled('Tokens, cost and output', 'curve-sub')}
<div class="actions"><div class="seg" id="curve-mode" role="group" aria-label="Scale"></div><button type="button" class="btn small" id="curve-replay"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 3-6.2M4 4v5h5"/></svg>Replay</button></div></div>
${insightBar('curve')}<div class="curve-tools"><div class="seg" id="curve-win" role="group" aria-label="Window"></div><span class="pill warn" id="curve-badge" hidden></span></div>
<div class="chart-wrap"><svg id="curve" role="img" tabindex="0" aria-label="Values over time. Left and right move, Enter opens."></svg><div class="tip" id="tip" hidden></div></div><div class="legend" id="curve-legend"></div></section>
${peakCard('an')}</div>
<div class="grid2" id="daily"></div>
<div class="grid2" id="falls"><section class="card pad" id="wf-card"><div class="card-head">${titled('Cost waterfall', 'about-cost', 'Each step adds to the total, in the chosen project and period')}<div class="seg" id="wf-by" role="group" aria-label="Break down by"></div></div>${insightBar('cost')}<div id="wf-cost"></div><div class="notes" id="wf-cost-note"></div></section>
<section class="card pad"><div class="card-head">${titled('Shrink savings waterfall', 'about-save', 'Tokens, not dollars')}</div>${insightBar('save')}<div id="wf-save"></div><div class="sub" id="wf-save-note"></div></section></div>
<section class="card pad" id="corr-card"><div class="card-head">${titled('Correlation matrix', 'about-corr')}<div class="actions"><select id="corr-group" aria-label="Rows" hidden><option value="project">Project</option><option value="model">Model</option><option value="day">Day</option></select><div class="seg" id="corr-mode" role="group" aria-label="Matrix"></div></div></div>
<div class="corr-row"><div><div class="notes" id="corr-note"></div><div class="matrix-box" id="corr"></div></div><div>${insightBar('corr')}<div id="corr-scatter"></div></div></div></section>
<section class="card pad" id="custom-head"><div class="card-head">${titled('Your charts', 'about-custom', 'Saved in this browser only.')}<span class="sub grow" id="cb-note" role="status"></span>
<div class="actions"><button type="button" class="btn primary" id="cb-add">Add chart</button><button type="button" class="btn" id="cb-export">Export JSON</button><label class="btn">Import JSON<input type="file" id="cb-import" accept="application/json" hidden></label></div></div></section>
<section class="card pad builder" id="builder" hidden><div class="fields">${
    field('title', 'Title', '<input type="text" id="cb-title" maxlength="80">') +
    select('source', 'Data') + select('type', 'Chart type') + select('agg', 'Aggregation') + select('x', 'X axis') + select('y', 'Y axis') + select('group', 'Bubble columns') +
    select('project', 'Project') + select('sort', 'Sort') + field('limit', 'Top N', '<input type="number" id="cb-limit" min="2" max="50">') + select('color', 'Colour')
  }</div><div class="actions"><button type="button" class="btn primary" id="cb-save">Save chart</button><button type="button" class="btn" id="cb-cancel">Cancel</button><span class="down" id="cb-error"></span></div></section>
<div class="grid2" id="custom"></div></div>

<div class="tab" id="tab-projects" hidden><div class="inv-cards" id="inv-projcards"></div><section class="card"><div class="pad card-head"><h3>Sessions<span class="n" id="count"></span></h3><span class="find"><input type="text" class="search" id="q" placeholder="Search sessions" aria-label="Search sessions"></span></div>
<div class="table-wrap tall" id="rows-box"><table><thead><tr id="rows-head"><th>Session</th><th class="r">Agent time</th><th class="r">Cost</th><th class="r">Tokens</th><th class="r">Turns</th><th>Tests</th></tr></thead><tbody id="rows"></tbody></table></div><div id="rows-pager"></div></section></div>

<div class="tab stack" id="tab-memory" hidden><div id="kanban"></div>${panel || '<section class="card pad"><h3>Nothing recorded yet</h3><p class="none">Memory notes, a ReCAP plan or a persona show here after a prompt that records one.</p></section>'}</div>

${SESSIONS_TAB}

${AGENTS_TAB}

${KG_TAB}

${INVOICES_TAB}

<footer>Measured by bandana's band in Claude Code. Cost is the API-priced cost Claude Code reports (/cost), not a bill. Sessions: ${tasks.length - imported - unpriced} recorded, ${imported} imported (may be estimated), ${unpriced} with no known price. Board built ${esc(day(now))}.</footer>
</main>
</div>
<div id="float" hidden></div>
<div id="toasts" role="status" aria-live="polite"></div><button type="button" id="to-top" aria-label="Back to top" title="Back to top">${icon('<path d="M12 19V5M6 11l6-6 6 6"/>')}Top</button>
<dialog id="drawer" aria-labelledby="drawer-title"><div class="dlg-head"><b id="drawer-title"></b><button type="button" class="btn" id="drawer-close">Close</button></div><div class="dlg-body" id="drawer-body"></div></dialog>
<dialog id="share-dialog"><div class="dlg-head"><b>Share card</b><div class="dlg-actions"><button type="button" class="btn" id="save-png">Save PNG</button><button type="button" class="btn" id="save-svg">Save SVG</button><button type="button" class="btn" id="share-close">Close</button></div></div><div class="dlg-body">${CARD}</div></dialog>
<script type="application/json" id="board-data">${json({ now, tasks, memory: memoryData(state), history: parseHistory(history), digest, kg: live ? null : parseGraph(graph) })}</script>
<script>${INSIGHT}
;${APP}
;${VISUALS}
;${AGENTS}
;${CHARTS}
;${PIPELINE}
;${SESSIONS}
;${PANELS}
;${KG}
;${CURVES}${live ? '\n;' + INVOICES + '\n;' + GIT : ''}</script></body></html>`
}
