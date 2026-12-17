const http = require("http");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { pathToFileURL } = require("url");

const origCreate = http.createServer.bind(http);

// Per-process secret proving x-9r-real-ip was stamped below rather than sent by the client.
// A bare `next start` / `next dev` never loads this file, so it cannot produce a matching
// header even though the env var is inherited by child processes. Named like x-9r-cli-token
// so the request-detail header sanitizer redacts it too.
const PEER_TOKEN = crypto.randomBytes(24).toString("hex");
process.env.NINEROUTER_PEER_TOKEN = PEER_TOKEN;

let backgroundRefreshStarted = false;

function startBackgroundTokenRefreshFromCustomServer() {
  // In a Next standalone build, initializeApp already owns this scheduler.
  // Avoid importing raw source ESM from the CommonJS wrapper a second time,
  // which otherwise triggers Node MODULE_TYPELESS_PACKAGE_JSON warnings.
  if (process.env.TOPROUTER_PROCESS_ROLE || fs.existsSync(path.join(__dirname, "server.js"))) return;
  if (backgroundRefreshStarted) return;
  backgroundRefreshStarted = true;
  // Prefer source path (repo / standalone that still has src). Fail-open if missing
  // — initializeApp also starts the same scheduler when the Next app boots.
  const modPath = path.join(__dirname, "src", "sse", "services", "backgroundTokenRefresh.js");
  import(pathToFileURL(modPath).href)
    .then((m) => {
      try {
        m.startBackgroundTokenRefresh();
      } catch (e) {
        console.error("[BackgroundTokenRefresh] start failed:", e && e.message ? e.message : e);
      }
      const stop = () => {
        try {
          m.stopBackgroundTokenRefresh();
        } catch {
          /* ignore */
        }
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    })
    .catch((e) => {
      // Expected in published CLI standalone (src/ not on disk). App bootstrap covers it.
      if (process.env.DEBUG_BACKGROUND_TOKEN_REFRESH) {
        console.error("[BackgroundTokenRefresh] import failed:", e && e.message ? e.message : e);
      }
    });
}

// Only presentation routes and static assets stay in the frontend process.
const uiPath = /^(?:\/$|\/(?:dashboard|login|landing|callback|_next|i18n|icons|providers)(?:\/|$)|\/(?:favicon\.svg|favicon\.ico|file\.svg|globe\.svg|next\.svg|vercel\.svg|window\.svg|sw\.js|robots\.txt|manifest\.webmanifest)$)/;
const hopHeaders = new Set(["connection","keep-alive","proxy-authenticate","proxy-authorization","te","trailer","transfer-encoding","upgrade"]);
// Isolate control-plane requests from long-lived inference streams. Both pools
// still traverse the existing administration authorization guard.
const adminAgent = new http.Agent({keepAlive:true,maxSockets:64,maxFreeSockets:16});
const inferenceAgent = new http.Agent({keepAlive:true,maxSockets:128,maxFreeSockets:16});
const inferencePath = /^\/(?:api\/)?(?:v1|v1beta|codex|responses)(?:\/|$)/;
function withoutHopHeaders(headers) {
  const named = new Set(String(headers.connection || "").toLowerCase().split(",").map(x=>x.trim()));
  return Object.fromEntries(Object.entries(headers).filter(([k])=>!hopHeaders.has(k.toLowerCase())&&!named.has(k.toLowerCase())));
}
function forwardToAdmin(req,res,ip,viaProxy,isLoopbackProxy,pathname) {
  const port = Number(process.env.TOPROUTER_ADMIN_PORT || "3031");
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === Number(process.env.PORT)) {
    res.writeHead(503);res.end("Administration backend unavailable");return;
  }
  const headers = withoutHopHeaders(req.headers);
  delete headers["x-9r-peer-token"];
  delete headers["x-9r-real-ip"];
  delete headers["x-9r-via-proxy"];
  delete headers["x-real-ip"];
  delete headers["x-forwarded-for"];
  delete headers["x-toprouter-internal-token"];
  if (viaProxy || !isLoopbackProxy) headers["x-forwarded-for"]=ip || "unknown";
  const upstream=http.request({hostname:"127.0.0.1",port,path:req.url,method:req.method,headers,agent:inferencePath.test(pathname) ? inferenceAgent : adminAgent,timeout:600000},reply=>{
    res.writeHead(reply.statusCode || 502,withoutHopHeaders(reply.headers));
    reply.pipe(res);
    reply.on("error",()=>res.destroy());
  });
  upstream.on("timeout",()=>upstream.destroy(new Error("Administration backend timeout")));
  upstream.on("error",()=>{if(!res.headersSent){res.writeHead(502);res.end("Administration backend unavailable");}else res.destroy();});
  req.on("aborted",()=>upstream.destroy());
  res.on("close",()=>{if(!res.writableEnded)upstream.destroy();});
  req.pipe(upstream);
}

