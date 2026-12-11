-- =====================================================================
-- Ricerca clienti veloce anche con molti dati: per ogni parola cercata si
-- usano gli indici (come l'indice analitico di un libro) su anagrafica, note
-- generali, etichette, pratiche e diario, invece di scorrere ogni cliente.
-- Stessi risultati di prima: ogni parola deve trovarsi da qualche parte.
-- =====================================================================
set search_path = public, extensions;

create index if not exists clients_note_trgm_idx on public.clients using gin (lower(coalesce(note_generali, '')) gin_trgm_ops);
create index if not exists clients_esterno_trgm_idx on public.clients using gin (lower(coalesce(codice_esterno, '')) gin_trgm_ops);
-- etichette come testo unico (funzione «immutabile», richiesta per poterla indicizzare)
create or replace function public.testo_etichette(tags text[])
returns text language sql immutable parallel safe set search_path = public as $$ select lower(array_to_string(tags, ' ')) $$;
create index if not exists clients_tags_trgm_idx on public.clients using gin (public.testo_etichette(tags) gin_trgm_ops);
create index if not exists cases_ricerca_trgm_idx on public.cases using gin (lower(coalesce(tipo, '') || ' ' || coalesce(riferimento_esterno, '') || ' ' || coalesce(codice_esterno, '')) gin_trgm_ops);
create index if not exists clients_codice_idx on public.clients (codice);
create index if not exists client_notes_testo_trgm_idx on public.client_notes using gin (lower(testo) gin_trgm_ops);

-- Clienti che contengono UNA parola (id soltanto), solo nelle sedi dell'utente.
-- Gira con i permessi del proprietario perché con le regole di sicurezza attive il database non userebbe
-- gli indici di testo; la sede è filtrata qui e i clienti restituiti passano comunque dalle regole normali.
create or replace function public.ids_per_parola(w text, nel_diario boolean)
returns setof uuid language sql stable security definer set search_path = public, extensions
as $$
  -- il server (chiave di servizio: smistamento PEC, WhatsApp) cerca in tutte le sedi, come con le regole normali
  with permessi as (
    select public.is_admin_rete() or coalesce(auth.jwt() ->> 'role', '') = 'service_role' as tutte, public.uffici_accessibili() as sedi
  )
  select c.id from public.clients c, permessi p
  where (p.tutte or c.office_id = any (p.sedi))
    and (c.search_text like '%' || w || '%'
      or lower(coalesce(c.note_generali, '')) like '%' || w || '%'
      or lower(coalesce(c.codice_esterno, '')) like '%' || w || '%'
      or public.testo_etichette(c.tags) like '%' || w || '%')
  union
  -- numero cliente del gestionale (a parte: mescolato alle altre condizioni impedirebbe l'uso degli indici)
  select c.id from public.clients c, permessi p
  where (p.tutte or c.office_id = any (p.sedi)) and c.codice = (case when w ~ '^\d{1,9}$' then w::int end)
  union
  select k.client_id from public.cases k, permessi p
  where (p.tutte or k.office_id = any (p.sedi)) and k.eliminato_at is null
    and lower(coalesce(k.tipo, '') || ' ' || coalesce(k.riferimento_esterno, '') || ' ' || coalesce(k.codice_esterno, '')) like '%' || w || '%'
  union
  select n.client_id from public.client_notes n, permessi p
  where nel_diario and (p.tutte or n.office_id = any (p.sedi)) and lower(n.testo) like '%' || w || '%'
$$;
revoke execute on function public.ids_per_parola(text, boolean) from public, anon;
grant execute on function public.ids_per_parola(text, boolean) to authenticated;

create or replace function public.cerca_clienti(termini text[], nel_diario boolean default true)
returns setof public.clients
language sql stable security invoker set search_path = public, extensions
as $$
  with parole as (
    select distinct lower(trim(p)) as p from unnest(termini) as t(p) where length(trim(p)) > 0
  ),
  trovati as (
    select w.p, x.id from parole w cross join lateral public.ids_per_parola(w.p, nel_diario) as x(id)
  )
  select c.* from public.clients c
  where c.id in (select id from trovati group by id having count(distinct p) = (select count(*) from parole))
  union all
  -- nessuna parola: tutti i clienti visibili (come prima)
  select c.* from public.clients c where not exists (select 1 from parole)
$$;

revoke execute on function public.cerca_clienti(text[], boolean) from public, anon;
grant execute on function public.cerca_clienti(text[], boolean) to authenticated;

notify pgrst, 'reload schema';
