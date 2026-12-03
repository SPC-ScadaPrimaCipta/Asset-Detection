/**
 * Antigravity AI Provider Adapter (Offline-Tagflow)
 *
 * Implements IVisionProvider by routing calls through headless agy CLI session.
 */
import { runAntigravityHeadless, getAgyStatus } from '@/lib/antigravity-headless-client';

export interface VisionCompletionOptions {
  model?: string;
  prompt: string;
  systemPrompt?: string;
  imageBase64?: string;
  mimeType?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: 'json' | 'text';
  responseSchema?: unknown;
  inlineCropCrops?: Map<string, string>;
}

export interface VisionCompletionResult {
  text: string;
  parsedJson?: Record<string, unknown> | null;
  provider: 'gemini' | 'openai' | 'anthropic';
  model: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export interface IVisionProvider {
  readonly name: string;
  generateVisionCompletion(options: VisionCompletionOptions): Promise<VisionCompletionResult>;
  scanModels(apiKey: string): Promise<string[]>;
}

export class AntigravityVisionAdapter implements IVisionProvider {
  readonly name = 'gemini';

  async generateVisionCompletion(options: VisionCompletionOptions): Promise<VisionCompletionResult> {
    const res = await runAntigravityHeadless({
      prompt: options.prompt,
      model: options.model,
    });
    return {
      text: res.rawResponse,
      parsedJson: (res.parsedJson as Record<string, unknown>) || null,
      provider: 'gemini',
      model: options.model || 'gemini-3.8-flash-high',
      usage: res.usage
        ? {
            promptTokens: res.usage.inputTokens,
            completionTokens: res.usage.outputTokens,
            totalTokens: res.usage.totalTokens,
          }
        : undefined,
    };
  }

  async scanModels(_apiKey?: string): Promise<string[]> {
    const status = await getAgyStatus();
    return status.models.map(m => m.id);
  }
}

export async function getVisionProvider(_overrideConfig?: unknown): Promise<IVisionProvider> {
  return new AntigravityVisionAdapter();
}

export function makeVisionProvider(): IVisionProvider {
  return new AntigravityVisionAdapter();
}
