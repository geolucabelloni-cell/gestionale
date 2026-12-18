-- IOSTRANIERO: CONTROLLO AGGIORNAMENTI – legge soltanto, non modifica nulla.
-- Supabase -> SQL Editor -> New query -> incolla -> Run.
-- Per ogni aggiornamento dice se è già fatto; quelli «DA FARE» vanno eseguiti in ordine.
with c(n, nome, fatto) as (values
  (2,  'aggiornamento-2-modelli-checklist.sql',         to_regclass('public.checklist_templates') is not null),
  (3,  'aggiornamento-3-sicurezza.sql',                 to_regprocedure('public.proteggi_campi_sede()') is not null),
  (4,  'aggiornamento-4-pagamenti.sql',                 to_regclass('public.payments') is not null),
  (5,  'aggiornamento-5-importazione.sql',              to_regclass('public.impostazioni_rete') is not null),
  (6,  'aggiornamento-6-backup-teamsystem.sql',         exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'cases' and column_name = 'codice_esterno')),
  (7,  'aggiornamento-7-ricerca.sql',                   to_regprocedure('public.cerca_clienti(text[], boolean)') is not null),
  (8,  'aggiornamento-8-etichette.sql',                 to_regprocedure('public.aggiungi_etichette(jsonb)') is not null),
  (9,  'aggiornamento-9-modifiche-contemporanee.sql',   exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'appointments' and column_name = 'updated_at')),
  (10, 'aggiornamento-10-cestino.sql',                  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'documents' and column_name = 'eliminato_at')),
  (11, 'aggiornamento-11-cestino-clienti-pratiche.sql', to_regprocedure('public.cliente_nel_cestino(uuid)') is not null),
  (12, 'aggiornamento-12-backup-notturno.sql',          exists (select 1 from storage.buckets where id = 'backup')),
  (13, 'aggiornamento-13-pipeline.sql',                 to_regclass('public.opportunita') is not null),
  (14, 'aggiornamento-14-attivita-importate.sql',       not exists (select 1 from public.tasks where origine = 'importazione' and stato = 'da_fare'
                                                          and scadenza is not null and scadenza < (created_at at time zone 'Europe/Rome')::date)),
  (15, 'aggiornamento-15-velocita.sql',                 to_regprocedure('public.uffici_accessibili()') is not null
                                                          and not exists (select 1 from pg_policies where schemaname = 'public'
                                                            and (qual like '%can_access_office%' or with_check like '%can_access_office%'))),
  (16, 'aggiornamento-16-pratiche.sql',                 exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'client_notes' and column_name = 'case_id')),
  (17, 'aggiornamento-17-correzione-sedi.sql',          exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'offices' and policyname = 'offices_select' and qual like '%is_admin_rete%')),
  (18, 'aggiornamento-18-pec.sql',                      to_regclass('public.pec_solleciti') is not null),
  (19, 'aggiornamento-19-ricerca.sql',                  pg_get_functiondef('public.cerca_clienti(text[], boolean)'::regprocedure) like '%note_generali%'
                                                          or (to_regprocedure('public.ids_per_parola(text, boolean)') is not null
                                                              and pg_get_functiondef('public.ids_per_parola(text, boolean)'::regprocedure) like '%note_generali%')),
  (20, 'aggiornamento-20-doppio-controllo.sql',         to_regprocedure('public.mfa_ok()') is not null),
  (21, 'aggiornamento-21-tentativi-accesso.sql',        to_regclass('public.tentativi_accesso') is not null),
  (22, 'aggiornamento-22-velocita-molti-dati.sql',      to_regclass('public.conversazioni_wa') is not null and to_regprocedure('public.ids_per_parola(text, boolean)') is not null
                                                          and pg_get_functiondef('public.cerca_clienti(text[], boolean)'::regprocedure) like '%ids_per_parola%'),
  (23, 'aggiornamento-23-pagamenti-storici.sql',        exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'payments'
                                                          and column_name = 'numero_ricevuta' and is_nullable = 'YES')
                                                          and to_regprocedure('public.elimina_pagamento_storico(uuid)') is not null),
  (24, 'aggiornamento-24-utenti-multisede.sql',         to_regclass('public.profili_sedi') is not null and to_regprocedure('public.sposta_cliente_sede(uuid, uuid)') is not null
                                                          and pg_get_functiondef('public.can_access_office(uuid)'::regprocedure) like '%uffici_accessibili%'
                                                          and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'whatsapp_messages' and column_name = 'canale_office_id'))
)
select n as numero, nome as file, case when fatto then 'fatto' else '>>> DA FARE <<<' end as stato
from c order by n;
