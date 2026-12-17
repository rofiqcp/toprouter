import { describe, it, expect, vi } from "vitest";
import { stripNullBytes } from "@/lib/db/helpers/nullBytes.js";
import { isolatedPg } from "../helpers/isolatedPg.js";
const NUL = String.fromCharCode(0);
const DIRTY = `before${NUL}after`;

describe("stripNullBytes", () => {
  it("removes NUL bytes and keeps the rest of the text", () => {
    expect(stripNullBytes(DIRTY)).toBe("beforeafter");
    expect(stripNullBytes(`a${NUL}b`)).toBe("ab");
  });

  it("leaves clean strings untouched", () => {
    expect(stripNullBytes("plain text")).toBe("plain text");
    expect(stripNullBytes("")).toBe("");
  });

  it("passes non-string values through", () => {
    expect(stripNullBytes(null)).toBe(null);
    expect(stripNullBytes(undefined)).toBe(undefined);
    expect(stripNullBytes(42)).toBe(42);
    const buf = Buffer.from([0, 1, 2]);
    expect(stripNullBytes(buf)).toBe(buf);
  });
});

describe("PostgreSQL diagnostic text persistence", () => {
  isolatedPg();
  it("persists usage with NUL in model and endpoint, preserving remaining text", async () => {
    const db = await import("@/lib/db/index.js");
    await db.saveRequestUsage({ provider: "openai", model: DIRTY, endpoint: DIRTY, tokens: { prompt_tokens: 1 }, status: "ok" });
    const rows = await db.getUsageHistory({ model: "beforeafter" });
    expect(rows).toHaveLength(1);
    expect(rows[0].model).toBe("beforeafter");
    expect(rows[0].endpoint).toBe("beforeafter");
  });
  it("keeps the request-details worker running when diagnostic fields contain NUL", async () => {
    const db = await import("@/lib/db/index.js");
    await db.updateSettings({ enableObservability: true, observabilityBatchSize: 1 });
    await db.saveRequestDetail({ id: "nul-detail", provider: "openai", model: DIRTY, status: "success", response: { content: DIRTY } });
    await vi.waitFor(async () => {
      const row = await db.getRequestDetailById("nul-detail");
      expect(row?.model).toBe("beforeafter");
      expect(row.response.content).toBe(DIRTY);
    });
  });
});
