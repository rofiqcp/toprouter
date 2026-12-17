import { describe,it,expect } from "vitest";
import { normalizeProviderHeaders, supportsProviderHeaderOverrides } from "../../open-sse/utils/providerHeaderOverrides.js";
describe("provider header validation",()=>{
 it("normalizes ordinary headers",()=>expect(normalizeProviderHeaders({"X-Project":"lab"})).toEqual({"x-project":"lab"}));
 it.each(["Authorization","Cookie","Host","Content-Type","User-Agent","x-api-key","x-client-version","x-device-id","x-forwarded-for"])("rejects protected %s",name=>expect(()=>normalizeProviderHeaders({[name]:"value"})).toThrow());
 it("rejects duplicate and invalid values",()=>{expect(()=>normalizeProviderHeaders({"X-Project":"a","x-project":"b"})).toThrow();expect(()=>normalizeProviderHeaders({"x-project":"a\nb"})).toThrow()});
 it("does not support consumer OAuth",()=>expect(supportsProviderHeaderOverrides("antigravity")).toBe(false));
});
