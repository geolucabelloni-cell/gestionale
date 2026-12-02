-- IOSTRANIERO: AGGIORNAMENTO 8 – funzione per aggiungere etichette ai clienti senza doppioni (servirà per importare i tag).
-- Da eseguire DOPO aggiornamento-7-ricerca.sql. Supabase -> SQL Editor -> New query -> Run, una sola volta.

-- Aggiunge etichette ai clienti senza duplicarle e senza toccare quelle già presenti.
-- dati: [{"id": "<uuid cliente>", "tags": ["1922SS", "2051SS"]}, ...]
create or replace function public.aggiungi_etichette(dati jsonb)
returns integer
language sql volatile security invoker set search_path = public
as $$
  with nuove as (
    select x.id, x.tags from jsonb_to_recordset(dati) as x(id uuid, tags text[])
  ), aggiornati as (
    update public.clients c
    set tags = (select array_agg(distinct t order by t) from unnest(c.tags || n.tags) as t where trim(t) <> '')
    from nuove n
    where c.id = n.id and not (n.tags <@ c.tags)
    returning c.id
  )
  select count(*)::int from aggiornati
$$;
revoke execute on function public.aggiungi_etichette(jsonb) from public, anon;
grant execute on function public.aggiungi_etichette(jsonb) to authenticated;

notify pgrst, 'reload schema';
