-- IOSTRANIERO: AGGIORNAMENTO 18 – PEC: lettura della casella, smistamento nelle pratiche, ricevute, solleciti.
-- Da eseguire DOPO l'aggiornamento 17. Supabase -> SQL Editor -> New query -> Run. Si può rieseguire.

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
