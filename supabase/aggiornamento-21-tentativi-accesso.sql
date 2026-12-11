-- IOSTRANIERO: AGGIORNAMENTO 21 – registro dei tentativi di accesso (blocco dopo 5 password sbagliate).
-- Da eseguire DOPO l'aggiornamento 20. Supabase -> SQL Editor -> New query -> Run. Si può rieseguire.

-- =====================================================================
-- Registro dei tentativi di accesso (riusciti e falliti): serve per bloccare
-- per 15 minuti un utente dopo 5 password sbagliate e, per la sede centrale,
-- per vedere chi è entrato e quando. Scritto e letto solo dal server.
-- =====================================================================
create table if not exists public.tentativi_accesso (
  id bigint generated always as identity primary key,
  email text not null,
  user_id uuid references auth.users(id) on delete set null,
  riuscito boolean not null,
  ip text,
  dispositivo text,
  creato_at timestamptz not null default now()
);
create index if not exists tentativi_accesso_email_idx on public.tentativi_accesso (lower(email), creato_at desc);
create index if not exists tentativi_accesso_ip_idx on public.tentativi_accesso (ip, creato_at desc);
alter table public.tentativi_accesso enable row level security;
revoke all on public.tentativi_accesso from anon, authenticated;

notify pgrst, 'reload schema';
