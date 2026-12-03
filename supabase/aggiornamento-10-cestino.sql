-- IOSTRANIERO: AGGIORNAMENTO 10 – cestino dei documenti (recuperabili per 30 giorni).
-- Da eseguire DOPO aggiornamento-9. Supabase -> SQL Editor -> New query -> Run. Si può rieseguire.

-- Cestino dei documenti: un documento eliminato resta recuperabile per 30 giorni,
-- poi un'operazione notturna del server lo cancella definitivamente (file compreso).
alter table public.documents
  add column if not exists eliminato_at timestamptz,
  add column if not exists eliminato_da uuid references public.profiles(id) on delete set null;
create index if not exists documents_cestino_idx on public.documents(eliminato_at) where eliminato_at is not null;

-- I documenti nel cestino spariscono da tutte le pagine (elenco, ricerca, AI, download).
-- Nessuno può cancellare definitivamente una riga: lo fa solo il server dopo 30 giorni
-- (o l'eliminazione dell'intero cliente, riservata al titolare).
drop policy if exists documents_all on public.documents;
drop policy if exists documents_select on public.documents;
drop policy if exists documents_insert on public.documents;
drop policy if exists documents_update on public.documents;
create policy documents_select on public.documents for select to authenticated
  using (public.can_access_office(office_id) and eliminato_at is null);
create policy documents_insert on public.documents for insert to authenticated
  with check (public.can_access_office(office_id) and eliminato_at is null);
create policy documents_update on public.documents for update to authenticated
  using (public.can_access_office(office_id) and eliminato_at is null)
  with check (public.can_access_office(office_id) and eliminato_at is null);

-- I file di documenti registrati non si possono cancellare o sovrascrivere dal browser:
-- solo i caricamenti rimasti orfani (es. registrazione non riuscita).
create or replace function public.file_registrato(percorso text)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.documents where storage_path = percorso) $$;
revoke execute on function public.file_registrato(text) from public, anon;
grant execute on function public.file_registrato(text) to authenticated, service_role;

drop policy if exists documenti_update on storage.objects;
drop policy if exists documenti_delete on storage.objects;
create policy documenti_update on storage.objects for update to authenticated
  using (bucket_id = 'documenti' and public.can_access_office(((storage.foldername(name))[1])::uuid) and not public.file_registrato(name));
create policy documenti_delete on storage.objects for delete to authenticated
  using (bucket_id = 'documenti' and public.can_access_office(((storage.foldername(name))[1])::uuid) and not public.file_registrato(name));

-- Sposta nel cestino
create or replace function public.cestina_documento(documento uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  update public.documents set eliminato_at = now(), eliminato_da = auth.uid()
  where id = documento and eliminato_at is null and public.can_access_office(office_id);
  if not found then raise exception 'Documento non trovato'; end if;
  insert into public.audit_log (azione, entita, entita_id, office_id, user_id, dettagli)
  select 'cestina_documento', 'documents', d.id, d.office_id, auth.uid(), jsonb_build_object('nome', d.nome)
  from public.documents d where d.id = documento;
end $$;

-- Ripristina dal cestino
create or replace function public.ripristina_documento(documento uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  update public.documents set eliminato_at = null, eliminato_da = null
  where id = documento and eliminato_at is not null and public.can_access_office(office_id);
  if not found then raise exception 'Documento non trovato nel cestino'; end if;
  insert into public.audit_log (azione, entita, entita_id, office_id, user_id, dettagli)
  select 'ripristina_documento', 'documents', d.id, d.office_id, auth.uid(), jsonb_build_object('nome', d.nome)
  from public.documents d where d.id = documento;
end $$;

-- Contenuto del cestino (di un cliente, o di tutte le sedi visibili)
drop function if exists public.documenti_cestino(uuid);
create or replace function public.documenti_cestino(cliente uuid default null)
returns table (id uuid, nome text, client_id uuid, cliente_nome text, dimensione bigint, eliminato_at timestamptz, eliminato_da_nome text, giorni_rimasti integer)
language sql stable security definer set search_path = public
as $$
  select d.id, d.nome, d.client_id, c.cognome || ' ' || c.nome, d.dimensione, d.eliminato_at, p.nome_completo,
         greatest(0, 30 - extract(day from now() - d.eliminato_at))::int
  from public.documents d
  join public.clients c on c.id = d.client_id
  left join public.profiles p on p.id = d.eliminato_da
  where d.eliminato_at is not null
    and public.can_access_office(d.office_id)
    and (cliente is null or d.client_id = cliente)
  order by d.eliminato_at desc
  limit 500
$$;

revoke execute on function public.cestina_documento(uuid) from public, anon;
revoke execute on function public.ripristina_documento(uuid) from public, anon;
revoke execute on function public.documenti_cestino(uuid) from public, anon;
grant execute on function public.cestina_documento(uuid) to authenticated;
grant execute on function public.ripristina_documento(uuid) to authenticated;
grant execute on function public.documenti_cestino(uuid) to authenticated;

notify pgrst, 'reload schema';
