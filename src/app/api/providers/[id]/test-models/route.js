import {modelAdminAuth,modelMutationAllowed,privateHeaders} from "@/lib/models/modelAuth";
import { NextResponse } from "next/server";
import { getProviderConnectionById } from "@/lib/localDb";
import { getProviderModels, PROVIDER_ID_TO_ALIAS } from "open-sse/config/providerModels.js";
import { isOpenAICompatibleProvider, isAnthropicCompatibleProvider } from "@/shared/constants/providers";
import { UPDATER_CONFIG } from "@/shared/constants/config";
import { pingModelByKind, getInternalHeaders } from "@/app/api/models/test/ping";

/**
 * POST /api/providers/[id]/test-models
 * id = connectionId — used only to resolve provider + model list.
 * Actual requests go through the internal endpoint that matches each model kind.
 */
export async function POST(request, { params }) {
 if(!modelMutationAllowed(request))return NextResponse.json({error:"Cross-site model test blocked"},{status:403,headers:privateHeaders});
 const access=await modelAdminAuth();
 if(!access.allowed)return NextResponse.json({error:"Dashboard login required"},{status:access.status,headers:privateHeaders});
  try {
    const { id } = await params;
    const connection = await getProviderConnectionById(id);
    if (!connection) {
      return NextResponse.json({ error: "Connection not found" }, { status: 404 });
    }

    const providerId = connection.provider;
    const isCompatible = isOpenAICompatibleProvider(providerId) || isAnthropicCompatibleProvider(providerId);
    const alias = PROVIDER_ID_TO_ALIAS[providerId] || providerId;

    // Manual/compatible providers can send their currently displayed model
    // list so the whole set can be tested in one request. Keep the old
    // provider-catalog fallback for built-in providers and callers without a body.
    let requestedModels = [];
    try {
      const body = await request.json();
      if (Array.isArray(body?.models)) {
        requestedModels = body.models
          .slice(0, 500)
          .map((model) => {
            if (typeof model === "string") {
              return { id: model, name: model, kind: "llm" };
            }
            const id = model?.id || model?.name;
            return id
              ? {
                  id,
                  name: model?.name || id,
                  kind: model?.kind || model?.type || "llm",
                }
              : null;
          })
          .filter(Boolean);
      }
    } catch {
      // Empty body is valid for existing callers.
    }

    let models = requestedModels.length > 0
      ? requestedModels
      : getProviderModels(alias);

    const baseUrl = `http://127.0.0.1:${process.env.PORT || UPDATER_CONFIG.appPort}`;

    // Compatible providers: fetch live model list when the caller did not
    // provide an explicit manual/custom model list.
    if (isCompatible && models.length === 0) {
      try {
        const internalHeaders = await getInternalHeaders();
        const modelsRes = await fetch(`${baseUrl}/api/providers/${id}/models`, { headers: internalHeaders });
        if (modelsRes.ok) {
          const data = await modelsRes.json();
          models = (data.models || []).map((m) => ({ id: m.id || m.name, name: m.name || m.id }));
        }
      } catch { /* fallback to empty */ }
    }

    if (models.length === 0) {
      return NextResponse.json({ error: "No models configured for this provider" }, { status: 400 });
    }

    // Warm up with first model to trigger token refresh (if needed) before parallel calls.
    // This prevents race condition where multiple requests concurrently refresh the same token.
    const [first, ...rest] = models;
    const firstKind = first.kind || first.type || "llm";
    const firstResult = await pingModelByKind(`${alias}/${first.id}`, firstKind, baseUrl);
    const results = [{ modelId: first.id, name: first.name || first.id, ...firstResult }];

    if (rest.length > 0) {
      // Avoid blasting providers with hundreds of simultaneous requests.
      // Test in small parallel batches so "Test All" remains stable on large catalogs.
      const batchSize = 8;
      for (let index = 0; index < rest.length; index += batchSize) {
        const batch = rest.slice(index, index + batchSize);
        const batchResults = await Promise.all(
          batch.map(async (model) => {
            const result = await pingModelByKind(`${alias}/${model.id}`, model.kind || model.type || "llm", baseUrl);
            return { modelId: model.id, name: model.name || model.id, ...result };
          })
        );
        results.push(...batchResults);
      }
    }

    return NextResponse.json({ provider: providerId, connectionId: id, results });
  } catch (error) {
    console.log("Error testing models:", error);
    return NextResponse.json({ error: "Test failed" }, { status: 500 });
  }
}
