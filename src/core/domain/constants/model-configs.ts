import { AI_PROVIDERS, getModelConfig, isDeprecatedModel, type AIProviderType } from 'obsidian-llm-shared';

/**
 * Model Configurations — thin re-export from obsidian-llm-shared
 *
 * All model data, provider configs, and helper functions are maintained in
 * the shared package (single source of truth). This file re-exports them
 * so existing imports throughout the plugin continue to work unchanged.
 */
export type { AIProviderType, AIProviderConfig, ModelConfig } from 'obsidian-llm-shared';

export {
  AI_PROVIDERS,
  MODEL_CONFIGS,
  getModelsByProvider,
  getModelConfig,
  getProviderConfig,
  // New helpers this plugin was previously missing
  isReasoningModel,
  getEffectiveMaxTokens,
  getThinkingConfig,
  calculateCost,
} from 'obsidian-llm-shared';

// Resolve at use time so a fallback never overwrites the saved preference.
export function resolveModel(provider: AIProviderType, saved?: string): string {
  return saved && !isDeprecatedModel(saved) && getModelConfig(saved)?.provider === provider
    ? saved
    : AI_PROVIDERS[provider].defaultModel;
}
