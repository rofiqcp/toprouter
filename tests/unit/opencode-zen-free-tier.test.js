import { describe, expect, it } from "vitest";
import { OpenCodeZenExecutor } from "../../open-sse/executors/opencode-zen.js";
import { isOpencodeFreeTierModel } from "../../open-sse/providers/models/helpers.js";

describe("isOpencodeFreeTierModel", () => {
  it("detects -free suffixed ids", () => {
    for (const m of [
      "mimo-v2.6-flash-free",
      "muse-spark-1.3-contributor-free",
      "big-pickle-free",
      "deepseek-v4-flash-free",
      "jev-1.13-free",
    ]) {
      expect(isOpencodeFreeTierModel(m)).toBe(true);
    }
  });

  it("ignores paid models", () => {
    for (const m of ["big-pickle", "muse-spark-1.3", "gpt-5.5", "claude-opus-5", "kimi-k3"]) {
      expect(isOpencodeFreeTierModel(m)).toBe(false);
    }
  });

  it("strips thinking suffixes and provider prefixes before matching", () => {
    expect(isOpencodeFreeTierModel("mimo-v2.6-flash-free(xhigh)")).toBe(true);
    expect(isOpencodeFreeTierModel("muse-spark-1.3-contributor-free(1m)")).toBe(true);
    expect(isOpencodeFreeTierModel("ocfree/mimo-v2.6-flash-free")).toBe(true);
    expect(isOpencodeFreeTierModel("big-pickle(max)")).toBe(false);
    expect(isOpencodeFreeTierModel("")).toBe(false);
    expect(isOpencodeFreeTierModel(null)).toBe(false);
  });
});

describe("OpenCode Console authentication",()=>{
 const request={body:{messages:[{role:"user",content:"fixture"}]},stream:false,credentials:{apiKey:"synthetic-console-key"}};
 it.each(["mimo-v2.6-flash-free","muse-spark-1.3-contributor-free","big-pickle"])("rejects CLI-only model %s on the keyed Console API",async model=>{
  const result=await new OpenCodeZenExecutor().execute({...request,model});expect(result.response.status).toBe(400);expect(result.url).toBeNull();
 });
 it.each([{}, {apiKey:"public"}])("requires a real configured key for a paid model",async credentials=>{
  const result=await new OpenCodeZenExecutor().execute({...request,model:"kimi-k3",credentials});expect(result.response.status).toBe(401);expect(result.url).toBeNull();
 });
 it("preserves the configured key but never forwards downstream client identity",()=>{
  const ex=new OpenCodeZenExecutor(),credentials={apiKey:"synthetic-console-key",rawHeaders:{authorization:"Bearer synthetic-caller","x-opencode-session":"fixture"}};
  const prepared=ex.prepareRequestCredentials({credentials});
  expect(prepared).not.toBe(credentials);
  expect(ex.buildHeaders(prepared,false)).toEqual({"Content-Type":"application/json",Authorization:"Bearer synthetic-console-key",Accept:"application/json"});
 });
});
