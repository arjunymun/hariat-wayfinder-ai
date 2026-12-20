-- =============================================================================
-- Hariat Wayfinder — Initial PostgreSQL Schema (Migration 001)
-- Compatible with PostgreSQL 16+ and PGlite (embedded PostgreSQL).
-- Privacy principle: explicit long-term preferences are strictly separated from
-- short-lived sessions, and address history carries an automatic expires_at TTL.
-- =============================================================================

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT 'Guest Driver',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  context_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS user_preferences (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pref_key TEXT NOT NULL,
  pref_value JSONB NOT NULL,
  source_note TEXT NOT NULL DEFAULT 'Explicitly set by user',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_user_pref_key UNIQUE (user_id, pref_key)
);

CREATE INDEX IF NOT EXISTS idx_user_preferences_user_id ON user_preferences(user_id);

CREATE TABLE IF NOT EXISTS trips (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id UUID REFERENCES sessions(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('planned', 'active', 'completed', 'cancelled')),
  title TEXT NOT NULL,
  origin_json JSONB NOT NULL,
  destination_json JSONB NOT NULL,
  objective TEXT NOT NULL DEFAULT 'fastest',
  constraints_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  route_option_json JSONB NOT NULL,
  eta_prediction_json JSONB NOT NULL,
  applied_preferences_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trips_user_id ON trips(user_id);
CREATE INDEX IF NOT EXISTS idx_trips_status ON trips(status);

CREATE TABLE IF NOT EXISTS trip_stops (
  id UUID PRIMARY KEY,
  trip_id UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  stop_order INT NOT NULL CHECK (stop_order >= 0),
  role TEXT NOT NULL CHECK (role IN ('origin', 'waypoint', 'destination')),
  place_name TEXT NOT NULL,
  address TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL CHECK (lat >= -90 AND lat <= 90),
  lng DOUBLE PRECISION NOT NULL CHECK (lng >= -180 AND lng <= 180),
  source_provider TEXT NOT NULL,
  external_place_id TEXT NOT NULL,
  dwell_minutes INT NOT NULL DEFAULT 0 CHECK (dwell_minutes >= 0),
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_trip_stops_trip_id ON trip_stops(trip_id);

CREATE TABLE IF NOT EXISTS address_history (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  address TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  source_provider TEXT NOT NULL,
  external_place_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_address_history_user_id ON address_history(user_id);
CREATE INDEX IF NOT EXISTS idx_address_history_expires_at ON address_history(expires_at);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  response_status INT NOT NULL,
  response_body JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (key, user_id)
);

CREATE TABLE IF NOT EXISTS evaluation_runs (
  id UUID PRIMARY KEY,
  prompt_version TEXT NOT NULL,
  llm_provider TEXT NOT NULL,
  maps_provider TEXT NOT NULL,
  total_cases INT NOT NULL,
  passed_cases INT NOT NULL,
  failed_cases INT NOT NULL,
  pass_rate DOUBLE PRECISION NOT NULL,
  avg_tool_accuracy DOUBLE PRECISION NOT NULL,
  avg_latency_ms DOUBLE PRECISION NOT NULL,
  total_estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  failure_rate DOUBLE PRECISION NOT NULL,
  results_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS evaluation_events (
  id UUID PRIMARY KEY,
  run_id UUID REFERENCES evaluation_runs(id) ON DELETE CASCADE,
  session_id UUID REFERENCES sessions(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  payload_redacted_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evaluation_events_type ON evaluation_events(event_type);
CREATE INDEX IF NOT EXISTS idx_evaluation_events_created_at ON evaluation_events(created_at DESC);
