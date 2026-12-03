import React, { useState, useEffect } from 'react';
import { X, Key, ShieldCheck, Lock, ExternalLink, Save, Chrome } from 'lucide-react';
import { chromeAiStatus } from '../services/aiBackup';

interface ApiKeyManagerProps {
  isOpen: boolean;
  onClose: () => void;
  apiKey: string;
  groqKey?: string;
  deepseekKey?: string;
  onSave: (geminiKey: string, groqKey: string, deepseekKey: string) => void;
  isDriveConnected: boolean;
}

export const ApiKeyManager: React.FC<ApiKeyManagerProps> = ({
  isOpen, onClose, apiKey, groqKey = '', deepseekKey = '', onSave, isDriveConnected,
}) => {
  const [inputGeminiKey, setInputGeminiKey] = useState(apiKey);
  const [inputGroqKey, setInputGroqKey] = useState(groqKey);
  const [inputDeepseekKey, setInputDeepseekKey] = useState(deepseekKey);
  const [chromeAi, setChromeAi] = useState<'ready' | 'download' | 'no' | null>(null);

  useEffect(() => {
    setInputGeminiKey(apiKey);
  }, [apiKey]);
  useEffect(() => {
    setInputGroqKey(groqKey);
  }, [groqKey]);
  useEffect(() => {
    setInputDeepseekKey(deepseekKey);
  }, [deepseekKey]);
  useEffect(() => {
    if (isOpen) void chromeAiStatus().then(setChromeAi);
  }, [isOpen]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(inputGeminiKey.trim(), inputGroqKey.trim(), inputDeepseekKey.trim());
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="mobile-dialog-overlay mobile-dialog-full fixed inset-0 bg-slate-900/40 backdrop-blur-md z-[70] flex items-start justify-center p-4 pt-20 md:pt-32 transition-opacity">
      <div role="dialog" aria-modal="true" aria-label="API Keys" className="mobile-dialog bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800/60 rounded-3xl shadow-card dark:shadow-card-dark w-full max-w-md overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200">
        <div className="p-6 border-b border-slate-100 dark:border-slate-800/60 flex justify-between items-center bg-slate-50/50 dark:bg-slate-800/20">
          <h2 className="text-xl font-display font-black text-slate-900 dark:text-white tracking-tight flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-100 dark:border-indigo-500/20 shadow-sm">
              <Key size={20} />
            </div>
            API Keys
          </h2>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-300 rounded-full transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-6 space-y-6 overflow-y-auto custom-scrollbar">
          {!isDriveConnected ? (
            <div className="bg-amber-50/50 dark:bg-amber-500/10 border border-amber-200/60 dark:border-amber-500/20 rounded-2xl p-4 flex items-start gap-3 shadow-sm">
              <Lock className="text-amber-500 dark:text-amber-400 mt-0.5" size={20} />
              <div>
                <h4 className="font-bold text-amber-800 dark:text-amber-300 text-sm">Sync Disabled</h4>
                <p className="text-xs font-medium text-amber-700/80 dark:text-amber-400/80 mt-1 leading-snug">
                  Connect Google Drive to save your AI keys on your Drive backup (your keys stay yours).
                </p>
              </div>
            </div>
          ) : (
            <div className="bg-emerald-50/50 dark:bg-emerald-500/10 border border-emerald-200/60 dark:border-emerald-500/20 rounded-2xl p-4 flex items-start gap-3 shadow-sm">
              <ShieldCheck className="text-emerald-500 dark:text-emerald-400 mt-0.5" size={20} />
              <div>
                <h4 className="font-bold text-emerald-800 dark:text-emerald-300 text-sm">Your AI keys</h4>
                <p className="text-xs font-medium text-emerald-700/80 dark:text-emerald-400/80 mt-1 leading-snug">
                  Stored on this device and backed up to your Google Drive when sync completes. PSX Tracker does not keep your key on our servers.
                </p>
              </div>
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-6">
            <div className="space-y-2">
              <div className="flex justify-between items-center mb-3">
                <label className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest flex items-center gap-1.5">
                  <Key size={14} /> Gemini AI Key
                </label>
                <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer" className="text-[10px] text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 flex items-center gap-1 font-bold transition-colors uppercase tracking-wider bg-indigo-50 dark:bg-indigo-500/10 px-2 py-1 rounded-md">
                  Get Key <ExternalLink size={10} />
                </a>
              </div>
              <input
                type="password"
                value={inputGeminiKey}
                onChange={(e) => setInputGeminiKey(e.target.value)}
                placeholder="AIzaSy..."
                disabled={!isDriveConnected}
                className="w-full bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700/60 rounded-xl px-4 py-3.5 text-slate-900 dark:text-slate-100 outline-none font-mono text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-all shadow-sm placeholder:text-slate-400 dark:placeholder:text-slate-600 disabled:opacity-50"
              />
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center mb-3">
                <label className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest flex items-center gap-1.5">
                  <Key size={14} /> Groq Key (1st backup, optional)
                </label>
                <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer" className="text-[10px] text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 flex items-center gap-1 font-bold transition-colors uppercase tracking-wider bg-indigo-50 dark:bg-indigo-500/10 px-2 py-1 rounded-md">
                  Get Key <ExternalLink size={10} />
                </a>
              </div>
              <input
                type="password"
                value={inputGroqKey}
                onChange={(e) => setInputGroqKey(e.target.value)}
                placeholder="gsk_..."
                disabled={!isDriveConnected}
                className="w-full bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700/60 rounded-xl px-4 py-3.5 text-slate-900 dark:text-slate-100 outline-none font-mono text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-all shadow-sm placeholder:text-slate-400 dark:placeholder:text-slate-600 disabled:opacity-50"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                Used only when Gemini is busy, out of free use or has no key. Free: sign in at console.groq.com, open <strong>API Keys</strong>, press <strong>Create API Key</strong> and paste it here. It works for the PSX Assistant chat and the Trading Lab's AI ranking.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center mb-3">
                <label className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest flex items-center gap-1.5">
                  <Key size={14} /> OpenRouter free AI, incl. DeepSeek (2nd backup, optional)
                </label>
                <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer" className="text-[10px] text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 flex items-center gap-1 font-bold transition-colors uppercase tracking-wider bg-indigo-50 dark:bg-indigo-500/10 px-2 py-1 rounded-md">
                  Get Key <ExternalLink size={10} />
                </a>
              </div>
              <input
                type="password"
                value={inputDeepseekKey}
                onChange={(e) => setInputDeepseekKey(e.target.value)}
                placeholder="sk-or-..."
                disabled={!isDriveConnected}
                className="w-full bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700/60 rounded-xl px-4 py-3.5 text-slate-900 dark:text-slate-100 outline-none font-mono text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-all shadow-sm placeholder:text-slate-400 dark:placeholder:text-slate-600 disabled:opacity-50"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                Tried if Gemini and Groq can't answer. It uses only OpenRouter's <strong>free</strong> models, so you are never charged: DeepSeek when OpenRouter offers it free, otherwise other free models such as Google's Gemma. Free: sign in at openrouter.ai, open <strong>Keys</strong>, press <strong>Create Key</strong> and paste it here. Free models allow a limited number of questions a day.
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/60 dark:border-slate-700/60 p-4 flex items-start gap-3">
              <Chrome className="text-slate-400 mt-0.5 shrink-0" size={18} />
              <div className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                <h4 className="font-bold text-slate-700 dark:text-slate-200 text-sm mb-1">Last backup: Chrome's built-in AI</h4>
                {chromeAi === 'ready' && <p>Ready on this computer. No key needed. If the AIs above can't answer, it gives a simpler answer from your portfolio summary (it can't see live prices or news).</p>}
                {chromeAi === 'download' && <p>Available in this browser. The first time it's used, Chrome downloads its AI (about 2 GB) in the background, then it works with no key.</p>}
                {chromeAi === 'no' && <p>Not available here. It needs Chrome on a Windows, Mac or Linux computer with enough memory; phones and other browsers don't have it.</p>}
                {chromeAi === null && <p>Checking this browser…</p>}
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={!isDriveConnected}
                className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:text-slate-500 text-white font-bold py-3.5 rounded-xl shadow-md shadow-indigo-600/20 transition-all flex items-center justify-center gap-2 hover:-translate-y-0.5 active:translate-y-0"
              >
                <Save size={18} /> Save Keys
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
