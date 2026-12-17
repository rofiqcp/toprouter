import { firstRow, resultRows, withTransaction } from "./queryResults.js";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const MARKER = "__trCredentialVault";
const FIELDS = new Set(["apiKey", "accessToken", "refreshToken", "idToken", "providerSpecificData",
  "clientSecret", "password", "cookie", "cookies", "sessionToken", "privateKey"]);
function parseKey(value) {
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new Error("Credential vault key must be 32 bytes in hexadecimal");
  const key = Buffer.from(value,"hex");
  return { key, id: createHash("sha256").update(key).digest("hex").slice(0,24) };
}
function keyRing() {
  const active = process.env.TOPROUTER_CREDENTIAL_KEY;
  const previous = process.env.TOPROUTER_CREDENTIAL_PREVIOUS_KEYS;
  if (!active) {
    if (previous || process.env.TOPROUTER_CREDENTIAL_VAULT_REQUIRED === "true")
      throw new Error("Credential vault active key is required");
    return null;
  }
  const current = parseKey(active);
  const keys = new Map([current, ...(previous||"").split(",").filter(Boolean).map(parseKey)].map(k=>[k.id,k.key]));
  return { current, keys };
}
function context(id, field) { return Buffer.from(JSON.stringify(["toprouter-provider-v1",id,field])); }
function isEnvelope(value) { return value && typeof value === "object" && Object.hasOwn(value, MARKER); }
function seal(value,id,field,ring) {
  const iv=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",ring.current.key,iv);
  cipher.setAAD(context(id,field));
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(value),"utf8"),cipher.final()]);
  return { [MARKER]:1, kid:ring.current.id, iv:iv.toString("base64"),
    tag:cipher.getAuthTag().toString("base64"), data:ciphertext.toString("base64") };
}
function open(value,id,field,ring) {
  const key=ring?.keys.get(value.kid);
  if (value[MARKER]!==1 || !key) throw new Error("Credential vault key unavailable");
  try {
    const decipher=createDecipheriv("aes-256-gcm",key,Buffer.from(value.iv,"base64"),{authTagLength:16});
    decipher.setAAD(context(id,field));
    decipher.setAuthTag(Buffer.from(value.tag,"base64"));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.data,"base64")),decipher.final()]).toString("utf8"));
  } catch { throw new Error("Credential vault authentication failed"); }
}
export function decryptConnectionData(data,id) {
  const ring=keyRing();
  return Object.fromEntries(Object.entries(data||{}).map(([field,value])=>
    [field,isEnvelope(value)?open(value,id,field,ring):value]));
}
export function encryptConnectionData(data,id) {
  const ring=keyRing();
  return Object.fromEntries(Object.entries(data||{}).map(([field,value])=>{
    if (isEnvelope(value)) {
      const clear=open(value,id,field,ring);
      return [field,value.kid===ring.current.id?value:seal(clear,id,field,ring)];
    }
    return [field,ring && FIELDS.has(field) && value!=null?seal(value,id,field,ring):value];
  }));
}
export async function migrateCredentialVault(db) {
  const ring=keyRing();
  if (!ring) {
    const protectedRow=await db.query("SELECT id FROM providerconnections WHERE data LIKE $1 LIMIT 1",["%"+MARKER+"%"]).then(firstRow);
    if(protectedRow) throw new Error("Credential vault key required to open existing encrypted credentials");
    return;
  }
  await withTransaction(db, async tx=>{
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1)) AS locked",["toprouter:credential-vault"]).then(firstRow);
    const rows=await tx.query("SELECT id,data FROM providerconnections FOR UPDATE").then(resultRows);
    for(const row of rows){
      const old=typeof row.data==="string"?JSON.parse(row.data):row.data;
      const next=encryptConnectionData(old,row.id);
      if(JSON.stringify(old)!==JSON.stringify(next))
        await tx.query("UPDATE providerconnections SET data=$1 WHERE id=$2",[JSON.stringify(next),row.id]);
    }
  });
}
