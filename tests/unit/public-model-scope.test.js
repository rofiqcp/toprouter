import { afterEach, describe, expect, it } from "vitest";
import {
  INTERNAL_MODELS_FETCH_HEADER,
  publicModelsScope,
  restrictModelsToScope,
} from "../../src/sse/services/publicModelScope.js";

const request = (headers = {}) => new Request("http://localhost/v1/models", { headers });
const list = [
  { id: "round", owned_by: "combo" },
  { id: "oc/big-pickle", owned_by: "opencode" },
  { id: "cline/x", owned_by: "cline" },
];

describe("public model scope", () => {
  const original = process.env.TOPROUTER_V1_MODELS_SCOPE;
  afterEach(() => {
    if (original === undefined) delete process.env.TOPROUTER_V1_MODELS_SCOPE;
    else process.env.TOPROUTER_V1_MODELS_SCOPE = original;
  });

  it("external callers only see combos by default", () => {
    delete process.env.TOPROUTER_V1_MODELS_SCOPE;
    expect(publicModelsScope(request())).toBe("combos");
    expect(restrictModelsToScope(request(), list).map((m) => m.id)).toEqual(["round"]);
  });

  it("internal cross-instance fetches keep the full list", () => {
    const internal = request({ [INTERNAL_MODELS_FETCH_HEADER]: "1" });
    expect(publicModelsScope(internal)).toBe("all");
    expect(restrictModelsToScope(internal, list)).toHaveLength(3);
  });

  it("TOPROUTER_V1_MODELS_SCOPE=all opts back into the full list", () => {
    process.env.TOPROUTER_V1_MODELS_SCOPE = "all";
    expect(restrictModelsToScope(request(), list)).toHaveLength(3);
  });

  it("an unknown scope value falls back to combos", () => {
    process.env.TOPROUTER_V1_MODELS_SCOPE = "everything";
    expect(restrictModelsToScope(request(), list).map((m) => m.id)).toEqual(["round"]);
  });

  it("passes non-list input through untouched", () => {
    expect(restrictModelsToScope(request(), null)).toBeNull();
  });
});
