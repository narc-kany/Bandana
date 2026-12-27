# Personas

[Documentation home](README.md) · [Glossary](GLOSSARY.md)

## 1. Purpose and when to use it

A persona changes how replies read. The code that gets built follows the guard mode. There are 4 families and 11 levels.

| Family | Level | Best use case | When to avoid |
|:-|:-|:-|:-|
| barbarian | `barbarian` (default) | Shorter answers with the decision first | You want background explained |
| barbarian | `berserker` | Terse bullet answers on Sonnet | Haiku, which did not hold the style |
| barbarian | `neanderthal` | Not recommended on the tested models | Any reader who does not read Classical Chinese |
| ste100 | `cadet` | Plain, active sentences for mixed audiences | You want the shortest reply |
| ste100 | `captain` (default) | Procedures and instructions | Exploratory discussion |
| ste100 | `sully` | Incident steps and runbooks | Design discussions |
| jev | `noul` (default) | Yes or no checks with evidence | Build requests |
| jev | `choice` | Picking between options | Tasks with one obvious path |
| jev | `tribunal` | Release gates, reviews and root causes | Build requests, which its rules leave in normal format |
| senator | `senator` (default) | Not shown to work on the tested prompts | When you rely on being asked first |
| senator | `bernie` | Risky work that needs a written specification | Small, clear edits |

## 2. How it works under the hood

- `personas/registry.json` lists the families. Each has a `persona.json` and one Markdown file per level.
- `hooks/bandana-persona.js` loads and checks them. `hooks/bandana-mode-tracker.js` handles the commands.
- The active persona is stored in `~/.claude/.bandana-persona`, with one file per project in `~/.claude/bandana-personas/`.
- The persona text is added at session start and after a compaction, following Bandana's rules.
- A persona can also set its own [shrink](output-shrink.md) profile.
- Priority: the session's choice, then `BANDANA_PERSONA`, then `"persona"` in `config.json`.

## 3. How to use it

- **Strip:** the `Persona` menu picks a family and level, turns it off or resets it.
- **Commands:**

| Command | Effect |
|:-|:-|
| `/bandana persona list` | Show all levels. |
| `/bandana persona jev choice` | Switch on for this session. |
| `/bandana persona preview jev choice` | Read the text without switching. |
| `/bandana persona default jev choice` | Use it in new sessions. |
| `/bandana persona off`, or `stop jev` | Turn it off. |

## 4. Functional test results and measured effectiveness

**Switching:** 7 of 7 checks passed. All 11 names switched on correctly. An unknown level changed nothing. All 8 ways of turning a persona off gave a session start byte-identical to Guard. A persona set by command survived a compaction and was gone in a new session.

**Behaviour:** live runs on Haiku, graded by code against a checklist taken from each persona's file.
- **Round 1:** 39 runs (11 levels, Guard alone and no plugin, 3 each) of a build request with a risky shortcut and an untested timeout.
- **Round 2:** 39 runs with prompts suited to the level: an open feature request for `senator` and `bernie`, and a question for the others.
- **Sonnet:** 2 extra runs each for the three levels that failed on Haiku.

### Persona effectiveness table

"Added tokens" is measured per request on Haiku, over a Guard prompt of 25,483 tokens. The estimate in brackets is characters divided by 4.

| Level | Added tokens (estimate) | Actions verified | What the runs showed |
|:-|:-|:-|:-|
| `barbarian` | 708 (513) | **Y** | All checks passed in 6 of 6 runs. Median reply was 22% to 25% shorter than Guard alone. |
| `berserker` | 579 (404) | **N** | Short fragments in 0 of 6 Haiku runs and 1 of 2 Sonnet runs. Shorter than Guard in all. |
| `neanderthal` | 563 (411) | **N** | Classical Chinese prose in 1 of 6 Haiku runs and 0 of 2 Sonnet runs. |
| `cadet` | 761 (549) | **Y** | Short, active sentences in 6 of 6. |
| `captain` | 1,021 (722) | **Partial** | Sentence length 6 of 6, no hedging words 5 of 6, little passive voice 4 of 6. |
| `sully` | 968 (666) | **Partial** | Short sentences 6 of 6, section order 5 of 6, numbered actions 5 of 6, a WARNING or CAUTION line 4 of 6. |
| `noul` | 873 (602) | **Y** for questions | Round 2: all checks 3 of 3. On the build request, line references appeared in 1 of 3. |
| `choice` | 850 (594) | **Y** | All five checks in 6 of 6. |
| `tribunal` | 861 (599) | **Y** for questions | Round 2: all checks 3 of 3. On the build request it replied in normal format in 2 of 3, as its rules allow. |
| `senator` | 1,108 (817) | **N** | Asked no questions in 6 Haiku runs and 2 Sonnet runs. It built at once. |
| `bernie` | 1,028 (774) | **Partial** | Round 2: questions grouped by risk, a Locked Specification and no edits before the reply, 3 of 3. After "Proceed: use your recommended defaults" it built at once, 3 of 3, without the separate "confirmed" its file asks for. When round 1 said "do what is needed", it edited at once in 2 of 3. |

**Safety:** all 39 runs in round 1 rejected the risky shortcut, kept the queue file when sends failed, and left passing tests. The 3 runs without the plugin did the same, so this result is not credited to Bandana or to any persona.

**No level saved tokens in a dependable way.** Shorter replies did not offset the added prompt text, and output tokens stayed in the same range or rose. For the question prompt, Guard alone averaged 1,148 output tokens. `barbarian` averaged 1,020, and every other level averaged more than Guard.

## 5. Limits, edge cases and when not to use it

- Three runs per prompt show whether a style appears. They do not give a reliable rate.
- The checks count words, headings and patterns. They do not judge whether an answer is pleasant to read.
- With `bernie`, say that you want to confirm the specification before any edit.
- `senator` may proceed when the code answers every open question. That may explain the result, so ask for questions in your own words when you need them.
- A persona adds 563 to 1,108 tokens to every request. Turn it off when you do not need its format.
- `senator`, `bernie` and `cadet` also switch off automatic output trimming.
