import { getCombos } from "@/lib/localDb";
import { getKeyAccessContext, filterModelsListForKey } from "@/sse/services/keyAccess.js";
import { COMBO_OWNER, publicModelsScope } from "@/sse/services/publicModelScope.js";
import { PROVIDER_MODELS } from "@/shared/constants/models";

const LLM_KIND = "llm";

/**
 * Handle CORS preflight
 */
export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*"
    }
  });
}

function geminiModel({ name, displayName, description, methods = ["generateContent", "streamGenerateContent"] }) {
  return {
    name,
    displayName,
    description,
    supportedGenerationMethods: methods,
    inputTokenLimit: 128000,
    outputTokenLimit: 8192,
  };
}

// External clients only enumerate combos, filtered by the calling key's access.
async function listCombos(request) {
  const combos = (await getCombos()).filter((combo) => combo?.name && (!combo.kind || combo.kind === LLM_KIND));
  const visible = await filterModelsListForKey(
    await getKeyAccessContext(request),
    combos.map((combo) => ({ id: combo.name, owned_by: COMBO_OWNER })),
  );
  return visible.map((entry) => geminiModel({
    name: `models/${entry.id}`,
    displayName: entry.id,
    description: `Combo: ${entry.id}`,
  }));
}

// Internal cross-instance fetches and TOPROUTER_V1_MODELS_SCOPE=all list every provider model.
function listProviderModels() {
  const models = new Map();
  const add = (model) => { if (!models.has(model.name)) models.set(model.name, model); };
  for (const [provider, providerModels] of Object.entries(PROVIDER_MODELS)) {
    for (const model of providerModels) {
      const label = model.name || model.id;
      add(geminiModel({
        name: `models/${provider}/${model.id}`, displayName: label, description: `${provider} model: ${label}`,
        methods: ["generateContent"],
      }));
      if (provider === "gemini") {
        add(geminiModel({ name: `models/${model.id}`, displayName: label, description: `Gemini model: ${label}` }));
      }
    }
  }
  return [...models.values()];
}

/**
 * GET /v1beta/models - Gemini compatible models list
 * Returns models in Gemini API format
 */
export async function GET(request) {
  try {
    const models = publicModelsScope(request) === "all" ? listProviderModels() : await listCombos(request);
    return Response.json({ models });
  } catch (error) {
    console.log("Error fetching models:", error);
    return Response.json({ error: { message: error.message } }, { status: 500 });
  }
}
