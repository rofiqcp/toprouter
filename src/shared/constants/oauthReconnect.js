// Only the existing generic OAuth flows covered by reconnect integration tests.
// Specialized IDE/plan/lease flows must opt in after their own identity validation.
export const OAUTH_RECONNECT_PROVIDERS = new Set(["github", "gemini-cli"]);
