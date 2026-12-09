-- IOSTRANIERO: AGGIORNAMENTO 17 – correzione: la sede centrale può di nuovo creare nuove sedi.
-- Da eseguire DOPO l'aggiornamento 15 (e dopo il 16). Supabase -> SQL Editor -> New query -> Run. Si può rieseguire.

-- =====================================================================
-- Correzione dell'aggiornamento 15 (regole veloci).
-- L'elenco delle sedi visibili viene calcolato all'inizio di ogni operazione:
-- quando la sede centrale crea una NUOVA sede, quella sede non è ancora
-- nell'elenco e il database rifiutava di restituirla
-- («new row violates row-level security policy for table "offices"»).
-- Ora per la sede centrale vale direttamente «vede tutto» (calcolato una volta
-- per richiesta, quindi resta veloce); per le altre sedi non cambia nulla.
-- Si può rieseguire senza problemi.
-- =====================================================================

create or replace function public.riscrivi_regola_sede(e text)
returns text language plpgsql immutable as $$
begin
  if e is null then return null; end if;
  -- «x = ANY (sedi visibili)»  →  «sede centrale OR x = ANY (sedi visibili)» (solo dove non è già così)
  return regexp_replace(
    e,
    '(?<!OR )\(([a-z_]+(\.[a-z_]+)?) = ANY \(\( SELECT uffici_accessibili\(\) AS uffici_accessibili\)::uuid\[\]\)\)',
    '(( SELECT is_admin_rete() AS is_admin_rete) OR (\1 = ANY (( SELECT uffici_accessibili() AS uffici_accessibili)::uuid[])))',
    'g'
  );
end $$;

do $$
declare
  p record;
  q text;
  c text;
begin
  for p in select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' loop
    q := public.riscrivi_regola_sede(p.qual);
    c := public.riscrivi_regola_sede(p.with_check);
    if q is distinct from p.qual and c is distinct from p.with_check then
      execute format('alter policy %I on public.%I using (%s) with check (%s)', p.policyname, p.tablename, q, c);
    elsif q is distinct from p.qual then
      execute format('alter policy %I on public.%I using (%s)', p.policyname, p.tablename, q);
    elsif c is distinct from p.with_check then
      execute format('alter policy %I on public.%I with check (%s)', p.policyname, p.tablename, c);
    end if;
  end loop;
end $$;
drop function public.riscrivi_regola_sede(text);

notify pgrst, 'reload schema';
