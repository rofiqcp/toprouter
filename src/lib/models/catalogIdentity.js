import { resultRows } from "../db/queryResults.js";
import REGISTRY from "../../../open-sse/providers/registry/index.js";
import {resolveProviderAlias} from "../../../open-sse/services/model.js";
import {getProviderNodes} from "../db/repos/nodesRepo.js";

// Preserve case-sensitive upstream model IDs. Only merge prefixes that the
// actual router resolves to the same provider. Never equate model names across vendors.
export async function catalogIdentityMap(){
 const aliases=new Map(),reserved=new Set();
 for(const r of REGISTRY){
  const preferred=[r.uiAlias,r.alias,r.id].find(p=>p&&resolveProviderAlias(p)===r.id)||r.id;
  for(const p of [r.id,r.alias,...(r.aliases||[])].filter(Boolean)){
   reserved.add(p);
   if(resolveProviderAlias(p)===r.id)aliases.set(p,{canonical:r.id,preferred});
  }
 }
 reserved.add("xmtp");aliases.set("xmtp",{canonical:"xiaomi-tokenplan",preferred:"xmtp"});
 aliases.set("xiaomi-tokenplan",{canonical:"xiaomi-tokenplan",preferred:"xmtp"});
 const nodes=await getProviderNodes();
 const counts=new Map();
 for(const n of nodes)if(n.prefix)counts.set(n.prefix,(counts.get(n.prefix)||0)+1);
 for(const n of nodes){
  if(!["openai-compatible","anthropic-compatible","custom-embedding"].includes(n.type))continue;
  if(!n.prefix||reserved.has(n.prefix)||counts.get(n.prefix)!==1||reserved.has(n.id))continue;
  aliases.set(n.id,{canonical:n.id,preferred:n.prefix});
  aliases.set(n.prefix,{canonical:n.id,preferred:n.prefix});
 }
 return aliases;
}

export async function uniqueCatalogQuery(){
 const aliases=await catalogIdentityMap();
 const values=[...aliases.entries()].map(([prefix,{canonical,preferred}])=>[prefix,canonical,preferred]);
 const sql=`WITH aliases(prefix,canonical,preferred) AS (SELECT * FROM unnest($1::text[],$2::text[],$3::text[])),
   source_rows AS (
     SELECT c.*,COALESCE(a.canonical,c.provider) AS canonicalprovider,COALESCE(a.preferred,c.provider) AS preferredprefix
     FROM modelcatalog c LEFT JOIN aliases a ON c.provider=a.prefix
   ), ranked AS (
     SELECT *,ROW_NUMBER() OVER (PARTITION BY canonicalprovider,model ORDER BY CASE WHEN provider=preferredprefix THEN 0 ELSE 1 END,id) AS rn,
       MIN(enabled) OVER (PARTITION BY canonicalprovider,model) AS effectiveenabled,
       MAX(lastseen) OVER (PARTITION BY canonicalprovider,model) AS newestseen,
       FIRST_VALUE(lasttest) OVER latest AS newesttest,
       FIRST_VALUE(testok) OVER latest AS newestok,
       FIRST_VALUE(latencyms) OVER latest AS newestlatency,
       FIRST_VALUE(error) OVER latest AS newesterror
     FROM source_rows
     WINDOW latest AS (PARTITION BY canonicalprovider,model ORDER BY lasttest DESC NULLS LAST,id)
   ), unique_catalog AS (
     SELECT id,provider,model,kind,name,source,effectiveenabled AS enabled,newestseen AS lastseen,
       newesttest AS lasttest,newestok AS testok,newestlatency AS latencyms,newesterror AS error,canonicalprovider,preferredprefix
     FROM ranked WHERE rn=1
   ) `;
 return {sql,params:[values.map(x=>x[0]),values.map(x=>x[1]),values.map(x=>x[2])],aliases};
}

// Resolve selected historical IDs to the one current, stored catalog entry.
// Reject multiple aliases of one model instead of charging twice.
export async function resolveCatalogSelection(db,ids){
 const projection=await uniqueCatalogQuery();
 const canonicalKeys=ids.map(id=>{
  const sep=id.indexOf("/"),prefix=id.slice(0,sep),model=id.slice(sep+1);
  return [projection.aliases.get(prefix)?.canonical||prefix,model];
 });
 if(new Set(canonicalKeys.map(key=>JSON.stringify(key))).size!==ids.length)throw Error("Model selection contains duplicate provider/model aliases");
 if(!ids.length)return [];
 const rows=await db.query(projection.sql+"SELECT * FROM unique_catalog WHERE (canonicalprovider,model) IN (SELECT * FROM unnest($4::text[],$5::text[]))",[...projection.params,canonicalKeys.map(x=>x[0]),canonicalKeys.map(x=>x[1])]).then(resultRows);
 const lookup=new Map(rows.map(row=>[JSON.stringify([row.canonicalprovider,row.model]),row]));
 return canonicalKeys.map(key=>lookup.get(JSON.stringify(key))).filter(Boolean);
}
