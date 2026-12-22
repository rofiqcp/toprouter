import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { SKILLS, SKILLS_RAW_BASE } from "../../src/shared/constants/skills.js";

const root = path.resolve(import.meta.dirname, "../..");

describe("agent skill links", () => {
  it.each(SKILLS.map((s) => s.id))("%s is committed and links to this repository", (id) => {
    const rel = `skills/${id}/SKILL.md`;
    expect(existsSync(path.join(root, rel))).toBe(true);
    // An ignored file never reaches GitHub, so its published link would 404.
    expect(() => execFileSync("git", ["ls-files", "--error-unmatch", rel], { cwd: root, stdio: "ignore" })).not.toThrow();
    const links = readFileSync(path.join(root, rel), "utf8").match(/https:\/\/raw\.githubusercontent\.com\/[^\s|)]+/g) || [];
    for (const link of links) expect(link.startsWith(SKILLS_RAW_BASE)).toBe(true);
  });
});
