-- IOSTRANIERO: creazione completa del database.
-- Incollare TUTTO in Supabase -> SQL Editor -> New query -> Run (una sola volta, su progetto vuoto).

-- ===== supabase/migrations/20261122000000_schema_iniziale.sql =====
-- =====================================================================
-- Gestionale Studio – schema iniziale
-- Multi-sede (franchising): ogni dato appartiene a una "sede" (office).
-- La sede centrale (ruolo admin_rete) vede tutto; titolari e operatori
-- vedono solo i dati della propria sede (Row Level Security).
-- =====================================================================

create extension if not exists pg_trgm;
create extension if not exists unaccent;

-- ---------------------------------------------------------------------
-- Tipi
-- ---------------------------------------------------------------------
create type public.ruolo_utente as enum ('admin_rete', 'titolare', 'operatore');
create type public.origine_nota as enum ('manuale', 'whatsapp', 'ai', 'sistema');
create type public.direzione_msg as enum ('in', 'out');
create type public.stato_pratica as enum ('aperta', 'in_attesa_documenti', 'presentata', 'in_lavorazione', 'conclusa_positiva', 'conclusa_negativa', 'archiviata');

-- ---------------------------------------------------------------------
-- Sedi (franchisee)
-- ---------------------------------------------------------------------
create table public.offices (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  citta text,
  indirizzo text,
  telefono text,
  email text,
  -- WhatsApp Business Cloud API
  wa_phone_number_id text unique,          -- ID numero (Meta)
  wa_numero_visualizzato text,             -- es. +39 333 1234567
  -- AI
  ai_risposta_automatica boolean not null default true,
  ai_istruzioni text not null default '',  -- base di conoscenza della sede: orari, prezzi, documenti richiesti...
  attiva boolean not null default true,
  created_at timestamptz not null default now()
);

-- Segreti della sede (token WhatsApp): nessuna policy => leggibili solo dal server (service role)
create table public.office_secrets (
  office_id uuid primary key references public.offices(id) on delete cascade,
  wa_access_token text                     -- token permanente (System User); se null si usa quello globale
);

-- ---------------------------------------------------------------------
-- Profili utente (1:1 con auth.users)
-- ---------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  office_id uuid references public.offices(id) on delete set null,
  nome_completo text not null default '',
  email text,
  ruolo public.ruolo_utente not null default 'operatore',
  attivo boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Funzioni di supporto per RLS (security definer = niente ricorsione)
-- ---------------------------------------------------------------------
create or replace function public.current_office_id()
returns uuid language sql stable security definer set search_path = public as $$
  select office_id from public.profiles where id = auth.uid() and attivo
$$;

create or replace function public.current_ruolo()
returns public.ruolo_utente language sql stable security definer set search_path = public as $$
  select ruolo from public.profiles where id = auth.uid() and attivo
$$;

create or replace function public.is_admin_rete()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select ruolo = 'admin_rete' from public.profiles where id = auth.uid() and attivo), false)
$$;

create or replace function public.can_access_office(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin_rete() or target = public.current_office_id()
$$;

-- ---------------------------------------------------------------------
-- Clienti (anagrafica) – specifica per diritto dell'immigrazione
-- ---------------------------------------------------------------------
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete restrict,
  codice serial,                                   -- numero progressivo leggibile
  nome text not null,
  cognome text not null,
  sesso text check (sesso in ('M','F','X')),
  data_nascita date,
  luogo_nascita text,
  cittadinanza text,
  codice_fiscale text,
  stato_civile text,
  -- contatti
  telefono text,                                   -- formato E.164 senza + (es. 393331234567)
  whatsapp_attivo boolean not null default true,
  email text,
  indirizzo text,
  citta text,
  cap text,
  lingua_preferita text not null default 'it',     -- usata dall'AI per rispondere
  -- documenti di soggiorno
  passaporto_numero text,
  passaporto_scadenza date,
  permesso_tipo text,                              -- es. lavoro subordinato, famiglia, studio, protezione...
  permesso_numero text,
  permesso_scadenza date,
  -- altro
  note_generali text,
  consenso_privacy boolean not null default false,
  consenso_privacy_data date,
  tags text[] not null default '{}',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search_text text generated always as (
    lower(coalesce(nome,'') || ' ' || coalesce(cognome,'') || ' ' || coalesce(codice_fiscale,'') || ' ' ||
          coalesce(telefono,'') || ' ' || coalesce(email,'') || ' ' || coalesce(passaporto_numero,'') || ' ' ||
          coalesce(permesso_numero,''))
  ) stored
);
create index clients_office_idx on public.clients(office_id);
create index clients_telefono_idx on public.clients(telefono);
create index clients_permesso_scadenza_idx on public.clients(permesso_scadenza);
create index clients_search_idx on public.clients using gin (search_text gin_trgm_ops);

-- ---------------------------------------------------------------------
-- Diario cliente: una nota per ogni contatto/visita, in ordine progressivo
-- Le note NON si modificano: si aggiunge una rettifica (storico affidabile).
-- ---------------------------------------------------------------------
create table public.client_notes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete restrict,
  numero integer not null,                         -- progressivo per cliente (1, 2, 3...)
  data_visita date not null default current_date,
  testo text not null check (length(trim(testo)) > 0),
  origine public.origine_nota not null default 'manuale',
  rettifica_di uuid references public.client_notes(id) on delete set null,
  author_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (client_id, numero)
);
create index client_notes_client_idx on public.client_notes(client_id, numero desc);

create or replace function public.assegna_numero_nota()
returns trigger language plpgsql as $$
begin
  -- lock sul cliente per evitare numeri duplicati in inserimenti concorrenti
  perform 1 from public.clients where id = new.client_id for update;
  select coalesce(max(numero), 0) + 1 into new.numero from public.client_notes where client_id = new.client_id;
  select office_id into new.office_id from public.clients where id = new.client_id;
  if new.author_id is null then new.author_id := auth.uid(); end if;
  return new;
end $$;
create trigger client_notes_numero before insert on public.client_notes
  for each row execute function public.assegna_numero_nota();

