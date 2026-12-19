import { AI_PROVIDERS, migrateModelId, migrateModelSelection, type AIProviderType } from 'obsidian-llm-shared';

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

export function resolveModel(provider: AIProviderType, saved?: string): string {
  return saved ? migrateModelId(provider, saved) : AI_PROVIDERS[provider].defaultModel;
}

// Mutate only explicitly mapped IDs. Keep 'none' when reloading an already migrated selection.
export function migrateSavedModels(ai?: {
  models?: Partial<Record<AIProviderType, string>>;
  grokReasoningEffort?: 'none';
}): boolean {
  if (!ai?.models) return false;
  let changed = false;
  for (const provider of Object.keys(AI_PROVIDERS) as AIProviderType[]) {
    const saved = ai.models[provider];
    if (!saved) continue;
    const selection = migrateModelSelection(provider, saved);
    if (selection.model === saved) continue;
    ai.models[provider] = selection.model;
    if (provider === 'grok') {
      if (selection.reasoningEffort) ai.grokReasoningEffort = selection.reasoningEffort;
      else delete ai.grokReasoningEffort;
    }
    changed = true;
  }
  return changed;
}
