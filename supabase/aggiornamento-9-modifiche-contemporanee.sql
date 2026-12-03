-- IOSTRANIERO: AGGIORNAMENTO 9 – protezione dalle modifiche contemporanee sugli appuntamenti.
-- Si può eseguire anche se non hai ancora eseguito l'aggiornamento 8. Supabase -> SQL Editor -> New query -> Run.
-- Si può rieseguire senza problemi.

-- Data di ultima modifica sugli appuntamenti: serve a riconoscere quando due persone
-- modificano lo stesso appuntamento nello stesso momento (come già per clienti e pratiche).
alter table public.appointments add column if not exists updated_at timestamptz not null default now();
drop trigger if exists appointments_updated on public.appointments;
create trigger appointments_updated before update on public.appointments
  for each row execute function public.tocca_updated_at();

notify pgrst, 'reload schema';
