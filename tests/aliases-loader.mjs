import { existsSync } from "node:fs";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";

const root = new URL("../", import.meta.url);

export async function resolve(specifier, context, nextResolve) {
  let relative = null;
  if (specifier.startsWith("@/")) relative = "src/" + specifier.slice(2);
  if (specifier.startsWith("open-sse/")) relative = specifier;
  if (!relative) return nextResolve(specifier, context);

  const candidate = new URL(relative, root);
  const pathname = decodeURIComponent(candidate.pathname);
  const finalPath = !extname(pathname) && existsSync(join(pathname, "index.js"))
    ? join(pathname, "index.js")
    : !extname(pathname) && existsSync(pathname + ".js")
      ? pathname + ".js"
      : pathname;
  return nextResolve(pathToFileURL(finalPath).href, context);
}
