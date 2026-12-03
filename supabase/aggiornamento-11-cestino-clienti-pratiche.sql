-- IOSTRANIERO: AGGIORNAMENTO 11 – cestino per clienti e pratiche (recuperabili per 30 giorni).
-- Da eseguire DOPO aggiornamento-10-cestino.sql. Supabase -> SQL Editor -> New query -> Run. Si può rieseguire.

-- Cestino anche per clienti e pratiche: recuperabili per 30 giorni, poi cancellati
-- definitivamente dall'operazione notturna del server (insieme a tutto ciò che contengono).
alter table public.clients
  add column if not exists eliminato_at timestamptz,
  add column if not exists eliminato_da uuid references public.profiles(id) on delete set null;
alter table public.cases
  add column if not exists eliminato_at timestamptz,
  add column if not exists eliminato_da uuid references public.profiles(id) on delete set null;
create index if not exists clients_cestino_idx on public.clients(eliminato_at) where eliminato_at is not null;
create index if not exists cases_cestino_idx on public.cases(eliminato_at) where eliminato_at is not null;

create or replace function public.cliente_nel_cestino(cliente uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.clients where id = cliente and eliminato_at is not null) $$;

create or replace function public.pratica_nel_cestino(pratica uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.cases p join public.clients c on c.id = p.client_id
    where p.id = pratica and (p.eliminato_at is not null or c.eliminato_at is not null)
  )
$$;
revoke execute on function public.cliente_nel_cestino(uuid) from public, anon;
revoke execute on function public.pratica_nel_cestino(uuid) from public, anon;
grant execute on function public.cliente_nel_cestino(uuid) to authenticated, service_role;
grant execute on function public.pratica_nel_cestino(uuid) to authenticated, service_role;

-- Politiche "restrittive": si sommano a quelle esistenti. Ciò che sta nel cestino
-- (o appartiene a un cliente nel cestino) sparisce da letture, modifiche e nuovi inserimenti.
-- I messaggi WhatsApp restano visibili: un cliente nel cestino potrebbe scrivere ancora.
drop policy if exists clients_cestino on public.clients;
create policy clients_cestino on public.clients as restrictive for all to authenticated
  using (eliminato_at is null) with check (eliminato_at is null);
drop policy if exists cases_cestino on public.cases;
create policy cases_cestino on public.cases as restrictive for all to authenticated
  using (eliminato_at is null and not public.cliente_nel_cestino(client_id))
  with check (eliminato_at is null and not public.cliente_nel_cestino(client_id));