// Wrap Next standalone HTTP server: derive client IP from the TCP socket
// (unspoofable) and strip client-supplied forwarding headers so downstream
// rate-limiting keys on the real peer address instead of attacker-controlled XFF.
http.createServer = (...args) => {
  const handler = args.find((a) => typeof a === "function");
  const rest = args.filter((a) => typeof a !== "function");
  if (!handler) return origCreate(...args);
  const wrapped = (req, res) => {
    const socketIp = req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : "";
    const xff = req.headers["x-forwarded-for"];
    const xRealIp = req.headers["x-real-ip"];
    const viaProxy = !!(xff || xRealIp);
    const isLoopbackProxy = socketIp === "127.0.0.1" || socketIp === "::1" || socketIp === "::ffff:127.0.0.1";
    // Trust forwarding headers only when the TCP peer is a local reverse proxy.
    // Direct/public sockets remain keyed by the unspoofable peer address.
    const proxyIp = xRealIp || (xff ? String(xff).split(",")[0].trim() : "");
    const ip = isLoopbackProxy && proxyIp ? proxyIp : socketIp;
    delete req.headers["x-9r-real-ip"];
    delete req.headers["x-forwarded-for"];
    delete req.headers["x-9r-via-proxy"];
    delete req.headers["x-9r-peer-token"];
    req.headers["x-9r-real-ip"] = ip;
    req.headers["x-9r-peer-token"] = PEER_TOKEN;
    if (viaProxy) req.headers["x-9r-via-proxy"] = "1";
    if (process.env.TOPROUTER_PROCESS_ROLE === "frontend") {
      // Never expose the private guard endpoint through the public listener.
      let pathname;
      try { pathname=decodeURIComponent(new URL(req.url,"http://localhost").pathname); }
      catch { res.writeHead(400);res.end();return; }
      if (pathname.startsWith("/api/internal/")) {res.writeHead(404);res.end();return;}
      if (!uiPath.test(pathname)) return forwardToAdmin(req,res,ip,viaProxy,isLoopbackProxy,pathname);
    }
    return handler(req, res);
  };
  const server = origCreate(...rest, wrapped);
  server.once("listening", () => {
    startBackgroundTokenRefreshFromCustomServer();
  });
  const origEmit = server.emit;
  // JBR 25 sends h2c upgrades that the HTTP/1.1 server would otherwise close.
  server.emit = function (event, ...eventArgs) {
    const [req, socket, head] = eventArgs;
    if (event !== "upgrade" || String(req.headers.upgrade || "").toLowerCase() !== "h2c") {
      return origEmit.call(this, event, ...eventArgs);
    }

    const contentLength = Number(req.headers["content-length"] || 0);
    if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
      socket.destroy();
      return true;
    }
    const chunks = [head];
    let received = head.length;
    const serve = () => {
      // Replay the upgraded request through the existing HTTP/1.1 handler.
      const replay = new http.IncomingMessage(socket);
      Object.assign(replay, { method: req.method, url: req.url, headers: req.headers, complete: true });
      if (received) replay.push(Buffer.concat(chunks, received).subarray(0, contentLength));
      replay.push(null);
      const res = new http.ServerResponse(replay);
      res.shouldKeepAlive = false;
      res.assignSocket(socket);
      res.once("finish", () => socket.end());
      Promise.resolve().then(() => wrapped(replay, res)).catch((error) => {
        console.error("Failed to downgrade h2c request", error);
        socket.destroy();
      });
    };
    if (received >= contentLength) serve();
    else {
      socket.on("data", function readBody(chunk) {
        chunks.push(chunk);
        received += chunk.length;
        if (received < contentLength) return;
        socket.off("data", readBody);
        serve();
      });
      socket.resume();
    }
    delete req.headers.upgrade;
    delete req.headers["http2-settings"];
    req.headers.connection = "close";
    return true;
  };
  return server;
};

if (require.main === module) {
  const standalone = path.join(__dirname, "server.js");
  if (fs.existsSync(standalone)) {
    require(standalone);
  } else {
    // Repo checkout has no standalone build next to us. `next start` builds its HTTP
    // server in-process, so the wrapper above still sanitizes every request.
    const nextBin = require.resolve("next/dist/bin/next");
    process.argv = [process.argv[0], nextBin, "start", ...process.argv.slice(2)];
    require(nextBin);
  }
}
