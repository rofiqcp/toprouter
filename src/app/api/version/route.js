import https from "https";
import pkg from "../../../../package.json" with { type: "json" };

const TOPROUTER_VERSION_MANIFEST =
  process.env.TOPROUTER_VERSION_MANIFEST ||
  "https://raw.githubusercontent.com/rofiqcp/toprouter/main/package.json";
const VERSION_CACHE_TTL_MS = 3600000;

const versionCache = (global.__toprouterVersionCache ??= { value: null, fetchedAt: 0 });

function fetchLatestVersion() {
  return new Promise((resolve) => {
    const req = https.get(
      TOPROUTER_VERSION_MANIFEST,
      {
        timeout: 4000,
        headers: { "User-Agent": "TopRouter-Version-Check" },
      },
      (res) => {
        if (res.statusCode && res.statusCode >= 400) {
          res.resume();
          resolve(null);
          return;
        }
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data).version || null);
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
  });
}

function compareVersions(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

async function getLatestVersionCached() {
  if (versionCache.value && Date.now() - versionCache.fetchedAt < VERSION_CACHE_TTL_MS) {
    return versionCache.value;
  }
  const latest = await fetchLatestVersion();
  if (latest) {
    versionCache.value = latest;
    versionCache.fetchedAt = Date.now();
  }
  return latest;
}

export async function GET() {
  const currentVersion = pkg.version;
  const latestVersion = await getLatestVersionCached();
  const hasUpdate = latestVersion ? compareVersions(latestVersion, currentVersion) > 0 : false;

  return Response.json({
    product: "TopRouter",
    currentVersion,
    latestVersion,
    hasUpdate,
  });
}
