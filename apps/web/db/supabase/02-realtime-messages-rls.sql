-- Supabase-ONLY SQL (excluded from local PGlite migrations)
-- Apply once to staging/production Supabase via SQL Editor, CLI, or DATABASE_URL.
-- Note: Supabase pre-enables RLS on `realtime.messages` (owned by `supabase_realtime_admin`).

DROP POLICY IF EXISTS "owner_can_receive_shop_broadcast" ON realtime.messages;
CREATE POLICY "owner_can_receive_shop_broadcast"
  ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    (SELECT auth.jwt() ->> 'user_role') = 'OWNER'
    AND (SELECT realtime.topic()) = 'shop:' || (SELECT auth.jwt() ->> 'shop_id')
  );
