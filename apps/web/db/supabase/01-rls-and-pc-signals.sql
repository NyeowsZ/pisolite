-- Supabase-ONLY SQL (excluded from local PGlite migrations)
-- Apply once to staging/production Supabase via SQL Editor or Supabase CLI.

-- 1. Enable RLS (DENY ALL default) on all 10 public tables
ALTER TABLE public.shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pcs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pc_pairing_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pc_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pc_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_rate_limits ENABLE ROW LEVEL SECURITY;

-- 2. Enable Postgres Changes Realtime on public.pc_signals
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'pc_signals'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.pc_signals;
  END IF;
END $$;

-- 3. Strictly read-only PC signal policy using initPlan subqueries & text comparison
DROP POLICY IF EXISTS "pc_can_read_own_signal" ON public.pc_signals;
CREATE POLICY "pc_can_read_own_signal"
  ON public.pc_signals
  FOR SELECT
  TO authenticated
  USING (
    (SELECT auth.jwt() ->> 'scope') = 'signal_readonly'
    AND pc_id::text = (SELECT auth.jwt() ->> 'pc_id')
  );