-- ---------------------------------------------------------------------
-- Pratiche (permessi, ricongiungimenti, cittadinanza, ricorsi...)
-- ---------------------------------------------------------------------
create table public.cases (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete restrict,
  tipo text not null,
  stato public.stato_pratica not null default 'aperta',
  descrizione text,
  data_apertura date not null default current_date,
  prossima_scadenza date,
  riferimento_esterno text,                        -- n. pratica questura/prefettura, RG tribunale...
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index cases_client_idx on public.cases(client_id);
create index cases_scadenza_idx on public.cases(prossima_scadenza);

-- ---------------------------------------------------------------------
-- Cartelle e documenti
-- ---------------------------------------------------------------------
create table public.folders (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete restrict,
  parent_id uuid references public.folders(id) on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  created_at timestamptz not null default now()
);
create unique index folders_nome_unico on public.folders(client_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(nome));

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete restrict,
  folder_id uuid references public.folders(id) on delete set null,
  nome text not null,
  storage_path text not null unique,
  mime_type text,
  dimensione bigint,
  origine text not null default 'caricamento',    -- caricamento | whatsapp
  ai_riepilogo text,
  ai_tipo_documento text,
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index documents_folder_idx on public.documents(folder_id);
create index documents_client_idx on public.documents(client_id);

-- Allinea office_id dei figli a quello del cliente (impedisce dati "fuori sede")
create or replace function public.allinea_office_da_cliente()
returns trigger language plpgsql as $$
begin
  select office_id into new.office_id from public.clients where id = new.client_id;
  if new.office_id is null then raise exception 'Cliente inesistente'; end if;
  return new;
end $$;
create trigger cases_office before insert or update of client_id on public.cases for each row execute function public.allinea_office_da_cliente();
create trigger folders_office before insert or update of client_id on public.folders for each row execute function public.allinea_office_da_cliente();
create trigger documents_office before insert or update of client_id on public.documents for each row execute function public.allinea_office_da_cliente();

-- Una sottocartella deve appartenere allo stesso cliente della cartella madre
create or replace function public.verifica_cartella_madre()
returns trigger language plpgsql as $$
declare madre_cliente uuid;
begin
  if new.parent_id is not null then
    select client_id into madre_cliente from public.folders where id = new.parent_id;
    if madre_cliente is distinct from new.client_id then raise exception 'Cartella madre di un altro cliente'; end if;
    if new.parent_id = new.id then raise exception 'Una cartella non può contenere se stessa'; end if;
  end if;
  return new;
end $$;
create trigger folders_madre before insert or update on public.folders for each row execute function public.verifica_cartella_madre();

-- Cartelle predefinite alla creazione del cliente
create or replace function public.crea_cartelle_predefinite()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.folders (client_id, office_id, nome) values
    (new.id, new.office_id, 'Documenti di identità'),
    (new.id, new.office_id, 'Permesso di soggiorno'),
    (new.id, new.office_id, 'Lavoro e reddito'),
    (new.id, new.office_id, 'Famiglia'),
    (new.id, new.office_id, 'Pratiche e istanze'),
    (new.id, new.office_id, 'Ricevute e pagamenti'),
    (new.id, new.office_id, 'WhatsApp');
  return new;
end $$;
create trigger clients_cartelle after insert on public.clients for each row execute function public.crea_cartelle_predefinite();

-- ---------------------------------------------------------------------
-- WhatsApp
-- ---------------------------------------------------------------------
create table public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  client_id uuid references public.clients(id) on delete set null,
  wa_message_id text unique,                       -- id Meta (idempotenza webhook)
  telefono text not null,                          -- numero del cliente (E.164 senza +)
  nome_profilo text,                               -- nome profilo WhatsApp
  direzione public.direzione_msg not null,
  tipo text not null default 'text',               -- text | image | document | audio | ...
  testo text,
  document_id uuid references public.documents(id) on delete set null,
  media_path text,                                 -- file ricevuto da numero non ancora associato a un cliente
  media_mime text,
  -- AI
  ai_categoria text,
  ai_gestito boolean not null default false,       -- risposta inviata automaticamente dall'AI
  ai_bozza text,                                   -- risposta suggerita per l'operatore
  ai_motivo text,
  da_gestire boolean not null default false,       -- serve un operatore
  inviato_da uuid references public.profiles(id) on delete set null,
  stato_invio text,                                -- sent | delivered | read | failed
  created_at timestamptz not null default now()
);
create index wa_office_tel_idx on public.whatsapp_messages(office_id, telefono, created_at desc);
create index wa_client_idx on public.whatsapp_messages(client_id, created_at desc);
create index wa_da_gestire_idx on public.whatsapp_messages(office_id) where da_gestire;

-- ---------------------------------------------------------------------
-- Registro attività (GDPR / controllo)
-- ---------------------------------------------------------------------
create table public.audit_log (
  id bigserial primary key,
  office_id uuid references public.offices(id) on delete set null,
  user_id uuid references public.profiles(id) on delete set null,
  azione text not null,
  entita text,
  entita_id uuid,
  dettagli jsonb,
  created_at timestamptz not null default now()
);
create index audit_office_idx on public.audit_log(office_id, created_at desc);

-- ---------------------------------------------------------------------
-- updated_at automatico
-- ---------------------------------------------------------------------
create or replace function public.tocca_updated_at()
returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
create trigger clients_updated before update on public.clients for each row execute function public.tocca_updated_at();
create trigger cases_updated before update on public.cases for each row execute function public.tocca_updated_at();

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.offices enable row level security;
alter table public.office_secrets enable row level security;
alter table public.profiles enable row level security;
alter table public.clients enable row level security;
alter table public.client_notes enable row level security;
alter table public.cases enable row level security;
alter table public.folders enable row level security;
alter table public.documents enable row level security;
alter table public.whatsapp_messages enable row level security;
alter table public.audit_log enable row level security;

-- Sedi: tutti vedono la propria, admin rete tutte. Solo admin crea/elimina; titolare modifica la propria.
create policy offices_select on public.offices for select to authenticated using (public.can_access_office(id));
create policy offices_insert on public.offices for insert to authenticated with check (public.is_admin_rete());
create policy offices_update on public.offices for update to authenticated
  using (public.is_admin_rete() or (id = public.current_office_id() and public.current_ruolo() = 'titolare'))
  with check (public.is_admin_rete() or (id = public.current_office_id() and public.current_ruolo() = 'titolare'));
create policy offices_delete on public.offices for delete to authenticated using (public.is_admin_rete());

-- Profili: ognuno vede se stesso e i colleghi di sede; admin tutti.
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.can_access_office(office_id));
-- Le modifiche ai profili passano dal server (service role) con controlli applicativi.

-- Dati della sede: accesso pieno per chi appartiene alla sede (o admin rete)
create policy clients_all on public.clients for all to authenticated
  using (public.can_access_office(office_id)) with check (public.can_access_office(office_id));
create policy cases_all on public.cases for all to authenticated
  using (public.can_access_office(office_id)) with check (public.can_access_office(office_id));
create policy folders_all on public.folders for all to authenticated
  using (public.can_access_office(office_id)) with check (public.can_access_office(office_id));
create policy documents_all on public.documents for all to authenticated
  using (public.can_access_office(office_id)) with check (public.can_access_office(office_id));
create policy wa_select on public.whatsapp_messages for select to authenticated using (public.can_access_office(office_id));
create policy wa_update on public.whatsapp_messages for update to authenticated
  using (public.can_access_office(office_id)) with check (public.can_access_office(office_id));

-- Note: lettura e inserimento; nessuna modifica; eliminazione solo titolare/admin.
create policy notes_select on public.client_notes for select to authenticated using (public.can_access_office(office_id));
create policy notes_insert on public.client_notes for insert to authenticated
  with check (exists (select 1 from public.clients c where c.id = client_id and public.can_access_office(c.office_id)));
create policy notes_delete on public.client_notes for delete to authenticated
  using (public.can_access_office(office_id) and public.current_ruolo() in ('admin_rete','titolare'));

-- Clienti: eliminazione solo titolare/admin (sovrascrive "for all" restringendo con policy restrictive)
create policy clients_delete_ruolo on public.clients as restrictive for delete to authenticated
  using (public.current_ruolo() in ('admin_rete','titolare'));

create policy audit_select on public.audit_log for select to authenticated
  using (public.is_admin_rete() or (office_id = public.current_office_id() and public.current_ruolo() = 'titolare'));
create policy audit_insert on public.audit_log for insert to authenticated
  with check (user_id = auth.uid() and public.can_access_office(office_id));

-- ---------------------------------------------------------------------
-- Storage: bucket privato "documenti", percorso = {office_id}/{client_id}/{file}
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('documenti', 'documenti', false, 52428800)
on conflict (id) do nothing;

create policy documenti_select on storage.objects for select to authenticated
  using (bucket_id = 'documenti' and public.can_access_office(((storage.foldername(name))[1])::uuid));
create policy documenti_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'documenti' and public.can_access_office(((storage.foldername(name))[1])::uuid));
create policy documenti_update on storage.objects for update to authenticated
  using (bucket_id = 'documenti' and public.can_access_office(((storage.foldername(name))[1])::uuid));
create policy documenti_delete on storage.objects for delete to authenticated
  using (bucket_id = 'documenti' and public.can_access_office(((storage.foldername(name))[1])::uuid));

-- ---------------------------------------------------------------------
-- Viste utili
-- ---------------------------------------------------------------------
create or replace view public.scadenze_permessi with (security_invoker = true) as
  select c.id, c.office_id, c.nome, c.cognome, c.telefono, c.permesso_tipo, c.permesso_scadenza,
         (c.permesso_scadenza - current_date) as giorni_mancanti
  from public.clients c
  where c.permesso_scadenza is not null and c.permesso_scadenza <= current_date + 90;

create or replace view public.conversazioni_whatsapp with (security_invoker = true) as
  select distinct on (m.office_id, m.telefono)
         m.office_id, m.telefono,
         (select x.client_id from public.whatsapp_messages x
           where x.office_id = m.office_id and x.telefono = m.telefono and x.client_id is not null
           order by x.created_at desc limit 1) as client_id,
         (select x.nome_profilo from public.whatsapp_messages x
           where x.office_id = m.office_id and x.telefono = m.telefono and x.nome_profilo is not null
           order by x.created_at desc limit 1) as nome_profilo,
         m.testo as ultimo_testo, m.tipo as ultimo_tipo, m.direzione as ultima_direzione, m.created_at as ultimo_at,
         (select count(*) from public.whatsapp_messages x
           where x.office_id = m.office_id and x.telefono = m.telefono and x.da_gestire)::int as da_gestire
  from public.whatsapp_messages m
  order by m.office_id, m.telefono, m.created_at desc;

