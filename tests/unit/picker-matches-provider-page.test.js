import { describe, it, expect } from "vitest";
import { buildModelGroups } from "@/shared/utils/selectableModels.js";
import { getProviderDisplayOrder } from "@/shared/utils/providerDisplayOrder.js";
import { applyModelOrder, listAvailableChatModels } from "@/shared/utils/providerAvailableModels.js";
import { getModelsByProviderId } from "@/shared/constants/models";
import { getProviderAlias } from "@/shared/constants/providers";

const conn = (provider, extra = {}) => ({ id: `c-${provider}`, provider, authType: "apikey", isActive: true, testStatus: "active", ...extra });

describe("model picker mirrors the provider page", () => {
  it("lists only the models the user registered, not the whole live catalog", () => {
    const alias = getProviderAlias("cline");
    const live = Array.from({ length: 364 }, (_, i) => ({ id: `catalog-${i}`, name: `catalog-${i}` }));
    const groups = buildModelGroups({
      connections: [conn("cline", { authType: "oauth" })],
      customModels: [{ providerAlias: alias, id: "nvidia/nemotron-3.5-lightning-free", kind: "llm" }],
      liveModels: { cline: live },
    });
    const ids = groups.cline.models.map((m) => m.id);
    expect(ids).not.toContain("catalog-0");
    expect(ids).toContain("nvidia/nemotron-3.5-lightning-free");
    expect(ids.length).toBeLessThan(40);
  });

  it("keeps the Test All order saved by the provider page", () => {
    const alias = getProviderAlias("cline");
    const groups = buildModelGroups({
      connections: [conn("cline", { authType: "oauth" })],
      customModels: [
        { providerAlias: alias, id: "slow", kind: "llm" },
        { providerAlias: alias, id: "fast", kind: "llm" },
      ],
      modelOrders: { [alias]: ["fast", "slow"] },
    });
    const ids = groups.cline.models.map((m) => m.id);
    expect(ids.indexOf("fast")).toBe(0);
    expect(ids.indexOf("slow")).toBe(1);
  });

  it("hides disabled built-in models", () => {
    const alias = getProviderAlias("cline");
    const builtIn = getModelsByProviderId("cline").find((m) => m.id);
    if (!builtIn) return;
    const groups = buildModelGroups({
      connections: [conn("cline", { authType: "oauth" })],
      disabledModels: { [alias]: [builtIn.id] },
    });
    expect((groups.cline?.models || []).map((m) => m.id)).not.toContain(builtIn.id);
  });

  it("shows OpenCode only from its live catalog", () => {
    const stale = buildModelGroups({ connections: [], liveModels: {} });
    expect(stale.opencode).toBeUndefined();
    const live = buildModelGroups({
      connections: [],
      liveModels: { opencode: [{ id: "big-pickle", kind: "llm" }, { id: "embed-x", kind: "embedding" }] },
    });
    expect(live.opencode.models.map((m) => m.id)).toEqual(["big-pickle"]);
  });

  it("orders providers like dashboard/providers", () => {
    const connections = [conn("openai"), conn("anthropic")];
    const order = getProviderDisplayOrder({ connections, providerNodes: [{ id: "node-1", type: "openai-compatible" }] });
    expect(order[0]).toBe("node-1");
    const groups = buildModelGroups({
      connections,
      customModels: [
        { providerAlias: getProviderAlias("openai"), id: "m1", kind: "llm" },
        { providerAlias: getProviderAlias("anthropic"), id: "m2", kind: "llm" },
      ],
    });
    const shown = Object.keys(groups).filter((id) => id === "openai" || id === "anthropic");
    expect(shown).toEqual(shown.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b)));
  });

  it("applyModelOrder keeps unlisted models after the ordered ones", () => {
    const models = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(applyModelOrder(models, ["c", "missing", "a"]).map((m) => m.id)).toEqual(["c", "a", "b"]);
  });

  it("listAvailableChatModels excludes typed models and duplicates", () => {
    const rows = listAvailableChatModels({
      providerAlias: "x",
      builtInModels: [{ id: "chat" }, { id: "img", kind: "image" }],
      customModels: [{ providerAlias: "x", id: "chat", kind: "llm" }, { providerAlias: "x", id: "mine", kind: "llm" }, { providerAlias: "x", id: "pic", kind: "image" }],
    });
    expect(rows.map((r) => r.id)).toEqual(["chat", "mine"]);
  });
});
