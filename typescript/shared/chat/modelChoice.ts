import { signal } from "nsh";
import { loadModelProviders } from "../modelApi";
import type { StoredConversation } from "../storage";

export function modelChoices() {
  const items = signal<{ value: string; title: string; profile: string; name: string; model: string; context?: number;
    maxTokens?: number }[]>([]);
  const selected = signal("");
  const choice = () => items().find(item => item.value === selected());
  async function refresh(chat?: StoredConversation) {
    const { providers, activeProviderId } = await loadModelProviders();
    const options = providers.flatMap(p => [...new Set([...p.modelIds, p.selectedModel])].filter(Boolean)
      .map(model => ({ value: JSON.stringify([p.id, model]), title: p.name + " · " + model,
        profile: p.id, name: p.name, model, context: model === p.selectedModel ? p.context ?? p.upstreamContext : undefined,
        maxTokens: model === p.selectedModel ? p.maxTokens ?? p.upstreamMaxTokens : undefined })));
    items.set(options);
    const profile = chat?.modelProfileId ?? activeProviderId;
    const model = chat?.modelId ?? providers.find(p => p.id === profile)?.selectedModel;
    selected.set(options.find(o => o.profile === profile && o.model === model)?.value ?? "");
  }
  return { items, selected, choice, refresh };
}
export type ModelChoices = ReturnType<typeof modelChoices>;
