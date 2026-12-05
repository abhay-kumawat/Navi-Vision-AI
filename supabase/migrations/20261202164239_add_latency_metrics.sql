/*
# Add performance metrics to assistant_sessions

1. Modified Tables
- `assistant_sessions`
  - Adds `latency_ms` (integer, nullable) — end-to-end processing time for the
    detection/OCR pass that produced the response, in milliseconds.
2. Security
- No policy changes: existing owner-scoped RLS still applies. The new column is
  covered by the table-level INSERT/SELECT grants already given to `authenticated`.
3. Notes
- Nullable on purpose: older rows simply have no timing recorded.
*/

ALTER TABLE assistant_sessions ADD COLUMN IF NOT EXISTS latency_ms integer;
