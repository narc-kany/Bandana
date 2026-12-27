# Dashboard and analytics

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

The Dashboard is a local web page that shows what your sessions used: cost, tokens, time, notes, checkpoints, agents, invoices and Git. Use it to find expensive sessions and to compare projects or periods.

## 2. How it works under the hood

- `hooks/bandana-analytics-server.js` serves the page on `127.0.0.1` with a random port. It stops after 20 idle minutes.
- The page is built by `hooks/band/board.ts`, with charts and insights in `charts.ts`, `curves.ts` and `visuals.ts`. It loads nothing from the internet.
- The figures come from the task ledger: one CSV per project in `~/.config/bandana/band/`. Only `hooks/bandana-ledger.js` writes it.
- Every write needs the `X-Bandana-Token` header. The server also checks the Host and Origin headers.

| Tab | Shows |
|:-|:-|
| Overview | Main figures and one insight line |
| Performance | Speed and activity |
| Analytics | Cost and token charts, each with an insight |
| Projects | All sessions, 20 per page |
| Memory | Notes and plans |
| Sessions | Checkpoints, diffs, rollback and the Git view |
| Agents | [Subagent runs](agents-workbench.md) |
| Knowledge Graph | [Files, errors and fixes, and how they relate](knowledge-graph.md) |
| Invoices | [Project invoices](invoices.md) |

## 3. How to use it

- **Strip:** press `Dashboard`.
- **Command line:** `node hooks/bandana-analytics-server.js --tab analytics`. Add `--no-open` to skip opening the browser.
- **Filters:** pick a project and a period at the top. Figures and insights update.
- **Past sessions:** `/bandana band import` adds them.
- **Copy to keep:** `Saved HTML` writes a read-only copy.
- **Terminal figures:** `/bandana-gain`.

## 4. Functional test results and measured effectiveness

Tested in a real browser against a temporary server with 52 made-up sessions.

| Check | Result |
|:-|:-|
| Eight tabs open, no page errors | Pass |
| 20 rows per page, last page shows "41-52 of 52" | Pass |
| Insights follow the filters | Pass: the Overview line and 8 of 9 Analytics insights changed for each of two filters |
| Requests to outside hosts | 0 |
| Write without the token, or from another Origin or Host | Refused (403) |
| Fake keys in the page, the saved copy or the API | None found |
| Token in the saved copy | None |

The Dashboard reports usage. It does not lower it.

## 5. Limits, edge cases and when not to use it

- Costs are list-price estimates recorded on your machine. They are not a bill.
- A session without a price is marked **unpriced** and left out of cost averages.
- Building the page needs Node.js 22.18 or newer. Older versions show the last saved page.
- The saved copy cannot save invoices, take checkpoints or change Git.
- Anyone who can use your computer account can open the page while it runs.
