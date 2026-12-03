/* =============================================================================
   AI BACKUPS
   Gemini (the user's own key) is the main AI. When it is missing or fails,
   text-only features try, in order:
     1. Groq: the user's own free Groq key.
     2. OpenRouter, free models only, with the user's own free OpenRouter key:
        free DeepSeek models first whenever OpenRouter offers them, otherwise its other
        free models. (DeepSeek's own API is paid, so it is not used.) Internally "deepseek".
     3. Chrome's built-in AI (Gemini Nano): runs on the user's own computer, free,
        no key, Chrome desktop only. Small model, so answers are simpler.
   Groq and OpenRouter take OpenAI-style requests straight from the browser.
   Nothing here goes through PSX Tracker's servers and nothing costs the app owner.
   ============================================================================= */

const clean = (value: string | null) => value ? value.replace(/[^\x00-\x7F]/g, '').trim() || null : null;
let groqKey: string | null = null;
let deepseekKey: string | null = null;
export function setGroqApiKey(value: string | null) { groqKey = clean(value); }
export const getGroqApiKey = () => groqKey;
/** The user's OpenRouter key, used only for OpenRouter's free models (DeepSeek first when free). */
export function setDeepSeekApiKey(value: string | null) { deepseekKey = clean(value); }
export const getDeepSeekApiKey = () => deepseekKey;

export type AiProvider = 'gemini' | 'groq' | 'deepseek' | 'chrome';
export const PROVIDER_NAME: Record<AiProvider, string> = { gemini: 'Gemini', groq: 'Groq', deepseek: 'OpenRouter (free)', chrome: "Chrome's built-in AI" };

/** Groq models, best first. Retired or unavailable ones are skipped for the session. */
export const GROQ_MODELS = ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant'];
/** Used when OpenRouter's live model list can't be read: its free auto-pick (free models only). */
export const DEEPSEEK_MODELS = ['openrouter/free'];

export type RemoteAi = 'groq' | 'deepseek';
const REMOTE: Record<RemoteAi, { url: string; key: () => string | null; where: string; prefix: string }> = {
  groq: { url: 'https://api.groq.com/openai/v1/chat/completions', key: () => groqKey, where: 'Groq', prefix: 'gsk_' },
  deepseek: { url: 'https://openrouter.ai/api/v1/chat/completions', key: () => deepseekKey, where: 'OpenRouter', prefix: 'sk-or-' },
};
export const hasRemoteKey = (p: RemoteAi) => !!REMOTE[p].key();

const dead = new Set<string>();
const MAX_WAIT_MS = 15000;
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

// OpenRouter lists its models. Only FREE ones (price 0) are ever used, so the user is never charged:
// free DeepSeek models first (OpenRouter offers them on and off), then OpenRouter's free auto-pick,
// then its other free text models. Read once per session.
const FREE_ROUTER = 'openrouter/free';
let freeModels: Promise<{ all: string[]; tools: string[] }> | null = null;
export function pickFreeModels(data: any[]): { all: string[]; tools: string[] } {
  const free = (data || []).filter((m: any) => Number(m?.pricing?.prompt) === 0 && Number(m?.pricing?.completion) === 0 && Number(m?.pricing?.request || 0) === 0
    && (!m?.architecture?.output_modalities || m.architecture.output_modalities.includes('text')) && !/lyria|image|tts|audio/i.test(String(m?.id)));
  const rank = (id: string) => id.startsWith('deepseek/') ? 0 : id === FREE_ROUTER ? 1 : 2;
  const sorted = free.sort((a: any, b: any) => rank(a.id) - rank(b.id) || Number(b.context_length || 0) - Number(a.context_length || 0));
  const all: string[] = sorted.map((m: any) => String(m.id));
  const tools: string[] = sorted.filter((m: any) => (m.supported_parameters || []).includes('tools')).map((m: any) => String(m.id));
  return { all: all.slice(0, 6), tools: tools.slice(0, 6) };
}
const deepseekModels = () => freeModels ??= fetch('https://openrouter.ai/api/v1/models')
  .then(r => r.ok ? r.json() : Promise.reject(new Error('list')))
  .then(d => { const p = pickFreeModels(d?.data); return p.all.length ? p : { all: DEEPSEEK_MODELS, tools: DEEPSEEK_MODELS }; })
  .catch(() => { freeModels = null; return { all: DEEPSEEK_MODELS, tools: DEEPSEEK_MODELS }; });

