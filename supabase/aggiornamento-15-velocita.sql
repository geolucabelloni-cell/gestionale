-- IOSTRANIERO: AGGIORNAMENTO 15 – regole di accesso più veloci (stessa sicurezza, pagine molto più rapide).
-- Da eseguire DOPO l'aggiornamento 13 (pipeline). Supabase -> SQL Editor -> New query -> Run. Si può rieseguire.

-- =====================================================================
-- Regole di accesso più veloci (stesso significato, calcolo diverso).
--
-- Prima: per OGNI riga letta il database chiamava can_access_office(),
-- che a sua volta leggeva il profilo dell'utente, e cliente_nel_cestino().
-- Con decine di migliaia di note (dopo l'importazione da TeamSystem) una
-- dashboard o una ricerca richiedevano secondi.
--
-- Ora le informazioni sull'utente (sedi visibili, ruolo) e l'elenco dei
-- clienti/pratiche nel cestino si calcolano UNA volta per richiesta,
-- scrivendole come (SELECT funzione()): Postgres le valuta una sola volta.
-- =====================================================================

-- sedi che l'utente può vedere: tutte per la sede centrale, la propria per gli altri
create or replace function public.uffici_accessibili()
returns uuid[] language sql stable security definer set search_path = public
as $$
  select case
    when public.is_admin_rete() then coalesce((select array_agg(id) from public.offices), '{}'::uuid[])
    else coalesce((select array_agg(x.o) from (select public.current_office_id() as o) x where x.o is not null), '{}'::uuid[])
  end
$$;

-- clienti nel cestino e pratiche nel cestino (o di clienti nel cestino): pochi id, calcolati una volta
create or replace function public.id_clienti_cestino()
returns uuid[] language sql stable security definer set search_path = public
as $$ select coalesce(array_agg(id), '{}'::uuid[]) from public.clients where eliminato_at is not null $$;

create or replace function public.id_pratiche_cestino()
returns uuid[] language sql stable security definer set search_path = public
as $$
  select coalesce(array_agg(p.id), '{}'::uuid[])
  from public.cases p join public.clients c on c.id = p.client_id
  where p.eliminato_at is not null or c.eliminato_at is not null
$$;

revoke execute on function public.uffici_accessibili() from public, anon;
revoke execute on function public.id_clienti_cestino() from public, anon;
revoke execute on function public.id_pratiche_cestino() from public, anon;
grant execute on function public.uffici_accessibili() to authenticated, service_role;
grant execute on function public.id_clienti_cestino() to authenticated, service_role;
grant execute on function public.id_pratiche_cestino() to authenticated, service_role;

-- Riscrive le politiche esistenti dello schema public (si può rieseguire: le forme già riscritte non cambiano)
create or replace function public.riscrivi_regola(e text)
returns text language plpgsql immutable as $$
begin
  if e is null then return null; end if;
  e := regexp_replace(e, 'can_access_office\(([a-z_]+(\.[a-z_]+)?)\)', '(\1 = ANY ((SELECT uffici_accessibili())::uuid[]))', 'g');
  e := regexp_replace(e, 'NOT cliente_nel_cestino\(([a-z_]+)\)', '(\1 <> ALL ((SELECT id_clienti_cestino())::uuid[]))', 'g');
  e := regexp_replace(e, 'NOT pratica_nel_cestino\(([a-z_]+)\)', '(\1 <> ALL ((SELECT id_pratiche_cestino())::uuid[]))', 'g');
  e := regexp_replace(e, '(?<!SELECT )current_ruolo\(\)', '(SELECT current_ruolo())', 'g');
  e := regexp_replace(e, '(?<!SELECT )is_admin_rete\(\)', '(SELECT is_admin_rete())', 'g');
  e := regexp_replace(e, '(?<!SELECT )current_office_id\(\)', '(SELECT current_office_id())', 'g');
  e := regexp_replace(e, '(?<!SELECT )auth\.uid\(\)', '(SELECT auth.uid())', 'g');
  return e;
end $$;

do $$
declare
  p record;
  q text;
  c text;
begin
  for p in select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' loop
    q := public.riscrivi_regola(p.qual);
    c := public.riscrivi_regola(p.with_check);
    if q is distinct from p.qual and c is distinct from p.with_check then
      execute format('alter policy %I on public.%I using (%s) with check (%s)', p.policyname, p.tablename, q, c);
    elsif q is distinct from p.qual then
      execute format('alter policy %I on public.%I using (%s)', p.policyname, p.tablename, q);
    elsif c is distinct from p.with_check then
      execute format('alter policy %I on public.%I with check (%s)', p.policyname, p.tablename, c);
    end if;
  end loop;
end $$;
drop function public.riscrivi_regola(text);

-- ultime note in dashboard: lette dall'indice invece di ordinare tutte le note
create index if not exists client_notes_created_idx on public.client_notes(created_at desc);

notify pgrst, 'reload schema';
