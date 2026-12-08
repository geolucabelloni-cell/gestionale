-- IOSTRANIERO: AGGIORNAMENTO 14 – pulizia delle attività importate da TeamSystem.
-- Gli «impegni» di TeamSystem con data già passata al momento dell'importazione risultavano
-- tutti scaduti (il numero rosso su «Scadenze e attività»). Qui vengono segnati come fatti:
-- restano nello storico del cliente, ma non contano più come scaduti.
-- Supabase -> SQL Editor -> New query -> Run. Si può rieseguire senza problemi.

-- prima: quante sono (solo lettura)
select count(*) as attivita_da_chiudere
from public.tasks
where origine = 'importazione' and stato = 'da_fare'
  and scadenza is not null and scadenza < (created_at at time zone 'Europe/Rome')::date;

update public.tasks
set stato = 'fatto'
where origine = 'importazione' and stato = 'da_fare'
  and scadenza is not null and scadenza < (created_at at time zone 'Europe/Rome')::date;
