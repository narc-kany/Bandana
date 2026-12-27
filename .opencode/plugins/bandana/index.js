// Bandana for OpenCode 1 (server) and OpenCode 2 (setup). Every decision comes from hooks/bandana-harness-adapter.js.
import { createRequire } from 'node:module';

const { ask } = createRequire(import.meta.url)('../../../hooks/bandana-harness-client.js');
const ASK = 'opencode';

async function guard(payload) {
  const { decision, reason } = await ask(ASK, 'pre-tool', payload);
  if (decision === 'deny') throw new Error(reason);
}

async function server({ directory } = {}) {
  const cwd = directory || process.cwd();
  const rules = new Map(); // by session: the text of its start
  const start = (sessionID) => {
    if (!rules.has(sessionID)) rules.set(sessionID, ask(ASK, 'session-start', { sessionID, cwd }));
    return rules.get(sessionID);
  };
  return {
    'tool.execute.before': (input, output) => guard({ tool: input.tool, args: output.args, sessionID: input.sessionID, cwd }),
    'tool.execute.after': async (input, output) => {
      const said = await ask(ASK, 'post-tool', { tool: input.tool, args: input.args, result: output.output, exitCode: output.metadata?.exit, sessionID: input.sessionID, cwd });
      if (said.output) output.output = said.output;
    },
    'experimental.chat.system.transform': async (input, output) => {
      const { context } = await start(input.sessionID || '');
      if (context) output.system.push(context);
    },
    'chat.message': async (input, output) => {
      const prompt = (output.parts || []).filter((p) => p.type === 'text' && !p.synthetic).map((p) => p.text).join('\n');
      const { context } = await ask(ASK, 'prompt', { prompt, sessionID: input.sessionID, cwd });
      const text = (output.parts || []).find((p) => p.type === 'text');
      if (context && text) text.text += '\n\n' + context;
    },
    event: async ({ event }) => {
      if (event.type === 'session.deleted') rules.delete(event.properties?.info?.id);
      if (event.type === 'session.idle') await ask(ASK, 'stop', { sessionID: event.properties?.sessionID, cwd });
    },
  };
}

// tradeoff: on OpenCode 2 this guards and records tool calls, and the rules come from AGENTS.md. Add a prompt hook once
// one is tried on a live version 2.
async function setup(ctx) {
  const cwd = ctx.location?.directory || process.cwd();
  await ctx.tool.hook('execute.before', (event) => guard({ tool: event.tool, input: event.input, sessionID: event.sessionID, cwd }));
  await ctx.tool.hook('execute.after', async (event) => {
    await ask(ASK, 'post-tool', { tool: event.tool, input: event.input, error: event.error?.message, sessionID: event.sessionID, cwd });
  });
}

export default { id: 'bandana', server, setup };
