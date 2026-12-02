-- IOSTRANIERO: AGGIORNAMENTO 7 – ricerca clienti per etichetta (es. 2345ss), pratica e diario.
-- Da eseguire DOPO aggiornamento-6-backup-teamsystem.sql. Supabase -> SQL Editor -> New query -> Run, una sola volta.

-- =====================================================================
-- Ricerca clienti estesa: anagrafica, etichette (es. "2345ss"), pratiche e diario.
-- La funzione rispetta i permessi di chi la usa (security invoker + RLS).
-- =====================================================================

create index if not exists cases_ricerca_idx on public.cases
  using gin ((lower(coalesce(tipo, '') || ' ' || coalesce(riferimento_esterno, '') || ' ' || coalesce(codice_esterno, ''))) gin_trgm_ops);
create index if not exists client_notes_testo_idx on public.client_notes using gin (lower(testo) gin_trgm_ops);

create or replace function public.cerca_clienti(termini text[], nel_diario boolean default true)
returns setof public.clients
language sql stable security invoker set search_path = public, extensions
as $$
  select c.*
  from public.clients c
  where not exists (
    -- ogni parola cercata deve trovarsi da qualche parte (anagrafica, etichette, pratiche o diario)
    select 1 from unnest(termini) as t(parola)
    where length(trim(t.parola)) > 0
      and not (
        c.search_text like '%' || lower(t.parola) || '%'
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

revoke execute on function public.cerca_clienti(text[], boolean) from public, anon;
grant execute on function public.cerca_clienti(text[], boolean) to authenticated;

notify pgrst, 'reload schema';
