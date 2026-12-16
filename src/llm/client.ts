import { chat } from '@forge/llm';
import { extractJson } from '../lib/json';
import { log } from '../lib/log';

/** Call a Forge-hosted model and parse a JSON object from its reply. */
export async function completeJson(model: string, system: string, user: string, maxTokens = 4000): Promise<unknown> {
  const started = Date.now();
  const res = await chat({
    model,
    max_completion_tokens: maxTokens,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  });
  const content = res.choices[0]?.message.content;
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((p) => ('text' in p && typeof p.text === 'string' ? p.text : '')).join('')
        : '';
  log.info('llm.call', { model, ms: Date.now() - started, usage: res.usage });
  return extractJson(text);
}
