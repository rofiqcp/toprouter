const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const pg = require("pg");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const root = path.resolve(__dirname, "../..");
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const dist = process.env.QA_DIST_DIR || ".next-audit-20261207";
const port = Number(process.env.QA_PORT || 20149);
const base = "http://127.0.0.1:" + port;
async function run() {
  const url = new URL(fs.readFileSync(path.join(root, ".env.test"), "utf8").split(/\r?\n/).find(line => line.startsWith("DATABASE_URL=")).slice(13));
  assert.ok(url.pathname.endsWith("_test"), "Dedicated test database required");
  const pool = new pg.Pool({ connectionString: url.href, max: 1 });
  const schema = "tr_test_" + randomUUID().replaceAll("-", "");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tr-ui-"));
  let app, admin, browser, created = false;
  try {
    await pool.query('CREATE SCHEMA "' + schema + '"');
    created = true;
    url.searchParams.set("options", "-c search_path=" + schema);
    const password = "local-test-" + randomUUID();
    const env = { PATH: process.env.PATH, HOME: dir, DATA_DIR: dir, POSTGRES_ENABLED: "true", DATABASE_URL: url.href,
      JWT_SECRET: randomUUID() + randomUUID(), INITIAL_PASSWORD: password, DISABLE_BACKGROUND_TOKEN_REFRESH: "true",
      NODE_ENV: "production", NEXT_DIST_DIR: dist, PORT: String(port), HOSTNAME: "127.0.0.1", NEXT_TELEMETRY_DISABLED: "1" };
    const split=process.env.QA_SPLIT==="1";
    const internalToken=randomUUID()+randomUUID();
    const adminPort=port+1;
    const frontEnv={...env};
    if(split){
      admin=spawn(process.execPath,[path.join(root,dist,"standalone/custom-server.js")],{
        cwd:root,env:{...env,PORT:String(adminPort),TOPROUTER_PROCESS_ROLE:"admin",TOPROUTER_INTERNAL_TOKEN:internalToken,TOPROUTER_DISABLE_BOOTSTRAP:"true"},stdio:["ignore","pipe","pipe"]});
      admin.stdout.resume();admin.stderr.on("data",d=>console.error("ADMIN",String(d).slice(0,500)));
      delete frontEnv.DATABASE_URL;delete frontEnv.JWT_SECRET;delete frontEnv.INITIAL_PASSWORD;
      Object.assign(frontEnv,{TOPROUTER_PROCESS_ROLE:"frontend",TOPROUTER_ADMIN_PORT:String(adminPort),TOPROUTER_INTERNAL_TOKEN:internalToken,TOPROUTER_DISABLE_BOOTSTRAP:"true"});
    }
    app = spawn(process.execPath, [path.join(root, dist, "standalone/custom-server.js")], { cwd: root, env:frontEnv, stdio: ["ignore","pipe","pipe"] });
    app.stdout.resume(); app.stderr.on("data",d=>console.error("FRONTEND",String(d).slice(0,500)));
    let ready = false;
    for (let i=0;i<80;i++) {
      if (app.exitCode !== null) break;
      try { if ((await fetch(base+"/api/health", {signal:AbortSignal.timeout(500)})).ok) {ready=true;break;} } catch {}
      await pause(250);
    }
    assert.ok(ready, "Isolated application not ready");
    if(split){
      const direct="http://127.0.0.1:"+adminPort;
      assert.equal((await fetch(base+"/api/internal/frontend-guard",{method:"POST",headers:{"x-toprouter-internal-token":internalToken}})).status,404);
      assert.equal((await fetch(direct+"/api/internal/frontend-guard",{method:"POST"})).status,404);
      assert.equal((await fetch(base+"/api/settings")).status,401);
      assert.equal((await fetch(base+"/dashboard/providers",{redirect:"manual"})).status,307);
      assert.equal((await fetch(base+"/api/oauth/cursor/auto-import",{headers:{"x-forwarded-for":"203.0.113.5"}})).status,403);
      console.log("SPLIT_SECURITY_PASS");
    }
    browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_BIN || "/usr/bin/google-chrome", args:["--disable-dev-shm-usage","--no-sandbox"]});
    for (const width of [360,768,1440]) {
      const context = await browser.newContext({viewport:{width,height:850}});
      // Block external browser calls and all gateway inference routes.
      await context.route("**/*", route => {
        const u = new URL(route.request().url());
        return u.origin === base && !/^\/(v1|v1beta|codex|responses)(\/|$)/.test(u.pathname) ? route.continue() : route.abort();
      });
      const login = await context.request.post(base+"/api/auth/login",{data:{password}});
      assert.equal(login.status(),200,"Fixture login");
      const page = await context.newPage(), errors = [];
      page.on("pageerror", e => errors.push(e.message.slice(0,160)));
      for (const p of ["/dashboard/providers","/dashboard/all-models","/dashboard/combos","/dashboard/basic-chat","/dashboard/usage","/dashboard/quota","/dashboard/endpoint"]) {
        const response = await page.goto(base+p,{waitUntil:"domcontentloaded",timeout:20000});
        await page.locator("main > header.shrink-0").waitFor({timeout:15000});
        await pause(650);
        const layout = await page.evaluate(() => {
          const h=document.querySelector("main > header.shrink-0"), s=document.getElementById("dashboard-navigation");
          return {headerWidth:h.clientWidth,headerScroll:h.scrollWidth,sidebarCount:document.querySelectorAll("#dashboard-navigation aside").length,navVisibility:getComputedStyle(s).visibility};
        });
        console.log("UI",width,p,response.status(),JSON.stringify(layout));
        assert.equal(response.status(),200,p);
        assert.ok(layout.headerScroll<=layout.headerWidth+2,p+" header overflow");
        assert.equal(layout.sidebarCount,1,p+" duplicated sidebar");
        if(p==="/dashboard/all-models"){
          assert.equal(await page.locator("main h1").count(),1,"All Models must have one main heading");
          assert.equal(await page.locator('#dashboard-navigation a[href="/dashboard/basic-chat"]').count(),1,"Basic Chat navigation must be unique");
        }
        if(width<1024) {
          // A legitimate first-run dialog must be dismissed before interacting with the header.
          const modal = page.locator('div.fixed.inset-0.z-50').filter({has:page.locator('div.backdrop-blur-\\[2px\\]')});
          if (await modal.first().isVisible()) {
            console.log('INITIAL_DIALOG',p,(await modal.first().locator('h2').allTextContents()).join(' '));
            await page.keyboard.press('Escape');
            await pause(400);
          }
          const toggle=page.getByRole("button",{name:"Open navigation"});
          await toggle.click({timeout:5000});await pause(350);
          assert.equal(await toggle.getAttribute("aria-expanded"),"true");
          await page.keyboard.press("Escape");await pause(350);
          assert.equal(await toggle.getAttribute("aria-expanded"),"false");
        }
      }
      if (process.env.QA_COMBO_WRITES === "1") {
        // All changes are confined to this fixture's generated PostgreSQL schema.
        const name = "perf-fixture-" + width;
        const button = label => page.getByRole("button", {name:label,exact:true}).last();
        const input = page.locator("input[placeholder=my-combo]");
        const list = async () => {
          const response = await context.request.get(base + "/api/combos");
          assert.equal(response.status(),200);
          return (await response.json()).combos;
        };
        await page.goto(base + "/dashboard/combos", {waitUntil:"domcontentloaded"});
        await page.locator("button").filter({hasText:"Create Combo"}).first().click({timeout:8000});
        await input.fill(name);
        await button("Create").click();
        const row = page.locator(".combo-row").filter({hasText:name});
        await row.waitFor({timeout:8000});
        const saved = (await list()).find(c=>c.name===name);
        assert.ok(saved?.id);
        await row.locator("button[title=Edit]").click();
        await input.fill(name + "-updated");
        await button("Save").click();
        await page.getByText(name+"-updated", {exact:true}).waitFor({timeout:8000});
        assert.equal((await list()).find(c=>c.id===saved.id)?.name, name+"-updated");
        await row.locator("button[title=Delete]").click();
        await button("Confirm").click();
        await row.waitFor({state:"detached",timeout:8000});
        assert.equal((await list()).some(c=>c.id===saved.id),false);
        console.log("COMBO_WRITE_PASS",width);
      }
      if (width===1440 && process.env.QA_TEST_CATALOG_POLLING==="1") {
        let requests=0;
        await page.route("**/api/all-models?*", async route=>{
          const query=new URL(route.request().url()).searchParams;
          if(query.get("view"))return route.continue();
          requests++;
          const q=query.get("q")||"";
          if(q==="error")return route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"fixture unavailable"})});
          if(!q)await pause(4300);
          if(q==="old")await pause(2500);
          const models=q==="missing"?[]:[{id:"fixture-"+(q||"initial"),provider:"fixture",model:"fixture-"+(q||"initial"),kind:"llm",source:"test",enabled:true,testok:null,latencyms:null,lasttest:null}];
          try{await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({models,total:models.length})});}catch{}
        });
        await page.route("**/api/model-jobs",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[]})}));
        await page.goto(base+"/dashboard/all-models",{waitUntil:"domcontentloaded",timeout:20000});
        await page.getByRole("button",{name:"Model catalog",exact:true}).click();
        await page.getByText("fixture-initial",{exact:true}).waitFor({timeout:12000});
        assert.equal(requests,1,"Slow catalog request must survive the polling interval");
        const search=page.getByRole("textbox",{name:"Search all models"});
        await search.fill("old");
        await pause(200);
        await search.fill("new");
        await page.getByText("fixture-new",{exact:true}).waitFor({timeout:7000});
        await pause(2700);
        assert.equal(await page.getByText("fixture-old",{exact:true}).count(),0,"Stale search result must be ignored");
        await search.fill("missing");
        await page.getByText("No models match your search.",{exact:true}).waitFor({timeout:7000});
        await search.fill("error");
        await page.getByRole("alert").filter({hasText:"Catalog could not be refreshed"}).waitFor({timeout:7000});
        await search.fill("recovered");
        await page.getByText("fixture-recovered",{exact:true}).waitFor({timeout:7000});
        assert.equal(await page.getByRole("alert").filter({hasText:"Catalog could not be refreshed"}).count(),0);
        console.log("CATALOG_POLLING_BROWSER_PASS slow_request=true stale_ignored=true empty_state=true recovered=true");
        const fixtureJobs=Array.from({length:12},(_,i)=>({id:"fixture-job-"+i,type:"fixture-job-"+i,state:i===0?"running":"completed",total:1,completed:i===0?0:1,passed:i===0?0:1}));
        await page.unroute("**/api/model-jobs");
        await page.route("**/api/model-jobs",route=>route.fulfill({json:{jobs:fixtureJobs}}));
        await page.getByRole("button",{name:/job history/i}).click();
        // Idle job history polls every 15 seconds. Allow one complete interval plus rendering.
        await page.getByText("fixture-job-11",{exact:true}).waitFor({timeout:20000});
        assert.equal(await page.getByRole("button",{name:"View saved details"}).count(),12);
        let pauseCount=0;
        await page.route("**/api/model-jobs/fixture-job-*",async route=>{
          const id=new URL(route.request().url()).pathname.split("/").pop();
          if(route.request().method()==="POST"){
            pauseCount++;
            assert.deepEqual(route.request().postDataJSON(),{action:"pause"});
            await pause(600);
            fixtureJobs[0].state="paused";
            return route.fulfill({json:{job:fixtureJobs[0]}});
          }
          if(id==="fixture-job-0")await pause(1100);
          try{await route.fulfill({json:{job:{id,items:[{id:"detail-"+id,provider:"fixture",modelid:"detail-"+id,state:"completed"}]}}});}catch{}
        });
        const details=page.getByRole("button",{name:"View saved details"});
        await details.nth(0).click();
        await details.first().click();
        await page.getByText(/detail-fixture-job-1 · completed/).waitFor({timeout:8000});
        await pause(1250);
        assert.equal(await page.getByText(/detail-fixture-job-0 · completed/).count(),0);
        await page.getByRole("button",{name:"Pause",exact:true}).dblclick();
        await page.getByRole("button",{name:"Resume",exact:true}).waitFor({timeout:8000});
        assert.equal(pauseCount,1,"Repeated click must not dispatch two mutations");
        console.log("JOB_HISTORY_BROWSER_PASS all_12_jobs_visible=true stale_details_ignored=true one_pause_dispatch=true");
      }
      console.log("PAGE_ERRORS",width,JSON.stringify(errors));
      assert.deepEqual(errors,[]);
      await context.close();
    }
    console.log("BROWSER_TEST_PASS");
  } finally {
    if(browser)await browser.close();
    if(app&&app.exitCode===null){app.kill();await once(app,"exit");}
    if(admin&&admin.exitCode===null){admin.kill();await once(admin,"exit");}
    if(created)await pool.query('DROP SCHEMA "'+schema+'" CASCADE');
    await pool.end();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
