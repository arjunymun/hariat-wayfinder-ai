-- =============================================================================
-- Hariat Wayfinder — Migration 002: User-Provided Local Travel Notes (RAG)
-- Powers Capability H: Retrieval-augmented local knowledge with source
-- citation, staleness checking, and untrusted-data sanitization.
-- =============================================================================

CREATE TABLE IF NOT EXISTS user_travel_notes (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place_keyword TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_travel_notes_user_id ON user_travel_notes(user_id);