/** Gemini's schema (Type.OBJECT etc.) → the JSON Schema the other AIs expect. */
export function toJsonSchema(s: any): any {
  if (Array.isArray(s)) return s.map(toJsonSchema);
  if (!s || typeof s !== 'object') return s;
  const out: any = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'type' && typeof v === 'string') out.type = v.toLowerCase();
    else if (k === 'properties' && v && typeof v === 'object') out.properties = Object.fromEntries(Object.entries(v).map(([p, d]) => [p, toJsonSchema(d)]));
    else if (k === 'items') out.items = toJsonSchema(v);
    else if (['description', 'enum', 'required'].includes(k)) out[k] = v;
  }
  if (out.type === 'object' && !out.properties) out.properties = {};
  return out;
}

/** Reads a JSON object out of an answer, ignoring thinking notes and ``` fences. */
export function extractJson(text: string): any {
  const t = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  try { return JSON.parse(t); } catch { /* Look for the object inside the text. */ }
  const start = t.indexOf('{'), end = t.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(t.slice(start, end + 1)); } catch { /* Fall through to the plain error. */ }
  }
  throw new Error('The AI did not answer in the expected format. Try again.');
}

export interface ChatMessage { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: any[]; tool_call_id?: string }

/** One chat call to Groq or DeepSeek, trying models in order. Throws a plain-English error when none works. */
export async function remoteChat(provider: RemoteAi, messages: ChatMessage[], opts: { json?: boolean; tools?: any[]; preferred?: string; signal?: AbortSignal } = {}): Promise<{ message: ChatMessage; model: string }> {
  const cfg = REMOTE[provider], key = cfg.key();
  if (!key) throw new Error(`No ${PROVIDER_NAME[provider]} key. Add one in Settings → API Keys.`);
  const list = provider === 'groq' ? GROQ_MODELS : (await deepseekModels())[opts.tools?.length ? 'tools' : 'all'];
  const order = [...new Set([...(opts.preferred ? [opts.preferred] : []), ...list])].filter(m => !dead.has(m));
  if (!order.length) throw new Error(`${cfg.where} has no free model left for today.`);
  let waitSeen: number | null = null, last = '';
  for (const model of order) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let res: Response;
      try {
        res = await fetch(cfg.url, {
          method: 'POST', signal: opts.signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, ...(provider === 'deepseek' ? { 'X-Title': 'PSX Tracker' } : {}) },
          body: JSON.stringify({
            model, messages, temperature: 0.3,
            // Free OpenRouter hosts often refuse a forced JSON mode, so DeepSeek is asked for JSON in words instead.
            ...(opts.json && provider === 'groq' ? { response_format: { type: 'json_object' } } : {}),
            ...(opts.tools?.length ? { tools: opts.tools, tool_choice: 'auto' } : {}),
          }),
        });
      } catch (e: any) {
        if (e?.name === 'AbortError') throw e;
        throw new Error(`Could not reach ${cfg.where}. Check your internet connection.`);
      }
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const message = data?.choices?.[0]?.message;
        if (!message || (!message.content && !message.tool_calls?.length)) { last = 'It sent an empty answer.'; break; }
        return { message, model };
      }
      const body = await res.text().catch(() => '');
      last = body.slice(0, 200);
      if (res.status === 401 || res.status === 403) throw new Error(`Your ${cfg.where} key was refused. Check it in Settings → API Keys (keys start with ${cfg.prefix}).`);
      if (res.status === 429) {
        const after = Number(res.headers.get('retry-after'));
        const ms = Number.isFinite(after) && after > 0 ? after * 1000 : null;
        waitSeen = ms ?? waitSeen;
        if (attempt === 0 && ms && ms <= MAX_WAIT_MS) { await sleep(ms + 300); continue; }
        if (/per.?day|tpd|rpd/i.test(body)) dead.add(model);
        break;
      }
      if (res.status === 402 || res.status === 404 || /decommission|not found|does not exist|model_not_found|no endpoints/i.test(body)) { dead.add(model); break; }
      if (res.status >= 500 && attempt === 0) { await sleep(1500); continue; }
      break; // 400 (e.g. a failed tool call) or other: try the next model
    }
  }
  if (waitSeen != null) throw new Error(`${cfg.where} is busy for your key right now. Wait about ${Math.ceil(waitSeen / 1000)}s and try again.`);
  throw new Error(`${cfg.where} could not answer. ${last}`.trim());
}

