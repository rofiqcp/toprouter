// Latest schema version — bumped when a migration is added in ./migrations/
export const SCHEMA_VERSION = 8;

// Declarative current schema. Used by syncSchemaFromTables() to
// auto-add missing tables/columns/indexes after versioned migrations.
// For destructive changes (drop/rename/type-change), write a migration file.
export const TABLES = {
  _meta: {
    columns: {
      key: "TEXT PRIMARY KEY",
      value: "TEXT NOT NULL",
    },
  },
  settings: {
    columns: {
      id: "INTEGER PRIMARY KEY CHECK (id = 1)",
      data: "TEXT NOT NULL",
    },
  },
  providerConnections: {
    columns: {
      id: "TEXT PRIMARY KEY",
      provider: "TEXT NOT NULL",
      authType: "TEXT NOT NULL",
      name: "TEXT",
      email: "TEXT",
      priority: "INTEGER",
      isActive: "INTEGER DEFAULT 1",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_pc_provider ON providerConnections(provider)",
      "CREATE INDEX IF NOT EXISTS idx_pc_provider_active ON providerConnections(provider, isActive)",
      "CREATE INDEX IF NOT EXISTS idx_pc_priority ON providerConnections(provider, priority)",
    ],
  },
  providerNodes: {
    columns: {
      id: "TEXT PRIMARY KEY",
      type: "TEXT",
      name: "TEXT",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_pn_type ON providerNodes(type)"],
  },
  proxyPools: {
    columns: {
      id: "TEXT PRIMARY KEY",
      isActive: "INTEGER DEFAULT 1",
      testStatus: "TEXT",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_pp_active ON proxyPools(isActive)",
      "CREATE INDEX IF NOT EXISTS idx_pp_status ON proxyPools(testStatus)",
    ],
  },
  apiKeys: {
    columns: {
      id: "TEXT PRIMARY KEY",
      key: "TEXT UNIQUE NOT NULL",
      keyHash: "TEXT",
      keyLast4: "TEXT",
      policy: "TEXT",
      accessRestricted: "INTEGER DEFAULT 0",
      accessAllow: "TEXT",
      name: "TEXT",
      machineId: "TEXT",
      isActive: "INTEGER DEFAULT 1",
      createdAt: "TEXT NOT NULL",
      // Upstream 9Router per-key note, usage limit (USD or tokens per reset
      // period) and expiry; null = none. Added by migration 011.
      note: "TEXT",
      limitType: "TEXT",
      limitValue: "REAL",
      limitReset: "TEXT",
      expiresAt: "TEXT",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_ak_key ON apiKeys(key)",
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_ak_keyhash ON apiKeys(keyHash)"],
  },
  gatewayadmissions: {
    columns: {
      id: "TEXT PRIMARY KEY",
      subject: "TEXT NOT NULL",
      daykey: "TEXT NOT NULL",
      started: "BIGINT NOT NULL",
      expires: "BIGINT NOT NULL",
      state: "TEXT NOT NULL",
      reserved: "BIGINT NOT NULL DEFAULT 0",
      actual: "BIGINT NOT NULL DEFAULT 0",
      charged: "BIGINT NOT NULL DEFAULT 0",
      observed: "INTEGER NOT NULL DEFAULT 0",
      unpriced: "INTEGER NOT NULL DEFAULT 0",
      reservedtokens: "BIGINT NOT NULL DEFAULT 0",
      actualtokens: "BIGINT NOT NULL DEFAULT 0",
      chargedtokens: "BIGINT NOT NULL DEFAULT 0",
      tokenobserved: "INTEGER NOT NULL DEFAULT 0",
      tokenunknown: "INTEGER NOT NULL DEFAULT 0",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_ga_subject_day ON gatewayadmissions(subject,daykey)",
      "CREATE INDEX IF NOT EXISTS idx_ga_subject_started ON gatewayadmissions(subject,started)",
      "CREATE INDEX IF NOT EXISTS idx_ga_subject_state ON gatewayadmissions(subject,state,expires)",
    ],
  },
  oauthClients: {
    columns: {
      id: "TEXT PRIMARY KEY",
      name: "TEXT NOT NULL",
      label: "TEXT",
      isActive: "INTEGER DEFAULT 1",
      createdAt: "TEXT NOT NULL",
      lastUsedAt: "TEXT",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_oc_active ON oauthClients(isActive)"],
  },
  combos: {
    columns: {
      id: "TEXT PRIMARY KEY",
      name: "TEXT UNIQUE NOT NULL",
      kind: "TEXT",
      models: "TEXT NOT NULL",
      context_limit: "INTEGER",
      output_limit: "INTEGER",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_combo_name ON combos(name)"],
  },
  kv: {
    columns: {
      scope: "TEXT NOT NULL",
      key: "TEXT NOT NULL",
      value: "TEXT NOT NULL",
    },
    primaryKey: "PRIMARY KEY (scope, key)",
    indexes: ["CREATE INDEX IF NOT EXISTS idx_kv_scope ON kv(scope)"],
  },
usageHistory: {
      columns: {
        id: "SERIAL PRIMARY KEY",
        timestamp: "TEXT NOT NULL",
        provider: "TEXT",
        model: "TEXT",
        connectionId: "TEXT",
        apiKey: "TEXT",
        endpoint: "TEXT",
        promptTokens: "INTEGER DEFAULT 0",
        completionTokens: "INTEGER DEFAULT 0",
        cost: "REAL DEFAULT 0",
        status: "TEXT",
        tokens: "TEXT",
        meta: "TEXT",
      },
      indexes: [
        "CREATE INDEX IF NOT EXISTS idx_uh_ts ON usageHistory(timestamp DESC)",
        "CREATE INDEX IF NOT EXISTS idx_uh_provider ON usageHistory(provider)",
        "CREATE INDEX IF NOT EXISTS idx_uh_model ON usageHistory(model)",
        "CREATE INDEX IF NOT EXISTS idx_uh_conn ON usageHistory(connectionId)",
        "CREATE INDEX IF NOT EXISTS idx_uh_ts_provider ON usageHistory(timestamp DESC, provider)",
        "CREATE INDEX IF NOT EXISTS idx_uh_ts_model ON usageHistory(timestamp DESC, model)",
        "CREATE INDEX IF NOT EXISTS idx_uh_ts_conn ON usageHistory(timestamp DESC, connectionId)",
        // Per-key period usage (key limits); see migration 011.
        "CREATE INDEX IF NOT EXISTS idx_uh_key_ts ON usageHistory(apiKey, timestamp)",
      ],
    },
  usageDaily: {
    columns: {
      dateKey: "TEXT PRIMARY KEY",
      data: "TEXT NOT NULL",
    },
  },
  requestDetails: {
    columns: {
      id: "TEXT PRIMARY KEY",
      timestamp: "TEXT NOT NULL",
      provider: "TEXT",
      model: "TEXT",
      connectionId: "TEXT",
      status: "TEXT",
      data: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_rd_ts ON requestDetails(timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_rd_provider ON requestDetails(provider)",
      "CREATE INDEX IF NOT EXISTS idx_rd_model ON requestDetails(model)",
      "CREATE INDEX IF NOT EXISTS idx_rd_conn ON requestDetails(connectionId)",
    ],
  },
};

export function buildCreateTableSql(name, def) {
  const cols = Object.entries(def.columns).map(([k, v]) => `${k} ${v}`);
  if (def.primaryKey) cols.push(def.primaryKey);
  return `CREATE TABLE IF NOT EXISTS ${name} (${cols.join(", ")})`;
}
