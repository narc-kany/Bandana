// Bandana for OpenClaw. Every decision comes from hooks/bandana-harness-adapter.js.
import { createRequire } from 'node:module';

const { ask } = createRequire(import.meta.url)('../hooks/bandana-harness-client.js');
const ASK = 'openclaw';

export function register(api) {
  const started = new Set();
  const where = (event = {}, ctx = {}) => ({ sessionKey: ctx.sessionKey || event.sessionKey, cwd: ctx.workspaceDir || process.cwd() });

  api.on('before_tool_call', async (event, ctx) => {
    const { decision, reason } = await ask(ASK, 'pre-tool', { toolName: event.toolName, params: event.params, ...where(event, ctx) });
    return decision === 'deny' ? { block: true, blockReason: reason } : undefined;
  });
  api.on('after_tool_call', async (event, ctx) => {
    await ask(ASK, 'post-tool', { toolName: event.toolName, params: event.params, result: event.result, error: event.error, ...where(event, ctx) });
  });
  api.on('before_prompt_build', async (event, ctx) => {
    const at = where(event, ctx);
    const first = !started.has(at.sessionKey);
    started.add(at.sessionKey);
    const said = [first ? await ask(ASK, 'session-start', at) : {}, await ask(ASK, 'prompt', { prompt: event.prompt, ...at })];
    const text = said.map((one) => one.context).filter(Boolean).join('\n\n');
    return text ? { prependContext: text } : undefined;
  });
  api.on('agent_end', async (event, ctx) => { await ask(ASK, 'stop', where(event, ctx)); });
}

export default { id: 'bandana', name: 'Bandana', register };
