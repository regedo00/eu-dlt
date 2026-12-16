-- Store Task core calls on the ingest run so the monthly spend printout
-- can include them. Does not connect to the hosted project. Apply by hand after merge.

alter table public.ingest_runs
  add column if not exists task_core_calls integer not null default 0
  check (task_core_calls >= 0);
