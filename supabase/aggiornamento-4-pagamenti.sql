-- IOSTRANIERO: AGGIORNAMENTO 4 – pagamenti e riassunto del diario.
-- Da eseguire DOPO aggiornamento-3-sicurezza.sql. Supabase -> SQL Editor -> New query -> Run, una sola volta.

-- =====================================================================
-- Pagamenti (compenso per pratica, incassi, ricevute) e riassunto del diario
-- =====================================================================

create type public.metodo_pagamento as enum ('contanti', 'pos', 'bonifico', 'assegno', 'altro');

-- Compenso concordato per la pratica
alter table public.cases add column compenso numeric(10, 2) check (compenso is null or compenso >= 0);

-- ---------------------------------------------------------------------
-- Incassi
-- ---------------------------------------------------------------------
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete restrict,
  client_id uuid not null references public.clients(id) on delete cascade,
  case_id uuid references public.cases(id) on delete set null,
  data date not null default current_date,
  importo numeric(10, 2) not null check (importo > 0),
  metodo public.metodo_pagamento not null default 'contanti',
  descrizione text,
  anno integer not null,
  numero_ricevuta integer not null,                -- progressivo per sede e anno
  incassato_da uuid references public.profiles(id) on delete set null default auth.uid(),
  annullato boolean not null default false,
  annullato_motivo text,
  annullato_da uuid references public.profiles(id) on delete set null,
  annullato_at timestamptz,
  created_at timestamptz not null default now(),
  unique (office_id, anno, numero_ricevuta)
);
create index payments_client_idx on public.payments(client_id, data desc);
create index payments_case_idx on public.payments(case_id);
create index payments_office_data_idx on public.payments(office_id, data);

-- Sede dal cliente, numero di ricevuta progressivo, pratica dello stesso cliente
create or replace function public.prepara_pagamento()
returns trigger language plpgsql as $$
declare pratica_cliente uuid;
begin
  select office_id into new.office_id from public.clients where id = new.client_id;
  if new.office_id is null then raise exception 'Cliente inesistente'; end if;
  if new.case_id is not null then
    select client_id into pratica_cliente from public.cases where id = new.case_id;
    if pratica_cliente is distinct from new.client_id then raise exception 'La pratica non appartiene al cliente'; end if;
  end if;
  new.anno := extract(year from new.data)::int;
  -- evita numeri doppi con inserimenti contemporanei (blocco per sede e anno, fino a fine transazione)
  perform pg_advisory_xact_lock(hashtext('ricevute:' || new.office_id::text || ':' || new.anno::text));
  select coalesce(max(numero_ricevuta), 0) + 1 into new.numero_ricevuta
    from public.payments where office_id = new.office_id and anno = new.anno;
  new.incassato_da := coalesce(new.incassato_da, auth.uid());
  new.annullato := false;
  return new;
end $$;
create trigger payments_prepara before insert on public.payments
  for each row execute function public.prepara_pagamento();

-- Annullamento: data e autore registrati in automatico
create or replace function public.traccia_annullamento()
returns trigger language plpgsql as $$
begin
  if new.annullato and not old.annullato then
    if coalesce(trim(new.annullato_motivo), '') = '' then raise exception 'Indica il motivo dell''annullamento'; end if;
    new.annullato_at := now();
    new.annullato_da := auth.uid();
  elsif old.annullato and not new.annullato then
    raise exception 'Un incasso annullato non può essere ripristinato: registrane uno nuovo';
  end if;
  return new;
end $$;
create trigger payments_annullamento before update on public.payments
  for each row execute function public.traccia_annullamento();

alter table public.payments enable row level security;
create policy payments_select on public.payments for select to authenticated using (public.can_access_office(office_id));
create policy payments_insert on public.payments for insert to authenticated
  with check (exists (select 1 from public.clients c where c.id = client_id and public.can_access_office(c.office_id)));
-- annullare un incasso: solo titolare o sede centrale; gli incassi non si cancellano né si modificano
create policy payments_update on public.payments for update to authenticated
  using (public.can_access_office(office_id) and public.current_ruolo() in ('admin_rete', 'titolare'))
  with check (public.can_access_office(office_id) and public.current_ruolo() in ('admin_rete', 'titolare'));
revoke update, delete on public.payments from authenticated, anon;
grant update (annullato, annullato_motivo) on public.payments to authenticated;
revoke all on public.payments from anon;

-- ---------------------------------------------------------------------
-- Riassunto del diario (generato dall'AI e salvato)
-- ---------------------------------------------------------------------
alter table public.clients
  add column ai_riassunto text,
  add column ai_riassunto_at timestamptz,
  add column ai_riassunto_note integer;   -- quante note c'erano quando è stato fatto

revoke execute on function public.prepara_pagamento() from public, anon;
revoke execute on function public.traccia_annullamento() from public, anon;
