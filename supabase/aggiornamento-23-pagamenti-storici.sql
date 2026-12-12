-- IOSTRANIERO: AGGIORNAMENTO 23 – pagamenti storici da TeamSystem senza numero di ricevuta.
-- Da eseguire DOPO l'aggiornamento 22 e PRIMA di «Pagamenti scritti nelle note». Supabase -> SQL Editor -> Run. Si può rieseguire.

-- =====================================================================
-- Pagamenti storici importati da TeamSystem (anche quelli recuperati dalle note):
-- restano nella pratica per sapere quanto è stato pagato, ma NON prendono un numero
-- di ricevuta, così la numerazione delle ricevute vere non viene toccata.
-- Solo la sede centrale (importazione) o il server possono registrarli così.
-- =====================================================================
alter table public.payments alter column numero_ricevuta drop not null;

create or replace function public.prepara_pagamento()
returns trigger language plpgsql as $$
declare pratica_cliente uuid;
begin
  select office_id into new.office_id from public.clients where id = new.client_id;
  if new.office_id is null then raise exception 'Cliente inesistente'; end if;
  if new.case_id is not null then
    select client_id into pratica_cliente from public.cases where id = new.case_id;
    if pratica_cliente is distinct from new.client_id then raise exception 'La pratica non appartiene al cliente'; end if;
  end if;
  new.anno := extract(year from new.data)::int;
  if coalesce(new.codice_esterno, '') like 'ts%'
     and (public.is_admin_rete() or coalesce(auth.jwt() ->> 'role', '') = 'service_role') then
    -- pagamento storico da TeamSystem: nessuna ricevuta
    new.numero_ricevuta := null;
  else
    -- evita numeri doppi con inserimenti contemporanei (blocco per sede e anno, fino a fine transazione)
    perform pg_advisory_xact_lock(hashtext('ricevute:' || new.office_id::text || ':' || new.anno::text));
    select coalesce(max(numero_ricevuta), 0) + 1 into new.numero_ricevuta
      from public.payments where office_id = new.office_id and anno = new.anno;
  end if;
  new.incassato_da := coalesce(new.incassato_da, auth.uid());
  new.annullato := false;
  return new;
end $$;

notify pgrst, 'reload schema';
