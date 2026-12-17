import { firstRow } from "../../src/lib/db/queryResults.js";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

const directory = mkdtempSync(join(tmpdir(), "toprouter-p2-key-"));
process.env.DATA_DIR=directory;
if(!process.env.DATABASE_URL || !new URL(process.env.DATABASE_URL).pathname.endsWith("_test") || !/search_path=tr_test_/.test(new URL(process.env.DATABASE_URL).searchParams.get("options")||"")) throw Error("Isolated PostgreSQL test schema required");

const [{ getDatabase }, keys] = await Promise.all([
  import("../../src/lib/db/driver.js"),
  import("../../src/lib/db/repos/apiKeysRepo.js"),
]);
try {
  test("new key uses 256-bit secret, DB contains only a digest/sentinel", async()=>{
    const db=await getDatabase();
    const created=await keys.createApiKey("P2 test","machine-1");
    assert.match(created.key,/^sk-tr-[A-Za-z0-9_-]{43}$/);
    assert.equal(await keys.validateStaticApiKey(created.key),true);
    const stored=await db.query("SELECT key,keyHash,keyLast4 FROM apikeys WHERE id=$1",[created.id]).then(firstRow);
    assert.notEqual(stored.key,created.key);
    assert.equal(stored.key,"hash:"+stored.keyHash);
    assert.equal(stored.keyHash,createHash("sha256").update(created.key).digest("hex"));
    assert.equal(stored.keyLast4,created.key.slice(-4));
    const list=await keys.getApiKeys();
    assert.equal(list[0].key,null);
    assert.equal(list[0].legacy,false);
    assert.ok(list[0].maskedKey.includes(created.key.slice(-4)));
    const before=created.key;
    await keys.updateApiKey(created.id,{isActive:false});
    assert.equal(await keys.validateStaticApiKey(before),false);
    await keys.updateApiKey(created.id,{isActive:true});
    assert.equal(await keys.validateStaticApiKey(before),true);
    const rotated=await keys.rotateApiKey(created.id);
    assert.notEqual(rotated.key,before);
    assert.equal(await keys.validateStaticApiKey(before),false);
    assert.equal(await keys.validateStaticApiKey(rotated.key),true);
    assert.equal((await keys.getApiKeyById(created.id)).key,null);
    assert.equal(await keys.deleteApiKey(created.id),true);
    assert.equal(await keys.validateStaticApiKey(rotated.key),false);
  });
  test("key policy, expiry and fingerprint survive export/import and rotation", async()=>{
    const { exportDb, importDb } = await import("../../src/lib/db/index.js");
    const policy = {restricted:true,allow:["model:openai/gpt-test","combo:TEST"],expiresAt:null};
    const created = await keys.createApiKey("Policy","machine-1",policy);
    assert.deepEqual((await keys.findStaticApiKey(created.key)).policy,policy);
    const snapshot=await exportDb();
    assert.equal(snapshot.apiKeys.find(k=>k.id===created.id).keyHash,createHash("sha256").update(created.key).digest("hex"));
    await importDb(snapshot);
    assert.equal(await keys.validateStaticApiKey(created.key),true);
    assert.deepEqual((await keys.findStaticApiKey(created.key)).policy,policy);
    const rotated=await keys.rotateApiKey(created.id);
    assert.deepEqual(rotated.policy,policy);
    await keys.updateApiKey(created.id,{policy:{...policy,expiresAt:"2000-01-01T00:00:00.000Z"}});
    assert.equal(await keys.validateStaticApiKey(rotated.key),false);
    await keys.deleteApiKey(created.id);
  });
  test("migrated legacy API key stays valid until deliberately rotated",async()=>{
    const db=await getDatabase();
    const old="sk-legacy-test-credential-high-entropy";
    const digest=createHash("sha256").update(old).digest("hex");
    await db.query("INSERT INTO apikeys(id,key,keyHash,keyLast4,name,machineId,isActive,createdAt) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
      ["legacy-key",old,digest,old.slice(-4),"Legacy Key","test-machine",1,new Date().toISOString()]);
    const data=await keys.getApiKeyById("legacy-key");
    assert.equal(data.key,old);
    assert.equal(data.legacy,true);
    assert.equal(await keys.validateStaticApiKey(old),true);
    const rotated=await keys.rotateApiKey("legacy-key");
    assert.equal(await keys.validateStaticApiKey(old),false);
    assert.equal(await keys.validateStaticApiKey(rotated.key),true);
    assert.equal((await keys.getApiKeyById("legacy-key")).key,null);
  });
} finally {
  process.on("exit",()=>rmSync(directory,{recursive:true,force:true}));
}
