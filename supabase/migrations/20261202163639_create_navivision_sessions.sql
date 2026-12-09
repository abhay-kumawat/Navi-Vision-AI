/*
# Create assistant_sessions table for NaviVision AI

1. New Tables
- `assistant_sessions`
  - `id` (uuid, primary key) — unique response id
  - `kind` (text, not null) — type of response: 'objects', 'text', 'scene', 'search'
  - `content` (text, not null) — the spoken/response text produced by the assistant
  - `objects` (jsonb) — optional list of detected objects with positions and confidence
  - `created_at` (timestamptz) — when the response happened
2. Security
- Enable RLS on `assistant_sessions`.
- Grant SELECT, INSERT, DELETE to `anon` + `authenticated` so the no-sign-in frontend can use it.
- Policies allow anon + authenticated CRUD because this is a single-tenant app with no sign-in; the table only stores non-identifying assistant response text and object labels.
*/

CREATE TABLE IF NOT EXISTS assistant_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  content text NOT NULL,
  objects jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE assistant_sessions ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE ON assistant_sessions TO anon, authenticated;

DROP POLICY IF EXISTS "anon_select_sessions" ON assistant_sessions;
CREATE POLICY "anon_select_sessions" ON assistant_sessions
FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_sessions" ON assistant_sessions;
CREATE POLICY "anon_insert_sessions" ON assistant_sessions
FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_sessions" ON assistant_sessions;
CREATE POLICY "anon_delete_sessions" ON assistant_sessions
FOR DELETE TO anon, authenticated USING (true);
