-- IOSTRANIERO: AGGIORNAMENTO 6 – importazione del backup TeamSystem.
-- Da eseguire DOPO aggiornamento-5-importazione.sql. Supabase -> SQL Editor -> New query -> Run, una sola volta.

-- =====================================================================
-- Importazione dal backup TeamSystem: codici esterni per evitare doppioni
-- quando l'importazione viene ripresa o ripetuta.
-- =====================================================================

-- clienti: vincolo pieno (serve a "inserisci se non esiste")
drop index if exists public.clients_codice_esterno_idx;
alter table public.clients add constraint clients_codice_esterno_unico unique (office_id, codice_esterno);

alter table public.cases add column codice_esterno text;
alter table public.cases add constraint cases_codice_esterno_unico unique (office_id, codice_esterno);

alter table public.client_notes add column codice_esterno text;
alter table public.client_notes add constraint client_notes_codice_esterno_unico unique (office_id, codice_esterno);

alter table public.documents add column codice_esterno text;
alter table public.documents add constraint documents_codice_esterno_unico unique (office_id, codice_esterno);

alter table public.tasks add column codice_esterno text;
alter table public.tasks add constraint tasks_codice_esterno_unico unique (office_id, codice_esterno);

alter table public.appointments add column codice_esterno text;
alter table public.appointments add constraint appointments_codice_esterno_unico unique (office_id, codice_esterno);

alter table public.payments add column codice_esterno text;
alter table public.payments add constraint payments_codice_esterno_unico unique (office_id, codice_esterno);

-- scansioni grandi del vecchio archivio: fino a 50 MB per file
update storage.buckets set file_size_limit = 52428800 where id = 'documenti';

notify pgrst, 'reload schema';
