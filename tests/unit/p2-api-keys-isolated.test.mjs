import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

const directory = mkdtempSync(join(tmpdir(), "toprouter-p2-key-"));
process.env.DATA_DIR=directory;
process.env.POSTGRES_ENABLED="false";
delete process.env.DATABASE_URL;

const [{ getAdapter }, keys] = await Promise.all([
  import("../../src/lib/db/driver.js"),
  import("../../src/lib/db/repos/apiKeysRepo.js"),
]);
try {
  test("new key uses 256-bit secret, DB contains only a digest/sentinel", async()=>{
    const db=await getAdapter();
    const created=await keys.createApiKey("P2 test","machine-1");
    assert.match(created.key,/^sk-tr-[A-Za-z0-9_-]{43}$/);
    assert.equal(await keys.validateStaticApiKey(created.key),true);
    const stored=await db.get("SELECT key,keyHash,keyLast4 FROM apiKeys WHERE id=?",[created.id]);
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
  test("migrated legacy API key stays valid until deliberately rotated",async()=>{
    const db=await getAdapter();
    const old="sk-legacy-test-credential-high-entropy";
    const digest=createHash("sha256").update(old).digest("hex");
    await db.run("INSERT INTO apiKeys(id,key,keyHash,keyLast4,name,machineId,isActive,createdAt) VALUES(?,?,?,?,?,?,?,?)",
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
