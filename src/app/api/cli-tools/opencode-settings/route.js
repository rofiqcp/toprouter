"use server";

import { NextResponse } from "next/server";
import { parseModel } from "open-sse/services/model.js";
import { getThinkingLevels } from "open-sse/providers/thinkingLevels.js";
import { resolveCliApiKey } from "../resolveApiKey.js";
import { exec } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";
import os from "os";

const execAsync = promisify(exec);

const getConfigDir = () => path.join(os.homedir(), ".config", "opencode");
const getConfigPath = () => path.join(getConfigDir(), "opencode.json");
const PROVIDER_NAME = "toprouter";
const LEGACY_PROVIDER_NAME = "9router";
function buildEffortVariants(modelId) {
  const {provider,model} = parseModel(modelId);
  if (!provider || !model || /\([^()]+\)$/.test(model)) return null;
  const levels = getThinkingLevels(provider,model);
  return levels?.length ? Object.fromEntries(levels.map(level => [level,{reasoningEffort:level}])) : null;
}

// Check if opencode CLI is installed (via which/where or config file exists)
const checkOpenCodeInstalled = async () => {
  try {
    const isWindows = os.platform() === "win32";
    const command = isWindows ? "where opencode" : "which opencode";
    const env = isWindows
      ? { ...process.env, PATH: `${process.env.APPDATA}\\npm;${process.env.PATH}` }
      : process.env;
    await execAsync(command, { windowsHide: true, env });
    return true;
  } catch {
    try {
      await fs.access(getConfigPath());
      return true;
    } catch {
      return false;
    }
  }
};

const readConfig = async () => {
  try {
    const content = await fs.readFile(getConfigPath(), "utf-8");
    // opencode config files may use JSONC format (trailing commas, comments).
    // Strip trailing commas before parsing to avoid SyntaxError on valid JSONC.
    const stripped = content.replace(/,(\s*[}\]])/g, "$1");
    return JSON.parse(stripped);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    // If the config file exists but is unparseable (corrupted, exotic JSONC),
    // treat it as "no config" rather than throwing a 500 that the UI
    // misinterprets as "opencode not installed".
    return null;
  }
};

const hasTopRouterConfig = (config) => {
  if (!config?.provider) return false;
  return !!(config.provider[PROVIDER_NAME] || config.provider[LEGACY_PROVIDER_NAME]);
};

// GET - Check opencode CLI and read current settings
export async function GET() {
  try {
    const isInstalled = await checkOpenCodeInstalled();

    if (!isInstalled) {
      return NextResponse.json({
        installed: false,
        config: null,
        message: "OpenCode CLI is not installed",
      });
    }

    const config = await readConfig();
    const providerConfig = config?.provider?.[PROVIDER_NAME] || config?.provider?.[LEGACY_PROVIDER_NAME];
    const modelMap = providerConfig?.models || {};

    return NextResponse.json({
      installed: true,
      config,
      hasTopRouter: hasTopRouterConfig(config),
      configPath: getConfigPath(),
        opencode: {
          models: Object.keys(modelMap),
          activeModel: [PROVIDER_NAME, LEGACY_PROVIDER_NAME].some((p) => config?.model?.startsWith(`${p}/`)) ? config.model.replace(/^(?:toprouter|9router)\//, "") : null,
          baseURL: providerConfig?.options?.baseURL || null,
        },
    });
  } catch (error) {
    console.log("Error checking opencode settings:", error);
    return NextResponse.json({ error: "Failed to check opencode settings" }, { status: 500 });
  }
}

// POST - Apply TopRouter as openai-compatible provider (multi-model support)
export async function POST(request) {
  try {
    const { baseUrl, apiKey, model, models, activeModel, subagentModel } = await request.json();

    // Accept either `model` (string, legacy) or `models` (array of strings)
    const modelsArray = [...new Set((Array.isArray(models) ? models : [model]).filter(m => typeof m === "string").map(m => m.trim()).filter(m => m && !["__proto__","constructor","prototype"].includes(m)))];

    if (typeof baseUrl !== "string" || !/^https?:\/\//i.test(baseUrl) || modelsArray.length === 0) {
      return NextResponse.json({ error: "baseUrl and at least one model are required" }, { status: 400 });
    }

    const configDir = getConfigDir();
    const configPath = getConfigPath();

    await fs.mkdir(configDir, { recursive: true });

    // Read existing config or start fresh
    let config = {};
    try {
      const existing = await fs.readFile(configPath, "utf-8");
      config = JSON.parse(existing);
    } catch (error) {
      if(error.code !== "ENOENT") return NextResponse.json({error:"Existing OpenCode configuration cannot be parsed; no changes written."},{status:400});
    }
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      return NextResponse.json({error:"Invalid existing OpenCode configuration; no changes written."},{status:400});
    }

    const normalizedBaseUrl = baseUrl.endsWith("/v1") ? baseUrl : `${baseUrl}/v1`;
    const priorKey = config.provider?.[PROVIDER_NAME]?.options?.apiKey || config.provider?.[LEGACY_PROVIDER_NAME]?.options?.apiKey;
    const keyToUse = await resolveCliApiKey(apiKey || (priorKey === "sk_toprouter" ? "" : priorKey));
    const effectiveSubagentModel = subagentModel || modelsArray[0];

    // Ensure provider object
    if (!config.provider) config.provider = {};

    // Preserve an existing TopRouter provider entry and migrate the legacy id when present
    const existingProvider = config.provider[PROVIDER_NAME] || config.provider[LEGACY_PROVIDER_NAME] || { npm: "@ai-sdk/openai-compatible", options: {}, models: {} };

    // Merge options (overwrite baseURL/apiKey)
    existingProvider.options = {
      ...existingProvider.options,
      baseURL: normalizedBaseUrl,
      apiKey: keyToUse,
    };

    // Ensure models map exists
    existingProvider.models = existingProvider.models || {};

    // Add or update entries for all requested models
    for (const m of modelsArray) {
      if (!m || typeof m !== "string") continue;
      const previous = Object.hasOwn(existingProvider.models,m) ? existingProvider.models[m] : null;
      const entry = {name:m,modalities:{input:["text","image"],output:["text"]},...previous};
      const variants = entry.variants ?? buildEffortVariants(m);
      if (variants) entry.variants = variants;
      existingProvider.models[m] = entry;
    }

    // Save merged provider under the TopRouter id and remove the legacy id
    config.provider[PROVIDER_NAME] = existingProvider;
    delete config.provider[LEGACY_PROVIDER_NAME];

    // Set the active model: prefer explicit activeModel, else first of modelsArray
    // If activeModel is explicitly empty string, clear the model
    if (activeModel === "") {
      config.model = "";
    } else {
      const finalActive = activeModel || modelsArray[0];
      if (finalActive) {
        config.model = `${PROVIDER_NAME}/${finalActive}`;
      }
    }

    // Add subagent configuration
    if (!config.agent) config.agent = {};
    config.agent.explorer = {
      ...config.agent.explorer,
      description: "Fast explorer subagent for codebase exploration",
      mode: "subagent",
      model: `${PROVIDER_NAME}/${effectiveSubagentModel}`,
    };

    await fs.writeFile(configPath, JSON.stringify(config, null, 2));

    return NextResponse.json({
      success: true,
      message: "OpenCode settings applied successfully!",
      configPath,
    });
  } catch (error) {
    console.log("Error applying opencode settings:", error);
    return NextResponse.json({ error: "Failed to apply settings" }, { status: 500 });
  }
}

