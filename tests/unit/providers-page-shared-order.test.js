import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (relative) => readFileSync(resolve(root, relative), "utf8");

// The providers page and every model picker must list providers in one order. That order lives
// in providerDisplayOrder.js; a second hand-written comparator on the page would let them drift.
describe("providers page uses the shared provider order", () => {
  const page = read("src/app/(dashboard)/dashboard/providers/page.js");

  it("imports the shared helper and ranks every section with it", () => {
    expect(page).toMatch(/from "@\/shared\/utils\/providerDisplayOrder"/);
    expect(page).toMatch(/getProviderDisplayOrder\(/);
    expect(page.match(/\.sort\(byDisplayOrder\)/g)).toHaveLength(5);
  });

  it("keeps no page-local priority or connection-count comparator", () => {
    expect(page).not.toMatch(/sortByPriority|sortItemsByPriority/);
    expect(page).not.toMatch(/\.sort\(\(\[ka, a\], \[kb, b\]\)/);
  });
});
