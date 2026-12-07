-- Incremental fix only: preserve signature, owner, ACL, MFA, validation and audit triggers.
-- No data changes, backfill or configuration reset. Do not disable safeupdate.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create or replace function public.admin_save_checkout_settings(p_expected_version integer,p_bank jsonb,p_contact text,p_approved boolean,p_uber_enabled boolean,p_transfer_instructions text default '') returns jsonb language plpgsql security definer set search_path='' as $$
declare s private.checkout_settings; b jsonb;
begin
 if auth.uid() is null or not private.is_admin() then raise exception 'Administrador AAL2 requerido' using errcode='42501'; end if;
 select * into s from private.checkout_settings where singleton = true for update;
 if not found or p_expected_version is distinct from s.version then raise exception 'Configuración modificada' using errcode='40001'; end if;
 b:=jsonb_build_object('cbu',btrim(coalesce(p_bank->>'cbu','')),'holder',btrim(coalesce(p_bank->>'holder','')),'bank',btrim(coalesce(p_bank->>'bank','')),'alias',btrim(coalesce(p_bank->>'alias','')));
 if length(b::text)>1000 or length(coalesce(p_contact,''))>300 or length(coalesce(p_transfer_instructions,''))>1500 then raise exception 'Datos demasiado largos'; end if;
 if p_approved and ((b->>'cbu')!~'^[0-9]{22}$' or length(b->>'holder')<2 or length(b->>'bank')<2) then raise exception 'Completá y verificá CBU, titular y banco antes de aprobar'; end if;
 update private.checkout_settings set bank=b,contact=coalesce(p_contact,''),transfer_instructions=coalesce(p_transfer_instructions,''),approved=coalesce(p_approved,false),uber_enabled=coalesce(p_uber_enabled,false),version=version+1
 where singleton = true and version = p_expected_version;
 if not found then raise exception 'Configuración modificada' using errcode='40001'; end if;
 return public.admin_checkout_settings();
end; $$;
notify pgrst, 'reload schema';
commit;
