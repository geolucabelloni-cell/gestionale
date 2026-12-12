-- IOSTRANIERO: AGGIORNAMENTO 23 – pagamenti storici da TeamSystem senza numero di ricevuta (modificabili).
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

-- Correzione dei pagamenti storici (importati dalle note: possono contenere errori di lettura).
-- Solo quelli SENZA ricevuta; titolare della sede o sede centrale; ogni modifica resta nel registro attività.
create or replace function public.modifica_pagamento_storico(id_pagamento uuid, nuovo_importo numeric, nuova_data date, nuovo_metodo public.metodo_pagamento, nuova_descrizione text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.payments;
begin
  select * into r from public.payments where id = id_pagamento;
  if r.id is null then raise exception 'Pagamento non trovato'; end if;
  if r.numero_ricevuta is not null then raise exception 'Solo i pagamenti storici (senza ricevuta) si possono modificare: per gli altri usa «annulla»'; end if;
  if not (public.is_admin_rete() or (public.current_ruolo() = 'titolare' and r.office_id = public.current_office_id())) then raise exception 'Non autorizzato'; end if;
  if nuovo_importo is null or nuovo_importo <= 0 then raise exception 'Importo non valido'; end if;
  update public.payments
     set importo = nuovo_importo, data = nuova_data, anno = extract(year from nuova_data)::int, metodo = nuovo_metodo, descrizione = nullif(trim(nuova_descrizione), '')
   where id = id_pagamento;
  insert into public.audit_log (azione, entita, entita_id, office_id, user_id, dettagli)
  values ('modifica_pagamento_storico', 'payments', r.id, r.office_id, auth.uid(),
          jsonb_build_object('cliente', r.client_id, 'prima', jsonb_build_object('importo', r.importo, 'data', r.data, 'metodo', r.metodo, 'descrizione', r.descrizione)));
end $$;

create or replace function public.elimina_pagamento_storico(id_pagamento uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.payments;
begin
  select * into r from public.payments where id = id_pagamento;
  if r.id is null then raise exception 'Pagamento non trovato'; end if;
  if r.numero_ricevuta is not null then raise exception 'Solo i pagamenti storici (senza ricevuta) si possono eliminare: per gli altri usa «annulla»'; end if;
  if not (public.is_admin_rete() or (public.current_ruolo() = 'titolare' and r.office_id = public.current_office_id())) then raise exception 'Non autorizzato'; end if;
  delete from public.payments where id = id_pagamento;
  insert into public.audit_log (azione, entita, entita_id, office_id, user_id, dettagli)
  values ('elimina_pagamento_storico', 'payments', r.id, r.office_id, auth.uid(),
          jsonb_build_object('cliente', r.client_id, 'importo', r.importo, 'data', r.data, 'metodo', r.metodo, 'descrizione', r.descrizione));
end $$;

revoke execute on function public.modifica_pagamento_storico(uuid, numeric, date, public.metodo_pagamento, text) from public, anon;
revoke execute on function public.elimina_pagamento_storico(uuid) from public, anon;
grant execute on function public.modifica_pagamento_storico(uuid, numeric, date, public.metodo_pagamento, text) to authenticated;
grant execute on function public.elimina_pagamento_storico(uuid) to authenticated;

notify pgrst, 'reload schema';
