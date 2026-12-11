-- IOSTRANIERO: AGGIORNAMENTO 22 – velocità con molti dati e molti utenti (WhatsApp e ricerca clienti).
-- Da eseguire DOPO l'aggiornamento 21. Supabase -> SQL Editor -> New query -> Run. Si può rieseguire.
-- Richiede qualche secondo (crea gli indici di ricerca). Nessun dato viene modificato.

-- =====================================================================
-- WhatsApp più veloce con tanti messaggi.
-- L'elenco delle conversazioni (e il numero rosso nel menu, calcolato a ogni pagina)
-- ripassava ogni volta TUTTI i messaggi: con 60.000 messaggi ~0,1 s per pagina e per
-- utente, e cresceva con il tempo. Ora c'è una riga per conversazione, aggiornata da
-- sola a ogni messaggio (nuovo, modificato o cancellato): il conteggio è istantaneo.
-- La vista conversazioni_whatsapp resta con lo stesso nome e le stesse colonne.
-- =====================================================================
create table if not exists public.conversazioni_wa (
  office_id uuid not null references public.offices(id) on delete cascade,
  telefono text not null,
  client_id uuid references public.clients(id) on delete set null,
  nome_profilo text,
  ultimo_testo text,
  ultimo_tipo text,
  ultima_direzione public.direzione_msg,
  ultimo_at timestamptz,
  da_gestire integer not null default 0,
  primary key (office_id, telefono)
);
create index if not exists conversazioni_wa_ultimo_idx on public.conversazioni_wa (office_id, ultimo_at desc);
create index if not exists conversazioni_wa_da_gestire_idx on public.conversazioni_wa (office_id) where da_gestire > 0;
create index if not exists wa_da_gestire_tel_idx on public.whatsapp_messages (office_id, telefono) where da_gestire;

alter table public.conversazioni_wa enable row level security;
drop policy if exists conversazioni_wa_select on public.conversazioni_wa;
create policy conversazioni_wa_select on public.conversazioni_wa for select to authenticated
  using ((select public.is_admin_rete()) or office_id = any ((select public.uffici_accessibili())::uuid[]));
revoke all on public.conversazioni_wa from anon, authenticated;
grant select on public.conversazioni_wa to authenticated;

-- ricalcolo di UNA conversazione (pochi messaggi, con gli indici)
create or replace function public.aggiorna_conversazione_wa(o uuid, t text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.conversazioni_wa as c (office_id, telefono, client_id, nome_profilo, ultimo_testo, ultimo_tipo, ultima_direzione, ultimo_at, da_gestire)
  select o, t,
    (select x.client_id from public.whatsapp_messages x where x.office_id = o and x.telefono = t and x.client_id is not null order by x.created_at desc limit 1),
    (select x.nome_profilo from public.whatsapp_messages x where x.office_id = o and x.telefono = t and x.nome_profilo is not null order by x.created_at desc limit 1),
    u.testo, u.tipo, u.direzione, u.created_at,
    (select count(*) from public.whatsapp_messages x where x.office_id = o and x.telefono = t and x.da_gestire)::int
  from (select * from public.whatsapp_messages m where m.office_id = o and m.telefono = t order by m.created_at desc limit 1) u
  on conflict (office_id, telefono) do update set
    client_id = excluded.client_id, nome_profilo = excluded.nome_profilo, ultimo_testo = excluded.ultimo_testo,
    ultimo_tipo = excluded.ultimo_tipo, ultima_direzione = excluded.ultima_direzione, ultimo_at = excluded.ultimo_at,
    da_gestire = excluded.da_gestire;
  if not found then
    delete from public.conversazioni_wa where office_id = o and telefono = t;
  end if;
end $$;
revoke execute on function public.aggiorna_conversazione_wa(uuid, text) from public, anon, authenticated;

create or replace function public.trg_conversazione_wa()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform public.aggiorna_conversazione_wa(old.office_id, old.telefono); end if;
  if tg_op in ('INSERT', 'UPDATE') and (tg_op = 'INSERT' or new.office_id <> old.office_id or new.telefono <> old.telefono) then
    perform public.aggiorna_conversazione_wa(new.office_id, new.telefono);
  end if;
  return null;
end $$;
drop trigger if exists conversazione_wa on public.whatsapp_messages;
create trigger conversazione_wa after insert or delete or update of office_id, telefono, client_id, nome_profilo, testo, tipo, direzione, da_gestire, created_at
  on public.whatsapp_messages for each row execute function public.trg_conversazione_wa();

-- riempimento iniziale dalle conversazioni esistenti
insert into public.conversazioni_wa (office_id, telefono, client_id, nome_profilo, ultimo_testo, ultimo_tipo, ultima_direzione, ultimo_at, da_gestire)
select office_id, telefono, client_id, nome_profilo, ultimo_testo, ultimo_tipo, ultima_direzione, ultimo_at, da_gestire
from public.conversazioni_whatsapp
on conflict (office_id, telefono) do nothing;

create or replace view public.conversazioni_whatsapp with (security_invoker = true) as
  select office_id, telefono, client_id, nome_profilo, ultimo_testo, ultimo_tipo, ultima_direzione, ultimo_at, da_gestire
  from public.conversazioni_wa;

notify pgrst, 'reload schema';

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
