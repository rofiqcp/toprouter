import {describe,it,expect,afterEach} from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {parseTOML,parseYAML} from "confbox";
import {MANAGED_CLI_IDS,buildCliConfig,normalizeCliEndpoint,getCliLayout,updateManagedCli,getManagedCliStatus} from "@/app/api/cli-tools/managedCliConfig.js";
const data={baseUrl:"https://ai.otomasi.app",model:"fixture/model",apiKey:"fixture-key"};
const dirs=[];
afterEach(async()=>{for(const d of dirs.splice(0))await fs.rm(d,{recursive:true,force:true})});
const parse=(s,fmt)=>fmt==="toml"?parseTOML(s):fmt==="yaml"?parseYAML(s):JSON.parse(s);
describe("Managed CLI configuration",()=>{
 it.each(MANAGED_CLI_IDS)("applies and resets %s while keeping unrelated settings",async id=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),"toprouter-cli-test-"));dirs.push(home);
  const opts={home,xdg:path.join(home,".config"),searchPath:""};
  const {file,format}=await getCliLayout(id,opts);await fs.mkdir(path.dirname(file),{recursive:true});
  const original=format==="toml"?"[custom]\nvalue = 42\n":format==="yaml"?"custom:\n  value: 42\n":JSON.stringify({custom:{value:42}});
  await fs.writeFile(file,original);
  expect((await updateManagedCli(id,data,opts)).success).toBe(true);
  const status=await getManagedCliStatus(id,opts);expect(status.hasTopRouter).toBe(true);expect(status.binaryInstalled).toBe(false);expect(JSON.stringify(status)).not.toContain("fixture-key");
  expect((await fs.stat(file)).mode&0o777).toBe(0o600);
  expect(parse(await fs.readFile(file,"utf8"),format).custom.value).toBe(42);
  expect((await updateManagedCli(id,null,opts)).changed).toBe(true);
  expect((await getManagedCliStatus(id,opts)).hasTopRouter).toBe(false);
  expect(parse(await fs.readFile(file,"utf8"),format).custom.value).toBe(42);
 });
 it("rejects unrelated destinations",()=>expect(()=>normalizeCliEndpoint("https://unrelated.example")).toThrow());
 it("refuses invalid configs and unmanaged connections",()=>{
  expect(()=>buildCliConfig("pi","{invalid","json",data)).toThrow();
  expect(()=>buildCliConfig("forge","[openai]\nbase_url = \"https://api.openai.com/v1\"","toml",data)).toThrow();
  expect(()=>buildCliConfig("smelt",JSON.stringify({baseUrl:"https://api.openai.com/v1"}),"json",data)).toThrow();
 });
 it("preserves existing Pi model metadata",()=>{
  const initial=buildCliConfig("pi","{}","json",{...data,reasoning:true,input:["text","image"]}).content;
  const next=JSON.parse(buildCliConfig("pi",initial,"json",data).content);
  expect(next.providers.toprouter.models[0]).toMatchObject({reasoning:true,input:["text","image"]});
 });
 it("refuses symbolic link config files",async()=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),"toprouter-cli-test-"));dirs.push(home);
  const opts={home,searchPath:""};
  const {file}=await getCliLayout("pi",opts);await fs.mkdir(path.dirname(file),{recursive:true});
  const target=path.join(home,"outside.json");await fs.writeFile(target,"{}");await fs.symlink(target,file);
  await expect(updateManagedCli("pi",data,opts)).rejects.toThrow();expect(await fs.readFile(target,"utf8")).toBe("{}");
 });
});
