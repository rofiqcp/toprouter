/** PostgreSQL TEXT rejects literal NUL characters. Strip them only from
 * diagnostic text fields, never from credentials or binary payloads.
 * Serialized JSON escapes NUL characters and does not need this conversion.
 */
export function stripNullBytes(value) {
  if (typeof value !== "string") return value;
  if (!value.includes("\0")) return value;
  return value.replace(/\0/g, "");
}
