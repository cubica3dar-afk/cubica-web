-- Independent of the commercial checkout migration. Apply this file only.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $$
begin
  if to_regclass('public.orders') is null
    or to_regprocedure('public.create_verified_delivery_order(text,text,text,text,text,text,jsonb,jsonb,uuid,jsonb)') is null then
    raise exception 'checkout_maintenance_requires_verified_orders';
  end if;
  if private.admin_mfa_enforcement_enabled() is distinct from true then
    raise exception 'checkout_maintenance_requires_aal2';
  end if;
  if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private') and p.proname in ('create_delivery_order','create_public_order','create_verified_delivery_order')
    and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute'))) then
    raise exception 'checkout_maintenance_requires_order_protection_enforcement';
  end if;
end;
$$;

-- Installation alone does not close sales. Closing is a separate AAL2 action.
create table private.checkout_maintenance (
  singleton boolean primary key default true check (singleton),
  closed boolean not null default false,
  version bigint not null default 1 check (version > 0),
  changed_at timestamptz not null default clock_timestamp(),
  changed_by uuid,
  reason text not null default 'installed_open' check (length(reason) between 1 and 500)
);
insert into private.checkout_maintenance(singleton) values(true);
create table private.checkout_maintenance_audit (
  version bigint primary key,
  closed boolean not null,
  changed_at timestamptz not null,
  changed_by uuid not null,
  reason text not null
);
alter table private.checkout_maintenance enable row level security;
alter table private.checkout_maintenance_audit enable row level security;
revoke all on private.checkout_maintenance, private.checkout_maintenance_audit from public, anon, authenticated, service_role;

create function private.guard_checkout_maintenance() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_closed boolean;
begin
  -- This shared row lock survives until the entire order transaction commits or
  -- rolls back. Closing takes FOR UPDATE on the same row and drains these locks.
  -- All INSERT routes are covered, including administrative/budget conversions.
  select closed into v_closed from private.checkout_maintenance where singleton for share;
  if not found or v_closed is distinct from false then
    raise exception 'order_checkout_maintenance' using errcode='P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_checkout_maintenance() from public, anon, authenticated, service_role;
create trigger aa_checkout_maintenance before insert on public.orders
for each row execute function private.guard_checkout_maintenance();
alter table public.orders enable always trigger aa_checkout_maintenance;

create function public.admin_checkout_maintenance_status() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_state private.checkout_maintenance;
begin
  if auth.uid() is null or auth.jwt()->>'aal' is distinct from 'aal2' or not private.is_admin() then
    raise exception 'Administrative AAL2 session required' using errcode='42501';
  end if;
  select * into v_state from private.checkout_maintenance where singleton;
  if not found then raise exception 'checkout_maintenance_state_missing'; end if;
  return to_jsonb(v_state) - 'singleton';
end;
$$;

create function public.admin_set_checkout_maintenance(
  p_closed boolean, p_expected_version bigint, p_reason text, p_confirm_reopen boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_state private.checkout_maintenance;
begin
  if auth.uid() is null or auth.jwt()->>'aal' is distinct from 'aal2' or not private.is_admin() then
    raise exception 'Administrative AAL2 session required' using errcode='42501';
  end if;
  if p_closed is null or p_expected_version is null or p_expected_version < 1
    or p_reason is null or length(btrim(p_reason)) not between 1 and 500 then
    raise exception 'checkout_maintenance_invalid_request';
  end if;
  if not p_closed and p_confirm_reopen is distinct from true then
    raise exception 'checkout_maintenance_reopen_confirmation_required';
  end if;
  -- Never report success until this transaction commits. A timeout/rollback
  -- leaves the previous state intact; clients must re-read instead of retrying.
  select * into v_state from private.checkout_maintenance where singleton for update;
  if not found then raise exception 'checkout_maintenance_state_missing'; end if;
  if v_state.version <> p_expected_version then
    raise exception 'checkout_maintenance_version_conflict' using errcode='40001';
  end if;
  if v_state.closed = p_closed then return to_jsonb(v_state) - 'singleton'; end if;
  update private.checkout_maintenance
    set closed=p_closed, version=version+1, changed_at=clock_timestamp(),
        changed_by=auth.uid(), reason=btrim(p_reason)
    where singleton returning * into v_state;
  insert into private.checkout_maintenance_audit(version,closed,changed_at,changed_by,reason)
    values(v_state.version,v_state.closed,v_state.changed_at,v_state.changed_by,v_state.reason);
  return to_jsonb(v_state) - 'singleton';
end;
$$;
revoke all on function public.admin_checkout_maintenance_status(),
  public.admin_set_checkout_maintenance(boolean,bigint,text,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_checkout_maintenance_status(),
  public.admin_set_checkout_maintenance(boolean,bigint,text,boolean) to authenticated;

comment on table private.checkout_maintenance is
  'Private transactional new-order gate. No TTL or automatic reopening. Existing-order reads and updates remain available.';
comment on trigger aa_checkout_maintenance on public.orders is
  'Reject all new orders while closed; drain admitted transactions before confirming close. Idempotent existing-order paths do not INSERT.';
notify pgrst, 'reload schema';
commit;
