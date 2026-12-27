#!/usr/bin/env node
// bandana — troopers: the three subagents in agents/ (scout, builder, reviewer).
//
// Claude Code loads agents/*.md from the plugin root and names them
// bandana:trooper-<role>; SubagentStart reports that name as agent_type.
// The scout and the reviewer carry their own output contract, so the subagent
// hook injects nothing into them; the builder writes code, so it gets the
// bandana rules, but no persona (its receipt format is its voice).

const fs = require('fs');
const path = require('path');

const GUIDE_PATH = path.join(__dirname, 'troopers-guide.md');
// Optional plugin namespace ("bandana:"), then the trooper name.
const TROOPER_RE = /^(?:[a-z0-9_.-]+:)?trooper-(scout|builder|reviewer)$/i;

// 'scout' | 'builder' | 'reviewer', or null for any other agent.
function trooperRole(agentType) {
  const match = String(agentType || '').trim().match(TROOPER_RE);
  return match ? match[1].toLowerCase() : null;
}

function getTroopersGuide() {
  try {
    return fs.readFileSync(GUIDE_PATH, 'utf8')
      .replace(/^﻿/, '')
      .replace(/^\s*<!--[\s\S]*?-->\s*/, '') // attribution: for readers of the file, not the model
      .trim();
  } catch (e) {
    return '';
  }
}

module.exports = { getTroopersGuide, trooperRole };
