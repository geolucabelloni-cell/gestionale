-- IOSTRANIERO: AGGIORNAMENTO 12 – backup notturno di dati e documenti dentro Supabase.
-- Da eseguire DOPO aggiornamento-11. Supabase -> SQL Editor -> New query -> Run. Si può rieseguire.

-- Backup notturno dentro Supabase: ogni notte il server copia i documenti nuovi
-- nello spazio privato "backup" e salva una copia di tutti i dati (tenuta 90 giorni).
-- Nessun utente può leggere o modificare lo spazio "backup": non ha politiche di accesso,
-- quindi ci arriva solo il server (chiave di servizio) e chi entra nel pannello di Supabase.
insert into storage.buckets (id, name, public)
values ('backup', 'backup', false)
on conflict (id) do update set public = false;

alter table public.documents add column if not exists backup_at timestamptz;
create index if not exists documents_da_copiare_idx on public.documents(created_at) where backup_at is null;

notify pgrst, 'reload schema';
