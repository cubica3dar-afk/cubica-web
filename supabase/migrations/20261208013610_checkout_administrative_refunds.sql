-- Installer owns the single transaction, including migration-history registration.
-- No backfill: historical rows, stock, payments and settings remain untouched.
do $$ begin if not private.admin_mfa_enforcement_enabled() then raise exception 'refunds_require_aal2'; end if; end $$;
create table private.checkout_financial_movements (
 id uuid primary key, order_id uuid not null references private.order_commercial(order_id),
 kind text not null check(kind in ('received','authorized','refunded','compensation')),
 amount numeric(14,2) not null check(amount>0), allocated numeric(14,2) not null default 0,
 reason text not null check(length(btrim(reason)) between 3 and 1000),
 bank_reference text not null default '' check(length(bank_reference)<=200),
 reverses uuid unique references private.checkout_financial_movements(id),
 actor uuid not null, recorded_at timestamptz not null default clock_timestamp(),
 occurred_at timestamptz not null, version integer not null,
 check(allocated between 0 and amount),check((kind='compensation')=(reverses is not null))
);
create index checkout_financial_order on private.checkout_financial_movements(order_id,recorded_at,id);
-- Use the complete bank/date/transaction identifier, never an abbreviated reference.
create unique index checkout_financial_bank_once on private.checkout_financial_movements(kind,lower(btrim(bank_reference))) where kind in ('received','refunded');
alter table private.checkout_financial_movements enable row level security;
revoke all on private.checkout_financial_movements from public,anon,authenticated,service_role;
create function private.immutable_financial_movement() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Financial history is append-only' using errcode='42501';end $$;
create trigger financial_append_only before update or delete on private.checkout_financial_movements for each row execute function private.immutable_financial_movement();
revoke all on function private.immutable_financial_movement() from public,anon,authenticated,service_role;

create function private.checkout_financial_summary(p_id uuid,p_admin boolean default false) returns jsonb language sql stable security definer set search_path='' as $$
 with entries as (select m.*,not exists(select 1 from private.checkout_financial_movements r where r.reverses=m.id) effective from private.checkout_financial_movements m where order_id=p_id),
 sums as (select coalesce(sum(amount-allocated) filter(where kind='received' and effective),0) extra,
 coalesce(sum(amount) filter(where kind='refunded' and effective),0) refunded,
 coalesce(sum(amount) filter(where kind='authorized' and effective),0) authorized from entries),
 totals as (select c.products_credited+c.uber_credited+s.extra received,s.refunded,s.authorized,
 greatest(c.products_credited+c.uber_credited+s.extra-c.products_total-coalesce(c.uber_quote,0),0) excess,o.status from private.order_commercial c join public.orders o on o.id=c.order_id cross join sums s where c.order_id=p_id)
 select jsonb_build_object('received',received,'refunded',refunded,'retained',received-refunded,'authorized',authorized,'overpayment',excess,
 'refund_due',greatest(0,(case when status='Cancelado' then received else authorized+excess end)-refunded),
 'movements',coalesce((select jsonb_agg(case when p_admin then to_jsonb(e)-'effective' else jsonb_build_object('id',id,'kind',kind,'amount',amount,'occurred_at',occurred_at,'reverses',reverses) end order by recorded_at,id) from entries e),'[]'::jsonb)) from totals;
$$;
revoke all on function private.checkout_financial_summary(uuid,boolean) from public,anon,authenticated,service_role;

do $$ begin
 execute replace(pg_get_functiondef('public.get_checkout_receipt(uuid,text)'::regprocedure), 'FUNCTION public.get_checkout_receipt(', 'FUNCTION private.get_checkout_receipt_before_refunds(');
