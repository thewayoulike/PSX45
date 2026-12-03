import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractJson, jsonWithBackups, pickFreeModels, setDeepSeekApiKey, setGroqApiKey, toJsonSchema } from './aiBackup';

const ok = (content: string) => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }), { status: 200 });
const schema = { type: 'OBJECT', properties: { overview: { type: 'STRING' } }, required: ['overview'] };
const task = (gemini: any = null) => ({ system: 'Rank.', prompt: 'DATA {}', schema, gemini });

describe('AI backups', () => {
  beforeEach(() => { setGroqApiKey(null); setDeepSeekApiKey(null); vi.unstubAllGlobals(); });
  afterEach(() => { delete (globalThis as any).LanguageModel; });

  it("turns Gemini's schema into plain JSON Schema", () => {
    expect(toJsonSchema(schema)).toEqual({ type: 'object', properties: { overview: { type: 'string' } }, required: ['overview'] });
  });

  it('reads JSON wrapped in thinking notes or code fences', () => {
    expect(extractJson('<think>hmm</think>\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('uses Groq when Gemini fails', async () => {
    setGroqApiKey('gsk_test');
    const fetch = vi.fn(async () => ok('{"overview":"from groq"}'));
    vi.stubGlobal('fetch', fetch);
    const r = await jsonWithBackups(task(async () => { throw new Error('quota'); }));
    expect(r.provider).toBe('groq');
    expect(r.data.overview).toBe('from groq');
    expect(r.note).toMatch(/Gemini could not answer, so Groq did/);
    expect(String((fetch.mock.calls[0] as any[])[0])).toContain('api.groq.com');
  });

  it('falls through to OpenRouter free models when Groq refuses the key', async () => {
    setGroqApiKey('gsk_bad'); setDeepSeekApiKey('sk-or-test');
    const fetch = vi.fn(async (url: string, init?: any) => {
      if (url.includes('api.groq.com')) return new Response('{"error":"invalid key"}', { status: 401 });
      if (url.endsWith('/models')) return new Response(JSON.stringify({ data: [
        { id: 'deepseek/deepseek-chat:free', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] },
        { id: 'deepseek/deepseek-chat', pricing: { prompt: '0.0000003', completion: '0.000001' } },
      ] }), { status: 200 });
      expect(JSON.parse(init.body).model).toBe('deepseek/deepseek-chat:free'); // never a paid model
      return ok('Here you go: {"overview":"from deepseek"}');
    });
    vi.stubGlobal('fetch', fetch);
    const r = await jsonWithBackups(task());
    expect(r.provider).toBe('deepseek');
    expect(r.data.overview).toBe('from deepseek');
  });

  it('OpenRouter: only free models, DeepSeek first when free, never music or paid models', () => {
    const free = { prompt: '0', completion: '0' }, paid = { prompt: '0.0000003', completion: '0.000001' };
    const pick = pickFreeModels([
      { id: 'google/gemma-4-31b-it:free', pricing: free, supported_parameters: ['tools'], context_length: 262144 },
      { id: 'openrouter/free', pricing: free, supported_parameters: ['tools'], context_length: 200000 },
      { id: 'google/lyria-3-pro-preview', pricing: free },
      { id: 'deepseek/deepseek-v4-flash', pricing: paid, supported_parameters: ['tools'] },
      { id: 'deepseek/deepseek-v4-flash:free', pricing: free, supported_parameters: [] },
    ]);
    expect(pick.all).toEqual(['deepseek/deepseek-v4-flash:free', 'openrouter/free', 'google/gemma-4-31b-it:free']);
    expect(pick.tools).toEqual(['openrouter/free', 'google/gemma-4-31b-it:free']);
  });

  it("uses Chrome's built-in AI when no key works", async () => {
    (globalThis as any).LanguageModel = {
      availability: async () => 'available',
      create: async () => ({ inputQuota: 5000, measureInputUsage: async () => 100, prompt: async () => '{"overview":"from chrome"}', destroy() {} }),
    };
    const r = await jsonWithBackups(task());
    expect(r.provider).toBe('chrome');
    expect(r.data.overview).toBe('from chrome');
  });

  it('explains how to set up an AI when none is available', async () => {
    await expect(jsonWithBackups(task())).rejects.toThrow(/No AI is set up/);
  });
});
