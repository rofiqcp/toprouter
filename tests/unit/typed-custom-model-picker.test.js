import { describe, expect, it } from "vitest";
import { buildModelGroups } from "@/shared/utils/selectableModels.js";

const providerAlias = "ollama-local";
const connection = { provider: providerAlias, isActive: true };
const model = (id, type, name = id) => ({ providerAlias, id, type, name });

function pickModels(kindFilter, options = {}) {
  return buildModelGroups({ connections: [connection], kindFilter, ...options })[providerAlias]?.models ?? [];
}

describe("typed custom model selection", () => {
  it.each(["systemone", "tts", "image", "embedding", "stt", "imageToText"])(
    "keeps the registration matching %s when another kind uses the same ID",
    (kind) => {
      const models = pickModels(kind, {
        customModels: [model("custom", "llm", "Custom Chat"), model("custom", kind, "Custom Typed")],
      });

      expect(models.filter((item) => item.id === "custom")).toEqual([
        { id: "custom", name: "Custom Typed", kind, value: `${providerAlias}/custom`, isCustom: true },
      ]);
    },
  );

  // Only providers whose own page lists a live catalog (zed here) substitute it for the static list.
  const liveProvider = "zed";
  const liveAlias = "zd";
  const liveConnection = { provider: liveProvider, isActive: true };
  const liveModelRow = (id, type, name = id) => ({ providerAlias: liveAlias, id, type, name });
  const pickLive = (kindFilter, options = {}) =>
    buildModelGroups({ connections: [liveConnection], kindFilter, ...options })[liveProvider]?.models ?? [];

  it("keeps typed registrations when an untyped catalog model or alias shares the ID", () => {
    const models = pickLive("systemone", {
      liveModels: { [liveProvider]: [{ id: "shared", name: "Catalog Chat" }] },
      modelAliases: { aliased: `${liveAlias}/aliased` },
      customModels: [liveModelRow("shared", "systemone"), liveModelRow("aliased", "systemone"), liveModelRow("disabled", "systemone")],
      disabledModels: { [liveAlias]: ["disabled"] },
    });

    expect(models.map((item) => item.id)).toEqual(["shared", "aliased"]);
  });

  it("preserves catalog and alias precedence in the chat picker", () => {
    const models = pickLive(null, {
      liveModels: { [liveProvider]: [{ id: "shared", name: "Catalog Chat" }] },
      modelAliases: { aliased: `${liveAlias}/aliased` },
      customModels: [liveModelRow("shared", "systemone"), liveModelRow("aliased", "systemone"), liveModelRow("vision", "imageToText")],
    });

    // Same list as the provider page: chat models only (no image-to-text registrations), catalog first.
    expect(models.map((item) => item.name)).toEqual(["Catalog Chat", "aliased"]);
  });
});
