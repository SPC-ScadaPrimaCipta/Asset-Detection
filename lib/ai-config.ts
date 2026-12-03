import { pool } from '@/lib/db';
import { env } from '@/lib/env';

export type AIProvider = 'agy_headless' | 'gemini' | 'openai' | 'anthropic' | 'deepseek';

export interface AiConfig {
  provider: AIProvider;
  geminiKey: string | undefined;
  openaiKey: string | undefined;
  anthropicKey: string | undefined;
  deepseekKey: string | undefined;
  geminiModel: string;
  openaiModel: string;
  openaiBaseUrl?: string;
  anthropicModel: string;
  deepseekModel: string;
  effort?: 'low' | 'medium' | 'high' | 'xhigh';
}

let cache: { cfg: AiConfig; at: number } | null = null;
const TTL_MS = 30_000;

export function clearAiConfigCache(): void {
  cache = null;
}

export async function getAiConfig(opts?: { force?: boolean }): Promise<AiConfig> {
  if (!opts?.force && cache && Date.now() - cache.at < TTL_MS) return cache.cfg;

  try {
    const r = await pool.query(
      `SELECT ai_provider, 
              gemini_api_key, deepseek_api_key, openai_api_key, anthropic_api_key,
              gemini_model, deepseek_model, openai_model, openai_base_url, anthropic_model 
       FROM settings WHERE id=1`
    );
    const row = r.rows[0];
    if (row) {
      const rawProvider = String(row.ai_provider || '').toLowerCase();
      const provider: AIProvider = rawProvider === 'agy_headless' ? 'agy_headless' : 'agy_headless';

      const cfg: AiConfig = {
        provider,
        geminiKey: undefined,
        openaiKey: undefined,
        anthropicKey: undefined,
        deepseekKey: undefined,
        geminiModel: (row.gemini_model as string | null) || 'gemini-3.8-flash-high',
        openaiModel: (row.openai_model as string | null) || 'claude-sonnet-4-6',
        openaiBaseUrl: undefined,
        anthropicModel: (row.anthropic_model as string | null) || 'claude-sonnet-4-6',
        deepseekModel: (row.deepseek_model as string | null) || 'gpt-oss-120b-medium',
        effort: 'high',
      };
      cache = { cfg, at: Date.now() };
      return cfg;
    }
  } catch {
    // DB unavailable
  }

  const cfg: AiConfig = {
    provider: 'agy_headless',
    geminiKey: undefined,
    openaiKey: undefined,
    anthropicKey: undefined,
    deepseekKey: undefined,
    geminiModel: 'gemini-3.8-flash-high',
    openaiModel: 'claude-sonnet-4-6',
    openaiBaseUrl: undefined,
    anthropicModel: 'claude-sonnet-4-6',
    deepseekModel: 'gpt-oss-120b-medium',
    effort: 'high',
  };
  cache = { cfg, at: Date.now() };
  return cfg;
}
