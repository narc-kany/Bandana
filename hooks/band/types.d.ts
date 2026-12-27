// The band's state, kept by Claude Code between draws and reloads.

// The last test run seen: never ran, passed, failed, or ran before the latest edit.
export type Tests = { state: 'none' | 'pass' | 'fail' | 'stale'; passed?: number; failed?: number }

export type Tokens = Record<'input' | 'output' | 'cacheRead' | 'cacheWrite', number>

// Prompt tokens of one main turn, by how they were billed.
export type CacheTurn = Record<'input' | 'read' | 'write', number>

// One trooper run, as the mod saw it start and end.
export type Trooper = { id: string; role: string; job?: 'review' | 'debt' | 'audit' | 'build'; resolve?: boolean; task: string; step: string; started: number; ended: number | null; status: 'running' | 'done' | 'failed' | 'stopped' }

export type Panel = '' | 'mode' | 'persona' | 'troopers' | 'tools' | 'details'

export type Session = {
  session: string // its id
  project: string
  transcript: string // path of the file, '' until it is found
  name: string
  firstPrompt: string // the first one worth reading as a name
  level: string
  model: string
  late: boolean // the band loaded after the session had already run: tokens and agent time count from then
  unread: boolean // the session's earlier row could not be read at start, so the counts are only what came after it
}

export type Spending = {
  cost: number // the session's total at the last look, which the next turn's cost is measured from
  spent: number // this task's part of it
  turns: number
  turnCosts: number[]
  busyMs: number
  tokens: Tokens
  split: boolean // whether the tokens were counted by kind; false once the total came from the ledger
  shrunk: number // Bash output tokens the shrink hook kept out of context this task (estimate)
  cache: CacheTurn[] // the last main turns, newest last
  cacheSkip: boolean // leave out the next turn, which writes the cache afresh after a start, resume or compaction
}

// Definitions by name, and the places that still call a removed one as file:line.
export type Code = { created: string[]; reused: string[]; removed: string[]; openCallers: string[]; tests: Tests }

export type Strip = {
  panel: Panel // the one panel open under the strip; '' when closed
  troopers: Trooper[] // started in this session
  confirm: { id: string; shortId: string; session: string } | null // the checkpoint a Rollback press asks about, until confirmed or cancelled
  // A button found an earlier result that still holds: the strip asks before starting anything.
  ask: { job: 'review' | 'debt' | 'audit'; runId: string; ageMs: number; files: string[]; delta: boolean; summary: string; session: string } | null
  rev: number // raised to draw again after a checkpoint command ends
}

export type Band = Session & Spending & Code & Strip

declare module 'claude-code' {
  interface PluginState { bandana: { band: Band } }
}