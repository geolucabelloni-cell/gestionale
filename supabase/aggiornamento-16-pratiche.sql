-- IOSTRANIERO: AGGIORNAMENTO 16 – note, documenti e appuntamenti collegati alla pratica (scheda cliente per pratica).
-- Da eseguire DOPO l'aggiornamento 15. Supabase -> SQL Editor -> New query -> Run. Si può rieseguire.

-- =====================================================================
-- Scheda cliente organizzata per pratica: note del diario, documenti e
-- appuntamenti possono appartenere a una pratica (le attività lo potevano già).
-- Senza pratica restano «Generale» (note, agenda) e «Documenti personali».
-- =====================================================================
alter table public.client_notes add column if not exists case_id uuid references public.cases(id) on delete set null;
alter table public.documents add column if not exists case_id uuid references public.cases(id) on delete set null;
alter table public.appointments add column if not exists case_id uuid references public.cases(id) on delete set null;
create index if not exists client_notes_case_idx on public.client_notes(case_id) where case_id is not null;
create index if not exists documents_case_idx on public.documents(case_id) where case_id is not null;
create index if not exists appointments_case_idx on public.appointments(case_id) where case_id is not null;

-- la pratica deve essere dello stesso cliente
create or replace function public.controlla_pratica_cliente()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.case_id is not null and not exists (
    select 1 from public.cases where id = new.case_id and client_id is not distinct from new.client_id
  ) then
    raise exception 'La pratica non appartiene a questo cliente';
  end if;
  return new;
end $$;
revoke execute on function public.controlla_pratica_cliente() from public, anon;
do $$
declare t text;
begin
  foreach t in array array['client_notes', 'documents', 'appointments', 'tasks'] loop
    execute format('drop trigger if exists %1$s_pratica_cliente on public.%1$s', t);
    execute format('create trigger %1$s_pratica_cliente before insert or update of case_id, client_id on public.%1$s
      for each row execute function public.controlla_pratica_cliente()', t);
  end loop;
end $$;

-- i documenti si possono spostare da una pratica all'altra (o tra i documenti personali)
grant update (case_id) on public.documents to authenticated;

-- le note non si modificano (registro affidabile), ma si può correggere la pratica a cui appartengono
create or replace function public.sposta_nota_pratica(nota uuid, pratica uuid)
returns void language plpgsql security definer set search_path = public as $$
declare n record;
begin
  select id, client_id, office_id into n from public.client_notes where id = nota;
  if n.id is null or not (n.office_id = any ((select public.uffici_accessibili())::uuid[])) then
    raise exception 'Nota non trovata';
  end if;
  update public.client_notes set case_id = pratica where id = nota; -- il trigger verifica che la pratica sia del cliente
  insert into public.audit_log (azione, entita, entita_id, office_id, user_id, dettagli)
  values ('sposta_nota', 'client_notes', nota, n.office_id, auth.uid(), jsonb_build_object('pratica', pratica));
end $$;
revoke execute on function public.sposta_nota_pratica(uuid, uuid) from public, anon;
grant execute on function public.sposta_nota_pratica(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Dati già importati da TeamSystem: si ricollegano alla loro pratica
-- ---------------------------------------------------------------------
-- note scritte nelle annotazioni della pratica (codice «ts:p<pratica>-<n>»)
update public.client_notes n set case_id = c.id
from public.cases c
where n.case_id is null and n.codice_esterno like 'ts:p%'
  and c.office_id = n.office_id and c.client_id = n.client_id
  and c.codice_esterno = 'ts:' || substring(n.codice_esterno from '^ts:p(.+)-[0-9]+$');

-- appuntamenti dagli impegni della pratica (codice «ts:i<n>-<pratica>-<data>»)
update public.appointments a set case_id = c.id
from public.cases c
where a.case_id is null and a.codice_esterno like 'ts:i%'
  and c.office_id = a.office_id and c.client_id = a.client_id
  and c.codice_esterno = 'ts:' || substring(a.codice_esterno from '^ts:i[0-9]+-([^-]+)-');

-- documenti rimasti nella cartella «TeamSystem / Pratica <codice>»
update public.documents d set case_id = c.id
from public.folders f, public.cases c
where d.case_id is null and d.folder_id = f.id
  and f.nome ~ '^Pratica \S+$'
  and c.office_id = d.office_id and c.client_id = d.client_id
  and c.codice_esterno = 'ts:' || substring(f.nome from '^Pratica (\S+)$');

notify pgrst, 'reload schema';
