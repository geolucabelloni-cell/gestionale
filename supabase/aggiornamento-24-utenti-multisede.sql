-- IOSTRANIERO: AGGIORNAMENTO 24 – utenti su più sedi e clienti spostati tra sedi.
-- Da eseguire DOPO l'aggiornamento 23. Supabase -> SQL Editor -> Run. Si può rieseguire.

-- =====================================================================
-- Utenti su più sedi e clienti spostati tra sedi.
--  - profili_sedi: le sedi in cui lavora un utente (oltre alla sua sede attiva, profiles.office_id).
--    Vede i dati di tutte queste sedi; quello che crea va nella sede attiva, che cambia da sé
--    (cambia_sede_attiva) solo tra quelle assegnate.
--  - sposta_cliente_sede: un cliente con pratiche, diario, documenti, agenda, pagamenti, chat e PEC
--    passa a un'altra sede (chi lo fa deve lavorare in entrambe).
--  - i file restano dove sono: si leggono anche se registrati tra i documenti di un cliente accessibile.
-- La sede centrale continua a vedere tutto.
-- =====================================================================

create table if not exists public.profili_sedi (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (profile_id, office_id)
);
create index if not exists profili_sedi_office_idx on public.profili_sedi(office_id);
alter table public.profili_sedi enable row level security;

-- sedi in cui lavora l'utente: la sua sede attiva più quelle assegnate (con il doppio controllo superato se serve)
create or replace function public.uffici_accessibili()
returns uuid[] language sql stable security definer set search_path = public
as $$
  select case
    when public.is_admin_rete() then coalesce((select array_agg(id) from public.offices), '{}'::uuid[])
    else coalesce((
      select array_agg(distinct x.o) from (
        select public.current_office_id() as o
        union all
        select ps.office_id from public.profili_sedi ps
        where ps.profile_id = auth.uid() and public.current_office_id() is not null
      ) x where x.o is not null
    ), '{}'::uuid[])
  end
$$;

create or replace function public.can_access_office(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin_rete() or target = any(public.uffici_accessibili())
$$;

drop policy if exists profili_sedi_select on public.profili_sedi;
create policy profili_sedi_select on public.profili_sedi for select to authenticated
  using (profile_id = (select auth.uid()) or office_id = any((select public.uffici_accessibili())::uuid[]));
drop policy if exists profili_sedi_admin on public.profili_sedi;
create policy profili_sedi_admin on public.profili_sedi for all to authenticated
  using ((select public.is_admin_rete())) with check ((select public.is_admin_rete()));

-- l'utente sceglie per quale delle sue sedi sta lavorando (dove vanno clienti, pratiche e appuntamenti nuovi)
create or replace function public.cambia_sede_attiva(sede uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.current_office_id() is null and not public.is_admin_rete() then raise exception 'Non autorizzato'; end if;
  if not (public.is_admin_rete() or exists (select 1 from public.profili_sedi where profile_id = auth.uid() and office_id = sede)) then
    raise exception 'Sede non assegnata a questo utente';
  end if;
  update public.profiles set office_id = sede where id = auth.uid();
end $$;
revoke execute on function public.cambia_sede_attiva(uuid) from public, anon;
grant execute on function public.cambia_sede_attiva(uuid) to authenticated;

-- un cliente (con tutto ciò che lo riguarda) passa a un'altra sede
create or replace function public.sposta_cliente_sede(cliente uuid, sede uuid)
returns void language plpgsql security definer set search_path = public as $$
declare da uuid;
begin
  select office_id into da from public.clients where id = cliente;
  if da is null then raise exception 'Cliente inesistente'; end if;
  if not exists (select 1 from public.offices where id = sede) then raise exception 'Sede inesistente'; end if;
  if not (public.can_access_office(da) and public.can_access_office(sede)) then raise exception 'Non autorizzato: servono entrambe le sedi'; end if;
  if da = sede then return; end if;
  update public.clients set office_id = sede where id = cliente;
  update public.cases set office_id = sede where client_id = cliente;
  update public.case_checklist set office_id = sede where case_id in (select id from public.cases where client_id = cliente);
  update public.client_notes set office_id = sede where client_id = cliente;
  update public.folders set office_id = sede where client_id = cliente;
  update public.documents set office_id = sede where client_id = cliente;
  update public.appointments set office_id = sede where client_id = cliente;
  update public.tasks set office_id = sede where client_id = cliente;
  update public.payments set office_id = sede where client_id = cliente;
  update public.opportunita set office_id = sede where client_id = cliente;
  update public.pec_messaggi set office_id = sede where client_id = cliente;
  update public.pec_solleciti set office_id = sede where client_id = cliente;
  update public.whatsapp_messages set office_id = sede where client_id = cliente;
  insert into public.audit_log (azione, entita, entita_id, office_id, user_id, dettagli)
  values ('cliente_spostato_sede', 'clients', cliente, sede, auth.uid(), jsonb_build_object('da', da, 'a', sede));
end $$;
revoke execute on function public.sposta_cliente_sede(uuid, uuid) from public, anon;
grant execute on function public.sposta_cliente_sede(uuid, uuid) to authenticated, service_role;

-- file in archivio: leggibili anche se il percorso è di un'altra sede ma il documento è di un cliente accessibile
create or replace function public.file_di_documento_accessibile(percorso text)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.documents d where d.storage_path = percorso and public.can_access_office(d.office_id)) $$;
revoke execute on function public.file_di_documento_accessibile(text) from public, anon;
grant execute on function public.file_di_documento_accessibile(text) to authenticated, service_role;

drop policy if exists documenti_select on storage.objects;
create policy documenti_select on storage.objects for select to authenticated
  using (bucket_id = 'documenti' and (public.can_access_office(((storage.foldername(name))[1])::uuid) or public.file_di_documento_accessibile(name)));

-- WhatsApp: da quale canale (numero della sede) è arrivato il messaggio. Una chat trasferita a un'altra sede
-- risponde comunque dal numero a cui il cliente ha scritto.
alter table public.whatsapp_messages add column if not exists canale_office_id uuid references public.offices(id) on delete set null;

notify pgrst, 'reload schema';