do $$
declare t text;
begin
  foreach t in array array['client_notes', 'folders', 'documents', 'payments'] loop
    execute format('drop policy if exists %1$s_cestino on public.%1$s', t);
    execute format('create policy %1$s_cestino on public.%1$s as restrictive for all to authenticated
      using (not public.cliente_nel_cestino(client_id)) with check (not public.cliente_nel_cestino(client_id))', t);
  end loop;
  foreach t in array array['appointments', 'tasks'] loop
    execute format('drop policy if exists %1$s_cestino on public.%1$s', t);
    execute format('create policy %1$s_cestino on public.%1$s as restrictive for all to authenticated
      using (client_id is null or not public.cliente_nel_cestino(client_id))
      with check (client_id is null or not public.cliente_nel_cestino(client_id))', t);
  end loop;
end $$;
drop policy if exists case_checklist_cestino on public.case_checklist;
create policy case_checklist_cestino on public.case_checklist as restrictive for all to authenticated
  using (not public.pratica_nel_cestino(case_id)) with check (not public.pratica_nel_cestino(case_id));

-- Clienti: solo titolare e sede centrale (come prima l'eliminazione)
create or replace function public.cestina_cliente(cliente uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  if public.current_ruolo() not in ('admin_rete', 'titolare') then raise exception 'Solo il titolare può eliminare un cliente'; end if;
  update public.clients set eliminato_at = now(), eliminato_da = auth.uid()
  where id = cliente and eliminato_at is null and public.can_access_office(office_id)
  returning id, office_id, cognome || ' ' || nome as n into r;
  if r.id is null then raise exception 'Cliente non trovato'; end if;
  insert into public.audit_log (azione, entita, entita_id, office_id, user_id, dettagli)
  values ('cestina_cliente', 'clients', r.id, r.office_id, auth.uid(), jsonb_build_object('nome', r.n));
end $$;

create or replace function public.ripristina_cliente(cliente uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  if public.current_ruolo() not in ('admin_rete', 'titolare') then raise exception 'Solo il titolare può ripristinare un cliente'; end if;
  update public.clients set eliminato_at = null, eliminato_da = null
  where id = cliente and eliminato_at is not null and public.can_access_office(office_id)
  returning id, office_id, cognome || ' ' || nome as n into r;
  if r.id is null then raise exception 'Cliente non trovato nel cestino'; end if;
  insert into public.audit_log (azione, entita, entita_id, office_id, user_id, dettagli)
  values ('ripristina_cliente', 'clients', r.id, r.office_id, auth.uid(), jsonb_build_object('nome', r.n));
end $$;

-- Pratiche: chiunque lavori nella sede (come prima l'eliminazione)
create or replace function public.cestina_pratica(pratica uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  update public.cases p set eliminato_at = now(), eliminato_da = auth.uid()
  where p.id = pratica and p.eliminato_at is null and public.can_access_office(p.office_id) and not public.cliente_nel_cestino(p.client_id)
  returning p.id, p.office_id, p.tipo into r;
  if r.id is null then raise exception 'Pratica non trovata'; end if;
  insert into public.audit_log (azione, entita, entita_id, office_id, user_id, dettagli)
  values ('cestina_pratica', 'cases', r.id, r.office_id, auth.uid(), jsonb_build_object('tipo', r.tipo));
end $$;

create or replace function public.ripristina_pratica(pratica uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  update public.cases p set eliminato_at = null, eliminato_da = null
  where p.id = pratica and p.eliminato_at is not null and public.can_access_office(p.office_id) and not public.cliente_nel_cestino(p.client_id)
  returning p.id, p.office_id, p.tipo into r;
  if r.id is null then raise exception 'Pratica non trovata nel cestino (se il cliente è nel cestino, ripristina prima il cliente)'; end if;
  insert into public.audit_log (azione, entita, entita_id, office_id, user_id, dettagli)
  values ('ripristina_pratica', 'cases', r.id, r.office_id, auth.uid(), jsonb_build_object('tipo', r.tipo));
end $$;

-- Tutto il cestino visibile all'utente: clienti, pratiche e documenti
drop function if exists public.cestino_elenco();
create or replace function public.cestino_elenco()
returns table (tipo text, id uuid, descrizione text, client_id uuid, cliente_nome text, eliminato_at timestamptz, eliminato_da_nome text, giorni_rimasti integer)
language sql stable security definer set search_path = public
as $$
  select * from (
    select 'cliente'::text, c.id, coalesce(c.codice_fiscale, ''), c.id, c.cognome || ' ' || c.nome, c.eliminato_at, p.nome_completo,
           greatest(0, 30 - extract(day from now() - c.eliminato_at))::int
    from public.clients c left join public.profiles p on p.id = c.eliminato_da
    where c.eliminato_at is not null and public.can_access_office(c.office_id)
    union all
    select 'pratica', k.id, k.tipo, k.client_id, c.cognome || ' ' || c.nome, k.eliminato_at, p.nome_completo,
           greatest(0, 30 - extract(day from now() - k.eliminato_at))::int
    from public.cases k join public.clients c on c.id = k.client_id left join public.profiles p on p.id = k.eliminato_da
    where k.eliminato_at is not null and c.eliminato_at is null and public.can_access_office(k.office_id)
    union all
    select 'documento', d.id, d.nome, d.client_id, c.cognome || ' ' || c.nome, d.eliminato_at, p.nome_completo,
           greatest(0, 30 - extract(day from now() - d.eliminato_at))::int
    from public.documents d join public.clients c on c.id = d.client_id left join public.profiles p on p.id = d.eliminato_da
    where d.eliminato_at is not null and c.eliminato_at is null and public.can_access_office(d.office_id)
  ) x
  order by 6 desc
  limit 1000
$$;

revoke execute on function public.cestina_cliente(uuid) from public, anon;
revoke execute on function public.ripristina_cliente(uuid) from public, anon;
revoke execute on function public.cestina_pratica(uuid) from public, anon;
revoke execute on function public.ripristina_pratica(uuid) from public, anon;
revoke execute on function public.cestino_elenco() from public, anon;
grant execute on function public.cestina_cliente(uuid) to authenticated;
grant execute on function public.ripristina_cliente(uuid) to authenticated;
grant execute on function public.cestina_pratica(uuid) to authenticated;
grant execute on function public.ripristina_pratica(uuid) to authenticated;
grant execute on function public.cestino_elenco() to authenticated;

notify pgrst, 'reload schema';
