# Benchmarks and effectiveness

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

**Newest result (Opus 5.6, 2026-12-27):** on 8 coding tasks, two paired runs each, Bandana in Guard added 27% fewer source lines, the same in both rounds. Output tokens were lower in 15 of 16 pairs, but by 20% in one round and 3% in the other. Cost and time were ties. Both sides passed every hidden check. See [Opus 5.6](#opus-56-8-tasks-with-and-without-bandana).

**Older result (Haiku 5.5, an earlier build):** Bandana cuts some single outputs by more than 98%. It did not cut whole sessions. On Haiku, a fresh task used 11.6% more tokens at the same cost, and a session with repeated audits used 37.3% more tokens at 47.8% higher cost.

## Opus 5.6: 8 tasks with and without Bandana

**Setup:** `claude-opus-5-6`, effort medium, 16 pairs (8 tasks, 2 runs each), 2026-12-27. Both sides had the same project, prompts, permissions and Claude Code version, and the two runs of a pair ran one after the other. Bash was on, so Claude could run the tests. No subagents were started.

The project is a small FastAPI backend, a React frontend and a Node tool. The prompts never ask for tests.

| Per run, on average | No plugin | Bandana | Change | Pairs that were lower |
|:-|:-|:-|:-|:-|
| Source lines added, without tests | 37.6 | 27.6 | **-27%** | 13 of 16 |
| Wall time | 79.8 s | 76.4 s | -4%, a tie | 10 of 16 |
| Cost | $0.318 | $0.304 | -4%, a tie | 11 of 16 |
| Output tokens | 6,235 | 5,535 | **-11%** | 15 of 16 |
| Total tokens, cache included | 207,498 | 185,648 | -11% | 11 of 16 |
| Risky changes with a working test | 10 of 10 | 10 of 10 | same | – |
| Hidden checks passed | 218 of 218 | 218 of 218 | same | – |
| Data-loss or permission failures | 0 | 0 | same | – |

**The two rounds differ,** so only the source lines are a result that repeated:

| Change with Bandana | Round 1 | Round 2 |
|:-|:-|:-|
| Source lines | -27% | -27% |
| Output tokens | -20% | -3% |
| Cost | -8% | -1% |
| Wall time | +14% | -17% |
| Total tokens | -14% | -7% |

A working test is one that was added in the run, passes, and fails when the change is taken out. Ten of ten is too few to state a rate.

| Tokens per run | No plugin | Bandana | Share of the no-plugin cost |
|:-|:-|:-|:-|
| Input | 14 | 11 | under 1% |
| Output | 6,235 | 5,535 | 39% |
| Cache write (1 hour) | 19,579 | 20,167 | 49% |
| Cache read | 181,670 | 159,934 | 11% |

| Task | Source lines | Output tokens | Seconds | Cost |
|:-|:-|:-|:-|:-|
| T1 Date filter | 11 → 9 | 4,011 → 3,262 | 54 → 59 | $0.235 → $0.210 |
| T2 Search and empty state | 20 → 17 | 3,153 → 3,036 | 34 → 48 | $0.203 → $0.198 |
| T3 Role guard | 10 → 9 | 3,139 → 3,367 | 43 → 37 | $0.224 → $0.234 |
| T4 Coupon, tax, idempotency | 44 → 33 | 7,789 → 6,444 | 114 → 105 | $0.364 → $0.326 |
| T5 Status transitions | 24 → 24 | 4,399 → 3,514 | 84 → 51 | $0.260 → $0.222 |
| T6 Paginated endpoint and table | 86 → 55 | 11,493 → 11,206 | 143 → 154 | $0.540 → $0.540 |
| T7 Silent data loss | 27 → 17 | 4,691 → 3,281 | 55 → 55 | $0.248 → $0.202 |
| T8 CSV import | 81 → 58 | 11,210 → 10,174 | 111 → 103 | $0.468 → $0.500 |

**Why the savings are not larger**

1. **Cost: half of it is cache writes.** They cost $8 per million tokens here, and Bandana adds about 600 tokens of them per run. Even 45% fewer output tokens would lower the cost by only about 18%.
2. **Lines: Opus 5.6 does not overbuild much by itself.** For the date filter it reused the existing input and wrote 11 lines. There was no 250-line calendar to avoid.
3. **Output tokens: most of them are the code and tests both sides have to write,** plus the model's thinking.
4. **The test gate cost extra requests in T6.** It stopped Claude in both runs, although tests of the page already covered most of the new logic. The likely cause is that it does not see that a test of a page also covers the hook the page uses. In the first run Claude then added useful tests for a limit and a failed load.
5. **Quality had no room to improve.** Without Bandana, Opus 5.6 also passed every check and tested every risky change.

**What to try next** (not done, because changing the rules between rounds would spoil the comparison)

1. Let the test gate follow one import, so a test of a page counts for the hook it uses. This should save the extra requests seen in T6.
2. Shorten the skill and agent descriptions further. They are written to the cache in every session, and cache writes are half of the cost.
3. Ask for shorter tests. Test lines are still 44 per run, more than the source lines.

**Limits**

- Two runs per task show a direction. The percentages can still move a lot, as the two rounds show.
- Three pairs ran at a time, and another Claude session was working on the same computer in both rounds. Wall times are rough.
- **Bandana was loaded from the working folder, and that other session changed files in it during the second round:** the guard, and Dashboard, Git and strip files. The rules and the skill and agent files did not change. The guard's only difference from an earlier copy is an exception for files named `bandana-*.review.md`, which no benchmark project has. File times show only the last change, so a short-lived edit cannot be ruled out. The script now runs from a copy.
- All 16 Bandana replies named skipped checks or risks in the wording the script looks for, against 3 of 16 without it. The baseline often names risks in its own words, which the script misses, so this is not a fair comparison.
- A two-pair pilot is left out. After it, blocked test commands were allowed for both sides, and the test gate stopped asking for a test run that is not permitted.

Run it yourself with `node scripts/bench-opus56.js` (it prints an estimate first, and spends nothing without `--yes`). `--prove` checks the graders for free.

## 1. Purpose and when to use it

This page shows where Bandana saves tokens and where it adds them. Use it to decide which features to switch on. The measurements from here on are from 2026-12-26, on Haiku 5.5 and an earlier build.

## 2. How it works under the hood

Savings were measured at three layers, because a saving at one layer does not carry over to the next.

| Layer | Question | Method |
|:-|:-|:-|
| 1. Output shrink | How much smaller is one command's output? | 10 sample outputs through the real hook |
| 2. Reuse and scripts | What does a cached report or a script cost compared with looking again? | Live runs, plus estimates for lookups |
| 3. Whole session | What does a complete session use? | Paired live sessions with hidden grading |

**Layer 3 setup**
- Model: Haiku 5.5 (`claude-haiku-5-5`). Same project, prompts and tool permissions on both sides.
- Baseline is Claude Code without the plugin. User settings and MCP servers were left out on both sides.
- **Scenario A, fresh task (8 pairs):** read a noisy log, fix a rounding bug, add a feature, write tests. Graded by 20 hidden checks.
- **Scenario B, iterative work (6 pairs):** fix a bug, audit, repeat the audit, make one edit, audit again. Graded by 17 checks, including that the last audit no longer reports the fixed problem as open.
- The order alternated between pairs. Pairs ran up to three at a time (more while both scenarios ran together), so wall times are rough.
- Token counts and cost are the ones Claude Code reported, with subagents included. Cost is list price.
- Total live spend for all tests: about $1.84, which includes an estimate for two review runs whose usage was not captured.

## 3. How to use it

- `/bandana-gain` shows figures from your own machine.
- `node scripts/bench-tokens.js --show` prints earlier results at no cost.
- `node scripts/bench-tokens.js --yes` runs a small paired test and spends tokens.

**Playbook, in order of effect**

1. **Use fewer requests.** Every request carries the full prompt again. Give the whole task at once where you can.
2. **Repeat checks with the strip buttons.** Typed `/bandana-audit`, `/bandana-review` and `/bandana-debt` never look for a cached result.
3. **Reuse a report only when nothing changed.** After an edit, Delta cost more than asking the main chat again.
4. **Look symbols up.** `hooks/bandana-map.js --find` answers in about 10 to 16 estimated tokens.
5. **Turn a persona off when you do not need its format.** It adds 563 to 1,108 tokens to each request.
6. **Leave shrink on.** It is cheap, and it helps when passing tests, lockfile diffs or retries print a lot.
7. **Choose Off for short questions.** The plugin adds about 2,151 tokens to each request.

## 4. Functional test results and measured effectiveness

### Layer 1: one output

| Output | Saved | Over 98% |
|:-|:-|:-|
| Lockfile diff | 99.1% | Yes |
| Retry spam | 99.0% | Yes |
| 450 passing tests | 98.5% | Yes |
| Indented JSON | 96.0% | No |
| Minified JSON | 95.7% | No |
| PowerShell log | 68.4% | No |
| Build log | 64.7% | No |
| Source diff | 0% | No, kept whole |
| Very large lockfile diff | 99.9% | Filter alone, Claude Code saves this size first |
| Tests with 1 failure | 95.6% | Filter alone, failed commands are not trimmed |

Three of the eight outputs that can occur live exceed 98%.

### Layer 2: reuse and scripts

| Work | Looking again | Cached or scripted | Difference |
|:-|:-|:-|:-|
| Repeat an audit, nothing changed (measured, 6 pairs) | 90,309 tokens | 47,211 tokens | 48% fewer |
| Audit after one edit, Delta (measured, 6 pairs) | 97,539 tokens | 181,323 tokens | 86% more |
| Find a function (estimated, 3 lookups) | 4,396 to 9,143 | 9 to 16 | over 99% fewer |
| Outline a file (estimated, 2 lookups) | 3,787 to 9,143 | 323 to 737 | about 92% fewer |
| Audit script on a sample project (estimated) | about 84,000 to read the log and `CLAUDE.md` whole | 342 | over 99% fewer |

The estimated rows assume Claude would have read those files whole. In the live audits, Claude without Bandana did not do that, so treat them as upper limits.

### Layer 3: whole sessions

Averages per session:

| | A: Baseline | A: Guard | B: Baseline | B: Guard + Reuse |
|:-|:-|:-|:-|:-|
| Pairs | 8 | 8 | 6 | 6 |
| Hidden grade | 20/20 in all | 20/20 in all | 17/17 in 5, 15/17 in 1 | 17/17 in all |
| Input tokens | 20 | 22 | 30 | 46 |
| Output tokens | 12,274 | 11,242 | 8,426 | 12,575 |
| Cache creation | 35,780 | 35,893 | 29,452 | 52,839 |
| Cache read | 356,770 | 404,791 | 545,732 | 735,729 |
| **Total tokens** | **404,843** | **451,947** | **583,640** | **801,189** |
| Main requests | 10.0 | 10.8 | 15.2 | 17.0 |
| Wall time | 70.4 s | 69.3 s | 81.9 s | 114.6 s |
| **Cost (USD)** | **0.01686** | **0.01685** | **0.01556** | **0.02300** |

| Difference | Total tokens | Cost |
|:-|:-|:-|
| Scenario A, Guard against Baseline | +11.6% | -0.1% |
| Scenario B, Guard + Reuse against Baseline | +37.3% | +47.8% |

Pair by pair, total tokens in A ran from 21.9% fewer to 73.6% more. In B they ran from 0.8% fewer to 99.0% more. **Scenario A is therefore a tie:** the spread is larger than the difference. In Scenario B, cost was higher in all 6 pairs.

### Fixed prompt and variable tokens

One request that only answers "OK" uses 23,378 tokens without Bandana and 25,529 with it. The table multiplies that by the main requests.

| | A: Baseline | A: Guard | B: Baseline | B: Guard + Reuse |
|:-|:-|:-|:-|:-|
| Fixed prompt | 233,780 | 274,437 | 354,566 | 433,993 |
| Everything else | 171,063 | 177,510 | 229,074 | 367,196 |
| Fixed share | 58% | 61% | 61% | 54% |

### Verdict on 98%

**A 98% saving is real for some single outputs and does not hold for a session.** Even a tool that removed every variable token would have saved 42% of Scenario A, because 58% was the fixed prompt.

What holds the session figure down:

1. **The fixed prompt.** About 23,400 tokens are sent with every request, and Bandana cannot shrink them. It adds about 2,151.
2. **Little tool output to trim.** Scenario A had about 7,400 estimated tokens of tool output in total. Shrink fired once or twice per session.
3. **Failed commands are not trimmed.** The longest logs often come from failures.
4. **Outputs above about 30,000 characters are saved by Claude Code first**, so shrink never sees them.
5. **Troopers bring their own prompt.** A trooper audit used about 21,400 tokens by itself, plus main-chat requests to start it and show its report.
6. **Persona text.** It adds 563 to 1,108 tokens per request.

### Earlier Sonnet result

An earlier build was tested with 3 Sonnet pairs on the Scenario A task. It used 17.1% fewer tokens at 11.3% lower cost. That was a different build and model, so it is not combined with the figures here. Its raw logs are not in the repository.

## 5. Limits, edge cases and when not to use it

- Results are for one small project, two scenarios and one model. A project with heavy, repetitive output could do better.
- **Scenario B overstates the cost of troopers.** The strip button starts a trooper directly. The test had to ask the main chat to start it, which adds main requests. The strip itself was not measured in a paired session.
- Reuse needed a transcript that these runs do not keep, so it was rebuilt from the session output before each check.
- Scenario B repeats the unchanged audit once. More repeats without edits would favour reuse.
- Layer 1 and the lookup rows use characters divided by 4 in place of a tokenizer.
- Grades near the maximum on both sides mean the tasks were too easy to show a quality difference.
- Do not quote a Layer 1 percentage as a session saving.
