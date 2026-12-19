import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const guidance = "This is the only time you will see this key. Store it securely.";
const obsoleteGuidance = "Store this key securely. You can view or copy it later from the API Keys list.";
const source = readFileSync(
  new URL("../../src/app/(dashboard)/dashboard/endpoint/EndpointPageClient.js", import.meta.url),
  "utf-8"
);

describe("API key visibility guidance source verification", () => {
  it("explains that newly generated keys are shown only once", () => {
    const modal = source.match(/title="API Key Created"[\s\S]*?<\/Modal>/)?.[0];
    expect(modal).toBeDefined();
    expect(modal).toContain(guidance);
    expect(modal).not.toContain(obsoleteGuidance);
  });

  it("only reveals and copies legacy keys that actually have a plaintext value", () => {
    expect(source).toContain("{key.key && <div");
    expect(source).toContain("key.key ? (visibleKeys.has(key.id) ? key.key : maskKey(key.key))");
    expect(source).toContain("One-time key · not retrievable");
    expect(source).toContain("onClick={() => toggleKeyVisibility(key.id)}");
    expect(source).toContain("onClick={() => copy(key.key, key.id)}");
  });

  it.each(["fa", "id", "km", "pt-BR", "th", "zh-CN"])(
    "has a localized one-time key warning in %s",
    (locale) => {
      const translations = JSON.parse(readFileSync(
        new URL(`../../public/i18n/literals/${locale}.json`, import.meta.url),
        "utf-8"
      ));
      expect(translations[guidance]).toEqual(expect.any(String));
      expect(translations[guidance].trim()).not.toBe("");
      expect(translations[guidance]).not.toBe(guidance);
    }
  );
});
