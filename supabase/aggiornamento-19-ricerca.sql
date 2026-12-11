-- IOSTRANIERO: AGGIORNAMENTO 19 – ricerca clienti anche negli altri telefoni e nel codice anagrafica TeamSystem.
-- Da eseguire DOPO l'aggiornamento 18. Supabase -> SQL Editor -> New query -> Run. Si può rieseguire.

-- =====================================================================
-- Ricerca clienti anche nelle note generali dell'anagrafica (altri telefoni e
-- codice anagrafica di TeamSystem arrivano lì) e per numero cliente del gestionale.
-- Per il resto identica a prima: anagrafica, etichette, pratiche e (facoltativo) diario.
-- =====================================================================
-- Se l'aggiornamento 22 (ricerca veloce) è già stato eseguito, la ricerca è già completa: non viene toccata.
do $agg19$
begin
  if to_regprocedure('public.ids_per_parola(text, boolean)') is null then
    execute $sql$
create or replace function public.cerca_clienti(termini text[], nel_diario boolean default true)
returns setof public.clients
language sql stable security invoker set search_path = public, extensions
as $$
  select c.*
  from public.clients c
  where not exists (
    -- ogni parola cercata deve trovarsi da qualche parte (anagrafica, note, etichette, pratiche o diario)
    select 1 from unnest(termini) as t(parola)
    where length(trim(t.parola)) > 0
      and not (
        c.search_text like '%' || lower(t.parola) || '%'
        or lower(coalesce(c.note_generali, '')) like '%' || lower(t.parola) || '%'
        or c.codice::text = trim(t.parola)
        or lower(coalesce(c.codice_esterno, '')) like '%' || lower(t.parola) || '%'
        or exists (select 1 from unnest(c.tags) e where lower(e) like '%' || lower(t.parola) || '%')
        or exists (
          select 1 from public.cases p
          where p.client_id = c.id
            and lower(coalesce(p.tipo, '') || ' ' || coalesce(p.riferimento_esterno, '') || ' ' || coalesce(p.codice_esterno, '')) like '%' || lower(t.parola) || '%'
        )
        or (nel_diario and exists (
          select 1 from public.client_notes n
          where n.client_id = c.id and lower(n.testo) like '%' || lower(t.parola) || '%'
        ))
      )
  )
$$;
    $sql$;
  end if;
end $agg19$;

revoke execute on function public.cerca_clienti(text[], boolean) from public, anon;
grant execute on function public.cerca_clienti(text[], boolean) to authenticated;

notify pgrst, 'reload schema';
