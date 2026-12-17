import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import os from "os";

export const dynamic = "force-dynamic";

const getCodexDir = () => path.join(os.homedir(), ".codex");

const isValidProfileName = (name) => {
  return typeof name === "string" && /^[a-zA-Z0-9_-]+$/.test(name) && name.length <= 64 && name.toLowerCase() !== "config";
};

const isValidModel = (model) => {
  return typeof model === "string" && model.trim().length > 0 && model.length <= 256 && !model.includes(String.fromCharCode(92)) && !/[\r\n"]/.test(model);
};

// GET - List all custom profiles from ~/.codex/*.config.toml
export async function GET() {
  try {
    const codexDir = getCodexDir();
    let files = [];
    try {
      files = await fs.readdir(codexDir);
    } catch (err) {
      if (err.code === "ENOENT") return NextResponse.json({ profiles: [] });
      throw err;
    }

    const profileFiles = files.filter(
      (file) => file.endsWith(".config.toml") && isValidProfileName(file.slice(0,-12))
    );

    const profiles = await Promise.all(
      profileFiles.map(async (file) => {
        const name = file.replace(/\.config\.toml$/, "");
        try {
          const content = await fs.readFile(path.join(codexDir, file), "utf-8");
          const match = content.match(/^\s*model\s*=\s*(["'])([^"\n]+)\1/m);
          return {
            name,
            model: match ? match[2] : "",
            command: `codex -p ${name}`,
          };
        } catch {
          return { name, model: "", command: `codex -p ${name}` };
        }
      })
    );

    profiles.sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ profiles });
  } catch (error) {
    console.error("Error reading codex profiles:", error);
    return NextResponse.json({ error: "Failed to read profiles" }, { status: 500 });
  }
}

// POST - Create or update a profile ~/.codex/<name>.config.toml
export async function POST(request) {
  try {
    const { name, model } = await request.json();

    const cleanName = typeof name === "string" ? name.trim().toLowerCase() : "";
    if (!isValidProfileName(cleanName)) {
      return NextResponse.json(
        { error: "Profile name can only contain alphanumeric characters, dashes, underscores and cannot be 'config'" },
        { status: 400 }
      );
    }

    const cleanModel = typeof model === "string" ? model.trim() : "";
    if (!isValidModel(cleanModel)) {
      return NextResponse.json({ error: "Invalid model name" }, { status: 400 });
    }

    const codexDir = getCodexDir();
    await fs.mkdir(codexDir, { recursive: true });

    const filePath = path.join(codexDir, `${cleanName}.config.toml`);
    const content = `# codex -p ${cleanName}\nmodel = "${cleanModel}"\nmodel_provider = "toprouter"\n`;
    try {
      await fs.writeFile(filePath, content, {encoding:"utf-8",flag:"wx",mode:0o600});
    } catch (e) {
      if (e.code === "EEXIST") return NextResponse.json({error:"Profile already exists; choose a new name"},{status:409});
      throw e;
    }

    return NextResponse.json({
      success: true,
      profile: {
        name: cleanName,
        model: cleanModel,
        command: `codex -p ${cleanName}`,
      },
    });
  } catch (error) {
    console.error("Error saving codex profile:", error);
    return NextResponse.json({ error: "Failed to save profile" }, { status: 500 });
  }
}

// DELETE - Remove a profile ~/.codex/<name>.config.toml
export async function DELETE(request) {
  try {
    const { name } = await request.json();
    const cleanName = typeof name === "string" ? name.trim().toLowerCase() : "";

    if (!isValidProfileName(cleanName)) {
      return NextResponse.json({ error: "Invalid profile name" }, { status: 400 });
    }

    const filePath = path.join(getCodexDir(), `${cleanName}.config.toml`);
    try {
      const st = await fs.lstat(filePath);
      if (!st.isFile() || st.isSymbolicLink()) return NextResponse.json({error:"Not a managed profile"},{status:400});
      const existing = await fs.readFile(filePath,"utf-8");
      if (!existing.startsWith("# codex -p "+cleanName+"\n") || !/^model_provider = "toprouter"$/m.test(existing))
        return NextResponse.json({error:"Cannot delete a profile not created by TopRouter"},{status:409});
      await fs.unlink(filePath);
    } catch (err) {
      if (err.code === "ENOENT") {
        return NextResponse.json({ error: "Profile not found" }, { status: 404 });
      }
      throw err;
    }

    return NextResponse.json({ success: true, message: `Profile ${cleanName} deleted` });
  } catch (error) {
    console.error("Error deleting codex profile:", error);
    return NextResponse.json({ error: "Failed to delete profile" }, { status: 500 });
  }
}
