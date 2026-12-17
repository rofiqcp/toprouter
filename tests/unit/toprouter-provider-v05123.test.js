import {describe,it,expect} from "vitest";
import registry from "../../open-sse/providers/registry/index.js";
import {PROVIDERS,PROVIDER_MODELS} from "../../open-sse/providers/index.js";
import {getImageAdapter} from "../../open-sse/handlers/imageProviders/index.js";
import {DefaultExecutor} from "../../open-sse/executors/default.js";
import {resolveProviderAlias} from "../../open-sse/services/model.js";
const ids=["bai","deeprelay","opendesign-go","sensenova","sensenova-intl","synthetic"];
describe("0.5.123 provider integration",()=>{
  it.each(ids)("%s registry and default executor",id=>{
    expect(resolveProviderAlias(id)).toBe(id);
    expect(PROVIDERS[id].baseUrl).toMatch(/^https:\/\//);
    expect(new DefaultExecutor(id).config.baseUrl).toBe(PROVIDERS[id].baseUrl);
    const row=registry.find(p=>p.id===id);
    for(const alias of [row.id,row.alias,...(row.aliases||[])])expect(resolveProviderAlias(alias)).toBe(id);
    if(id!=="bai")expect(PROVIDER_MODELS[id].length).toBeGreaterThan(0);
  });
  it("SenseNova image adapters are registered",()=>{expect(getImageAdapter("sensenova")).toBeTruthy();expect(getImageAdapter("sensenova-intl")).toBeTruthy()});
});
