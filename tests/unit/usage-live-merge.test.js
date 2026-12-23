import { describe, it, expect } from "vitest";
import { mergeState } from "../../src/lib/usage/mergeLiveState.js";

const row = (timestamp) => ({ timestamp, model: "m", provider: "p" });

describe("mergeState", () => {
  it("lists a request once when one side has a Date and the other its JSON string", () => {
    const at = new Date("2026-12-23T03:29:57.502Z");
    const merged = mergeState({ recentRequests: [row(at)] }, { recentRequests: [row(at.toISOString())] });
    expect(merged.recentRequests).toHaveLength(1);
  });

  it("keeps different requests, newest first", () => {
    const merged = mergeState(
      { recentRequests: [row("2026-12-23T01:00:00.000Z")] },
      { recentRequests: [row("2026-12-23T02:00:00.000Z")] },
    );
    expect(merged.recentRequests.map((r) => r.timestamp)).toEqual([
      "2026-12-23T02:00:00.000Z",
      "2026-12-23T01:00:00.000Z",
    ]);
  });
});
