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

const DARK = 'color-scheme:dark;--bg:#0f172a;--card:#172033;--line:#27344b;--line2:#3a4a66;--text:#eef1f6;--muted:#b6c2d6;--faint:#93a3bc;--track:#202b42;--head:#f1f5f9;--h0:#1e293b;--h1:#a7f3d0;--h2:#34d399;--h3:#059669;--h4:#22f58a;--h5:#f2c94c;--total:#64748b;--ok:#5fd47a;--okbg:#14301c;--bad:#ff7a70;--badbg:#3a1a1a;--info:#7cc4fb;--infobg:#12304a;--warn:#f1c96b;--warnbg:#35290f;--s1:#338ced;--s2:#e76624;--s3:#00a888;--s4:#d28e05;--s5:#e24d8b;--s6:#0aac23;--s7:#9887ef;--s8:#eb6263;--shadow-sm:0 1px 2px rgba(0,0,0,.3);--shadow-card:0 1px 2px rgba(0,0,0,.28),0 4px 14px rgba(0,0,0,.2);--shadow-elevated:0 4px 12px rgba(0,0,0,.4),0 16px 38px rgba(0,0,0,.45);--bg-subtle:#1d2840;--bg-hover:#1b2539;--focus:#4ade80;--coral:#ff9a86;--coralbg:#43231d;--caret:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2712%27 height=%2712%27 fill=%27none%27 stroke=%27%2393a3bc%27 stroke-width=%271.8%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27%3E%3Cpath d=%27m3 4.5 3 3 3-3%27/%3E%3C/svg%3E")'
const MONO_CSS = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace'

// Light is the default; dark (chosen, or the system's when "system" is chosen) keeps the same layout.
// The sidebar is open while hovered, focused or pinned; one variable moves the page with it.
const open = (inner: string) => ['.side:hover', '.side :focus-visible', '.side.pinned'].map(s => '.site-wrap:has(' + s + ') ' + inner).join(',')

