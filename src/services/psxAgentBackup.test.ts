import { describe, expect, it, vi } from 'vitest';
import { runAgent } from './psxAgent';
import { setGroqApiKey } from './aiBackup';

const ctx: any = { holdings: [], stats: {}, realizedTrades: [], transactions: [] };
const reply = (message: any) => new Response(JSON.stringify({ choices: [{ message }] }), { status: 200 });

describe('PSX Assistant backups', () => {
  it('runs its tools through Groq when there is no Gemini key', async () => {
    setGroqApiKey('gsk_test');
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body); bodies.push(body);
      return bodies.length === 1
        ? reply({ role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_portfolio_summary', arguments: '{}' } }] })
        : reply({ role: 'assistant', content: 'Your portfolio is empty.' });
    }));
    const seen: string[] = [];
    const r = await runAgent('', [], 'How am I doing?', ctx, t => seen.push(t));
    expect(r.text).toBe('Your portfolio is empty.');
    expect(r.via).toBe('Answered by Groq.');
    expect(seen).toEqual(['get_portfolio_summary']);
    expect(bodies[0].tools.length).toBeGreaterThan(10);
    expect(bodies[1].messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1' });
    vi.unstubAllGlobals(); setGroqApiKey(null);
  });
});
