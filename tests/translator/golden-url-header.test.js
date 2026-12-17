// Regression baseline for the actual DefaultExecutor transport contract.
// Dedicated executors are checked separately; snapshotting DefaultExecutor
// output for a specialized provider would test an unused transport.
import { describe, it, expect } from "vitest";
import { PROVIDERS } from "../../open-sse/config/providers.js";
import { DefaultExecutor } from "../../open-sse/executors/default.js";
import { getExecutor, hasSpecializedExecutor } from "../../open-sse/executors/index.js";

// Fixed (deterministic) sample credentials — do NOT use Date.now/random.
const API_KEY_CRED = { apiKey: "sk-test-APIKEY", providerSpecificData: {} };
const OAUTH_CRED = { accessToken: "tok-test-ACCESS", providerSpecificData: {} };
const SPECIAL_CRED = {
  apiKey: "sk-test-APIKEY",
  accessToken: "tok-test-ACCESS",
  providerSpecificData: { accountId: "ACC123", region: "sgp", baseUrl: "https://custom.example.com/v1", orgId: "ORG9" },
};

// Normalize only per-installation/per-request fields; retain protocol headers.
const VOLATILE_HEADERS = new Set([
  "x-msh-device-name", "x-msh-device-model", "x-mavis-session-id",
  "x-mavis-timezone-offset", "x-platform", "x-platform-version",
  "x-client-version", "x-core-version", "x-msh-version",
]);
const UUID_HEADERS = new Set(["x-request-id", "x-conversation-id", "x-conversation-request-id", "x-conversation-message-id"]);

// Sanitize headers: strip tokens + dynamic time fields (kimi X-Msh-Device-Id) so snapshots stay stable.
function sanitize(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (UUID_HEADERS.has(k.toLowerCase())) {
      expect(v).toMatch(/^[a-f0-9-]{36}$/i);
      out[k] = "<UUID>";
      continue;
    }
    if (VOLATILE_HEADERS.has(k.toLowerCase())) {
      expect(typeof v).toBe("string");
      expect(v.length).toBeGreaterThan(0);
      out[k] = "<VOLATILE>";
      continue;
    }
    out[k] = typeof v === "string"
      ? v.replace(/Bearer .+/, "Bearer <TOK>")
          .replace(/sk-test-APIKEY|tok-test-ACCESS/g, "<CRED>")
          .replace(/kimi-\d{10,}/g, "kimi-<TS>")
          .replace(/^TopRouter\/[\d.]+$/, "TopRouter/<VERSION>")
      : v;
  }
  return out;
}

const providerIds = Object.keys(PROVIDERS).filter((p) => !hasSpecializedExecutor(p)).sort();

describe("GOLDEN buildUrl (default executor providers)", () => {
  for (const pid of providerIds) {
    it(`${pid} → url (stream + non-stream)`, () => {
      const ex = getExecutor(pid);
      expect(ex.constructor).toBe(DefaultExecutor);
      const cred = PROVIDERS[pid].noAuth ? {} : SPECIAL_CRED;
      const model = "test-model";
      const snap = {
        stream: ex.buildUrl(model, true, 0, cred),
        nonStream: ex.buildUrl(model, false, 0, cred),
      };
      expect(snap).toMatchSnapshot();
    });
  }
});

describe("GOLDEN buildHeaders (default executor providers)", () => {
  for (const pid of providerIds) {
    it(`${pid} → headers (apiKey / oauth)`, () => {
      const ex = getExecutor(pid);
      expect(ex.constructor).toBe(DefaultExecutor);
      const snap = {
        apiKey: sanitize(ex.buildHeaders(PROVIDERS[pid].noAuth ? {} : API_KEY_CRED, true)),
        oauth: sanitize(ex.buildHeaders(PROVIDERS[pid].noAuth ? {} : OAUTH_CRED, true)),
        nonStream: sanitize(ex.buildHeaders(PROVIDERS[pid].noAuth ? {} : API_KEY_CRED, false)),
      };
      expect(snap).toMatchSnapshot();
    });
  }
});

describe("GOLDEN specialized executor registration", () => {
  for (const pid of Object.keys(PROVIDERS).filter(hasSpecializedExecutor).sort()) {
    it(`${pid} uses its dedicated executor rather than DefaultExecutor`, () => {
      const ex = getExecutor(pid);
      expect(ex.constructor).not.toBe(DefaultExecutor);
      expect(typeof ex.execute).toBe("function");
      expect(typeof ex.buildUrl).toBe("function");
      expect(typeof ex.buildHeaders).toBe("function");
    });
  }
});
