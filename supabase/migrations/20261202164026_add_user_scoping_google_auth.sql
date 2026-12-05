/*
# Add Google sign-in: owner-scoped assistant sessions

1. Modified Tables
- `assistant_sessions`
  - Adds `user_id` (uuid, references auth.users, on delete cascade) so every
    response history row belongs to the signed-in user. Defaults to the
    authenticated user at insert time.
2. Security
- RLS policies change from shared/anon access to owner-scoped access:
  only the signed-in owner can see, insert, or delete their own rows.
- Privileges granted to `authenticated` only; `anon` no longer has table access.
3. Notes
- Existing rows (from before sign-in existed) keep a NULL owner and are hidden;
  the column is only made NOT NULL when no orphan rows exist.
*/

DO $$ BEGIN
  ALTER TABLE assistant_sessions
    ADD COLUMN IF NOT EXISTS user_id uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE;
  IF NOT EXISTS (SELECT 1 FROM assistant_sessions WHERE user_id IS NULL) THEN
    ALTER TABLE assistant_sessions ALTER COLUMN user_id SET NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_assistant_sessions_user ON assistant_sessions(user_id, created_at DESC);

DROP POLICY IF EXISTS "anon_select_sessions" ON assistant_sessions;
DROP POLICY IF EXISTS "anon_insert_sessions" ON assistant_sessions;
DROP POLICY IF EXISTS "anon_delete_sessions" ON assistant_sessions;

DROP POLICY IF EXISTS "Users can view own sessions" ON assistant_sessions;
CREATE POLICY "Users can view own sessions"
ON assistant_sessions FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own sessions" ON assistant_sessions;
CREATE POLICY "Users can insert own sessions"
ON assistant_sessions FOR INSERT
TO authenticated
WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own sessions" ON assistant_sessions;
CREATE POLICY "Users can delete own sessions"
ON assistant_sessions FOR DELETE
TO authenticated
USING (auth.uid() = user_id);

GRANT SELECT, INSERT, DELETE ON assistant_sessions TO authenticated;
REVOKE ALL ON assistant_sessions FROM anon;