// PATCH - Update specific settings (e.g., clear active model)
export async function PATCH(request) {
  try {
    const { clearActiveModel } = await request.json();
    const configPath = getConfigPath();

    let config = {};
    try {
      const existing = await fs.readFile(configPath, "utf-8");
      config = JSON.parse(existing);
    } catch (error) {
      if (error.code === "ENOENT") {
        return NextResponse.json({ success: true, message: "No config file found" });
      }
      throw error;
    }

    if (clearActiveModel === true) {
      // Clear active model but keep models in the list
      if ([PROVIDER_NAME, LEGACY_PROVIDER_NAME].some((p) => config.model?.startsWith(`${p}/`))) {
        config.model = "";
      }
    }

    await fs.writeFile(configPath, JSON.stringify(config, null, 2));

    return NextResponse.json({
      success: true,
      message: "Settings updated",
    });
  } catch (error) {
    console.log("Error patching opencode settings:", error);
    return NextResponse.json({ error: "Failed to patch settings" }, { status: 500 });
  }
}

// DELETE - Remove TopRouter provider or specific models from config
export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const modelToRemove = searchParams.get("model");
    const configPath = getConfigPath();

    let config = {};
    try {
      const existing = await fs.readFile(configPath, "utf-8");
      config = JSON.parse(existing);
    } catch (error) {
      if (error.code === "ENOENT") {
        return NextResponse.json({ success: true, message: "No config file to reset" });
      }
      throw error;
    }

    // If specific model provided, remove just that model
    const providerId = config.provider?.[PROVIDER_NAME] ? PROVIDER_NAME : (config.provider?.[LEGACY_PROVIDER_NAME] ? LEGACY_PROVIDER_NAME : null);
    if (modelToRemove && providerId && config.provider?.[providerId]?.models) {
      delete config.provider[providerId].models[modelToRemove];
      
      // If no models left, remove the provider
      if (Object.keys(config.provider[providerId].models).length === 0) {
        delete config.provider[providerId];
        if ([PROVIDER_NAME, LEGACY_PROVIDER_NAME].some((p) => config.model?.startsWith(`${p}/`))) delete config.model;
      } else if ([PROVIDER_NAME, LEGACY_PROVIDER_NAME].some((p) => config.model === `${p}/${modelToRemove}`)) {
        // If removed model was active, switch to first remaining model.
        const remainingModels = Object.keys(config.provider[providerId].models);
        config.model = `${PROVIDER_NAME}/${remainingModels[0]}`;
      }
    } else {
      // No specific model - remove current and legacy TopRouter provider ids
      if (config.provider) {
        delete config.provider[PROVIDER_NAME];
        delete config.provider[LEGACY_PROVIDER_NAME];
      }
      if ([PROVIDER_NAME, LEGACY_PROVIDER_NAME].some((p) => config.model?.startsWith(`${p}/`))) delete config.model;
    }

    // Remove subagent configuration
    if ([PROVIDER_NAME, LEGACY_PROVIDER_NAME].some((p) => config.agent?.explorer?.model?.startsWith(`${p}/`))) {
      delete config.agent.explorer;
      // Clean up empty agent object
      if (Object.keys(config.agent).length === 0) delete config.agent;
    }

    await fs.writeFile(configPath, JSON.stringify(config, null, 2));

    return NextResponse.json({
      success: true,
      message: modelToRemove ? `Model "${modelToRemove}" removed` : "TopRouter settings removed from OpenCode",
    });
  } catch (error) {
    console.log("Error resetting opencode settings:", error);
    return NextResponse.json({ error: "Failed to reset opencode settings" }, { status: 500 });
  }
}
