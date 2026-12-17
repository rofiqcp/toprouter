const { chromium } = require("/home/sirobo/koreksi/frontend/node_modules/playwright");
const { execFileSync } = require("node:child_process");

(async () => {
  const pm2 = JSON.parse(execFileSync("pm2", ["jlist"], {
    env: { ...process.env, PM2_HOME: "/home/sirobo/.pm2" },
    encoding: "utf8", maxBuffer: 25e6,
  }));
  const secret = pm2.find((app) => app.name === "toprouter")?.pm2_env?.JWT_SECRET;
  if (!secret) throw new Error("TopRouter production auth configuration unavailable");
  const { SignJWT } = await import("jose");
  const token = await new SignJWT({ authenticated: true })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("3m")
    .sign(new TextEncoder().encode(secret));

  const baseUrl = process.env.USAGE_BASE_URL || "http://127.0.0.1:20128";
  const browser = await chromium.launch({
    headless: true,
    executablePath: "/usr/bin/google-chrome",
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    const context = await browser.newContext();
    await context.addCookies([{
      name: "auth_token", value: token, url: baseUrl, httpOnly: true,
    }]);
    const page = await context.newPage();
    const errors = [];
    let sseStatus = null;
    const badResponses = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("response", (response) => {
      if (response.url().endsWith("/api/usage/stream")) sseStatus = response.status();
      if (response.status() >= 400) badResponses.push([response.status(), response.url().slice(-120)]);
    });

    const response = await page.goto(`${baseUrl}/dashboard/usage`, {
      waitUntil: "domcontentloaded", timeout: 20000,
    });
    if (response.status() !== 200) throw new Error("Dashboard responded HTTP " + response.status());
    await page.getByText("● Live").waitFor({ timeout: 30000 });
    await page.waitForTimeout(1500);
    const failedAssets = badResponses.filter(([, url]) => url.includes("/_next/static/") || url.includes("/providers/"));
    if (failedAssets.length) throw new Error("Dashboard assets failed: " + JSON.stringify(failedAssets.slice(0, 4)));
    await page.getByText("Total Requests", { exact: true }).waitFor({ timeout: 12000 });
    await page.getByText("Recent Requests", { exact: true }).waitFor({ timeout: 12000 });
    if (sseStatus !== 200) throw new Error("Authenticated SSE returned " + sseStatus);
    if (errors.length) throw new Error("Browser errors: " + JSON.stringify(errors.slice(0, 3)));
    console.log("USAGE_BROWSER_QA_PASS", "page=200", "sse=200", "live_badge=true", "js_errors=0");

    await context.close();
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error("USAGE_BROWSER_QA_FAIL", error.message);
  process.exitCode = 1;
});
