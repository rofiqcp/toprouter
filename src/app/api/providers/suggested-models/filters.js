// Free OpenCode models that don't use the "-free" id suffix
const KNOWN_FREE_OPENCODE_MODELS = ["big-pickle"];

// Upstream returns "Model is unavailable" for this id (2026-09-02) — re-enable when fixed
const DEAD_FREE_OPENCODE_MODELS = new Set(["deepseek-v4-flash-free"]);

export const FILTERS = {
  "openai-all": (models) =>
    (Array.isArray(models) ? models : [])
      .map((m) => ({ id: m.id || m.name, name: m.name || m.id, contextLength: m.context_length }))
      .filter((m) => m.id),

  "requesty-free": (models) =>
    (Array.isArray(models) ? models : [])
      .filter((m) => Number(m.input_price ?? 1) === 0 && Number(m.output_price ?? 1) === 0)
      .map((m) => ({ id: m.id, name: m.name || m.id, contextLength: m.context_length })),

  "orcarouter-free": (models) =>
    (Array.isArray(models) ? models : [])
      .filter((m) => m.id === "orcarouter/free" || m.id?.endsWith(":free") || m.id?.endsWith("-free"))
      .map((m) => ({ id: m.id, name: m.name || m.id, contextLength: m.context_length })),

  "pollinations-free": (models) =>
    (Array.isArray(models) ? models : [])
      .filter((m) => m.id?.includes(":free") || m.community === true || m.pricing?.prompt === "0")
      .map((m) => ({ id: m.id, name: m.name || m.id, contextLength: m.context_length })),

  "openrouter-free": (models) =>
    models
      .filter(
        (m) =>
          m.pricing?.prompt === "0" &&
          m.pricing?.completion === "0" &&
          m.context_length >= 200000
      )
      .map((m) => ({ id: m.id, name: m.name, contextLength: m.context_length }))
      .sort((a, b) => b.contextLength - a.contextLength),

  "opencode-free": (models) =>
    models
      .filter((m) => (m.id?.endsWith("-free") || KNOWN_FREE_OPENCODE_MODELS.includes(m.id)) && !DEAD_FREE_OPENCODE_MODELS.has(m.id))
      .map((m) => ({ id: m.id, name: m.id })),

  // models.dev returns a large catalog; keep only mimo models
  "mimo-free": (models) =>
    (Array.isArray(models) ? models : [])
      .filter((m) => m.id?.startsWith("mimo") || m.name?.toLowerCase().includes("mimo"))
      .map((m) => ({ id: m.id, name: m.name || m.id })),

  "airforce-free": (models) =>
    (Array.isArray(models) ? models : [])
      .filter((m) => (m.tier === "free" || m.id?.endsWith(":free")) && m.supports_chat === true && (!m.media_type || m.media_type === "chat" || m.media_type === "text"))
      .map((m) => ({ id: m.id, name: m.name || m.id, contextLength: m.context_length }))
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),

  "navy-free": (models) =>
    (Array.isArray(models) ? models : [])
      .filter((m) => m && m.id && m.premium !== true && !m.required_plan)
      .map((m) => ({
        id: m.id,
        name: m.name || m.display_name || m.id,
        contextLength: m.context_length,
      }))
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
};
