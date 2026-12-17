import { describe,it,expect,vi,afterEach } from "vitest";
import { encryptConnectionData,decryptConnectionData } from "@/lib/db/credentialVault.js";
afterEach(()=>vi.unstubAllEnvs());
describe("provider credential vault",()=>{
  const key="01".repeat(32), rotated="02".repeat(32);
  const original={apiKey:"fixture-secret",refreshToken:"fixture-refresh",providerSpecificData:{cookie:"fixture-cookie"},testStatus:"active"};
  it("encrypts secrets, preserves metadata and authenticates row identity",()=>{
    vi.stubEnv("TOPROUTER_CREDENTIAL_KEY",key);
    const sealed=encryptConnectionData(original,"id-1");
    expect(JSON.stringify(sealed)).not.toContain("fixture-");
    expect(sealed.testStatus).toBe("active");
    expect(decryptConnectionData(sealed,"id-1")).toEqual(original);
    expect(()=>decryptConnectionData(sealed,"id-2")).toThrow();
    expect(encryptConnectionData(sealed,"id-1")).toEqual(sealed);
  });
  it("rotates with the previous key and rejects missing or incorrect keys",()=>{
    vi.stubEnv("TOPROUTER_CREDENTIAL_KEY",key);
    const sealed=encryptConnectionData(original,"id-1");
    vi.stubEnv("TOPROUTER_CREDENTIAL_KEY",rotated);
    expect(()=>decryptConnectionData(sealed,"id-1")).toThrow();
    vi.stubEnv("TOPROUTER_CREDENTIAL_PREVIOUS_KEYS",key);
    const updated=encryptConnectionData(sealed,"id-1");
    expect(updated.apiKey.kid).not.toBe(sealed.apiKey.kid);
    vi.stubEnv("TOPROUTER_CREDENTIAL_PREVIOUS_KEYS","");
    expect(decryptConnectionData(updated,"id-1")).toEqual(original);
    vi.stubEnv("TOPROUTER_CREDENTIAL_KEY","");
    expect(()=>decryptConnectionData(updated,"id-1")).toThrow();
  });
  it("rejects tampering, required-mode missing key and invalid key material",()=>{
    vi.stubEnv("TOPROUTER_CREDENTIAL_KEY",key);
    const sealed=encryptConnectionData(original,"id-1");
    sealed.apiKey.tag=Buffer.alloc(16,0).toString("base64");
    expect(()=>decryptConnectionData(sealed,"id-1")).toThrow("authentication failed");
    vi.stubEnv("TOPROUTER_CREDENTIAL_KEY","");
    vi.stubEnv("TOPROUTER_CREDENTIAL_VAULT_REQUIRED","true");
    expect(()=>encryptConnectionData(original,"id-1")).toThrow();
    vi.stubEnv("TOPROUTER_CREDENTIAL_KEY","invalid");
    expect(()=>encryptConnectionData(original,"id-1")).toThrow();
  });
});
