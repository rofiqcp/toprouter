import { firstRow, resultRows, withTransaction } from "../queryResults.js";
import { createHash } from "node:crypto";
const FINGERPRINT = /^fp:[a-f0-9]{64}$/;
export function usageKeyIdentity(value) {
  if (typeof value !== "string" || !value || value === "local-no-key") return null;
  return FINGERPRINT.test(value) ? value : "fp:" + createHash("sha256").update(value).digest("hex");
}
export function maskUsageKey(value) {
  const fingerprint=usageKeyIdentity(value);
  return fingerprint ? "key-••••" + fingerprint.slice(-8) : null;
}
// Explicit offline maintenance: old workers must be stopped before running this
// transaction, because older code still writes raw credentials to the table.
export async function scrubLegacyUsageCredentials(db) {
  await withTransaction(db, async tx=>{
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1)) AS locked",["toprouter:usage-write"]).then(firstRow);
    const distinct=await tx.query("SELECT DISTINCT apiKey FROM usagehistory WHERE apiKey IS NOT NULL").then(resultRows);
    for(const row of distinct){
      const next=usageKeyIdentity(row.apiKey);
      if(next!==row.apiKey) await tx.query("UPDATE usagehistory SET apiKey=$1 WHERE apiKey=$2",[next,row.apiKey]);
    }
    const daily=await tx.query("SELECT dateKey,data FROM usagedaily").then(resultRows);
    for(const row of daily){
      const data=typeof row.data==="string"?JSON.parse(row.data):row.data;
      if(!data?.byApiKey)continue;
      const next=Object.create(null);
      for(const entry of Object.values(data.byApiKey)){
        const apiKey=usageKeyIdentity(entry.apiKey);
        const key=`${apiKey||"local-no-key"}|${entry.rawModel||""}|${entry.provider||"unknown"}`;
        const existing=next[key];
        if(!existing) next[key]={...entry,apiKey};
        else for(const field of ["requests","promptTokens","cachedTokens","completionTokens","cost"])
          existing[field]=(Number(existing[field])||0)+(Number(entry[field])||0);
      }
      const old=JSON.stringify(data.byApiKey);
      if(old!==JSON.stringify(next)){data.byApiKey=next;await tx.query("UPDATE usagedaily SET data=$1 WHERE dateKey=$2",[JSON.stringify(data),row.dateKey]);}
    }
  });
}
