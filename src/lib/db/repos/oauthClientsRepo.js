import { firstRow, resultRows } from "../queryResults.js";
/**
 * OAuth client registry for TopRouter acting as a Device Authorization Server.
 *
 * A "client" represents a headless consumer that will log in via the device flow
 * — e.g. a Hermes Agent instance. Clients are public (no secret, RFC 8628
 * device flow is designed for untrusted/embedded clients), identified by a
 * client_id + optional machine/instance label.
 */

import { v4 as uuidv4 } from "uuid";
import { getDatabase } from "../driver.js";

function rowToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    label: row.label,
    isActive: row.isActive === 1 || row.isActive === true,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt || null,
  };
}

export async function getOauthClients() {
  const db = await getDatabase();
  const rows = await db.query("SELECT * FROM oauthclients ORDER BY createdAt ASC").then(resultRows);
  return rows.map(rowToClient);
}

export async function getOauthClientById(id) {
  const db = await getDatabase();
  const row = await db.query("SELECT * FROM oauthclients WHERE id = $1", [id]).then(firstRow);
  return rowToClient(row);
}

export async function createOauthClient({ name, label = null }) {
  const db = await getDatabase();
  const client = {
    id: uuidv4(),
    name: name || "Hermes Agent",
    label: label || null,
    isActive: 1,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
  };
  await db.query(
    "INSERT INTO oauthclients(id, name, label, isActive, createdAt, lastUsedAt) VALUES($1, $2, $3, $4, $5, $6)",
    [client.id, client.name, client.label, 1, client.createdAt, null]
  );
  return client;
}

export async function updateOauthClient(id, data) {
  const db = await getDatabase();
  const existing = await getOauthClientById(id);
  if (!existing) return null;
  const merged = { ...existing, ...data };
  await db.query(
    "UPDATE oauthclients SET name = $1, label = $2, isActive = $3 WHERE id = $4",
    [merged.name, merged.label, merged.isActive ? 1 : 0, id]
  );
  return merged;
}

export async function deleteOauthClient(id) {
  const db = await getDatabase();
  const res = await db.query("DELETE FROM oauthclients WHERE id = $1", [id]);
  return (res?.rowCount ?? 0) > 0;
}

export async function touchOauthClient(id) {
  const db = await getDatabase();
  await db.query("UPDATE oauthclients SET lastUsedAt = $1 WHERE id = $2", [
    new Date().toISOString(),
    id,
  ]);
}
