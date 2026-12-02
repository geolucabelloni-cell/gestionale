-- IOSTRANIERO: AGGIORNAMENTO 5 – interruttore per l'importazione da TeamSystem.
-- Da eseguire DOPO aggiornamento-4-pagamenti.sql. Supabase -> SQL Editor -> New query -> Run, una sola volta.

-- Impostazioni generali della rete (es. strumenti usati una sola volta, come l'importazione da TeamSystem)
create table public.impostazioni_rete (
  chiave text primary key,
  valore jsonb not null,
  aggiornato_da uuid references public.profiles(id) on delete set null default auth.uid(),
  aggiornato_at timestamptz not null default now()
);
alter table public.impostazioni_rete enable row level security;
create policy impostazioni_rete_select on public.impostazioni_rete for select to authenticated using (true);
create policy impostazioni_rete_write on public.impostazioni_rete for all to authenticated
  using (public.is_admin_rete()) with check (public.is_admin_rete());
revoke all on public.impostazioni_rete from anon;

insert into public.impostazioni_rete (chiave, valore) values ('importazione_attiva', 'false');