/* --------------------------- Chrome's built-in AI --------------------------- */

const chromeApi = (): any => (globalThis as any).LanguageModel ?? (globalThis as any).ai?.languageModel ?? null;
const CHROME_OPTS = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };

/** 'ready', 'download' (Chrome will download the model, about 2 GB, on first use) or 'no'. */
export async function chromeAiStatus(): Promise<'ready' | 'download' | 'no'> {
  const api = chromeApi();
  if (!api) return 'no';
  try {
    const a = api.availability ? await api.availability(CHROME_OPTS) : (await api.capabilities?.())?.available;
    if (a === 'available' || a === 'readily') return 'ready';
    if (a === 'downloadable' || a === 'downloading' || a === 'after-download') return 'download';
  } catch { /* Treated as not available. */ }
  return 'no';
}

/** One prompt to Chrome's built-in AI. `schema` (JSON Schema) makes it answer in that shape. */
export async function chromePrompt(system: string, prompt: string, schema?: any): Promise<string> {
  const api = chromeApi();
  if (!api || (await chromeAiStatus()) === 'no') throw new Error("Chrome's built-in AI is not available in this browser.");
  let session: any;
  try {
    session = await api.create({ ...CHROME_OPTS, initialPrompts: [{ role: 'system', content: system }] });
  } catch {
    throw new Error("Chrome's built-in AI could not start. It may still be downloading: try again in a few minutes.");
  }
  try {
    const quota = session.contextWindow ?? session.inputQuota;
    const used = session.contextUsage ?? session.inputUsage ?? 0;
    const measure = session.measureContextUsage ?? session.measureInputUsage;
    const need = measure ? await Promise.resolve(measure.call(session, prompt)).catch(() => null) : null;
    if (quota && need != null && used + need > quota) throw new Error("This request is too large for Chrome's built-in AI. Add a Gemini, Groq or OpenRouter key for this one.");
    return String(await session.prompt(prompt, schema ? { responseConstraint: schema } : undefined));
  } finally {
    session.destroy?.();
  }
}

/* ------------------------------ JSON with backups ----------------------------- */

export const NO_AI_MESSAGE = 'No AI is set up. Add a free Gemini key (or a Groq or OpenRouter key as a backup) in Settings → API Keys, or use Chrome on a computer for its built-in AI.';

/**
 * Runs a JSON task on Gemini, then Groq, then DeepSeek, then Chrome's built-in AI.
 * `gemini` is the existing Gemini call (null when there is no Gemini key); it returns the JSON text.
 */
export async function jsonWithBackups(task: {
  system: string; prompt: string; schema: any;
  gemini: (() => Promise<{ text: string; model: string }>) | null;
}): Promise<{ data: any; provider: AiProvider; model: string; note?: string }> {
  const errors: string[] = [], failed: string[] = [];
  const note = (by: AiProvider) => failed.length ? `${failed.join(' and ')} could not answer, so ${PROVIDER_NAME[by]} did.` : undefined;
  if (task.gemini) {
    try { const r = await task.gemini(); return { data: extractJson(r.text), provider: 'gemini', model: r.model }; }
    catch (e: any) { errors.push(`Gemini: ${e?.message || e}`); failed.push('Gemini'); }
  }
  const schema = toJsonSchema(task.schema);
  for (const provider of ['groq', 'deepseek'] as const) {
    if (!hasRemoteKey(provider)) continue;
    try {
      const { message, model } = await remoteChat(provider, [
        { role: 'system', content: `${task.system}\nAnswer with one JSON object only, no other text, matching this JSON Schema:\n${JSON.stringify(schema)}` },
        { role: 'user', content: task.prompt },
      ], { json: true });
      return { data: extractJson(String(message.content || '')), provider, model, note: note(provider) };
    } catch (e: any) { errors.push(`${PROVIDER_NAME[provider]}: ${e?.message || e}`); failed.push(PROVIDER_NAME[provider]); }
  }
  if ((await chromeAiStatus()) !== 'no') {
    try {
      const text = await chromePrompt(task.system, task.prompt, schema);
      return { data: extractJson(text), provider: 'chrome', model: 'Gemini Nano', note: "Answered by Chrome's built-in AI on your computer: a small model, so treat it as a rough first look." };
    } catch (e: any) { errors.push(`Chrome AI: ${e?.message || e}`); }
  }
  if (!errors.length) throw new Error(NO_AI_MESSAGE);
  throw new Error(errors.join(' · '));
}
