-- IOSTRANIERO: VERIFICA DELL'IMPORTAZIONE DA TEAMSYSTEM – legge soltanto, non modifica nulla.
-- Supabase -> SQL Editor -> New query -> incolla -> Run.
-- Confronta i numeri con il riquadro «Cosa contiene il backup» della pagina di importazione.
select cosa, quanti from (values
  (1, 'Clienti importati da TeamSystem', (select count(*) from public.clients where codice_esterno like 'ts:%' and eliminato_at is null)),
  (2, 'Pratiche', (select count(*) from public.cases where codice_esterno like 'ts:%' and eliminato_at is null)),
  (3, 'Note del diario', (select count(*) from public.client_notes where codice_esterno like 'ts:%')),
  (4, 'Attività (impegni)', (select count(*) from public.tasks where codice_esterno like 'ts:%')),
  (5, 'Appuntamenti (impegni)', (select count(*) from public.appointments where codice_esterno like 'ts:%')),
  (6, 'Pagamenti', (select count(*) from public.payments where codice_esterno like 'ts:%')),
  (7, 'Documenti', (select count(*) from public.documents where codice_esterno like 'ts:%' and eliminato_at is null)),
  (8, '>>> Documenti registrati ma SENZA FILE nell''archivio (deve essere 0)',
      (select count(*) from public.documents d where d.codice_esterno like 'ts:%' and d.eliminato_at is null
         and not exists (select 1 from storage.objects o where o.bucket_id = 'documenti' and o.name = d.storage_path))),
  (9, 'Clienti con almeno un tag dello studio (es. 2770ss)',
      (select count(*) from public.clients c where c.eliminato_at is null and exists (select 1 from unnest(c.tags) t where t ~ '^\d+[a-z]+$'))),
  (10, 'Clienti con il codice anagrafica TeamSystem nelle note', (select count(*) from public.clients where note_generali like '%Codice anagrafica TeamSystem:%'))
) v(ordine, cosa, quanti)
order by ordine;
