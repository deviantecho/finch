// Application-specific names allow Finch to share a PostgreSQL database safely.
// Changes after v1 must be additive/versioned migrations, not edits to live data.
export const schemaSQL = `
CREATE TABLE IF NOT EXISTS finch_users (
  id uuid PRIMARY KEY,
  username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_-]{3,32}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS finch_sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES finch_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS finch_sessions_expiry ON finch_sessions(expires_at);
CREATE INDEX IF NOT EXISTS finch_sessions_user ON finch_sessions(user_id);
CREATE TABLE IF NOT EXISTS finch_workspaces (
  user_id uuid PRIMARY KEY REFERENCES finch_users(id) ON DELETE CASCADE,
  state_json jsonb NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS finch_rate_limits (
  key text PRIMARY KEY,
  count integer NOT NULL CHECK (count > 0),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS finch_rate_limits_expiry ON finch_rate_limits(expires_at);
`;

export async function initializeSchema(client) {
  await client.query("BEGIN");
  try {
    // Serialize startup from multiple instances without a persistent lock.
    await client.query("SELECT pg_advisory_xact_lock(1627770291)");
    await client.query(schemaSQL);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
