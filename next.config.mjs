import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const projectRoot = dirname(fileURLToPath(import.meta.url));
// CLI bundling needs workspace root so tracing includes hoisted node_modules (slim ~50MB).
// Docker / default uses projectRoot so server.js lands at /app/server.js (not nested).
const tracingRoot = process.env.NEXT_TRACING_ROOT_MODE === "workspace"
  ? join(projectRoot, "..")
  : projectRoot;
const proxyClientMaxBodySize = process.env.NINEROUTER_PROXY_CLIENT_MAX_BODY_SIZE || "128mb";

/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  output: "standalone",
  // `open` must stay external. It derives its own directory from `import.meta.url`, and
  // webpack replaces that with the absolute path of the BUILD machine as a string literal.
  // A release built on macOS therefore ships `file:///Users/.../open/index.js`, which
  // `fileURLToPath` rejects on Windows ("File URL path must be absolute" — no drive
  // letter). That throw happens at module scope, so every consumer of `open` dies on
  // import — including xAI/Grok token refresh, which loads the OAuth service that imports
  // it. Keeping it external preserves the real `import.meta.url` at runtime.
  serverExternalPackages: ["better-sqlite3", "node:sqlite", "open"],
  turbopack: {
    root: tracingRoot
  },
  outputFileTracingRoot: tracingRoot,
  outputFileTracingExcludes: {
    "*": ["./gitbook/**/*"]
  },
  images: {
    unoptimized: true
  },
  env: {},
  experimental: {
    // #1529/#1572: LLM clients can send long context or base64 image payloads through /v1 rewrites.
    proxyClientMaxBodySize,
    // Prevent Next.js rewrite proxy from aborting long reasoning/combo/media requests at 30s.
    proxyTimeout: 600_000,
    // Cache fetch responses across HMR refreshes for faster dev reloads.
    serverComponentsHmrCache: true,
    optimizePackageImports: ["@xyflow/react", "@dnd-kit/core", "@dnd-kit/sortable", "material-symbols", "marked"],
  },
  webpack: (config, { isServer }) => {
    // Ignore fs/path modules in browser bundle
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
      };
    }
    // Exclude non-source dirs from watcher to reduce inotify load
    config.watchOptions = {
      ...config.watchOptions,
      aggregateTimeout: 300,
      ignored: /[\\/](node_modules|\.git|logs|\.next|\.next-cli-build|gitbook|cli|open-sse\.old|tests|docs)[\\/]/,
    };
    return config;
  },
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        // Browsers ignore this over plain HTTP, so local installs are unaffected.
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
      ],
    }];
  },
  async redirects() {
    return ["codebuddy-cn", "codebuddy-intl"].map(id => ({
      source: "/dashboard/providers/" + id, destination: "/dashboard/providers/codebuddy", permanent: false,
    }));
  },
  async rewrites() {
    // When BACKEND_PORT is set, proxy /v1/* and /v1beta/* to the standalone Express backend.
    // This decouples SSE streaming from the React event loop, preventing UI lag.
    if (process.env.BACKEND_PORT) {
      const backendUrl = `http://${process.env.BACKEND_HOST || "127.0.0.1"}:${process.env.BACKEND_PORT}`;
      return [
        // Proxy LLM proxy routes to Express backend
        {
          source: "/v1/v1/:path*",
          destination: `${backendUrl}/v1/v1/:path*`
        },
        {
          source: "/v1/v1",
          destination: `${backendUrl}/v1/v1`
        },
        {
          source: "/v1/:path*",
          destination: `${backendUrl}/v1/:path*`
        },
        {
          source: "/v1",
          destination: `${backendUrl}/v1`
        },
        {
          source: "/v1beta/:path*",
          destination: `${backendUrl}/v1beta/:path*`
        },
        {
          source: "/v1beta",
          destination: `${backendUrl}/v1beta`
        },
        // Keep internal rewrites for dashboard routes
        {
          source: "/codex/:path*",
          destination: `${backendUrl}/v1/responses`
        },
        {
          source: "/responses",
          destination: `${backendUrl}/v1/responses`
        },
      ];
    }
    // Fallback: internal Next.js routes (no backend)
    return [
      {
        source: "/v1/v1/:path*",
        destination: "/api/v1/:path*"
      },
      {
        source: "/v1/v1",
        destination: "/api/v1"
      },
      {
        source: "/codex/:path*",
        destination: "/api/v1/responses"
      },
      {
        source: "/responses",
        destination: "/api/v1/responses"
      },
      {
        source: "/v1beta/:path*",
        destination: "/api/v1beta/:path*"
      },
      {
        source: "/v1beta",
        destination: "/api/v1beta"
      },
      {
        source: "/v1/:path*",
        destination: "/api/v1/:path*"
      },
      {
        source: "/v1",
        destination: "/api/v1"
      }
    ];
  }
};

export default nextConfig;
