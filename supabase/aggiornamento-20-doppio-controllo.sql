-- IOSTRANIERO: AGGIORNAMENTO 20 – doppio controllo all'accesso (codice dell'app sul telefono).
-- Da eseguire DOPO l'aggiornamento 19. Supabase -> SQL Editor -> New query -> Run. Si può rieseguire.
-- Non cambia nulla per nessuno finché un utente non attiva l'app o la sede centrale non lo rende obbligatorio.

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
