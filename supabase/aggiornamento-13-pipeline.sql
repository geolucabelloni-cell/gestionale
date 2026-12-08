-- IOSTRANIERO: AGGIORNAMENTO 13 – pipeline dei contatti (bacheca da «nuovo contatto» a «pratica aperta»).
-- Da eseguire DOPO aggiornamento-12. Supabase -> SQL Editor -> New query -> Run. Si può rieseguire.

-- =====================================================================
-- Pipeline dei contatti: dal primo contatto alla pratica aperta.
-- Le schede si spostano da sole quando succede qualcosa nel gestionale
-- (messaggio WhatsApp da un numero nuovo, consulenza fissata/fatta, pratica aperta).
-- Ogni passaggio viene registrato: servirà per i numeri (conversione, tempi medi).
-- =====================================================================

do $$ begin
  create type public.fase_pipeline as enum ('nuovo', 'da_richiamare', 'consulenza_fissata', 'consulenza_fatta', 'pratica_aperta', 'perso');
exception when duplicate_object then null; end $$;

create table if not exists public.opportunita (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null default public.current_office_id() references public.offices(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  nominativo text,                                   -- per chi non ha ancora un'anagrafica
  telefono text,
  servizio text,                                     -- cosa chiede (es. Ricongiungimento familiare)
  canale text,                                       -- come ci ha conosciuto
  fase public.fase_pipeline not null default 'nuovo',
  fase_dal timestamptz not null default now(),       -- da quando è in questa fase
  prossimo_contatto date,                            -- quando richiamare
  assegnato_a uuid references public.profiles(id) on delete set null,
  valore numeric(10, 2) check (valore is null or valore >= 0),
  motivo_perso text,
  appointment_id uuid references public.appointments(id) on delete set null,
  case_id uuid references public.cases(id) on delete set null,
  note text,
  origine text not null default 'manuale',          -- manuale | whatsapp
  chiusa_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (client_id is not null or coalesce(trim(nominativo), '') <> '' or coalesce(telefono, '') <> '')
);
create index if not exists opportunita_office_fase_idx on public.opportunita(office_id, fase);
create index if not exists opportunita_client_idx on public.opportunita(client_id);
create index if not exists opportunita_telefono_idx on public.opportunita(office_id, telefono) where fase not in ('pratica_aperta', 'perso');

create table if not exists public.opportunita_storico (
  id bigserial primary key,
  opportunita_id uuid not null references public.opportunita(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete cascade,
  da public.fase_pipeline,
  a public.fase_pipeline not null,
  automatico boolean not null default false,
  user_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists opportunita_storico_idx on public.opportunita_storico(office_id, created_at);

-- sede allineata al cliente (stessa regola di appuntamenti e attività)
drop trigger if exists opportunita_office on public.opportunita;
create trigger opportunita_office before insert or update of client_id on public.opportunita
  for each row execute function public.allinea_office_se_cliente();

-- data della fase, chiusura, ultima modifica
create or replace function public.opportunita_tocca()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' or new.fase is distinct from old.fase then
    new.fase_dal := now();
    new.chiusa_at := case when new.fase in ('pratica_aperta', 'perso') then now() else null end;
    if new.fase <> 'perso' then new.motivo_perso := null; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists opportunita_tocca on public.opportunita;
create trigger opportunita_tocca before insert or update on public.opportunita
  for each row execute function public.opportunita_tocca();

-- registro dei passaggi di fase
create or replace function public.opportunita_registra()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.fase is distinct from old.fase then
    insert into public.opportunita_storico (opportunita_id, office_id, da, a, automatico, user_id)
    values (new.id, new.office_id, case when tg_op = 'UPDATE' then old.fase end, new.fase,
            coalesce(current_setting('iostraniero.automatico', true), '') = '1', auth.uid());
  end if;
  return null;
end $$;
drop trigger if exists opportunita_registra on public.opportunita;
create trigger opportunita_registra after insert or update on public.opportunita
  for each row execute function public.opportunita_registra();

alter table public.opportunita enable row level security;
alter table public.opportunita_storico enable row level security;
drop policy if exists opportunita_all on public.opportunita;
create policy opportunita_all on public.opportunita for all to authenticated
  using (public.can_access_office(office_id)) with check (public.can_access_office(office_id));
drop policy if exists opportunita_cestino on public.opportunita;
create policy opportunita_cestino on public.opportunita as restrictive for all to authenticated
  using (client_id is null or not public.cliente_nel_cestino(client_id))
  with check (client_id is null or not public.cliente_nel_cestino(client_id));
drop policy if exists opportunita_storico_select on public.opportunita_storico;
create policy opportunita_storico_select on public.opportunita_storico for select to authenticated
  using (public.can_access_office(office_id));
revoke all on public.opportunita, public.opportunita_storico from anon;
revoke insert, update, delete on public.opportunita_storico from authenticated;

-- ---------------------------------------------------------------------
-- Spostamenti automatici
-- ---------------------------------------------------------------------
-- 1. messaggio WhatsApp da un numero sconosciuto → nuovo contatto (se non c'è già una scheda aperta)
create or replace function public.pipeline_da_whatsapp()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.direzione = 'in' and new.client_id is null and coalesce(new.telefono, '') <> '' and not exists (
    select 1 from public.opportunita o
    where o.office_id = new.office_id and o.telefono = new.telefono and o.fase not in ('pratica_aperta', 'perso')
  ) then
    perform set_config('iostraniero.automatico', '1', true);
    insert into public.opportunita (office_id, telefono, nominativo, origine, canale, created_by)
    values (new.office_id, new.telefono, nullif(trim(new.nome_profilo), ''), 'whatsapp', 'WhatsApp', null);
    perform set_config('iostraniero.automatico', '', true);
  end if;
  return null;
end $$;
drop trigger if exists pipeline_da_whatsapp on public.whatsapp_messages;
create trigger pipeline_da_whatsapp after insert on public.whatsapp_messages
  for each row execute function public.pipeline_da_whatsapp();

-- 2. nuovo cliente (o telefono aggiunto) → collega le schede aperte con lo stesso numero
create or replace function public.pipeline_collega_cliente()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.telefono, '') <> '' then
    update public.opportunita set client_id = new.id
    where office_id = new.office_id and client_id is null and telefono = new.telefono and fase not in ('pratica_aperta', 'perso');
  end if;
  return null;
end $$;
drop trigger if exists pipeline_collega_cliente on public.clients;
create trigger pipeline_collega_cliente after insert or update of telefono on public.clients
  for each row execute function public.pipeline_collega_cliente();

-- 3. appuntamento fissato → consulenza fissata
create or replace function public.pipeline_da_appuntamento()
returns trigger language plpgsql security definer set search_path = public as $$
declare scheda uuid;
begin
  if tg_op = 'INSERT' then
    if new.codice_esterno is not null then return null; end if; -- importazione da TeamSystem
    select o.id into scheda from public.opportunita o
    where o.office_id = new.office_id and o.fase in ('nuovo', 'da_richiamare', 'consulenza_fatta')
      and ((new.client_id is not null and o.client_id = new.client_id) or (coalesce(new.telefono, '') <> '' and o.telefono = new.telefono))
    order by o.created_at desc limit 1;
    if scheda is not null then
      perform set_config('iostraniero.automatico', '1', true);
      update public.opportunita set fase = 'consulenza_fissata', appointment_id = new.id, prossimo_contatto = null where id = scheda;
      perform set_config('iostraniero.automatico', '', true);
    end if;
  elsif new.stato is distinct from old.stato then
    perform set_config('iostraniero.automatico', '1', true);
    -- 4. consulenza fatta, oppure da richiamare se non si è presentato o è stata annullata
    if new.stato = 'completato' then
      update public.opportunita set fase = 'consulenza_fatta' where appointment_id = new.id and fase = 'consulenza_fissata';
    elsif new.stato in ('non_presentato', 'annullato') then
      update public.opportunita set fase = 'da_richiamare', prossimo_contatto = current_date
      where appointment_id = new.id and fase = 'consulenza_fissata';
    end if;
    perform set_config('iostraniero.automatico', '', true);
  end if;
  return null;
end $$;
drop trigger if exists pipeline_da_appuntamento on public.appointments;
create trigger pipeline_da_appuntamento after insert or update of stato on public.appointments
  for each row execute function public.pipeline_da_appuntamento();

-- 5. pratica aperta per il cliente → la scheda si chiude come vinta
create or replace function public.pipeline_da_pratica()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.codice_esterno is not null then return null; end if; -- importazione da TeamSystem
  perform set_config('iostraniero.automatico', '1', true);
  update public.opportunita set fase = 'pratica_aperta', case_id = new.id, valore = coalesce(valore, new.compenso),
    servizio = coalesce(servizio, new.tipo)
  where id = (
    select o.id from public.opportunita o
    where o.client_id = new.client_id and o.fase not in ('pratica_aperta', 'perso')
    order by o.created_at desc limit 1
  );
  perform set_config('iostraniero.automatico', '', true);
  return null;
end $$;
drop trigger if exists pipeline_da_pratica on public.cases;
create trigger pipeline_da_pratica after insert on public.cases
  for each row execute function public.pipeline_da_pratica();

revoke execute on function public.pipeline_da_whatsapp() from public, anon;
revoke execute on function public.pipeline_collega_cliente() from public, anon;
revoke execute on function public.pipeline_da_appuntamento() from public, anon;
revoke execute on function public.pipeline_da_pratica() from public, anon;
revoke execute on function public.opportunita_registra() from public, anon;

notify pgrst, 'reload schema';
