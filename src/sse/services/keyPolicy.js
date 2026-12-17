import { extractApiKey } from "./auth.js";
import { findStaticApiKey } from "../../lib/db/repos/apiKeysRepo.js";
import { keyPolicyAllows } from "../../lib/auth/keyPolicy.js";
import { getComboModels, getModelInfo } from "./model.js";
import { resolveProviderId } from "../../shared/constants/providers.js";

function deny(status, message) {
  return Response.json({ error: { type: "key_policy_error", message } }, { status });
}
// Called after normal authentication, before any upstream credential is selected.
// OAuth device credentials retain their existing authentication semantics.
export async function enforceKeyTarget(request, requested, kind = "model", resolved = null) {
  const key = extractApiKey(request);
  if (!key) return null;
  const record = await findStaticApiKey(key);
  if (!record) return null;
  if (!record.isActive || !keyPolicyAllows({ ...record.policy, restricted: false }, null))
    return deny(401, "API key is inactive or expired");
  if (!record.policy.restricted) return null;
  let target = null;
  if (kind === "exact") target = requested;
  else if (typeof requested === "string" && requested) {
    if (kind === "provider")
      target = resolved ? "combo:" + requested : "provider:" + resolveProviderId(requested);
    else if (await getComboModels(requested))
      target = "combo:" + requested;
    else {
      const info = await getModelInfo(requested);
      if (info?.provider && info.model) target = "model:" + info.provider + "/" + info.model;
    }
  }
  return keyPolicyAllows(record.policy, target) ? null : deny(403, "API key does not permit this target");
}