-- ===== supabase/migrations/20261123000000_agenda_attivita.sql =====
-- =====================================================================
-- Agenda appuntamenti e attività/scadenze (sostituiscono i fogli Excel)
-- =====================================================================

create type public.stato_appuntamento as enum ('programmato', 'confermato', 'completato', 'annullato', 'non_presentato');
create type public.stato_attivita as enum ('da_fare', 'fatto');
create type public.priorita as enum ('bassa', 'normale', 'alta');

-- ---------------------------------------------------------------------
-- Appuntamenti
-- ---------------------------------------------------------------------
create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null default public.current_office_id() references public.offices(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  nominativo text,                                   -- per chi non ha ancora un'anagrafica
  telefono text,
  operatore_id uuid references public.profiles(id) on delete set null,
  titolo text not null,
  tipo text not null default 'Consulenza',
  inizio timestamptz not null,
  fine timestamptz not null,
  luogo text not null default 'In sede',            -- In sede | Questura | Prefettura | Online | Telefono
  stato public.stato_appuntamento not null default 'programmato',
  note text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check (fine > inizio)
);
create index appointments_office_inizio_idx on public.appointments(office_id, inizio);
create index appointments_client_idx on public.appointments(client_id);

-- ---------------------------------------------------------------------
-- Attività e scadenze
-- ---------------------------------------------------------------------
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null default public.current_office_id() references public.offices(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  case_id uuid references public.cases(id) on delete set null,
  titolo text not null check (length(trim(titolo)) > 0),
  descrizione text,
  scadenza date,
  priorita public.priorita not null default 'normale',
  stato public.stato_attivita not null default 'da_fare',
  assegnato_a uuid references public.profiles(id) on delete set null,
  origine text not null default 'manuale',          -- manuale | ai | whatsapp | importazione
  completato_at timestamptz,
  completato_da uuid references public.profiles(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index tasks_office_stato_idx on public.tasks(office_id, stato, scadenza);
create index tasks_client_idx on public.tasks(client_id);
create index tasks_assegnato_idx on public.tasks(assegnato_a) where stato = 'da_fare';

-- La sede di appuntamenti e attività legati a un cliente è sempre quella del cliente
create or replace function public.allinea_office_se_cliente()
returns trigger language plpgsql as $$
begin
  if new.client_id is not null then
    select office_id into new.office_id from public.clients where id = new.client_id;
  end if;
  if new.office_id is null then raise exception 'Sede mancante'; end if;
  return new;
end $$;
create trigger appointments_office before insert or update of client_id on public.appointments
  for each row execute function public.allinea_office_se_cliente();
create trigger tasks_office before insert or update of client_id on public.tasks
  for each row execute function public.allinea_office_se_cliente();

-- Completamento attività: chi e quando
create or replace function public.traccia_completamento()
returns trigger language plpgsql as $$
begin
  if new.stato = 'fatto' and (old.stato is distinct from 'fatto') then
    new.completato_at := now();
    new.completato_da := auth.uid();
  elsif new.stato = 'da_fare' then
    new.completato_at := null;
    new.completato_da := null;
  end if;
  return new;
end $$;
create trigger tasks_completamento before update of stato on public.tasks
  for each row execute function public.traccia_completamento();

alter table public.appointments enable row level security;
alter table public.tasks enable row level security;
create policy appointments_all on public.appointments for all to authenticated
  using (public.can_access_office(office_id)) with check (public.can_access_office(office_id));
create policy tasks_all on public.tasks for all to authenticated
  using (public.can_access_office(office_id)) with check (public.can_access_office(office_id));

-- ---------------------------------------------------------------------
-- Importazione da TeamSystem: codice cliente del vecchio gestionale
-- ---------------------------------------------------------------------
alter table public.clients add column codice_esterno text;
create unique index clients_codice_esterno_idx on public.clients(office_id, codice_esterno) where codice_esterno is not null;

-- ===== supabase/migrations/20261123010000_callbell.sql =====
-- Canale WhatsApp per sede: Meta Cloud API diretta oppure Callbell
alter table public.offices
  add column wa_provider text not null default 'meta' check (wa_provider in ('meta', 'callbell')),
  add column callbell_channel_uuid text;

alter table public.office_secrets
  add column callbell_api_token text,
  add column callbell_webhook_token text;   -- segreto nell'URL del webhook per autenticare Callbell

-- ===== supabase/migrations/20261124000000_modelli_checklist.sql =====
-- =====================================================================
-- Modelli di documento (PDF) e checklist documenti per pratica
-- I modelli con office_id NULL valgono per tutta la rete (li gestisce la sede centrale);
-- quelli con office_id sono della singola sede (li gestisce il titolare).
-- =====================================================================

create or replace function public.puo_gestire_modello(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when target is null then public.is_admin_rete()
    else public.can_access_office(target) and public.current_ruolo() in ('admin_rete', 'titolare')
  end
$$;

-- ---------------------------------------------------------------------
-- Modelli di checklist per tipo di pratica
-- ---------------------------------------------------------------------
create table public.checklist_templates (
  id uuid primary key default gen_random_uuid(),
  office_id uuid references public.offices(id) on delete cascade,
  tipo_pratica text not null check (length(trim(tipo_pratica)) > 0),
  voci text[] not null default '{}',
  updated_at timestamptz not null default now(),
  unique nulls not distinct (office_id, tipo_pratica)
);

-- ---------------------------------------------------------------------
-- Checklist della singola pratica
-- ---------------------------------------------------------------------
create table public.case_checklist (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete cascade,
  voce text not null check (length(trim(voce)) > 0),
  ordine integer not null default 0,
  fatto boolean not null default false,
  document_id uuid references public.documents(id) on delete set null,
  nota text,
  fatto_at timestamptz,
  fatto_da uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index case_checklist_case_idx on public.case_checklist(case_id, ordine);

create or replace function public.allinea_office_da_pratica()
returns trigger language plpgsql as $$
begin
  select office_id into new.office_id from public.cases where id = new.case_id;
  if new.office_id is null then raise exception 'Pratica inesistente'; end if;
  if new.fatto and (tg_op = 'INSERT' or old.fatto is distinct from true) then
    new.fatto_at := now();
    new.fatto_da := auth.uid();
  elsif not new.fatto then
    new.fatto_at := null;
    new.fatto_da := null;
  end if;
  return new;
end $$;
create trigger case_checklist_office before insert or update on public.case_checklist
  for each row execute function public.allinea_office_da_pratica();

-- ---------------------------------------------------------------------
-- Modelli di documento
-- ---------------------------------------------------------------------
create table public.document_templates (
  id uuid primary key default gen_random_uuid(),
  office_id uuid references public.offices(id) on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  descrizione text,
  corpo text not null default '',
  richiede_pratica boolean not null default false,
  attivo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger document_templates_updated before update on public.document_templates
  for each row execute function public.tocca_updated_at();
create trigger checklist_templates_updated before update on public.checklist_templates
  for each row execute function public.tocca_updated_at();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.checklist_templates enable row level security;
alter table public.case_checklist enable row level security;
alter table public.document_templates enable row level security;

create policy checklist_templates_select on public.checklist_templates for select to authenticated
  using (office_id is null or public.can_access_office(office_id));
create policy checklist_templates_write on public.checklist_templates for all to authenticated
  using (public.puo_gestire_modello(office_id)) with check (public.puo_gestire_modello(office_id));

create policy document_templates_select on public.document_templates for select to authenticated
  using (office_id is null or public.can_access_office(office_id));
create policy document_templates_write on public.document_templates for all to authenticated
  using (public.puo_gestire_modello(office_id)) with check (public.puo_gestire_modello(office_id));

create policy case_checklist_all on public.case_checklist for all to authenticated
  using (public.can_access_office(office_id)) with check (public.can_access_office(office_id));

-- ---------------------------------------------------------------------
-- Checklist predefinite della rete (indicative: da verificare e adattare)
-- ---------------------------------------------------------------------
insert into public.checklist_templates (office_id, tipo_pratica, voci) values
(null, 'Rinnovo permesso di soggiorno', array[
  'Passaporto in corso di validità (copia di tutte le pagine)',
  'Permesso di soggiorno in scadenza',
  'Codice fiscale',
  '4 foto tessera',
  'Marca da bollo da 16 €',
  'Contratto di lavoro / comunicazione UNILAV',
  'Ultime 3 buste paga',
  'CU o Modello 730 dell''ultimo anno',
  'Contratto d''affitto registrato o dichiarazione di ospitalità',
  'Ricevuta del bollettino postale per il permesso elettronico']),
(null, 'Primo rilascio permesso di soggiorno', array[
  'Passaporto con visto d''ingresso',
  'Nulla osta o documento che autorizza l''ingresso',
  'Codice fiscale',
  '4 foto tessera',
  'Marca da bollo da 16 €',
  'Contratto d''affitto registrato o dichiarazione di ospitalità',
  'Ricevuta del bollettino postale per il permesso elettronico']),
(null, 'Conversione permesso', array[
  'Passaporto in corso di validità',
  'Permesso di soggiorno attuale',
  'Codice fiscale',
  'Documentazione del nuovo titolo (contratto di lavoro, iscrizione, ecc.)',
  'Redditi (CU / 730 / buste paga)',
  'Contratto d''affitto o dichiarazione di ospitalità',
  'Marca da bollo da 16 €',
  '4 foto tessera']),
(null, 'Permesso UE soggiornanti di lungo periodo', array[
  'Passaporto in corso di validità',
  'Permesso di soggiorno in corso di validità',
  'Codice fiscale',
  'CU o Modello 730 dell''ultimo anno',
  'Ultime buste paga e contratto di lavoro',
  'Certificato di idoneità alloggiativa (se si includono familiari)',
  'Certificato di conoscenza della lingua italiana (A2) o esito del test',
  'Certificato di residenza / stato di famiglia',
  'Marca da bollo da 16 €',
  '4 foto tessera']),
(null, 'Ricongiungimento familiare', array[
  'Passaporto e permesso di soggiorno del richiedente',
  'Contratto di lavoro e ultime buste paga',
  'CU o Modello 730 (reddito minimo richiesto)',
  'Contratto d''affitto o di proprietà registrato',
  'Certificato di idoneità alloggiativa',
  'Assenso del proprietario (se l''alloggio non è intestato al richiedente)',
  'Passaporto del familiare da ricongiungere',
  'Certificati di stato civile / nascita tradotti e legalizzati',
  'Marca da bollo da 16 €']),
(null, 'Coesione familiare', array[
  'Passaporto del familiare',
  'Permesso di soggiorno del familiare già residente',
  'Certificati di stato civile / nascita tradotti e legalizzati',
  'Redditi del familiare residente (CU / 730 / buste paga)',
  'Contratto d''affitto e idoneità alloggiativa',
  'Marca da bollo da 16 €',
  '4 foto tessera']),
(null, 'Cittadinanza per residenza', array[
  'Passaporto in corso di validità',
  'Permesso di soggiorno',
  'Estratto dell''atto di nascita tradotto e legalizzato',
  'Certificato penale del Paese d''origine tradotto e legalizzato',
  'Certificazione di lingua italiana livello B1',
  'Redditi degli ultimi 3 anni (CU / 730)',
  'Ricevuta del contributo di 250 €',
  'Marca da bollo da 16 €',
  'SPID del cliente per la domanda online']),
(null, 'Cittadinanza per matrimonio', array[
  'Passaporto in corso di validità',
  'Permesso di soggiorno',
  'Estratto dell''atto di nascita tradotto e legalizzato',
  'Certificato penale del Paese d''origine tradotto e legalizzato',
  'Estratto dell''atto di matrimonio',
  'Certificazione di lingua italiana livello B1',
  'Ricevuta del contributo di 250 €',
  'Marca da bollo da 16 €',
  'SPID del cliente per la domanda online']),
(null, 'Decreto flussi / Nulla osta lavoro', array[
  'Copia del passaporto del lavoratore',
  'Documento d''identità e codice fiscale del datore di lavoro',
  'Visura camerale / documentazione dell''azienda',
  'Redditi del datore di lavoro',
  'Proposta di contratto di soggiorno',
  'Indicazione della sistemazione alloggiativa',
  'Marca da bollo da 16 €']),
(null, 'Protezione internazionale', array[
  'Documento d''identità o di viaggio (se disponibile)',
  'Memoria personale / racconto della storia',
  'Documentazione a sostegno della domanda',
  'Eventuali certificazioni mediche',
  'Dichiarazione di ospitalità / indirizzo']),
(null, 'Ricorso / Contenzioso', array[
  'Provvedimento impugnato con data di notifica',
  'Documento d''identità del cliente',
  'Procura alle liti firmata',
  'Documentazione a sostegno del ricorso',
  'Autocertificazione dei redditi (per il gratuito patrocinio)']),
(null, 'Carta di soggiorno familiare UE', array[
  'Passaporto del familiare',
  'Documento del cittadino UE / italiano',
  'Certificato di matrimonio o di parentela',
  'Attestazione di iscrizione anagrafica del cittadino UE',
  'Marca da bollo da 16 €',
  '4 foto tessera']),
(null, 'Test di lingua italiana', array[
  'Permesso di soggiorno',
  'Passaporto',
  'Marca da bollo da 16 €']);

-- ---------------------------------------------------------------------
-- Modelli di documento predefiniti della rete (testi da far verificare al legale)
-- ---------------------------------------------------------------------
insert into public.document_templates (office_id, nome, descrizione, richiede_pratica, corpo) values
(null, 'Conferimento di incarico', 'Mandato professionale del cliente allo studio', true,
'# CONFERIMENTO DI INCARICO PROFESSIONALE

Il/La sottoscritto/a **{{nome_completo}}**, {{nato_a}} a {{luogo_nascita}} il {{data_nascita}}, cittadinanza {{cittadinanza}}, codice fiscale {{codice_fiscale}}, residente in {{indirizzo_completo}}, telefono {{telefono}},

## CONFERISCE INCARICO

a {{sede_nome}}, con sede in {{sede_indirizzo}}, di assisterlo/a nella seguente pratica:

**{{pratica_tipo}}** {{pratica_riferimento}}

L''incarico comprende la consulenza, la raccolta e la verifica della documentazione, la compilazione e l''invio delle istanze e i contatti con gli uffici competenti relativi alla pratica indicata.

Il/La cliente si impegna a fornire documenti e informazioni veritieri e completi e a comunicare tempestivamente ogni variazione. Il compenso e le modalità di pagamento sono concordati separatamente.

Il/La cliente dichiara di aver ricevuto l''informativa sul trattamento dei dati personali.

{{luogo_data}}

Firma del cliente
{{firma}}

Per lo studio
{{firma}}'),

(null, 'Delega', 'Delega allo studio per presentare o ritirare documenti', false,
'# DELEGA

Il/La sottoscritto/a **{{nome_completo}}**, {{nato_a}} a {{luogo_nascita}} il {{data_nascita}}, cittadinanza {{cittadinanza}}, codice fiscale {{codice_fiscale}}, titolare di passaporto n. {{passaporto_numero}},

## DELEGA

{{sede_nome}}, nella persona di {{operatore}} o di altro incaricato dello studio, a presentare, integrare e ritirare in suo nome documenti e istanze presso gli uffici competenti (Questura, Prefettura, Poste Italiane, Comune e altri enti) relativi a:

{{pratica_tipo}} {{pratica_riferimento}}

Si allega copia del documento d''identità del delegante.

{{luogo_data}}

Firma del delegante
{{firma}}'),

(null, 'Informativa privacy e consenso', 'Informativa sul trattamento dei dati (art. 13 GDPR) con consenso', false,
'# INFORMATIVA SUL TRATTAMENTO DEI DATI PERSONALI
## (art. 13 Regolamento UE 2016/679 – GDPR)

Gentile **{{nome_completo}}**,

{{sede_nome}}, con sede in {{sede_indirizzo}} ({{sede_email}}), in qualità di titolare del trattamento, la informa che i suoi dati personali, compresi quelli relativi al titolo di soggiorno e ai familiari, saranno trattati per:

- svolgere l''incarico affidato e le pratiche amministrative o legali richieste;
- adempiere agli obblighi di legge, contabili e fiscali;
- comunicare con lei, anche tramite telefono, email e WhatsApp.

I dati sono conservati in archivi elettronici protetti, su server situati nell''Unione Europea, per il tempo necessario allo svolgimento dell''incarico e agli obblighi di legge. Potranno essere comunicati agli uffici pubblici competenti e ai fornitori di servizi strettamente necessari (hosting, messaggistica), nominati responsabili del trattamento.

Lei ha diritto di accedere ai suoi dati, chiederne la rettifica o la cancellazione, limitarne il trattamento, opporsi e proporre reclamo al Garante per la protezione dei dati personali.

## CONSENSO

Il/La sottoscritto/a {{nome_completo}}, codice fiscale {{codice_fiscale}}, dichiara di aver letto l''informativa e acconsente al trattamento dei propri dati personali per le finalità indicate.

{{luogo_data}}

Firma
{{firma}}'),

(null, 'Ricevuta consegna documenti', 'Elenco dei documenti consegnati dal cliente per la pratica', true,
'# RICEVUTA DI CONSEGNA DOCUMENTI

{{sede_nome}} dichiara di aver ricevuto da **{{nome_completo}}** (codice fiscale {{codice_fiscale}}), per la pratica **{{pratica_tipo}}** {{pratica_riferimento}}, i seguenti documenti:

{{documenti_consegnati}}

Documenti ancora da consegnare:

{{documenti_mancanti}}

{{luogo_data}}

Per lo studio ({{operatore}})
{{firma}}

Firma del cliente
{{firma}}'),

(null, 'Promemoria documenti da portare', 'Elenco per il cliente dei documenti ancora mancanti', true,
'# DOCUMENTI DA PORTARE

Gentile **{{nome_completo}}**,

per proseguire con la pratica **{{pratica_tipo}}** abbiamo ancora bisogno dei seguenti documenti:

{{documenti_mancanti}}

Può portarli in sede ({{sede_indirizzo}}) oppure inviarne una foto leggibile su WhatsApp al numero dello studio.

Per informazioni: {{sede_telefono}} – {{sede_email}}

{{luogo_data}}

{{sede_nome}}');

-- ===== supabase/migrations/20261125000000_rinforzo_sicurezza.sql =====
-- =====================================================================
-- Rinforzo sicurezza
-- =====================================================================

-- 1. Le funzioni interne non sono richiamabili da chi non ha fatto login
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as firma
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
  loop
    execute format('revoke execute on function %s from public, anon', f.firma);
    execute format('grant execute on function %s to authenticated, service_role', f.firma);
  end loop;
end $$;
alter default privileges in schema public revoke execute on functions from public, anon;

-- 2. Storico WhatsApp non modificabile dagli utenti: possono solo segnare una chat come gestita
revoke update on public.whatsapp_messages from authenticated, anon;
grant update (da_gestire) on public.whatsapp_messages to authenticated;

-- 3. Documenti: non si può cambiare il file a cui punta un documento, né spostarlo su un altro cliente
revoke update on public.documents from authenticated, anon;
grant update (nome, folder_id, ai_riepilogo, ai_tipo_documento) on public.documents to authenticated;

-- 4. Registro attività: solo inserimento, mai modifiche o cancellazioni
revoke update, delete, truncate on public.audit_log from authenticated, anon;

-- 5. Nessun accesso alle tabelle per chi non ha fatto login (oltre alla RLS)
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;

-- 6. Impostazioni sensibili della sede modificabili solo dalla sede centrale:
--    numero WhatsApp Meta (instrada i messaggi in arrivo) e stato attivo/disattivo
create or replace function public.proteggi_campi_sede()
returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and not public.is_admin_rete() then
    if new.wa_phone_number_id is distinct from old.wa_phone_number_id then
      raise exception 'Solo la sede centrale può modificare il numero WhatsApp collegato alla sede';
    end if;
    if new.attiva is distinct from old.attiva then
      raise exception 'Solo la sede centrale può attivare o disattivare una sede';
    end if;
  end if;
  return new;
end $$;
create trigger offices_campi_protetti before update on public.offices
  for each row execute function public.proteggi_campi_sede();
revoke execute on function public.proteggi_campi_sede() from public, anon;

-- 7. Archivio documenti: dimensione massima 25 MB per file
update storage.buckets set file_size_limit = 26214400 where id = 'documenti';

-- ===== supabase/migrations/20261201000000_pagamenti_riassunto.sql =====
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

-- ===== supabase/migrations/20261202000000_impostazioni_rete.sql =====
-- Impostazioni generali della rete (es. strumenti usati una sola volta, come l'importazione da TeamSystem)
create table public.impostazioni_rete (
  chiave text primary key,
  valore jsonb not null,
  aggiornato_da uuid references public.profiles(id) on delete set null default auth.uid(),
  aggiornato_at timestamptz not null default now()
);
alter table public.impostazioni_rete enable row level security;
create policy impostazioni_rete_select on public.impostazioni_rete for select to authenticated using (true);
create policy impostazioni_rete_write on public.impostazioni_rete for all to authenticated
  using (public.is_admin_rete()) with check (public.is_admin_rete());
revoke all on public.impostazioni_rete from anon;

insert into public.impostazioni_rete (chiave, valore) values ('importazione_attiva', 'false');

-- ===== supabase/migrations/20261203000000_importazione_teamsystem.sql =====
-- =====================================================================
-- Importazione dal backup TeamSystem: codici esterni per evitare doppioni
-- quando l'importazione viene ripresa o ripetuta.
-- =====================================================================

-- clienti: vincolo pieno (serve a "inserisci se non esiste")
drop index if exists public.clients_codice_esterno_idx;
alter table public.clients add constraint clients_codice_esterno_unico unique (office_id, codice_esterno);

alter table public.cases add column codice_esterno text;
alter table public.cases add constraint cases_codice_esterno_unico unique (office_id, codice_esterno);

alter table public.client_notes add column codice_esterno text;
alter table public.client_notes add constraint client_notes_codice_esterno_unico unique (office_id, codice_esterno);

alter table public.documents add column codice_esterno text;
alter table public.documents add constraint documents_codice_esterno_unico unique (office_id, codice_esterno);

alter table public.tasks add column codice_esterno text;
alter table public.tasks add constraint tasks_codice_esterno_unico unique (office_id, codice_esterno);

alter table public.appointments add column codice_esterno text;
alter table public.appointments add constraint appointments_codice_esterno_unico unique (office_id, codice_esterno);

alter table public.payments add column codice_esterno text;
alter table public.payments add constraint payments_codice_esterno_unico unique (office_id, codice_esterno);

-- scansioni grandi del vecchio archivio: fino a 50 MB per file
update storage.buckets set file_size_limit = 52428800 where id = 'documenti';

-- ===== supabase/migrations/20261204000000_ricerca_estesa.sql =====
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

-- ===== supabase/migrations/20261205000000_aggiungi_etichette.sql =====
-- Aggiunge etichette ai clienti senza duplicarle e senza toccare quelle già presenti.
-- dati: [{"id": "<uuid cliente>", "tags": ["1922SS", "2051SS"]}, ...]
create or replace function public.aggiungi_etichette(dati jsonb)
returns integer
language sql volatile security invoker set search_path = public
as $$
  with nuove as (
    select x.id, x.tags from jsonb_to_recordset(dati) as x(id uuid, tags text[])
  ), aggiornati as (
    update public.clients c
    set tags = (select array_agg(distinct t order by t) from unnest(c.tags || n.tags) as t where trim(t) <> '')
    from nuove n
    where c.id = n.id and not (n.tags <@ c.tags)
    returning c.id
  )
  select count(*)::int from aggiornati
$$;
revoke execute on function public.aggiungi_etichette(jsonb) from public, anon;
grant execute on function public.aggiungi_etichette(jsonb) to authenticated;


-- ===== supabase/migrations/20261206000000_versione_appuntamenti.sql =====
-- Data di ultima modifica sugli appuntamenti: serve a riconoscere quando due persone
-- modificano lo stesso appuntamento nello stesso momento (come già per clienti e pratiche).
alter table public.appointments add column if not exists updated_at timestamptz not null default now();
drop trigger if exists appointments_updated on public.appointments;
create trigger appointments_updated before update on public.appointments
  for each row execute function public.tocca_updated_at();

notify pgrst, 'reload schema';

-- ===== supabase/migrations/20261207000000_cestino_documenti.sql =====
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

-- ===== supabase/migrations/20261208000000_cestino_clienti_pratiche.sql =====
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

-- ===== supabase/migrations/20261209000000_backup_notturno.sql =====
-- Backup notturno dentro Supabase: ogni notte il server copia i documenti nuovi
-- nello spazio privato "backup" e salva una copia di tutti i dati (tenuta 90 giorni).
-- Nessun utente può leggere o modificare lo spazio "backup": non ha politiche di accesso,
-- quindi ci arriva solo il server (chiave di servizio) e chi entra nel pannello di Supabase.
insert into storage.buckets (id, name, public)
values ('backup', 'backup', false)
on conflict (id) do update set public = false;

alter table public.documents add column if not exists backup_at timestamptz;
create index if not exists documents_da_copiare_idx on public.documents(created_at) where backup_at is null;

notify pgrst, 'reload schema';

-- ===== supabase/migrations/20261210000000_pipeline.sql =====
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

-- ===== supabase/migrations/20261211000000_rls_veloce.sql =====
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

-- ===== supabase/migrations/20261212000000_note_documenti_per_pratica.sql =====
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

-- ===== supabase/migrations/20261213000000_rls_sede_centrale.sql =====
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

-- ===== supabase/migrations/20261214000000_pec.sql =====
-- =====================================================================
-- PEC: lettura della casella (in arrivo e inviate), smistamento nelle pratiche,
-- ricevute di accettazione/consegna collegate all'invio, solleciti periodici.
-- La password della casella sta in office_secrets, CIFRATA, letta solo dal server.
-- =====================================================================

-- casella della sede (dati non segreti: visibili nelle impostazioni)
alter table public.offices
  add column if not exists pec_indirizzo text,
  add column if not exists pec_imap_host text,
  add column if not exists pec_smtp_host text,
  add column if not exists pec_ultimo_controllo timestamptz,
  add column if not exists pec_errore text,
  add column if not exists pec_leggi_dal date;           -- la prima lettura parte da questa data (non anni di posta)

-- dati segreti e di avanzamento della lettura (solo server)
alter table public.office_secrets
  add column if not exists pec_password_cifrata text,
  add column if not exists pec_uid_arrivo bigint not null default 0,
  add column if not exists pec_uid_inviate bigint not null default 0,
  add column if not exists pec_uidvalidity text;

-- spazio privato per i messaggi originali (.eml): nessuna politica, solo il server
insert into storage.buckets (id, name, public) values ('pec', 'pec', false)
on conflict (id) do update set public = false;

create table if not exists public.pec_messaggi (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  direzione text not null check (direzione in ('in', 'out')),
  -- posta-certificata | inviata | accettazione | avvenuta-consegna | non-accettazione | errore-consegna | preavviso-errore-consegna | presa-in-carico | altro
  tipo text not null,
  message_id text not null,                       -- Message-ID del messaggio (busta)
  riferimento text,                               -- ricevute: Message-ID del messaggio inviato a cui si riferiscono
  mittente text,
  destinatari text[] not null default '{}',
  oggetto text,
  testo text,
  data timestamptz not null default now(),
  allegati jsonb not null default '[]',           -- [{nome, mime, dimensione}]
  storage_path text,                              -- .eml originale nello spazio "pec"
  client_id uuid references public.clients(id) on delete set null,
  case_id uuid references public.cases(id) on delete set null,
  smistamento text not null default 'da_smistare' check (smistamento in ('da_smistare', 'smistata', 'ignorata', 'automatica')),
  ai_riassunto text,
  ai_motivo text,
  sollecito_id uuid,
  created_at timestamptz not null default now(),
  unique (office_id, message_id, tipo)
);
create index if not exists pec_messaggi_office_idx on public.pec_messaggi(office_id, data desc);
create index if not exists pec_messaggi_case_idx on public.pec_messaggi(case_id) where case_id is not null;
create index if not exists pec_messaggi_rif_idx on public.pec_messaggi(office_id, riferimento) where riferimento is not null;
create index if not exists pec_messaggi_smistare_idx on public.pec_messaggi(office_id) where smistamento = 'da_smistare';

create table if not exists public.pec_solleciti (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  case_id uuid references public.cases(id) on delete set null,
  destinatario text not null check (destinatario ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  oggetto text not null check (length(trim(oggetto)) > 0),
  testo text not null check (length(trim(testo)) > 0),
  allegati uuid[] not null default '{}',          -- id dei documenti da allegare
  intervallo_giorni integer not null default 21 check (intervallo_giorni between 1 and 365),
  prossimo_invio date not null,
  modalita text not null default 'conferma' check (modalita in ('conferma', 'automatico')),
  attivo boolean not null default true,
  motivo_stop text,
  invii integer not null default 0,
  ultimo_invio timestamptz,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pec_solleciti_scadenza_idx on public.pec_solleciti(office_id, prossimo_invio) where attivo;
drop trigger if exists pec_solleciti_updated on public.pec_solleciti;
create trigger pec_solleciti_updated before update on public.pec_solleciti for each row execute function public.tocca_updated_at();
drop trigger if exists pec_solleciti_pratica_cliente on public.pec_solleciti;
create trigger pec_solleciti_pratica_cliente before insert or update of case_id, client_id on public.pec_solleciti
  for each row execute function public.controlla_pratica_cliente();
drop trigger if exists pec_solleciti_office on public.pec_solleciti;
create trigger pec_solleciti_office before insert or update of client_id on public.pec_solleciti
  for each row execute function public.allinea_office_se_cliente();

-- accesso: la propria sede (sede centrale tutto), stessa forma veloce delle altre regole
alter table public.pec_messaggi enable row level security;
alter table public.pec_solleciti enable row level security;
drop policy if exists pec_messaggi_select on public.pec_messaggi;
create policy pec_messaggi_select on public.pec_messaggi for select to authenticated
  using ((select public.is_admin_rete()) or office_id = any ((select public.uffici_accessibili())::uuid[]));
drop policy if exists pec_messaggi_update on public.pec_messaggi;
create policy pec_messaggi_update on public.pec_messaggi for update to authenticated
  using ((select public.is_admin_rete()) or office_id = any ((select public.uffici_accessibili())::uuid[]))
  with check ((select public.is_admin_rete()) or office_id = any ((select public.uffici_accessibili())::uuid[]));
drop policy if exists pec_solleciti_all on public.pec_solleciti;
create policy pec_solleciti_all on public.pec_solleciti for all to authenticated
  using ((select public.is_admin_rete()) or office_id = any ((select public.uffici_accessibili())::uuid[]))
  with check ((select public.is_admin_rete()) or office_id = any ((select public.uffici_accessibili())::uuid[]));
drop policy if exists pec_solleciti_cestino on public.pec_solleciti;
create policy pec_solleciti_cestino on public.pec_solleciti as restrictive for all to authenticated
  using (client_id <> all ((select public.id_clienti_cestino())::uuid[]))
  with check (client_id <> all ((select public.id_clienti_cestino())::uuid[]));

-- i messaggi li scrive solo il server; dal gestionale si cambia solo lo stato di smistamento (es. «ignorata»)
revoke all on public.pec_messaggi, public.pec_solleciti from anon;
revoke insert, update, delete on public.pec_messaggi from authenticated;
grant update (smistamento) on public.pec_messaggi to authenticated; -- l'assegnazione a cliente/pratica la fa il server dopo i controlli
-- i solleciti: modificabili, ma l'avanzamento degli invii lo scrive solo il server
revoke update on public.pec_solleciti from authenticated;
grant update (destinatario, oggetto, testo, allegati, intervallo_giorni, prossimo_invio, modalita, attivo, motivo_stop, case_id) on public.pec_solleciti to authenticated;

notify pgrst, 'reload schema';

-- ===== supabase/migrations/20261215000000_ricerca_note_generali.sql =====
-- =====================================================================
-- Ricerca clienti anche nelle note generali dell'anagrafica (altri telefoni e
-- codice anagrafica di TeamSystem arrivano lì) e per numero cliente del gestionale.
-- Per il resto identica a prima: anagrafica, etichette, pratiche e (facoltativo) diario.
-- =====================================================================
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

revoke execute on function public.cerca_clienti(text[], boolean) from public, anon;
grant execute on function public.cerca_clienti(text[], boolean) to authenticated;

notify pgrst, 'reload schema';

-- ===== supabase/migrations/20261216000000_doppio_controllo.sql =====
-- =====================================================================
-- Doppio controllo all'accesso (MFA con app sul telefono, codice a 6 cifre).
-- Tutti i permessi passano da tre funzioni (sede, ruolo, sede centrale): ora
-- restituiscono «nessun permesso» se la sessione non ha superato il doppio
-- controllo quando serve. Così chi conosce solo la password non vede alcun dato,
-- neanche interrogando il database direttamente.
-- Serve il doppio controllo:
--   - a chi l'ha attivato (ha un'app collegata), sempre;
--   - a tutti, quando la sede centrale lo rende obbligatorio (Impostazioni → Avanzate).
-- Le funzioni del server (webhook, notte) usano la chiave di servizio e non sono toccate.
-- =====================================================================
insert into public.impostazioni_rete (chiave, valore) values ('mfa_obbligatoria', 'false') on conflict (chiave) do nothing;

create or replace function public.mfa_ok()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or (
        not coalesce((select valore = 'true'::jsonb from public.impostazioni_rete where chiave = 'mfa_obbligatoria'), false)
        and not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
      )
$$;
revoke execute on function public.mfa_ok() from public, anon;
grant execute on function public.mfa_ok() to authenticated;

create or replace function public.current_office_id()
returns uuid language sql stable security definer set search_path = public as $$
  select office_id from public.profiles where id = auth.uid() and attivo and public.mfa_ok()
$$;

create or replace function public.current_ruolo()
returns public.ruolo_utente language sql stable security definer set search_path = public as $$
  select ruolo from public.profiles where id = auth.uid() and attivo and public.mfa_ok()
$$;

create or replace function public.is_admin_rete()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select ruolo = 'admin_rete' from public.profiles where id = auth.uid() and attivo and public.mfa_ok()), false)
$$;

notify pgrst, 'reload schema';

-- ===== supabase/migrations/20261217000000_tentativi_accesso.sql =====
-- =====================================================================
-- Registro dei tentativi di accesso (riusciti e falliti): serve per bloccare
-- per 15 minuti un utente dopo 5 password sbagliate e, per la sede centrale,
-- per vedere chi è entrato e quando. Scritto e letto solo dal server.
-- =====================================================================
create table if not exists public.tentativi_accesso (
  id bigint generated always as identity primary key,
  email text not null,
  user_id uuid references auth.users(id) on delete set null,
  riuscito boolean not null,
  ip text,
  dispositivo text,
  creato_at timestamptz not null default now()
);
create index if not exists tentativi_accesso_email_idx on public.tentativi_accesso (lower(email), creato_at desc);
create index if not exists tentativi_accesso_ip_idx on public.tentativi_accesso (ip, creato_at desc);
alter table public.tentativi_accesso enable row level security;
revoke all on public.tentativi_accesso from anon, authenticated;

notify pgrst, 'reload schema';

-- ===== supabase/migrations/20261218000000_conversazioni_veloci.sql =====
-- =====================================================================
-- WhatsApp più veloce con tanti messaggi.
-- L'elenco delle conversazioni (e il numero rosso nel menu, calcolato a ogni pagina)
-- ripassava ogni volta TUTTI i messaggi: con 60.000 messaggi ~0,1 s per pagina e per
-- utente, e cresceva con il tempo. Ora c'è una riga per conversazione, aggiornata da
-- sola a ogni messaggio (nuovo, modificato o cancellato): il conteggio è istantaneo.
-- La vista conversazioni_whatsapp resta con lo stesso nome e le stesse colonne.
-- =====================================================================
create table if not exists public.conversazioni_wa (
  office_id uuid not null references public.offices(id) on delete cascade,
  telefono text not null,
  client_id uuid references public.clients(id) on delete set null,
  nome_profilo text,
  ultimo_testo text,
  ultimo_tipo text,
  ultima_direzione public.direzione_msg,
  ultimo_at timestamptz,
  da_gestire integer not null default 0,
  primary key (office_id, telefono)
);
create index if not exists conversazioni_wa_ultimo_idx on public.conversazioni_wa (office_id, ultimo_at desc);
create index if not exists conversazioni_wa_da_gestire_idx on public.conversazioni_wa (office_id) where da_gestire > 0;
create index if not exists wa_da_gestire_tel_idx on public.whatsapp_messages (office_id, telefono) where da_gestire;

alter table public.conversazioni_wa enable row level security;
drop policy if exists conversazioni_wa_select on public.conversazioni_wa;
create policy conversazioni_wa_select on public.conversazioni_wa for select to authenticated
  using ((select public.is_admin_rete()) or office_id = any ((select public.uffici_accessibili())::uuid[]));
revoke all on public.conversazioni_wa from anon, authenticated;
grant select on public.conversazioni_wa to authenticated;

-- ricalcolo di UNA conversazione (pochi messaggi, con gli indici)
create or replace function public.aggiorna_conversazione_wa(o uuid, t text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.conversazioni_wa as c (office_id, telefono, client_id, nome_profilo, ultimo_testo, ultimo_tipo, ultima_direzione, ultimo_at, da_gestire)
  select o, t,
    (select x.client_id from public.whatsapp_messages x where x.office_id = o and x.telefono = t and x.client_id is not null order by x.created_at desc limit 1),
    (select x.nome_profilo from public.whatsapp_messages x where x.office_id = o and x.telefono = t and x.nome_profilo is not null order by x.created_at desc limit 1),
    u.testo, u.tipo, u.direzione, u.created_at,
    (select count(*) from public.whatsapp_messages x where x.office_id = o and x.telefono = t and x.da_gestire)::int
  from (select * from public.whatsapp_messages m where m.office_id = o and m.telefono = t order by m.created_at desc limit 1) u
  on conflict (office_id, telefono) do update set
    client_id = excluded.client_id, nome_profilo = excluded.nome_profilo, ultimo_testo = excluded.ultimo_testo,
    ultimo_tipo = excluded.ultimo_tipo, ultima_direzione = excluded.ultima_direzione, ultimo_at = excluded.ultimo_at,
    da_gestire = excluded.da_gestire;
  if not found then
    delete from public.conversazioni_wa where office_id = o and telefono = t;
  end if;
end $$;
revoke execute on function public.aggiorna_conversazione_wa(uuid, text) from public, anon, authenticated;

create or replace function public.trg_conversazione_wa()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform public.aggiorna_conversazione_wa(old.office_id, old.telefono); end if;
  if tg_op in ('INSERT', 'UPDATE') and (tg_op = 'INSERT' or new.office_id <> old.office_id or new.telefono <> old.telefono) then
    perform public.aggiorna_conversazione_wa(new.office_id, new.telefono);
  end if;
  return null;
end $$;
drop trigger if exists conversazione_wa on public.whatsapp_messages;
create trigger conversazione_wa after insert or delete or update of office_id, telefono, client_id, nome_profilo, testo, tipo, direzione, da_gestire, created_at
  on public.whatsapp_messages for each row execute function public.trg_conversazione_wa();

-- riempimento iniziale dalle conversazioni esistenti
insert into public.conversazioni_wa (office_id, telefono, client_id, nome_profilo, ultimo_testo, ultimo_tipo, ultima_direzione, ultimo_at, da_gestire)
select office_id, telefono, client_id, nome_profilo, ultimo_testo, ultimo_tipo, ultima_direzione, ultimo_at, da_gestire
from public.conversazioni_whatsapp
on conflict (office_id, telefono) do nothing;

create or replace view public.conversazioni_whatsapp with (security_invoker = true) as
  select office_id, telefono, client_id, nome_profilo, ultimo_testo, ultimo_tipo, ultima_direzione, ultimo_at, da_gestire
  from public.conversazioni_wa;

notify pgrst, 'reload schema';

-- ===== supabase/migrations/20261218000001_ricerca_veloce.sql =====
-- =====================================================================
-- Ricerca clienti veloce anche con molti dati: per ogni parola cercata si
-- usano gli indici (come l'indice analitico di un libro) su anagrafica, note
-- generali, etichette, pratiche e diario, invece di scorrere ogni cliente.
-- Stessi risultati di prima: ogni parola deve trovarsi da qualche parte.
-- =====================================================================
set search_path = public, extensions;

create index if not exists clients_note_trgm_idx on public.clients using gin (lower(coalesce(note_generali, '')) gin_trgm_ops);
create index if not exists clients_esterno_trgm_idx on public.clients using gin (lower(coalesce(codice_esterno, '')) gin_trgm_ops);
-- etichette come testo unico (funzione «immutabile», richiesta per poterla indicizzare)
create or replace function public.testo_etichette(tags text[])
returns text language sql immutable parallel safe set search_path = public as $$ select lower(array_to_string(tags, ' ')) $$;
create index if not exists clients_tags_trgm_idx on public.clients using gin (public.testo_etichette(tags) gin_trgm_ops);
create index if not exists cases_ricerca_trgm_idx on public.cases using gin (lower(coalesce(tipo, '') || ' ' || coalesce(riferimento_esterno, '') || ' ' || coalesce(codice_esterno, '')) gin_trgm_ops);
create index if not exists clients_codice_idx on public.clients (codice);
create index if not exists client_notes_testo_trgm_idx on public.client_notes using gin (lower(testo) gin_trgm_ops);

-- Clienti che contengono UNA parola (id soltanto), solo nelle sedi dell'utente.
-- Gira con i permessi del proprietario perché con le regole di sicurezza attive il database non userebbe
-- gli indici di testo; la sede è filtrata qui e i clienti restituiti passano comunque dalle regole normali.
create or replace function public.ids_per_parola(w text, nel_diario boolean)
returns setof uuid language sql stable security definer set search_path = public, extensions
as $$
  -- il server (chiave di servizio: smistamento PEC, WhatsApp) cerca in tutte le sedi, come con le regole normali
  with permessi as (
    select public.is_admin_rete() or coalesce(auth.jwt() ->> 'role', '') = 'service_role' as tutte, public.uffici_accessibili() as sedi
  )
  select c.id from public.clients c, permessi p
  where (p.tutte or c.office_id = any (p.sedi))
    and (c.search_text like '%' || w || '%'
      or lower(coalesce(c.note_generali, '')) like '%' || w || '%'
      or lower(coalesce(c.codice_esterno, '')) like '%' || w || '%'
      or public.testo_etichette(c.tags) like '%' || w || '%')
  union
  -- numero cliente del gestionale (a parte: mescolato alle altre condizioni impedirebbe l'uso degli indici)
  select c.id from public.clients c, permessi p
  where (p.tutte or c.office_id = any (p.sedi)) and c.codice = (case when w ~ '^\d{1,9}$' then w::int end)
  union
  select k.client_id from public.cases k, permessi p
  where (p.tutte or k.office_id = any (p.sedi)) and k.eliminato_at is null
    and lower(coalesce(k.tipo, '') || ' ' || coalesce(k.riferimento_esterno, '') || ' ' || coalesce(k.codice_esterno, '')) like '%' || w || '%'
  union
  select n.client_id from public.client_notes n, permessi p
  where nel_diario and (p.tutte or n.office_id = any (p.sedi)) and lower(n.testo) like '%' || w || '%'
$$;
revoke execute on function public.ids_per_parola(text, boolean) from public, anon;
grant execute on function public.ids_per_parola(text, boolean) to authenticated;

create or replace function public.cerca_clienti(termini text[], nel_diario boolean default true)
returns setof public.clients
language sql stable security invoker set search_path = public, extensions
as $$
  with parole as (
    select distinct lower(trim(p)) as p from unnest(termini) as t(p) where length(trim(p)) > 0
  ),
  trovati as (
    select w.p, x.id from parole w cross join lateral public.ids_per_parola(w.p, nel_diario) as x(id)
  )
  select c.* from public.clients c
  where c.id in (select id from trovati group by id having count(distinct p) = (select count(*) from parole))
  union all
  -- nessuna parola: tutti i clienti visibili (come prima)
  select c.* from public.clients c where not exists (select 1 from parole)
$$;

revoke execute on function public.cerca_clienti(text[], boolean) from public, anon;
grant execute on function public.cerca_clienti(text[], boolean) to authenticated;

notify pgrst, 'reload schema';

-- ===== supabase/migrations/20261219000000_pagamenti_storici.sql =====
-- =====================================================================
-- Pagamenti storici importati da TeamSystem (anche quelli recuperati dalle note):
-- restano nella pratica per sapere quanto è stato pagato, ma NON prendono un numero
-- di ricevuta, così la numerazione delle ricevute vere non viene toccata.
-- Solo la sede centrale (importazione) o il server possono registrarli così.
-- =====================================================================
alter table public.payments alter column numero_ricevuta drop not null;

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
  if coalesce(new.codice_esterno, '') like 'ts%'
     and (public.is_admin_rete() or coalesce(auth.jwt() ->> 'role', '') = 'service_role') then
    -- pagamento storico da TeamSystem: nessuna ricevuta
    new.numero_ricevuta := null;
  else
    -- evita numeri doppi con inserimenti contemporanei (blocco per sede e anno, fino a fine transazione)
    perform pg_advisory_xact_lock(hashtext('ricevute:' || new.office_id::text || ':' || new.anno::text));
    select coalesce(max(numero_ricevuta), 0) + 1 into new.numero_ricevuta
      from public.payments where office_id = new.office_id and anno = new.anno;
  end if;
  new.incassato_da := coalesce(new.incassato_da, auth.uid());
  new.annullato := false;
  return new;
end $$;

notify pgrst, 'reload schema';

-- Correzione dei pagamenti storici (importati dalle note: possono contenere errori di lettura).
-- Solo quelli SENZA ricevuta; titolare della sede o sede centrale; ogni modifica resta nel registro attività.
create or replace function public.modifica_pagamento_storico(id_pagamento uuid, nuovo_importo numeric, nuova_data date, nuovo_metodo public.metodo_pagamento, nuova_descrizione text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.payments;
begin
  select * into r from public.payments where id = id_pagamento;
  if r.id is null then raise exception 'Pagamento non trovato'; end if;
  if r.numero_ricevuta is not null then raise exception 'Solo i pagamenti storici (senza ricevuta) si possono modificare: per gli altri usa «annulla»'; end if;
  if not (public.is_admin_rete() or (public.current_ruolo() = 'titolare' and r.office_id = public.current_office_id())) then raise exception 'Non autorizzato'; end if;
  if nuovo_importo is null or nuovo_importo <= 0 then raise exception 'Importo non valido'; end if;
  update public.payments
     set importo = nuovo_importo, data = nuova_data, anno = extract(year from nuova_data)::int, metodo = nuovo_metodo, descrizione = nullif(trim(nuova_descrizione), '')
   where id = id_pagamento;
  insert into public.audit_log (azione, entita, entita_id, office_id, user_id, dettagli)
  values ('modifica_pagamento_storico', 'payments', r.id, r.office_id, auth.uid(),
          jsonb_build_object('cliente', r.client_id, 'prima', jsonb_build_object('importo', r.importo, 'data', r.data, 'metodo', r.metodo, 'descrizione', r.descrizione)));
end $$;

create or replace function public.elimina_pagamento_storico(id_pagamento uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.payments;
begin
  select * into r from public.payments where id = id_pagamento;
  if r.id is null then raise exception 'Pagamento non trovato'; end if;
  if r.numero_ricevuta is not null then raise exception 'Solo i pagamenti storici (senza ricevuta) si possono eliminare: per gli altri usa «annulla»'; end if;
  if not (public.is_admin_rete() or (public.current_ruolo() = 'titolare' and r.office_id = public.current_office_id())) then raise exception 'Non autorizzato'; end if;
  delete from public.payments where id = id_pagamento;
  insert into public.audit_log (azione, entita, entita_id, office_id, user_id, dettagli)
  values ('elimina_pagamento_storico', 'payments', r.id, r.office_id, auth.uid(),
          jsonb_build_object('cliente', r.client_id, 'importo', r.importo, 'data', r.data, 'metodo', r.metodo, 'descrizione', r.descrizione));
end $$;

revoke execute on function public.modifica_pagamento_storico(uuid, numeric, date, public.metodo_pagamento, text) from public, anon;
revoke execute on function public.elimina_pagamento_storico(uuid) from public, anon;
grant execute on function public.modifica_pagamento_storico(uuid, numeric, date, public.metodo_pagamento, text) to authenticated;
grant execute on function public.elimina_pagamento_storico(uuid) to authenticated;

notify pgrst, 'reload schema';

-- ===== supabase/migrations/20261220000000_utenti_multisede.sql =====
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
