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