const CSS = `:root{color-scheme:light;--gap:14px;--card-pad:16px;--bg:#ebecee;--card:#fff;--line:#e2e5ea;--line2:#c4ccd6;--text:#1e2430;--muted:#4d5a6e;--faint:#5f6e83;--track:#eef1f5;--head:#1c2636;--navy:#0b121b;--navy2:#172232;--green:#15803d;--accent:#22c55e;--ok:#167a32;--okbg:#e6f6ea;--bad:#a71d2a;--badbg:#fdebec;--info:#0b63a5;--infobg:#e5f2fd;--warn:#8a5200;--warnbg:#fff4e0;--s1:#257de0;--s2:#f47230;--s3:#00b894;--s4:#f2a600;--s5:#ee7fac;--s6:#008a17;--s7:#6a4ce2;--s8:#ec4647;--h0:#dde3ea;--h1:#bbf7d0;--h2:#6ee7b7;--h3:#10b981;--h4:#047857;--h5:#b7791f;--total:#334155;--bg-canvas:var(--bg);--bg-card:var(--card);--bg-subtle:#f2f4f8;--bg-hover:#f7f9fb;--shadow-sm:0 1px 2px rgba(15,23,42,.06);--shadow-card:0 1px 2px rgba(15,23,42,.05),0 4px 14px rgba(15,23,42,.05);--shadow-elevated:0 4px 10px rgba(15,23,42,.09),0 14px 34px rgba(15,23,42,.15);--ctl:34px;--ctl-s:28px;--radius:8px;--ease:160ms cubic-bezier(.2,0,0,1);--focus:#15803d;--coral:#b4391f;--coralbg:#ffe9e3;--caret:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2712%27 height=%2712%27 fill=%27none%27 stroke=%27%235f6e83%27 stroke-width=%271.8%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27%3E%3Cpath d=%27m3 4.5 3 3 3-3%27/%3E%3C/svg%3E")}
:root[data-density=compact]{--gap:10px;--card-pad:12px;--ctl:28px;--ctl-s:26px}
:root[data-theme=dark]{${DARK}}
@media (prefers-color-scheme:dark){:root[data-theme=system]{${DARK}}}
*{box-sizing:border-box}html,body{margin:0}body{background:var(--navy);color:var(--text);font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
[hidden]{display:none!important}.num,table,.pager{font-variant-numeric:tabular-nums}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}.side{--focus:#4ade80}
.btn,.chip,.pill,.ticket,.card,.s-item,.seg button,.ag-subtabs button,.nav-item,.theme,#nav-tabs button,select,input,textarea,summary,.pages button,.sort,.sw,td{transition:background-color var(--ease),border-color var(--ease),color var(--ease),box-shadow var(--ease),transform var(--ease),opacity var(--ease)}
.sprite{position:absolute;width:0;height:0;overflow:hidden}
.site-wrap{--sb-w:68px;display:grid;grid-template-columns:var(--sb-w) minmax(0,1fr);min-height:100vh;transition:grid-template-columns .25s}
.site-wrap:has(.side:hover),.site-wrap:has(.side :focus-visible),.site-wrap:has(.side.pinned){--sb-w:244px}
.side{position:sticky;top:0;align-self:start;height:100vh;min-width:0;background:var(--navy);color:#e6edf7;overflow:hidden auto;z-index:20;display:flex;flex-direction:column}
.side button{font:inherit;color:inherit;background:transparent;border:0;cursor:pointer;text-align:left;white-space:nowrap}
.brand{display:flex;flex-direction:column;align-items:center;gap:8px;padding:14px 10px}
.logo{width:44px;height:44px;flex:none;filter:drop-shadow(0 2px 10px rgba(34,197,94,.22))}.logo svg{width:100%;height:100%;display:block}
.words{display:none;flex-direction:column;min-width:0;white-space:nowrap}.words b{font-size:18px;font-weight:800;letter-spacing:.08em;line-height:1.2}.words small{font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#7fd1a0}
.side .bell{position:relative;padding:6px;border-radius:8px;line-height:0}.bell svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2}
.bell i{position:absolute;top:4px;right:4px;width:8px;height:8px;border-radius:50%;background:#64748b}.bell.lit i{background:var(--accent);box-shadow:0 0 8px var(--accent)}
.side nav{display:block}
.side .nav-item{display:flex;align-items:center;gap:14px;width:100%;font-size:13px;padding:11px 24px 11px 19px;border-left:5px solid transparent;border-radius:0 4px 4px 0}
.side .nav-item:hover{background:var(--navy2)}.side .nav-item.on{background:linear-gradient(to right,#101b2d,transparent);border-left-color:var(--accent);color:#fff}
.nav-item svg,.theme svg{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:2}
.side .nav-item span,.side .theme span{opacity:0;transition:opacity .2s}
.subnav{display:none;flex-direction:column;padding-left:56px}.side .subnav button{font-size:12px;color:#9fb0c6;padding:4px 0}.side .subnav button:hover{color:#fff}
.side .note{display:none;margin:12px 12px 0;padding:12px;border-radius:10px;background:#171c26;font-size:12px;white-space:normal}.note>b{display:block;margin-bottom:6px;color:#7fd1a0}
.note-row{display:flex;justify-content:space-between;gap:8px;padding:2px 0}.note-row span{color:#9fb0c6}.note-row b{font-weight:600;text-align:right;overflow-wrap:anywhere;min-width:0}
.side-foot{margin-top:auto;display:flex;flex-direction:column;padding:8px 0}
.side .theme{display:flex;align-items:center;gap:14px;width:100%;color:#cbd5e1;font-size:13px;padding:10px 24px}.side .theme:hover{background:var(--navy2)}.theme>svg{display:none}.theme.pin>svg{display:block}.side .theme[aria-pressed=true]{color:#7fe3a4}.theme[data-choice=system] .i-system,.theme[data-choice=light] .i-light,.theme[data-choice=dark] .i-dark{display:block}
${open('.brand')}{flex-direction:row}
${open('.words')}{display:flex;flex:1}
${open('.nav-item span')},${open('.theme span')}{opacity:1}
${open('.subnav')}{display:flex}
${open('.note')}{display:block}
main{min-width:0;min-height:100vh;display:flex;flex-direction:column;background:var(--bg);border-radius:1.75rem 0 0 0}
.top{position:sticky;top:0;z-index:10;background:var(--card);border-bottom:1px solid var(--line);border-radius:1.75rem 0 0 0;padding:8px 20px 0}
.head-row{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.crumbs{font-size:11px;color:var(--faint)}h1{margin:0;font-size:22px;font-weight:700;color:var(--head);letter-spacing:-.01em}.top p{margin:0;color:var(--faint);font-size:12px}
.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.head-row>*{min-width:0;max-width:100%}#projects{min-width:0}
.under{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.under .chip{padding:1px 9px}
#nav-tabs{display:flex;gap:4px;margin-top:4px;overflow-x:auto}
#nav-tabs button{position:relative;display:flex;gap:6px;align-items:center;border:0;background:transparent;color:var(--muted);font:inherit;font-size:13px;padding:6px 10px 10px;cursor:pointer;white-space:nowrap}
#nav-tabs button.on{color:var(--head);font-weight:600}#nav-tabs button.on::after{content:"";position:absolute;left:8px;right:8px;bottom:0;height:4px;border-radius:4px 4px 0 0;background:var(--accent)}
.tab{padding:16px 20px}.stack{display:flex;flex-direction:column;gap:var(--gap)}
select,input[type=text],input[type=number],input[type=date],input[type=email],input[type=tel],input[type=password]{font:inherit;font-size:13px;height:var(--ctl);padding:0 10px;border:1px solid var(--line2);border-radius:var(--radius);background-color:var(--card);color:var(--text);max-width:100%}
textarea{font:inherit;font-size:13px;padding:7px 10px;border:1px solid var(--line2);border-radius:var(--radius);background:var(--card);color:var(--text);resize:vertical}
select{appearance:none;padding-right:28px;background-image:var(--caret);background-repeat:no-repeat;background-position:right 9px center;text-overflow:ellipsis;cursor:pointer}
select:hover,input:hover,textarea:hover{border-color:var(--faint)}:is(input,select,textarea):disabled{opacity:.65;cursor:default}input[type=checkbox]{accent-color:var(--green)}
.find{position:relative;display:inline-flex;max-width:100%}.find .search{padding-right:28px}.clear{display:none;position:absolute;right:4px;top:50%;width:22px;height:22px;transform:translateY(-50%);border:0;border-radius:50%;background:transparent;color:var(--faint);font:16px/1 system-ui,sans-serif;padding:0;cursor:pointer}.clear:hover{background:var(--track);color:var(--text)}.search:not(:placeholder-shown)+.clear{display:block}
.seg{display:inline-flex;flex-wrap:wrap;background:var(--track);border:1px solid var(--line);border-radius:18px;padding:3px}
.seg button:hover{color:var(--text)}.seg button{border:0;background:transparent;color:var(--muted);font:inherit;font-size:13px;padding:4px 12px;border-radius:999px;cursor:pointer}
.seg button.on{background:var(--card);color:var(--text);box-shadow:0 0 0 1px var(--line2),var(--shadow-sm)}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:var(--ctl);border:1px solid var(--line2);background:var(--card);color:var(--text);font:inherit;font-size:13px;font-weight:600;line-height:1.3;padding:0 13px;border-radius:var(--radius);cursor:pointer;text-decoration:none;box-shadow:var(--shadow-sm)}.btn:hover{background:var(--track);border-color:var(--faint)}.btn.primary{background:var(--green);border-color:var(--green);color:#fff}.btn.primary:hover{background:#116932;border-color:#116932}.btn.small{font-size:12px;min-height:var(--ctl-s);padding:0 10px}
.btn:active:not(:disabled),.pages button:active:not(:disabled),.inv-actions button:active:not(:disabled){transform:translateY(1px)}
.busy::before{content:"";flex:none;width:12px;height:12px;margin-right:7px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:spin .7s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;min-width:0;box-shadow:var(--shadow-card)}.pad{padding:var(--card-pad)}
.card-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:8px;flex-wrap:wrap}#custom-head .card-head{margin:0}.grow{flex:1}
h3{margin:0;font-size:14px;font-weight:600;color:var(--head)}h3 .n{color:var(--faint);font-weight:400;margin-left:6px}.sub{font-size:12px;color:var(--faint)}
.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--gap)}
.kpi{position:relative;overflow:hidden;display:flex;flex-direction:column;align-items:flex-start;text-align:left;border:0;border-radius:16px;padding:12px 16px 34px;color:#fff;font:inherit;cursor:pointer;transition:transform .15s}.kpi:hover{transform:translateY(-2px)}
.kpi-spend{background:linear-gradient(135deg,rgba(0,0,0,.42),rgba(0,0,0,.2)),linear-gradient(135deg,#2dd4bf,#16a34a)}
.kpi-time{background:linear-gradient(135deg,rgba(0,0,0,.42),rgba(0,0,0,.2)),linear-gradient(135deg,#60a5fa,#2563eb)}
.kpi-loops{background:linear-gradient(135deg,rgba(0,0,0,.42),rgba(0,0,0,.2)),linear-gradient(135deg,#f87171,#dc2626)}
.kpi-shrink{background:linear-gradient(135deg,#facc15,#ca8a04);color:#2b1d00}
.kpi-label{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.08em}.kpi-value{font-size:30px;font-weight:800;line-height:1.25}.kpi-note{font-size:12px;position:relative}
.mark-bg{position:absolute;right:-14px;bottom:-14px;width:104px;height:104px;fill:none;stroke:currentColor;stroke-width:4;opacity:.2;pointer-events:none}
.kpi .spark{position:absolute;left:0;right:0;bottom:6px;width:100%;height:26px;fill:none;stroke:currentColor;stroke-width:1.5;opacity:.7;pointer-events:none}
.grid2,.grid3,.grid-lead{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--gap)}
.grid2.solo{grid-template-columns:minmax(0,1fr)}.grid3{grid-template-columns:repeat(3,minmax(0,1fr))}.grid-lead{grid-template-columns:minmax(0,1.4fr) minmax(0,1fr)}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:var(--gap)}
.signals{padding:10px var(--card-pad)}.signals .insight{margin:0}
.insight{margin:0 0 10px;font-size:12.5px;line-height:1.65;color:var(--muted);overflow-wrap:anywhere}.insight .next{color:var(--text);font-weight:600}.insight.pulse{animation:pulse .6s ease-out}
.signal{display:inline-block;margin-right:8px;line-height:1.5;font-size:10.5px;letter-spacing:.05em;padding:2px 8px;border-radius:999px;background:var(--track);color:var(--muted);white-space:nowrap}
.signal.good{background:var(--okbg);color:var(--ok)}.signal.info{background:var(--infobg);color:var(--info)}.signal.warn{background:var(--warnbg);color:var(--warn)}.signal.risk,.signal.spike{background:var(--badbg);color:var(--bad)}
@keyframes pulse{0%{opacity:.35}100%{opacity:1}}
.proj{border:1px solid var(--line);border-top:5px solid var(--c);text-align:left;font:inherit;color:inherit;cursor:pointer;padding:12px 16px}.proj:hover,.inv-card:hover{transform:translateY(-2px);box-shadow:0 0 0 1px var(--line2),var(--shadow-elevated)}.proj b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.strip{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));text-align:center}.strip div{padding:14px;border-right:1px solid var(--line)}.strip div:last-child{border-right:0}.strip b{display:block;font-size:22px;color:var(--head)}
.prog{margin-top:10px}.prog div{display:flex;justify-content:space-between;gap:10px;font-size:12px}.prog span:last-child{color:var(--faint);white-space:nowrap}.track{height:8px;background:var(--track);border-radius:999px;margin-top:4px}.track i{display:block;height:100%;border-radius:999px;background:var(--s1)}
.chart-wrap{position:relative;margin-top:6px}#curve{display:block;width:100%;height:290px;cursor:crosshair}
.curve-tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.curve-tools .pill{white-space:normal}.grid-dot{fill:var(--line2);opacity:.55}
.btn svg{width:12px;height:12px;margin-right:4px;vertical-align:-1px;fill:none;stroke:currentColor;stroke-width:2.4}
.layer{transition:opacity .3s}.layer.off{opacity:0;pointer-events:none}.layer path{fill-opacity:.78;stroke-width:1.5}.layer .edge{fill:none}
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
.axis{fill:var(--faint);font:11px ${MONO_CSS}}.value{fill:var(--text)}.base{stroke:var(--line2)}.grid{stroke:var(--line)}.empty-chart{fill:var(--faint);font-size:13px}.mark{stroke:var(--card);stroke-width:2}
.hover-line{stroke:var(--text);stroke-opacity:.5}
.tip,#float{pointer-events:none;background:#101b2d;color:#fff;border-radius:8px;padding:6px 10px;font-size:12px;z-index:30}
.tip,#float{box-shadow:var(--shadow-elevated);white-space:pre-line}.tip{position:absolute;transform:translate(-50%,calc(-100% - 12px));white-space:nowrap}#float{position:fixed;max-width:280px}
.tip-date{opacity:.7}.tip-value{font-weight:600}.tip-row{display:flex;justify-content:space-between;gap:14px}.tip-row i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:6px;background:var(--c)}
.plot{display:block;width:100%;height:auto}.donut{max-width:220px;margin:0 auto}.donut .axis{font-size:14px;fill:var(--text)}
.heat-row{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(260px,.85fr);gap:20px;align-items:center}
.heat-box{overflow-x:auto}.honey{display:block;width:100%;min-width:400px;max-width:760px;margin:0 auto;height:auto}
.rail{min-width:0}.tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-bottom:10px}.tile{background:var(--track);border-radius:8px;padding:7px 10px;min-width:0}.tile b{display:block;font-size:15px;color:var(--head)}.tile span{font-size:11px;color:var(--faint)}
.corr-row{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(280px,.95fr);gap:20px;align-items:start}.corr-row>div{min-width:0}
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:8px 0}.trend{stroke:var(--text);stroke-width:1.5;stroke-dasharray:6 4;stroke-opacity:.7}
.day{fill:var(--faint);font:11px ${MONO_CSS}}
.h0{fill:var(--h0)}.h1{fill:var(--h1)}.h2{fill:var(--h2)}.h3{fill:var(--h3)}.h4{fill:var(--h4)}.h5{fill:var(--h5)}
.hex{cursor:pointer;transform-box:fill-box;transform-origin:center;transition:transform .12s}.hex:hover{transform:scale(1.14)}.hex.today{stroke:var(--text);stroke-width:1.5}.hex.picked{stroke:#2563eb;stroke-width:3}
.week{display:block;width:100%;height:auto;max-height:110px}.week rect{fill:var(--h3)}
.wf-recorded{fill:#10b981}.wf-estimated{fill:url(#hatch)}.wf-saving{fill:#34d399}.wf-total{fill:var(--total)}.connector{stroke:var(--faint);stroke-dasharray:4 3}.axis.est{fill:var(--warn)}
.pill.hatched{background:repeating-linear-gradient(45deg,#fcd34d 0 4px,#fde68a 4px 8px);color:#5b3300}
.notes{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:center}
.matrix{display:block;width:100%;height:auto;margin:0 auto}.matrix-box{overflow-x:auto}.matrix .cell{fill:none;stroke:var(--line)}.bubble{stroke:#fff;stroke-width:1;cursor:pointer}.bubble:hover,.bubble.picked{stroke:var(--text);stroke-width:3;stroke-opacity:.35}.size-key{fill:var(--faint)}
.dotp{stroke:var(--card);stroke-width:1.5}
#kanban{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;align-items:stretch}
.column{background:var(--card);border:1px solid var(--line);border-top:4px solid var(--c);border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:8px;min-width:0;min-height:150px;max-height:520px;overflow-y:auto;box-shadow:var(--shadow-card)}.column .blank{margin:auto;padding:18px 8px;text-align:center;font-size:12.5px;color:var(--faint)}
.col-open{--c:#50aaee}.col-active{--c:#d56ec7}.col-blocked{--c:#e37e55}.col-done{--c:#ebbd41}
.ticket{display:flex;flex-direction:column;align-items:flex-start;gap:4px;flex:none;width:100%;text-align:left;font:inherit;color:inherit;background:var(--track);border:1px solid var(--line);border-radius:8px;padding:8px 10px;cursor:pointer}.ticket:hover{background:var(--card);border-color:var(--line2);box-shadow:var(--shadow-sm)}.ticket code{font-size:11px;color:var(--faint)}.task-title{overflow-wrap:anywhere;font-size:13px}
.legend{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;font-size:12px}.legend .chip{transition:opacity .3s}
.chip,.key{display:inline-flex;align-items:center;gap:6px;color:var(--text)}.chip{padding:5px 10px;border-radius:8px;background:var(--track);border:1px solid var(--line);font:inherit;font-size:12px;cursor:pointer}.chip[aria-pressed=false]{opacity:.45}
.dot,.key i{width:9px;height:9px;border-radius:2px;flex:none;background:var(--c)}
.data{font-size:12px;color:var(--faint);margin-top:8px}.data table{margin-top:6px}
.builder{border:1px dashed var(--line2)}.fields{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:8px 0 12px}.fields label{display:flex;flex-direction:column;gap:4px;font-size:11px;text-transform:uppercase;color:var(--faint)}
.search{width:220px;max-width:100%}
.table-wrap{overflow-x:auto}.table-wrap.tall{max-height:min(72vh,780px);overflow:auto}.tall th{position:sticky;top:0;z-index:1;background:var(--card);box-shadow:0 1px 0 var(--line)}tbody tr:hover>td{background:var(--bg-hover)}table{width:100%;border-collapse:collapse;font-size:12.5px}
th{text-align:left;font-weight:600;color:var(--faint);font-size:11px;text-transform:uppercase;padding:9px 14px;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:10px 14px;border-top:1px solid var(--line);white-space:nowrap;vertical-align:middle}th.r,td.r{text-align:right}
.sort{display:inline-flex;gap:4px;align-items:center;border:0;background:transparent;padding:0;font:inherit;color:inherit;text-transform:inherit;letter-spacing:inherit;cursor:pointer}.sort:hover,.sort.on{color:var(--text)}.arrow{width:9px;font-size:8px;opacity:.9}.sort:not(.on):hover .arrow::after{content:"\\25B2";opacity:.45}
td.name{white-space:normal;min-width:160px;width:100%;max-width:0}.task{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.bar{height:6px;border-radius:999px;margin-top:6px;background:var(--bg-subtle);overflow:hidden}.bar i{display:block;height:100%;border-radius:999px;background:var(--c)}.fresh .bar i{transform-origin:0 0;animation:grow .4s cubic-bezier(.2,0,0,1)}@keyframes grow{from{transform:scaleX(0)}}
.pill{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--track);color:var(--muted);white-space:nowrap}
.pill i{width:6px;height:6px;border-radius:50%;background:currentColor}.pill.ok{background:var(--okbg);color:var(--ok)}.pill.bad{background:var(--badbg);color:var(--bad)}.pill.warn{background:var(--warnbg);color:var(--warn)}
.pager{display:flex;justify-content:space-between;align-items:center;gap:6px 12px;flex-wrap:wrap;padding:9px 14px;border-top:1px solid var(--line);font-size:12px;color:var(--faint)}.pad>.pager,.data .pager{padding:9px 0 0}.pages{display:inline-flex;gap:3px;flex-wrap:wrap;align-items:center}
.pages button{min-width:28px;height:28px;padding:0 8px;border:1px solid transparent;border-radius:var(--radius);background:transparent;color:var(--muted);font:inherit;font-weight:600;cursor:pointer}.pages button:hover:not(:disabled){background:var(--track);color:var(--text)}.pages button[aria-current]{background:var(--green);color:#fff}.pages button:disabled{opacity:.45;cursor:default}
.rows{display:contents}#s-list .pager,.column .pager{position:sticky;bottom:-3px;padding:8px 4px 5px;background:var(--bg)}.column .pager{bottom:-10px;padding-bottom:10px;background:var(--card);margin-top:auto}.ag-cards .pager,.inv-cards .pager{grid-column:1/-1}
#toasts{position:fixed;right:20px;bottom:76px;z-index:60;display:flex;flex-direction:column;gap:8px;align-items:flex-end;pointer-events:none;max-width:min(380px,calc(100vw - 40px))}
.toast{pointer-events:auto;display:flex;gap:10px;align-items:flex-start;padding:10px 8px 10px 14px;border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:10px;background:var(--card);color:var(--text);font-size:13px;box-shadow:var(--shadow-elevated);overflow-wrap:anywhere;animation:toast .2s cubic-bezier(.2,0,0,1)}.toast.bad{border-left-color:var(--bad)}.toast button{flex:none;width:22px;height:22px;border:0;border-radius:6px;background:transparent;color:var(--faint);font:16px/1 system-ui,sans-serif;padding:0;cursor:pointer}.toast button:hover{background:var(--track);color:var(--text)}@keyframes toast{from{opacity:0;transform:translateX(24px)}}
#to-top{position:fixed;right:20px;bottom:20px;z-index:40;width:42px;height:42px;border:1px solid var(--line2);border-radius:50%;background:var(--card);color:var(--text);font:600 17px/1 system-ui,sans-serif;cursor:pointer;box-shadow:var(--shadow-elevated);opacity:0;visibility:hidden;transform:translateY(8px);transition:opacity var(--ease),transform var(--ease),visibility var(--ease)}#to-top.on{opacity:1;visibility:visible;transform:none}#to-top:hover{background:var(--track)}
.up{color:var(--ok)}.down{color:var(--bad)}.zero{color:var(--faint)}
td.empty{text-align:center;color:var(--faint);padding:32px}.none{color:var(--faint);margin:8px 0}
.step{display:flex;gap:8px;padding:7px 0;border-top:1px solid var(--line);font-size:13px}.step code{font-family:${MONO_CSS};flex:none}
.tree{font:12px/1.7 ${MONO_CSS};background:var(--track);border-radius:6px;padding:12px 14px;overflow-x:auto;white-space:pre;margin:10px 0 0}
.fact{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-top:1px solid var(--line);color:var(--muted);font-size:12.5px}.fact>span:last-child{color:var(--text);text-align:right;overflow-wrap:anywhere}
footer{margin-top:auto;background:var(--card);border-top:1px solid var(--line);color:var(--faint);font-size:12px;padding:12px 24px}
dialog{border:1px solid var(--line);border-radius:12px;padding:0;background:var(--card);color:var(--text);width:min(840px,92vw)}dialog::backdrop{background:rgba(0,0,0,.55)}
.dlg-head{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid var(--line)}.dlg-actions{display:flex;gap:8px}.dlg-body{padding:18px}#share-dialog .dlg-body svg{width:100%;height:auto;display:block;border-radius:8px}
#drawer{margin:0 0 0 auto;height:100vh;max-height:100vh;width:min(380px,92vw);border-radius:12px 0 0 12px}#drawer-body{display:flex;flex-direction:column;gap:8px;overflow-wrap:anywhere}
.s-tools{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.s-tools .btn{margin-left:auto}.check{display:inline-flex;gap:5px;align-items:center;font-size:12px;color:var(--muted)}
.s-status{margin:0;padding:8px 12px;border:1px solid var(--line2);border-radius:6px;background:var(--card);overflow-wrap:anywhere}
.s-split{display:grid;grid-template-columns:minmax(240px,320px) minmax(0,1fr);gap:16px;align-items:start}
#s-list{display:flex;flex-direction:column;gap:8px;max-height:calc(100vh - 190px);overflow-y:auto;padding:3px}#s-detail,.s-main-col{min-width:0}
.s-item:hover{transform:translateY(-1px);border-color:var(--line2);box-shadow:var(--shadow-elevated)}.s-item{display:flex;flex-direction:column;gap:3px;box-shadow:var(--shadow-sm);flex:none;width:100%;text-align:left;font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px 12px;cursor:pointer}.s-item.on{border-color:var(--green);box-shadow:0 0 0 1px var(--green),var(--shadow-card)}
.s-title{display:flex;gap:8px;align-items:flex-start;justify-content:space-between}.s-title b{min-width:0;overflow-wrap:anywhere;font-weight:600}
.meter{display:grid;grid-template-columns:88px minmax(0,1fr) 44px;gap:8px;align-items:center;font-size:11px;color:var(--faint)}.meter .track{margin:0;height:5px;display:block}.meter .num{text-align:right}
.cp{display:flex;gap:12px;padding:12px 0;border-top:1px solid var(--line)}.cp-body{min-width:0;display:flex;flex-direction:column;gap:6px;overflow-wrap:anywhere}.cp-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.shot-button{flex:none;width:132px;align-self:flex-start;border:1px solid var(--line);border-radius:6px;padding:0;background:var(--track);cursor:zoom-in}.shot{display:block;width:100%;border-radius:6px}.full{display:block;width:100%;height:auto;margin-top:8px;border:1px solid var(--line)}
.event{display:grid;grid-template-columns:118px 112px minmax(0,1fr) auto;gap:10px;align-items:start;padding:7px 0;border-top:1px solid var(--line);font-size:13px;overflow-wrap:anywhere}.event .pill{justify-self:start}
.s-file{font:12px/1.7 ${MONO_CSS};overflow-wrap:anywhere}
.btn.danger,.btn.danger:hover{background:var(--badbg);border-color:var(--bad);color:var(--bad)}.btn:disabled{opacity:.55;cursor:default;box-shadow:none}.btn:disabled:not(.primary):hover{background:var(--card);border-color:var(--line2)}.btn.primary:disabled:hover{background:var(--green)}
dialog.wide{width:min(1100px,95vw)}#s-dialog-body{max-height:75vh;overflow:auto;display:flex;flex-direction:column;gap:10px}#s-dialog-body>p{margin:0}#s-dialog-body>*{flex:none}
.field{display:flex;flex-direction:column;gap:4px}.field input[type=checkbox]{align-self:flex-start}
.diff-file{border:1px solid var(--line);border-radius:6px;padding:8px 10px}.diff-file summary{cursor:pointer;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.diff{font:12px/1.6 ${MONO_CSS};overflow-x:auto;margin-top:8px;background:var(--track);border-radius:6px}.dl{white-space:pre;padding:0 8px;min-width:max-content}.dl.hunk{color:var(--faint)}.plus{background:var(--okbg);color:var(--ok)}.minus{background:var(--badbg);color:var(--bad)}
.dl.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);min-width:0;padding:0}.dl.split span{white-space:pre-wrap;overflow-wrap:anywhere;padding:0 8px;border-right:1px solid var(--line)}
[data-density=compact] .tab{padding:12px 16px}[data-density=compact] td{padding:5px 12px}[data-density=compact] th{padding:6px 12px}[data-density=compact] .bar{height:4px;margin-top:3px}[data-density=compact] :is(.fact,.step,.event,.g-row){padding-top:3px;padding-bottom:3px}[data-density=compact] .s-item{padding:7px 10px}[data-density=compact] .ticket{padding:5px 8px;gap:2px}[data-density=compact] .cp{padding:7px 0}[data-density=compact] .side .nav-item{padding-top:8px;padding-bottom:8px}
@media print{#toasts,#to-top,.pager{display:none!important}.table-wrap.tall{max-height:none}}
@media (max-width:1100px){.kpis,.fields,#kanban{grid-template-columns:repeat(2,minmax(0,1fr))}.grid3{grid-template-columns:minmax(0,1fr)}}
@media (max-width:960px){.grid2,.grid-lead,.heat-row,.corr-row{grid-template-columns:minmax(0,1fr)}}
@media (max-width:980px){.s-split{grid-template-columns:minmax(0,1fr)}#s-list{max-height:320px}.event{grid-template-columns:minmax(0,1fr) auto}.event>div{grid-column:1/-1}}
@media (max-width:760px){.site-wrap{grid-template-columns:minmax(0,1fr);align-content:start}.side{position:relative;height:auto;overflow:visible}.side .brand{flex-direction:row;padding:10px 14px}.side .words{display:flex;flex:1}.side nav{display:flex;flex-wrap:wrap}.side .nav-item{width:auto;border-left:0;border-bottom:4px solid transparent;padding:8px 10px}.side .nav-item.on{border-bottom-color:var(--accent)}.side .nav-item svg,.side #pin,.side .subnav,.side .note{display:none!important}.side .nav-item span{opacity:1}.side-foot{position:absolute;top:14px;right:52px;padding:0;flex-direction:row}.side .theme{padding:6px}.side .theme span{display:none}main,.top{border-radius:0}.top{position:static;padding:10px 14px 0}.tab{padding:14px}.strip{grid-template-columns:1fr 1fr}}
@media (max-width:520px){.peak-row{grid-template-columns:minmax(0,1fr)}.kpis,.fields,#kanban{grid-template-columns:minmax(0,1fr)}.search{width:100%}}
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
    words += ' ' + (loops ? count(loops, 'loop or blocked step') + '.' : '0 loops: CLEAN / LOW RISK.') + ' Shrink ' + kept.tier + ' (' + kept.share + ').'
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
    x.type = 'button'; x.setAttribute('aria-label', 'Dismiss'); x.addEventListener('click', function () { clearTimeout(timer); item.remove() })
    function wait() { timer = setTimeout(function () { item.remove() }, bad ? 9000 : 4500) }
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
  var state = { tab: 'overview', project: '', q: '', period: 30, day: '' }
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

  function picker() {
    var select = byId('projects')
    function option(value, label, list) { var node = h('option', '', label + ' (' + list.length + ')'); node.value = value; select.append(node) }
    select.textContent = ''
    option('', 'All projects', tasks)
    names.forEach(function (name) { option(name, name, tasks.filter(ofProject(name))) })
    select.value = state.project
  }
  function choose(name) { state.project = name; render() }

  function header() {
    var list = scope(), since = first(list)
    ;['title', 'crumb'].forEach(function (id) { byId(id).textContent = TABS[state.tab] })
    // Only the first tab of a page is underlined: two of them lead to the same one.
    var lit = false
    document.querySelectorAll('[data-goto]').forEach(function (b) { var on = !lit && b.getAttribute('data-goto') === state.tab; lit = lit || on; b.classList.toggle('on', on) })
    byId('subtitle').textContent = (state.project || 'All projects') + ' \u00b7 ' + plural(list.length, 'session') + (since ? ' since ' + shortDate(since) + ', ' + since.slice(0, 4) : '')
    var chip = byId('day-chip'); chip.hidden = !state.day
    if (state.day) chip.textContent = 'Only ' + shortDate(state.day) + ' \u00d7'
  }

  // Picking the day that is picked clears it.
  function setDay(key) { state.day = state.day === key ? '' : key; render() }

  // The signal and decision line of a chart. It is rewritten in place, and pulses when what it says changes.
  var said = {}
  function insight(box, id, chart, data, ctx) {
    var r = evaluateChartInsight(chart, data, Object.assign({ money: money, tok: tok }, ctx)), all = r.signal + r.text + r.decision
    if (!box.firstChild) box.append(h('b', ''), h('span', ''), h('span', 'next'))
    var parts = box.children
    parts[0].className = 'signal ' + r.tone; parts[0].textContent = r.signal; parts[1].textContent = r.text; parts[2].textContent = ' \u2192 Decision: ' + r.decision
    if (said[id] !== undefined && said[id] !== all) { box.classList.remove('pulse'); void box.offsetWidth; box.classList.add('pulse') }
    said[id] = all
  }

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
      card.append(h('b', '', name), h('div', 'sub num', plural(list.length, 'session') + ' \u00b7 ' + money(total(priced(list), METRICS.cost.pick))), row)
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
      var line = h('tr'), why = h('td', 'empty', q ? 'No session matches.' : tasks.length ? 'No sessions in this period.' : 'No sessions yet. The band records a session after its first turn.')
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
    var row = h('tr'), name = h('td', 'name'), title = h('div', 'task', t.name || 'Untitled session'), bar = h('div', 'bar'), fill = h('i'), tests = h('td')
    title.title = t.name
    fill.style.setProperty('--c', colorOf(t.project))
    fill.style.width = Math.max(4, 100 * t.agentMinutes / longest) + '%'
    bar.append(fill)
    var about = [state.project ? '' : t.project, shortDate(t.started) + ', ' + t.started.slice(11), modelName(t.model)]
    var line = h('div', 'sub', about.filter(Boolean).join(' · ')), graph = h('button', 'kg-jump', 'Graph'); graph.type = 'button'
    graph.setAttribute('aria-label', 'Knowledge graph of ' + (t.name || 'this session'))
    graph.addEventListener('click', function () { go('kg?session=' + encodeURIComponent(t.key.slice(0, 8))) })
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
      b.append(h('b', '', name), h('div', 'sub', plural(list.length, 'session') + ' \u00b7 last ' + shortDate(latest(name).slice(0, 10))),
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
    if (!body.firstChild) { var tr = h('tr'), td = h('td', 'empty', 'No sessions in this period.'); td.colSpan = 3; tr.append(td); body.append(tr) }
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
    ;[[String(list.length), 'Sessions'],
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
  var views = {}
  var queued = 0
  // Only the tab on screen is drawn, on the next frame, once its size is known.
  function render() { if (!queued) queued = requestAnimationFrame(draw) }
  function draw() {
    queued = 0
    picker(); header()
    if (state.tab === 'overview') overview()
    if (state.tab === 'performance') performance()
    if (state.tab === 'analytics') redraw.forEach(function (f) { f() })
    if (state.tab === 'projects') { projectCards(); table(true) }
    if (views[state.tab]) views[state.tab]()
  }
  // A drawing from visuals.ts: [tag, attributes, ...children]; a string child is text.
  function tree(t, parent) {
    if (typeof t === 'string') { parent.append(t); return }
    var node = svg(t[0], t[1], parent)
    for (var i = 2; i < t.length; i++) tree(t[i], node)
    return node
  }
  function go(tab) { try { history.replaceState(null, '', '#' + tab) } catch (e) {} show(tab); window.scrollTo(0, 0) }
  // What follows "?" in the tab's address, e.g. #invoices?project=name.
  var query = ''

  function show(hash) {
    // The strip opens the pipeline by its own name; it lives in the Sessions tab.
    if (hash === 'pr-pipeline') hash = 'sessions?view=pipeline'
    var cut = hash.indexOf('?'), tab = cut < 0 ? hash : hash.slice(0, cut)
    query = cut < 0 ? '' : hash.slice(cut + 1)
    state.tab = TABS[tab] ? tab : 'overview'
    Object.keys(TABS).forEach(function (t) { byId('tab-' + t).hidden = t !== state.tab })
    document.querySelectorAll('[data-tab]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === state.tab) })
    // The Sessions tab has its own filters.
    byId('actions').hidden = state.tab === 'sessions' || state.tab === 'agents' || state.tab === 'kg' || state.tab === 'invoices'
    render()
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
  // Charts measure their width: draw again when the column they are in changes, by the window or the sidebar.
  var resizing, width = 0
  function resized(w) { if (w !== width) { width = w; clearTimeout(resizing); resizing = setTimeout(render, 150) } }
  if (window.ResizeObserver) new ResizeObserver(function (entries) { resized(Math.round(entries[0].contentRect.width)) }).observe(byId('main'))
  else window.addEventListener('resize', function () { resized(window.innerWidth) })
  byId('projects').addEventListener('change', function (e) { choose(e.target.value) })
  document.querySelectorAll('[data-tab]').forEach(function (b) {
    b.addEventListener('click', function () { go(b.getAttribute('data-tab')) })
  })
  byId('pin').addEventListener('click', function () { byId('side').classList.toggle('pinned') })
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
  byId('share-close').addEventListener('click', function () { byId('share-dialog').close() })
  byId('save-svg').addEventListener('click', saveSvg)
  byId('save-png').addEventListener('click', savePng)

  // The theme button goes round three choices. The page works without storage, it just forgets the choice.
  var THEMES = ['light', 'dark', 'system'], THEME_KEY = 'bandana-board-theme'
  function themeAfter(theme) { return THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length] }
  function applyTheme(theme) {
    var button = byId('theme'), label = 'Theme: ' + theme
    document.documentElement.setAttribute('data-theme', theme)
    button.setAttribute('data-choice', theme)
    button.setAttribute('aria-label', label + ', switch to ' + themeAfter(theme))
    button.title = label
  }
  var remembered = ''
  try { remembered = localStorage.getItem(THEME_KEY) } catch (e) {}
  applyTheme(THEMES.indexOf(remembered) < 0 ? THEMES[0] : remembered)
  byId('theme').addEventListener('click', function () {
    var theme = themeAfter(byId('theme').getAttribute('data-choice'))
    applyTheme(theme)
    try { localStorage.setItem(THEME_KEY, theme) } catch (e) {}
  })
  function applyDensity(choice) {
    var compact = choice === 'compact', b = byId('density')
    document.documentElement.setAttribute('data-density', compact ? 'compact' : 'comfortable')
    b.setAttribute('aria-pressed', String(compact)); b.title = compact ? 'Density: compact' : 'Density: comfortable'
  }
  var density = ''
  try { density = localStorage.getItem('bandana-board-density') } catch (e) {}
  applyDensity(density)
  byId('density').addEventListener('click', function () {
    var next = document.documentElement.getAttribute('data-density') === 'compact' ? 'comfortable' : 'compact'
    applyDensity(next)
    try { localStorage.setItem('bandana-board-density', next) } catch (e) {}
  })
  ;['q', 's-q', 'ag-q', 'kg-q'].forEach(function (id) { byId(id).parentNode.append(clearButton(byId(id))) })

  var lift = byId('to-top')
  window.addEventListener('scroll', function () { lift.classList.toggle('on', window.scrollY > 400) }, { passive: true })
  lift.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: calm() }) })
  // "/" goes to the search of the tab on screen and Escape empties it. An open dialog closes on Escape by itself.
  document.addEventListener('keydown', function (e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.key !== '/' && e.key !== 'Escape')) return
    if (Array.from(document.querySelectorAll('dialog')).some(function (d) { return d.open })) return
    var search = Array.from(byId('tab-' + state.tab).querySelectorAll('.search')).filter(function (i) { return i.offsetParent })
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'checkbox'
    if (e.key === '/' && !typing && search[0]) { e.preventDefault(); search[0].focus(); search[0].select() }
    if (e.key === 'Escape') (typing ? search.filter(function (i) { return i === e.target }) : search).forEach(function (i) { if (i.value) clearSearch(i) })
  })

  window.bandana = { h: h, svg: svg, tree: tree, byId: byId, data: D, money: money, tok: tok, time: time, plural: plural, modelName: modelName, dayKey: dayKey, shortDate: shortDate, days: days, span: span, scope: scope, project: function () { return state.project }, views: views, render: render, go: go, query: function () { return query }, inPeriod: inPeriod, testsOf: testsOf, periodDays: function () { return state.day ? [state.day] : days(span()) }, day: function () { return state.day }, setDay: setDay, choose: choose, insight: insight, colorOf: colorOf, sessions: function () { return inPeriod(scope()) }, download: download, redraw: redraw, shown: shown,
    createPaginator: createPaginator, renderPaginationBar: renderPaginationBar, pagedList: pagedList, compare: compare, sortHead: sortHead, toast: toast, copy: copyText, busy: busy, clearButton: clearButton, plainTitle: plainTitle, diffStat: diffStat }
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

// It holds an icon for every choice, and the style sheet shows the one in use.
const THEME_BUTTON = '<button type="button" class="theme" id="theme" data-choice="light" aria-label="Theme: light" title="Theme: light"><svg class="i-system" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg><svg class="i-light" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg><svg class="i-dark" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg><span>Theme</span></button>'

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
  return `<div class="stack" id="memory"><div class="grid2"><section class="card pad"><h3>State</h3><div class="sub">Read-only, that project only, as of the last prompt${text(s.session) === '' ? '' : ` in session ${text(s.session).slice(0, 8)}`}</div>${
    row('Persona', text(s.persona) === '' ? 'none' : `${text(s.persona)} · ${text(s.personaSource)}`) +
    row('Memory', pills(text(s.memory), text(s.reason))) +
    row('Backend', pills(text(s.backend))) +
    row('Nodes', counts) +
    row('Recorded fixes', String(Number(s.fixes) || 0)) +
    (depth === null ? '' : row('Goal', text(s.goal)) + row('Depth', String(depth)) + row('Now', text(s.current)) + row('Remaining', remaining.join('<br>')))
  }</section><section class="card pad"><h3>ReCAP plan</h3>${steps === '' ? '<p class="none">No open plan.</p>' : `<pre class="tree">${steps}</pre>`}</section></div>${
    notes === '' ? '' : `<section class="card"><div class="pad"><h3>Newest notes</h3><div class="sub">Redacted labels, up to 40</div></div><div class="table-wrap tall" id="notes-box"><table><thead><tr><th>Type</th><th>Note</th><th>Scope</th><th>Status</th></tr></thead><tbody id="notes">${notes}</tbody></table></div><div id="notes-pager"></div></section>`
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
<label class="check"><input type="checkbox" id="s-has-checkpoints">Has checkpoints</label><label class="check"><input type="checkbox" id="s-has-screenshot">Has screenshot</label><label class="check"><input type="checkbox" id="s-has-active">Active</label>
<button type="button" class="btn primary" id="s-create">+ Create Checkpoint</button></div>
<p class="s-status" id="s-offline" hidden></p><p class="s-status" id="s-status" role="status" hidden></p>
<div class="s-split"><div id="s-list"></div><div class="stack s-main-col"><div class="seg g-switch" id="s-view" role="tablist" aria-label="Session view"><button type="button" id="s-view-session" class="on" role="tab" aria-selected="true">Session</button><button type="button" id="s-view-git" role="tab" aria-selected="false">Git &amp; Issues</button></div>
<div class="stack" id="s-detail"></div>
${GIT_TAB}</div></div></div>
<dialog id="s-dialog" aria-labelledby="s-dialog-title"><div class="dlg-head"><b id="s-dialog-title"></b><button type="button" class="btn" id="s-dialog-close">Close</button></div><div class="dlg-body" id="s-dialog-body"></div></dialog>`
const field = (id: string, label: string, control: string) => `<label for="cb-${id}">${label}${control}</label>`
const select = (id: string, label: string) => field(id, label, `<select id="cb-${id}"></select>`)
const insightBar = (id: string) => `<div class="insight" id="ins-${id}"></div>`
const heatCard = (where: string) => `<section class="card pad"><div class="card-head"><div><h3>Activity</h3><div class="sub">Last 12 weeks. Click a day to filter every chart to it.</div></div><div class="actions"><div class="seg" id="metric-${where}" role="group" aria-label="Heatmap metric"></div><button type="button" class="chip" id="clear-${where}" hidden>Clear day filter ×</button></div></div>${insightBar('heat-' + where)}<div class="heat-row"><div class="heat-box" id="heat-${where}"></div><div class="rail"><div id="rail-${where}"></div><div id="day-${where}"></div></div></div></section>`
const peakCard = (where: string) => `<section class="card pad peaks" id="peak-${where}"><div class="card-head"><div><h3>Peaks</h3><div class="sub" id="peak-sub-${where}"></div></div><div class="actions"><select id="peak-by-${where}" aria-label="Group peaks by"></select><select id="peak-metric-${where}" aria-label="Peak metric"></select><div class="seg" id="peak-view-${where}" role="group" aria-label="Peak view"></div><button type="button" class="btn small" id="peak-tour-${where}" aria-pressed="false">Tour</button></div></div>${insightBar('peak-' + where)}<div class="peak-row"><div class="stage" id="peak-stage-${where}"></div><div class="peak-list" id="peak-list-${where}"></div></div></section>`
const bars = (id: string, title: string, sub: string) => `<section class="card pad"><h3>${title}</h3><div class="sub">${sub}</div><div id="${id}"></div></section>`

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
  return `<section class="card pad" id="shrink-kinds"><h3>Output filter by kind</h3><div class="sub">Measured bytes of shell output, all sessions on file. Full logs are kept for 24 h.</div><table><thead><tr><th>Kind</th><th>Calls</th><th>Before</th><th>After</th><th>Cut</th></tr></thead><tbody>${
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
  const subnav = (tab: string, items: [string, string][]) => `<div class="subnav">${items.map(([id, label]) => `<button type="button" data-jump="${id}" data-tab-of="${tab}">${label}</button>`).join('')}</div>`
  const nav = NAV.map(([id, label, path]) => `<button type="button" class="nav-item" data-tab="${id}" title="${label}">${icon(path)}<span>${label}</span>${id === 'agents' ? '<em id="agents-badge"></em>' : ''}</button>` +
    (id === 'analytics' ? subnav(id, [['wf-card', 'Waterfalls'], ['corr-card', 'Correlation'], ['custom-head', 'Your charts']]) : id === 'sessions' ? subnav(id, [['s-list', 'Session list'], ['s-detail', 'Session detail']]) : '')).join('')
  return `<!doctype html><html lang="en" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>bandana board</title><link rel="icon" type="image/png" href="${FAVICON}"><style>${CSS}${AGENTS_CSS}${INVOICES_CSS}${KG_CSS}${GIT_CSS}${PIPELINE_CSS}</style></head>
<body><svg class="sprite" aria-hidden="true" focusable="false"><symbol id="band-logo" viewBox="${LOGO_VIEWBOX}">${LOGO_PATHS}</symbol><defs><pattern id="hatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)"><rect width="6" height="6" fill="#fcd34d"/><rect width="3" height="6" fill="#b45309"/></pattern></defs></svg>
<div class="site-wrap">
<aside class="side" id="side"><div class="brand"><span class="logo"><svg viewBox="${LOGO_VIEWBOX}" aria-label="Bandana"><use href="#band-logo"/></svg></span><span class="words"><b>BANDANA</b><small id="tier">CODE SHIELD</small></span><button type="button" class="bell" id="bell" aria-label="Alerts">${icon('<path d="M6 9a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 21h4"/>')}<i></i></button></div>
<nav>${nav}</nav>
<button type="button" class="note" id="digest"><b>Bandana Digest</b></button>
<div class="side-foot"><button type="button" class="theme pin" id="pin" title="Pin menu"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M9 3h6l-1 7 4 4H6l4-4zM12 14v7"/></svg><span>Pin menu</span></button><button type="button" class="theme pin" id="density" aria-label="Compact density" aria-pressed="false" title="Density: comfortable"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 5h16M4 10h16M4 14h16M4 19h16"/></svg><span>Compact</span></button>${THEME_BUTTON}</div></aside>
<main id="main">
<header class="top"><div class="head-row"><div><div class="crumbs">Home / <span id="crumb">Overview</span></div><h1 id="title">Overview</h1><div class="under"><p id="subtitle"></p><button type="button" class="chip" id="day-chip" title="Clear the day filter" hidden></button></div></div>
<div class="actions" id="actions"><select id="projects" aria-label="Project"></select><div class="seg" role="group" aria-label="Period">${seg('period', [['7', '7d'], ['30', '30d'], ['90', '90d'], ['0', 'All']], '30')}</div><button type="button" class="btn" id="copy-sum">Copy summary</button><a class="btn" id="saved-html" href="/board.html" download="bandana-board.html" hidden>Saved HTML</a><button type="button" class="btn" id="share">Share card</button><button type="button" class="btn primary" id="new-cp" hidden>+ Checkpoint</button></div></div>
<div id="nav-tabs"></div></header>

<div class="tab stack" id="tab-overview"><section class="kpis" id="kpis"></section><section class="card signals">${insightBar('kpis')}</section>${heatCard('ov')}
<div class="grid2"><section class="card pad"><div class="card-head"><div><h3>Where the spend went</h3><div class="sub" id="wf-mini-sub"></div></div></div>${insightBar('wf-mini')}<div id="wf-mini"></div><div class="notes" id="wf-mini-note"></div></section>
${peakCard('ov')}</div>
<div class="grid2"><section class="card"><div class="pad"><h3>Recent sessions</h3></div><div class="table-wrap"><table><tbody id="recent"></tbody></table></div></section>
<div class="stack"><section class="cards" id="projcards"></section><section class="card pad grow"><h3>ReCAP plan</h3><div class="sub">Active plan from the latest session</div><div class="sub num" id="turnline"></div><div id="plan"></div></section></div></div></div>

<div class="tab stack" id="tab-performance" hidden><section class="card strip" id="strip"></section>
<div class="grid3">${bars('by-model', 'Cost by model', 'Priced sessions only')}${bars('by-level', 'Sessions by level', 'Level at the last turn')}${bars('by-tests', 'Sessions by test result', 'Last recorded state')}</div>
${heatCard('perf')}${shrinkKinds(parseHistory(history))}</div>

<div class="tab stack" id="tab-analytics" hidden><div class="grid-lead"><section class="card pad"><div class="card-head"><div><h3>Tokens, cost and output</h3><div class="sub" id="curve-sub"></div></div>
<div class="actions"><div class="seg" id="curve-mode" role="group" aria-label="Scale"></div><button type="button" class="btn small" id="curve-replay"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 3-6.2M4 4v5h5"/></svg>Replay</button></div></div>
${insightBar('curve')}<div class="curve-tools"><div class="seg" id="curve-win" role="group" aria-label="Window"></div><span class="pill warn" id="curve-badge" hidden></span></div>
<div class="chart-wrap"><svg id="curve" role="img" tabindex="0" aria-label="Values over time. Left and right move, Enter opens."></svg><div class="tip" id="tip" hidden></div></div><div class="legend" id="curve-legend"></div></section>
${peakCard('an')}</div>
<div class="grid2" id="daily"></div>
<div class="grid2" id="falls"><section class="card pad" id="wf-card"><div class="card-head"><div><h3>Cost waterfall</h3><div class="sub">Each step adds to the total, in the chosen project and period</div></div><div class="seg" id="wf-by" role="group" aria-label="Break down by"></div></div>${insightBar('cost')}<div id="wf-cost"></div><div class="notes" id="wf-cost-note"></div></section>
<section class="card pad"><div class="card-head"><div><h3>Shrink savings waterfall</h3><div class="sub">Tokens, not dollars</div></div></div>${insightBar('save')}<div id="wf-save"></div><div class="sub" id="wf-save-note"></div></section></div>
<section class="card pad" id="corr-card"><div class="card-head"><div><h3>Correlation bubble matrix</h3><div class="sub">One row of figures per session. Click a bubble for its scatter.</div></div><div class="actions"><select id="corr-group" aria-label="Rows" hidden><option value="project">Project</option><option value="model">Model</option><option value="day">Day</option></select><div class="seg" id="corr-mode" role="group" aria-label="Matrix"></div></div></div>
<div class="corr-row"><div><div class="notes" id="corr-note"></div><div class="matrix-box" id="corr"></div></div><div><div id="corr-scatter"></div>${insightBar('corr')}</div></div></section>
<section class="card pad" id="custom-head"><div class="card-head"><div><h3>Your charts</h3><div class="sub">Saved in this browser only. <span id="cb-note"></span></div></div>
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
<div id="toasts" role="status" aria-live="polite"></div><button type="button" id="to-top" aria-label="Back to top" title="Back to top">↑</button>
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
