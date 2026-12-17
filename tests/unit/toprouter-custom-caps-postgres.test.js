import { describe, expect, it } from "vitest";
import { isolatedPg } from "../helpers/isolatedPg.js";
isolatedPg();

describe("TopRouter custom capability PostgreSQL contract", () => {
  it("persists chat declarations, isolates same-ID media, follows prefixes and removes declarations on delete", async () => {
    const db = await import("@/lib/db/index.js");
    await db.initDb();
    const node = "openai-compatible-chat-caps-fixture";
    const id = "local-unknown-model";
    await db.createProviderNode({ id: node, type: "openai-compatible", prefix: "caps-fixture", apiType: "chat", baseUrl: "http://127.0.0.1:9/v1", name: "Fixture" });
    const reader = await import("../../open-sse/providers/customCapsOverride.js");
    const { getCapabilitiesForModel, setCustomCapsSource } = await import("../../open-sse/providers/capabilities.js");
    try {
      await reader.installCustomCapsSource();
      expect(getCapabilitiesForModel(node,id).vision).toBe(false);
      await db.addCustomModel({ providerAlias: node, id, type: "llm", caps: { vision: true }, tokenLimits: { contextWindow: 200000 } });
      await db.addCustomModel({ providerAlias: node, id, type: "stt", caps: { audioInput: true } });
      await reader.reloadCustomCaps();
      expect(getCapabilitiesForModel(node,id).vision).toBe(true);
      expect(getCapabilitiesForModel("caps-fixture",id)).toMatchObject({ vision: true, audioInput: false });
      expect((await db.getCustomModels()).find(m => m.type === "llm").tokenLimits.contextWindow).toBe(200000);
      await db.updateProviderNode(node, { prefix: "caps-renamed" });
      await reader.reloadCustomCaps();
      expect(getCapabilitiesForModel("caps-renamed",id).vision).toBe(true);
      expect(getCapabilitiesForModel("caps-fixture",id).vision).toBe(false);
      await db.deleteCustomModel({ providerAlias: node, id, type: "llm" });
      await reader.reloadCustomCaps();
      expect(getCapabilitiesForModel(node,id).vision).toBe(false);
      expect((await db.getCustomModels()).some(m => m.type === "stt")).toBe(true);
    } finally { setCustomCapsSource(null); }
  });
});

describe("TopRouter bulk catalog and job contract", () => {
  it("deduplicates imported models, persists a test result, deletes and restores catalog rows without deleting provider settings", async () => {
    const db = await import("@/lib/db/index.js");
    const { saveCatalog, saveCatalogTest, modelCatalog, deleteCatalog } = await import("../../src/lib/models/modelControl.js");
    const { createJob } = await import("../../src/lib/models/modelJobs.js");
    const node = "openai-compatible-chat-bulk-fixture";
    await db.createProviderNode({ id: node, type: "openai-compatible", prefix: "bulk-fixture", apiType: "chat", baseUrl: "http://127.0.0.1:9/v1", name: "Fixture" });
    const record = { provider: node, model: "bulk-model", name: "Bulk model", kind: "llm", source: "import" };
    const id = await saveCatalog(record);
    await saveCatalog(record);
    expect((await modelCatalog({q:"bulk-model"})).total).toBe(1);
    await saveCatalogTest(id, { ok: true, latencyMs: 17 });
    expect((await modelCatalog({q:"bulk-model"})).models[0]).toMatchObject({ testok: 1, latencyms: 17 });
    await expect(createJob("test-all", {maxModels: 10})).rejects.toThrow(/confirmation/);
    await deleteCatalog("clear-imported");
    expect((await modelCatalog({q:"bulk-model"})).total).toBe(0);
    expect((await db.getProviderNodes()).some(n => n.id === node)).toBe(true);
    await saveCatalog(record);
    expect((await modelCatalog({q:"bulk-model"})).total).toBe(1);
  });
});
