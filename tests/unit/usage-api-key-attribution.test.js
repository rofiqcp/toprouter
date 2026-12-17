import { describe, it, expect, beforeEach } from "vitest";
import { isolatedPg } from "../helpers/isolatedPg.js";
isolatedPg();
let db;
beforeEach(async () => {
  db = await import("@/lib/db/index.js");
  await db.initDb();
});

describe("Usage stats API key attribution", () => {
  it("keeps API keys with the same masked prefix in separate buckets", async () => {
    const apiKeyA = "sk-machine-aaaaaa-11111111";
    const apiKeyB = "sk-machine-bbbbbb-22222222";

    await db.saveRequestUsage({
      provider: "openai",
      model: "gpt-4",
      connectionId: "c1",
      apiKey: apiKeyA,
      tokens: { prompt_tokens: 10, completion_tokens: 5 },
      endpoint: "/v1/chat",
      status: "ok",
    });

    await db.saveRequestUsage({
      provider: "openai",
      model: "gpt-4",
      connectionId: "c1",
      apiKey: apiKeyB,
      tokens: { prompt_tokens: 20, completion_tokens: 10 },
      endpoint: "/v1/chat",
      status: "ok",
    });

    const stats = await db.getUsageStats("24h");
    const apiKeyEntries = Object.values(stats.byApiKey);

    expect(apiKeyEntries).toHaveLength(2);
    // Both live and aggregated usage responses must redact the actual key.
    for (const period of ["24h", "7d"]) {
      const result = await db.getUsageStats(period);
      expect(Object.keys(result.byApiKey)).toHaveLength(2);
      for (const key of Object.keys(result.byApiKey)) expect(key).toMatch(/^fp:[a-f0-9]{64}\|/);
      expect(JSON.stringify(result)).not.toContain(apiKeyA);
      expect(JSON.stringify(result)).not.toContain(apiKeyB);
    }
    const history = await db.getUsageHistory();
    expect(history).toHaveLength(2);
    expect(history.every(row => typeof row.apiKeyMasked === "string" && !Object.hasOwn(row, "apiKey"))).toBe(true);
    expect(JSON.stringify(history)).not.toContain(apiKeyA);
    expect(JSON.stringify(history)).not.toContain(apiKeyB);


    expect(
      apiKeyEntries
        .map((entry) => entry.promptTokens)
        .sort((a, b) => a - b)
    ).toEqual([10, 20]);
  });
});
