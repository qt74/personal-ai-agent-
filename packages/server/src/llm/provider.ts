import Anthropic from '@anthropic-ai/sdk';
import type { ModelTier } from '@ai-os/shared';
import { modelForTier } from '@ai-os/shared';
import { config } from '../config.js';
import { log } from '../logger.js';

export interface LlmMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LlmRequest {
  tier: ModelTier;
  /**
   * Stable instructions. Kept byte-identical across calls so the prompt cache
   * actually hits — volatile content belongs in `messages`, never here.
   */
  system: string;
  messages: LlmMessage[];
  maxTokens?: number;
  /** Reasoning effort, set from the active operating mode. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh';
}

export interface LlmResult {
  text: string;
  model: string;
  tier: ModelTier;
  tokensIn: number;
  tokensOut: number;
  cachedIn: number;
  /** Input tokens written to the prompt cache, billed at 1.25x input. */
  cacheWrites: number;
  simulated: boolean;
}

export interface LlmProvider {
  readonly simulated: boolean;
  complete(req: LlmRequest): Promise<LlmResult>;
  /** Cheap pre-flight estimate so budget checks happen before spending. */
  estimateTokens(req: LlmRequest): Promise<number>;
}

// ---------------------------------------------------------------------------
// Real provider
// ---------------------------------------------------------------------------

class AnthropicProvider implements LlmProvider {
  readonly simulated = false;
  private client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey });
  }

  async estimateTokens(req: LlmRequest): Promise<number> {
    try {
      const res = await this.client.messages.countTokens({
        model: modelForTier(req.tier).id,
        system: req.system,
        messages: req.messages,
      });
      return res.input_tokens;
    } catch {
      // Fall back to a rough character estimate rather than failing the task.
      const chars = req.system.length + req.messages.reduce((n, m) => n + m.content.length, 0);
      return Math.ceil(chars / 3.6);
    }
  }

  async complete(req: LlmRequest): Promise<LlmResult> {
    const spec = modelForTier(req.tier);
    const maxTokens = req.maxTokens ?? 4000;

    const response = await this.client.messages.create({
      model: spec.id,
      max_tokens: maxTokens,
      // Stable prefix is cached; repeat work on the same employee is ~90% cheaper.
      system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
      output_config: { effort: req.effort ?? 'low' },
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
    });

    if (response.stop_reason === 'refusal') {
      const detail = response.stop_details?.explanation ?? 'the request was declined';
      throw new Error(`model declined this request: ${detail}`);
    }

    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();

    return {
      text,
      model: response.model,
      tier: req.tier,
      tokensIn: response.usage.input_tokens,
      tokensOut: response.usage.output_tokens,
      cachedIn: response.usage.cache_read_input_tokens ?? 0,
      cacheWrites: response.usage.cache_creation_input_tokens ?? 0,
      simulated: false,
    };
  }
}

// ---------------------------------------------------------------------------
// Simulated provider — lets the whole office run with no API key
// ---------------------------------------------------------------------------

class SimulatedProvider implements LlmProvider {
  readonly simulated = true;

  async estimateTokens(req: LlmRequest): Promise<number> {
    const chars = req.system.length + req.messages.reduce((n, m) => n + m.content.length, 0);
    return Math.ceil(chars / 3.6);
  }

  async complete(req: LlmRequest): Promise<LlmResult> {
    const last = req.messages.at(-1)?.content ?? '';
    const tokensIn = await this.estimateTokens(req);
    const body = [
      '> **Simulated output.** No model key is configured, so this is a structured',
      '> placeholder produced locally. Set `ANTHROPIC_API_KEY` for real reasoning.',
      '',
      '**What was asked**',
      '',
      last.slice(0, 400).trim() || '_(no detail given)_',
      '',
      '**How this would be approached**',
      '',
      '1. Confirm the constraint that actually decides the answer.',
      '2. Gather only the facts that change the decision.',
      '3. Recommend one option, with the trade-off stated plainly.',
      '4. Name what would have to be true for the recommendation to be wrong.',
    ].join('\n');

    return {
      text: body,
      model: `${modelForTier(req.tier).id} (simulated)`,
      tier: req.tier,
      tokensIn,
      tokensOut: Math.ceil(body.length / 3.6),
      cachedIn: 0,
      cacheWrites: 0,
      simulated: true,
    };
  }
}

let provider: LlmProvider | null = null;

export function getProvider(): LlmProvider {
  if (provider) return provider;
  if (config.anthropicApiKey) {
    log.info('model provider: Anthropic API');
    provider = new AnthropicProvider(config.anthropicApiKey);
  } else {
    log.warn('model provider: simulated (no ANTHROPIC_API_KEY) — rules still run for real');
    provider = new SimulatedProvider();
  }
  return provider;
}

/** Test seam. */
export function setProvider(p: LlmProvider | null): void {
  provider = p;
}