end $$;
revoke all on function private.get_checkout_receipt_before_refunds(uuid,text) from public,anon,authenticated,service_role;
create or replace function public.get_checkout_receipt(p_order_id uuid,p_token text default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r jsonb; a boolean:=auth.uid() is not null and private.is_admin();
begin
 r:=private.get_checkout_receipt_before_refunds(p_order_id,p_token);
 if r is null then return null; end if;
 if r->>'order_status'='Cancelado' and not a then r:=jsonb_set(r,'{pickup_instructions}','null'::jsonb);end if;
 return r||jsonb_build_object('financial',private.checkout_financial_summary(p_order_id,a));
end $$;
revoke all on function public.get_checkout_receipt(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.get_checkout_receipt(uuid,text) to anon,authenticated;

create function public.admin_record_checkout_financial_movement(p_order_id uuid,p_expected_version integer,p_request_id uuid,p_kind text,p_amount numeric,p_reason text,p_bank_reference text,p_occurred_at timestamptz,p_confirmed boolean,p_reverses uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders;c private.order_commercial;prior private.checkout_financial_movements;original private.checkout_financial_movements;
 f jsonb;allocation numeric:=0;reason text:=btrim(p_reason);ref text:=btrim(coalesce(p_bank_reference,''));received numeric;refunded numeric;
begin
 if auth.uid() is null or auth.jwt()->>'aal' is distinct from 'aal2' or not private.is_admin() then raise exception 'Administrador AAL2 requerido' using errcode='42501';end if;
 if p_request_id is null or p_kind is null or p_kind not in ('received','authorized','refunded','compensation') or p_confirmed is distinct from true
 or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<=0 or p_amount>100000000 or p_amount<>round(p_amount,2)
 or reason is null or length(reason) not between 3 and 1000 or length(ref)>200 or (p_kind in ('received','refunded') and length(ref)<3)
 or p_occurred_at is null or not isfinite(p_occurred_at) or p_occurred_at>clock_timestamp()+interval '5 minutes' or p_occurred_at<'2000-01-01'::timestamptz
 or (p_kind='compensation') is distinct from (p_reverses is not null) then raise exception 'Movimiento financiero inválido';end if;
 select * into o from public.orders where id=p_order_id for update;
 if not found or o.origin is distinct from 'store' then raise exception 'Este circuito requiere un pedido de tienda; presupuestos requieren conciliación separada';end if;
 select * into c from private.order_commercial where order_id=p_order_id for update;
 if not found then raise exception 'Pedido sin contrato financiero; requiere conciliación histórica';end if;
 select * into prior from private.checkout_financial_movements where id=p_request_id;
 if found then
 if prior.order_id<>p_order_id or prior.kind<>p_kind or prior.amount<>p_amount or prior.reason<>reason or prior.bank_reference<>ref or prior.occurred_at<>p_occurred_at or prior.reverses is distinct from p_reverses then raise exception 'Identidad reutilizada con otros datos' using errcode='22023';end if;
 return public.get_checkout_receipt(p_order_id);
 end if;
 if p_expected_version is distinct from c.version then raise exception 'Pedido modificado; releé antes de actuar' using errcode='40001';end if;
 f:=private.checkout_financial_summary(p_order_id,false);received:=(f->>'received')::numeric;refunded:=(f->>'refunded')::numeric;
 if p_kind='received' then
 allocation:=least(p_amount,c.products_total-c.products_credited);
 update private.order_commercial set products_credited=products_credited+allocation,transfer_reported=false where order_id=p_order_id;
 elsif p_kind='authorized' then
 if p_amount+(f->>'authorized')::numeric+(f->>'overpayment')::numeric>received then raise exception 'Autorizaciones superan fondos recibidos';end if;
 elsif p_kind='refunded' then
 if p_amount>received-refunded or p_amount>(f->>'refund_due')::numeric then raise exception 'Reintegro supera fondos o devolución pendiente';end if;
 else
 select * into original from private.checkout_financial_movements where id=p_reverses and order_id=p_order_id;
 if not found or original.kind='compensation' or original.amount<>p_amount or exists(select 1 from private.checkout_financial_movements where reverses=p_reverses) then raise exception 'Compensación inválida o ya registrada';end if;
 if original.kind='received' then
 if received-p_amount<refunded or c.products_credited<original.allocated then raise exception 'Compensación incompatible con fondos';end if;
 update private.order_commercial set products_credited=products_credited-original.allocated where order_id=p_order_id;
 end if;
 end if;
 insert into private.checkout_financial_movements(id,order_id,kind,amount,allocated,reason,bank_reference,reverses,actor,occurred_at,version)
 values(p_request_id,p_order_id,p_kind,p_amount,allocation,reason,ref,p_reverses,auth.uid(),p_occurred_at,c.version+1);
 f:=private.checkout_financial_summary(p_order_id,false);
 if (f->>'retained')::numeric<0 or (f->>'authorized')::numeric+(f->>'overpayment')::numeric>(f->>'received')::numeric
 or (o.status<>'Cancelado' and (f->>'refunded')::numeric>((f->>'authorized')::numeric+(f->>'overpayment')::numeric)) then raise exception 'Compensación incompatible con obligaciones vigentes';end if;
 update private.order_commercial set version=version+1 where order_id=p_order_id;
 insert into private.checkout_audit(order_id,actor,action,details) values(p_order_id,auth.uid(),'financial_'||p_kind,jsonb_build_object('movement_id',p_request_id,'amount',p_amount));
 return public.get_checkout_receipt(p_order_id);
end $$;
revoke all on function public.admin_record_checkout_financial_movement(uuid,integer,uuid,text,numeric,text,text,timestamptz,boolean,uuid) from public,anon,authenticated,service_role;
grant execute on function public.admin_record_checkout_financial_movement(uuid,integer,uuid,text,numeric,text,text,timestamptz,boolean,uuid) to authenticated;
