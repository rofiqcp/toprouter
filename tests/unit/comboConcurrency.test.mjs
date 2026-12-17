import test from "node:test";
import assert from "node:assert/strict";
import { withViolaGenerateConcurrency, withComboConcurrency, __comboConcurrencyTestConfig } from "../../src/sse/services/comboConcurrency.js";

const quietLog = { info() {}, warn() {} };
const invoke = (run, comboName = "VIOLA-GENERATE") => withViolaGenerateConcurrency({
  comboName,
  signal: new AbortController().signal,
  log: quietLog,
  run,
});

test("VIOLA-GENERATE limits active responses until response bodies finish", async () => {
  assert.equal(__comboConcurrencyTestConfig.maxActive, 2);
  let started = 0;
  const run = (label) => invoke(async () => {
    started += 1;
    return new Response(label);
  });

  const [first, second] = await Promise.all([run("first"), run("second")]);
  let thirdStarted = false;
  const thirdPromise = run("third").then((response) => {
    thirdStarted = true;
    return response;
  });
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(started, 2, "third request must wait while both response bodies are unread");
  assert.equal(thirdStarted, false);

  assert.equal(await first.text(), "first");
  const third = await thirdPromise;
  assert.equal(started, 3, "reading a completed response releases one slot");
  assert.equal(await second.text(), "second");
  assert.equal(await third.text(), "third");
});

test("other Combos do not use the VIOLA-GENERATE admission queue", async () => {
  let called = false;
  const response = await invoke(async () => {
    called = true;
    return new Response("ok");
  }, "VIOLA-CHAT");
  assert.equal(called, true);
  assert.equal(await response.text(), "ok");
});

test("configurable combo isolates its queue and releases on request abort", async () => {
  const controller = new AbortController();
  const policy = { enabled:true,maxActive:1,maxWaiting:1,timeoutMs:1000 };
  let started=0;
  const first=await withComboConcurrency({comboName:"CUSTOM",policy,signal:controller.signal,run:async()=>{
    started++;return new Response(new ReadableStream({pull(){}}));
  }});
  const second=withComboConcurrency({comboName:"CUSTOM",policy,run:async()=>{started++;return new Response("second");}});
  const rejected=await withComboConcurrency({comboName:"CUSTOM",policy,run:async()=>new Response("not allowed")});
  assert.equal(rejected.status,503);
  assert.equal(started,1);
  controller.abort();
  assert.equal(await (await second).text(),"second");
  assert.equal(started,2);
  await first.body.cancel();
});
