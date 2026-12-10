-- Draft migration: not installed. Installer owns ONE transaction including history.
-- No backfill or rewriting of historical credits, orders, stock or settings.
do $$ begin
 if not private.admin_mfa_enforcement_enabled() then raise exception 'refunds_require_aal2'; end if;
end $$;

create function private.financial_admin() returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.jwt()->>'aal' is distinct from 'aal2' or not private.is_admin() then
  raise exception 'Administrador AAL2 requerido' using errcode='42501';
 end if;
end $$;
revoke all on function private.financial_admin() from public,anon,authenticated,service_role;

-- Keep punctuation. Normalize Unicode, case and whitespace only. Namespace must
-- identify the bank AND the receiving account consistently, without full CBU.
create function private.canonical_bank_reference(p jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare k text; v text; r jsonb:='{}'; d date;
begin
 if jsonb_typeof(p) is distinct from 'object' or (p - array['bank','account','date','transaction']) <> '{}'::jsonb then
  raise exception 'Referencia estructurada inválida' using errcode='22023';
 end if;
 foreach k in array array['bank','account','date','transaction'] loop
  if jsonb_typeof(p->k) is distinct from 'string' then raise exception 'Referencia incompleta' using errcode='22023'; end if;
  v:=upper(btrim(regexp_replace(normalize(p->>k,NFC) collate pg_catalog."pg_c_utf8",'[[:space:]]+',' ','g')) collate pg_catalog."pg_c_utf8");
  if length(v) not between 1 and 120 then raise exception 'Referencia inválida' using errcode='22023'; end if;
  r:=r||jsonb_build_object(k,v);
 end loop;
 if (r->>'date') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Fecha bancaria inválida' using errcode='22023'; end if;
 d:=(r->>'date')::date;
 if d<'2000-01-01'::date then raise exception 'Fecha bancaria inválida' using errcode='22023'; end if;
 return r;
end $$;
revoke all on function private.canonical_bank_reference(jsonb) from public,anon,authenticated,service_role;

create table private.checkout_financial_movements (
 id uuid primary key, order_id uuid not null references private.order_commercial(order_id),
 kind text not null check(kind in ('received','authorized','refunded','compensation')),
 amount numeric(14,2) not null check(amount>0 and amount<='100000000'::numeric),
 reason text not null check(length(btrim(reason)) between 3 and 1000),
 bank_reference jsonb, replaces uuid unique references private.checkout_financial_movements(id),
 reverses uuid unique references private.checkout_financial_movements(id),
 actor uuid not null, recorded_at timestamptz not null default clock_timestamp(),
 occurred_at timestamptz not null, version integer not null, atomic_replacement boolean not null default false,
 check((kind='compensation')=(reverses is not null)),
 check((kind in ('received','refunded'))=(bank_reference is not null)),
 check(replaces is null or kind in ('received','refunded'))
);
create index checkout_financial_order on private.checkout_financial_movements(order_id,recorded_at,id);
-- A reference root is unique globally, including across orders. Replacements
-- share that root only through an explicit, single-successor, compensated link.
create unique index checkout_financial_bank_once on private.checkout_financial_movements(kind,bank_reference)
 where kind in ('received','refunded') and replaces is null;
alter table private.checkout_financial_movements enable row level security;
revoke all on private.checkout_financial_movements from public,anon,authenticated,service_role;
create function private.immutable_financial_movement() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Financial history is append-only' using errcode='42501';end $$;
create trigger financial_append_only before update or delete on private.checkout_financial_movements
 for each row execute function private.immutable_financial_movement();
revoke all on function private.immutable_financial_movement() from public,anon,authenticated,service_role;

-- Durable negative acknowledgement. A delayed request with this UUID can NEVER
-- commit after explicit resolution. No financial payload is stored here.
create table private.checkout_financial_resolutions (
 id uuid primary key, order_id uuid not null references private.order_commercial(order_id),
 actor uuid not null, recorded_at timestamptz not null default clock_timestamp()
);
alter table private.checkout_financial_resolutions enable row level security;
revoke all on private.checkout_financial_resolutions from public,anon,authenticated,service_role;
create trigger financial_resolution_immutable before update or delete on private.checkout_financial_resolutions
 for each row execute function private.immutable_financial_movement();

-- The ONLY calculation. c.*_credited are frozen historical money for store
-- contracts; the ledger never increments them. Budget contracts remain legacy.
create function private.checkout_financial_summary(p_id uuid,p_admin boolean default false) returns jsonb
 language sql stable security definer set search_path='' as $$
 with entries as (
  select m.*,not exists(select 1 from private.checkout_financial_movements r where r.reverses=m.id) effective
  from private.checkout_financial_movements m where order_id=p_id
 ), sums as (
  select coalesce(sum(amount) filter(where kind='received' and effective),0) received,
   coalesce(sum(amount) filter(where kind='refunded' and effective),0) refunded,
   coalesce(sum(amount) filter(where kind='authorized' and effective),0) authorized from entries
 ), funds as (
  select c.products_credited+c.uber_credited+s.received received,s.refunded,s.authorized,
   c.products_total price,coalesce(c.uber_quote,0) delivery,c.uber_credited legacy_delivery,o.status
  from private.order_commercial c join public.orders o on o.id=c.order_id cross join sums s
  where c.order_id=p_id and o.origin='store'
 ), totals as (
  select *,received-refunded retained,greatest(received-price-delivery,0) excess,
   case when status='Cancelado' then received else authorized+greatest(received-price-delivery,0) end obligation
  from funds
 ), balances as (
  select *,greatest(obligation-refunded,0) refund_due,
   case when status='Cancelado' then 0 else price-authorized end payable_products,
   case when status='Cancelado' then 0 else delivery end payable_delivery from totals
 ), allocations as (
  select *,least(payable_products,greatest(retained-refund_due-least(legacy_delivery,payable_delivery),0)) assigned_products from balances
 ), delivered_allocation as (
  select *,least(payable_delivery,greatest(retained-refund_due-assigned_products,0)) assigned_delivery from allocations
 )
 select jsonb_build_object(
  'received',received,'refunded',refunded,'retained',retained,'authorized',authorized,
  'overpayment',excess,'obligation',obligation,'refund_due',refund_due,
  'assigned_price',assigned_products,'assigned_delivery',assigned_delivery,
  'payable_price',payable_products,'payable_delivery',payable_delivery,
  'commercial_due',payable_products-assigned_products+payable_delivery-assigned_delivery,
  'products_due',payable_products-assigned_products,'delivery_due',payable_delivery-assigned_delivery,
  -- Compatibility projections are settlement coverage, NOT gross bank receipts.
  'products_covered',case when status='Cancelado' then 0 else assigned_products+authorized end,
  'delivery_covered',assigned_delivery,
  'movements',coalesce((select jsonb_agg(case when p_admin then to_jsonb(e)
   else jsonb_build_object('id',id,'kind',kind,'amount',amount,'occurred_at',occurred_at,
    'reverses',reverses,'replaces',replaces,'effective',effective) end order by recorded_at,id) from entries e),'[]'::jsonb)
 ) from delivered_allocation;
$$;
revoke all on function private.checkout_financial_summary(uuid,boolean) from public,anon,authenticated,service_role;

create function private.checkout_covered(p_id uuid,p_part text,p_legacy numeric) returns numeric
 language sql stable security definer set search_path='' as $$
 select coalesce((private.checkout_financial_summary(p_id,false)->>p_part)::numeric,p_legacy);
$$;
revoke all on function private.checkout_covered(uuid,text,numeric) from public,anon,authenticated,service_role;

do $$ begin
 execute replace(pg_get_functiondef('public.get_checkout_receipt(uuid,text)'::regprocedure),
  'FUNCTION public.get_checkout_receipt(', 'FUNCTION private.get_checkout_receipt_before_refunds(');
end $$;
revoke all on function private.get_checkout_receipt_before_refunds(uuid,text) from public,anon,authenticated,service_role;
create or replace function public.get_checkout_receipt(p_order_id uuid,p_token text default null) returns jsonb
 language plpgsql stable security definer set search_path='' as $$
declare r jsonb; f jsonb; a boolean:=auth.uid() is not null and private.is_admin();
begin
 r:=private.get_checkout_receipt_before_refunds(p_order_id,p_token);
 if r is null then return null; end if;
 if r->>'order_status'='Cancelado' and not a then r:=jsonb_set(r,'{pickup_instructions}','null'::jsonb);end if;
 f:=private.checkout_financial_summary(p_order_id,a);
 if f is not null then
  r:=jsonb_set(r,'{commercial,products_credited}',f->'products_covered');
  r:=jsonb_set(r,'{commercial,uber_credited}',f->'delivery_covered');
 end if;
 return r||jsonb_build_object('financial',f);
end $$;
revoke all on function public.get_checkout_receipt(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.get_checkout_receipt(uuid,text) to anon,authenticated;


-- Also stop a pre-installation invocation which retained its old function body.
create function private.guard_historical_checkout_credits() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (new.products_credited is distinct from old.products_credited or new.uber_credited is distinct from old.uber_credited)
  and exists(select 1 from public.orders where id=new.order_id and origin='store') then
  raise exception 'Acreditación histórica inmutable; usá el registro financiero' using errcode='0A000';
 end if;
 return new;
end $$;
create trigger financial_legacy_credits_guard before update on private.order_commercial
 for each row execute function private.guard_historical_checkout_credits();
revoke all on function private.guard_historical_checkout_credits() from public,anon,authenticated,service_role;

-- Preserve existing actions/versions/audit, with authoritative backend exclusion
-- of both legacy money-writing paths for store contracts, even on old tabs.
do $$
declare src text; marker text:=' if p_action=''credit_products'' then';
begin
 src:=pg_get_functiondef('public.admin_checkout_order_action(uuid,integer,text,jsonb)'::regprocedure);
 if position(marker in src)=0 then raise exception 'Unexpected admin action definition';end if;
 src:=replace(src,marker,$patch$
 perform private.financial_admin();
 if o.origin='store' then
  if p_action in ('credit_products','credit_uber') then
   raise exception 'Usá el registro financiero actualizado; esta acreditación anterior está bloqueada' using errcode='0A000';
  end if;
  c.products_credited:=private.checkout_covered(o.id,'products_covered',c.products_credited);
  c.uber_credited:=private.checkout_covered(o.id,'delivery_covered',c.uber_credited);
 end if;
 if p_action='credit_products' then$patch$);
 execute src;
 src:=pg_get_functiondef('public.checkout_customer_action(uuid,text,text,integer)'::regprocedure);
 if position('c.products_credited<c.products_total' in src)=0 then raise exception 'Unexpected customer action definition';end if;
 execute replace(src,'c.products_credited<c.products_total',
  'private.checkout_covered(p_order_id,''products_covered'',c.products_credited)<c.products_total');
end $$;

create function public.admin_checkout_financial_attempt(p_order_id uuid,p_request_id uuid) returns jsonb
 language plpgsql stable security definer set search_path='' as $$
declare oid uuid;
begin
 perform private.financial_admin();
 if p_request_id is null or not exists(select 1 from private.order_commercial c join public.orders o on o.id=c.order_id where c.order_id=p_order_id and o.origin='store')
 then raise exception 'Intento inválido';end if;
 select order_id into oid from private.checkout_financial_movements where id=p_request_id;
 if found then
  if oid<>p_order_id then raise exception 'Identidad de otro pedido' using errcode='22023';end if;
  return jsonb_build_object('status','recorded');
 end if;
 select order_id into oid from private.checkout_financial_resolutions where id=p_request_id;
 if found then
  if oid<>p_order_id then raise exception 'Identidad de otro pedido' using errcode='22023';end if;
  return jsonb_build_object('status','voided');
 end if;
 return jsonb_build_object('status','unknown'); -- NEVER a negative acknowledgement
end $$;

create function public.admin_resolve_checkout_financial_attempt(p_order_id uuid,p_request_id uuid,p_confirmed boolean) returns jsonb
 language plpgsql security definer set search_path='' as $$
declare s jsonb;
begin
 perform private.financial_admin();
 if p_request_id is null or p_confirmed is distinct from true then raise exception 'Confirmación requerida';end if;
 -- Same global UUID lock/order lock ordering as the write RPC.
 perform pg_advisory_xact_lock(hashtextextended('checkout-financial:'||p_request_id::text,0));
 perform 1 from public.orders where id=p_order_id for update;
 perform 1 from private.order_commercial where order_id=p_order_id for update;
 s:=public.admin_checkout_financial_attempt(p_order_id,p_request_id);
 if s->>'status'<>'unknown' then return s;end if;
 insert into private.checkout_financial_resolutions(id,order_id,actor) values(p_request_id,p_order_id,auth.uid());
 insert into private.checkout_audit(order_id,actor,action,details)
 values(p_order_id,auth.uid(),'financial_attempt_voided',jsonb_build_object('request_id',p_request_id));
 return jsonb_build_object('status','voided');
end $$;

create function public.admin_record_checkout_financial_movement(
 p_order_id uuid,p_expected_version integer,p_request_id uuid,p_kind text,p_amount numeric,
 p_reason text,p_bank_reference jsonb,p_occurred_at timestamptz,p_confirmed boolean,
 p_reverses uuid default null,p_replaces uuid default null,p_atomic boolean default false) returns jsonb
 language plpgsql security definer set search_path='' as $$
declare o public.orders;c private.order_commercial;prior private.checkout_financial_movements;
 original private.checkout_financial_movements;correction_id uuid;f jsonb;reason text:=btrim(p_reason);ref jsonb;
begin
 perform private.financial_admin();
 if p_request_id is null or p_kind is null or p_kind not in ('received','authorized','refunded','compensation') or p_confirmed is distinct from true
 or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<=0 or p_amount>100000000 or p_amount<>round(p_amount,2)
 or reason is null or length(reason) not between 3 and 1000
 or p_occurred_at is null or not isfinite(p_occurred_at) or p_occurred_at>clock_timestamp()+interval '5 minutes' or p_occurred_at<'2000-01-01'::timestamptz
 or (p_kind='compensation') is distinct from (p_reverses is not null)
 or p_atomic is null or (p_atomic and (p_replaces is null or p_kind not in ('received','refunded')))
 or (p_replaces is not null and p_kind not in ('received','refunded')) then raise exception 'Movimiento financiero inválido';end if;
 if p_kind in ('received','refunded') then
  ref:=private.canonical_bank_reference(p_bank_reference);
  if (ref->>'date')::date > (clock_timestamp() at time zone 'America/Argentina/Buenos_Aires')::date then raise exception 'Fecha bancaria futura';end if;
 elsif p_bank_reference is not null then raise exception 'Referencia no corresponde';end if;

 perform pg_advisory_xact_lock(hashtextextended('checkout-financial:'||p_request_id::text,0));
 select * into o from public.orders where id=p_order_id for update;
 if not found or o.origin is distinct from 'store' then raise exception 'Este circuito requiere un pedido de tienda; presupuestos requieren conciliación separada';end if;
 select * into c from private.order_commercial where order_id=p_order_id for update;
 if not found then raise exception 'Pedido sin contrato financiero; requiere conciliación histórica';end if;
 if exists(select 1 from private.checkout_financial_resolutions where id=p_request_id) then
  raise exception 'Intento resuelto sin registro; no puede ejecutarse' using errcode='22023';
 end if;
 select * into prior from private.checkout_financial_movements where id=p_request_id;
 if found then
  if prior.order_id<>p_order_id or prior.kind<>p_kind or prior.amount<>p_amount or prior.reason<>reason
   or prior.bank_reference is distinct from ref or prior.occurred_at<>p_occurred_at
   or prior.reverses is distinct from p_reverses or prior.replaces is distinct from p_replaces or prior.atomic_replacement is distinct from p_atomic
   then raise exception 'Identidad reutilizada con otros datos' using errcode='22023';end if;
  return public.get_checkout_receipt(p_order_id);
 end if;
 if p_expected_version is distinct from c.version then raise exception 'Pedido modificado; releé antes de actuar' using errcode='40001';end if;
 f:=private.checkout_financial_summary(p_order_id,false);
 if p_kind='refunded' and not p_atomic and (p_amount>(f->>'retained')::numeric or p_amount>(f->>'refund_due')::numeric) then
  raise exception 'Reintegro supera fondos o devolución pendiente';
 elsif p_kind='authorized' and (p_amount+(f->>'authorized')::numeric>c.products_total
  or p_amount+(f->>'authorized')::numeric+(f->>'overpayment')::numeric>(f->>'received')::numeric) then
  raise exception 'Autorizaciones superan fondos recibidos o precio';
 elsif p_kind='compensation' then
  select * into original from private.checkout_financial_movements where id=p_reverses and order_id=p_order_id;
  if not found or original.kind='compensation' or original.amount<>p_amount
   or exists(select 1 from private.checkout_financial_movements where reverses=p_reverses)
   then raise exception 'Compensación inválida o ya registrada';end if;
 end if;

 if p_atomic then
  select * into original from private.checkout_financial_movements where id=p_replaces and order_id=p_order_id;
  if not found or original.kind<>p_kind or original.bank_reference is distinct from ref
   or exists(select 1 from private.checkout_financial_movements where reverses=p_replaces or replaces=p_replaces)
   then raise exception 'Corrección atómica requiere un registro vigente y su referencia original';end if;
  -- No intermediate balance is observable/committed. Validate the FINAL pair below.
  correction_id:=gen_random_uuid();
  insert into private.checkout_financial_movements(id,order_id,kind,amount,reason,reverses,actor,occurred_at,version)
  values(correction_id,p_order_id,'compensation',original.amount,reason,p_replaces,auth.uid(),p_occurred_at,c.version+1);
  insert into private.checkout_audit(order_id,actor,action,details)
  values(p_order_id,auth.uid(),'financial_atomic_compensation',
   jsonb_build_object('request_id',p_request_id,'movement_id',correction_id,'original_id',p_replaces));
 end if;
 if p_replaces is not null then
  select * into original from private.checkout_financial_movements where id=p_replaces and order_id=p_order_id;
  if not found or original.kind<>p_kind or original.bank_reference is distinct from ref
   or not exists(select 1 from private.checkout_financial_movements where reverses=p_replaces)
   or exists(select 1 from private.checkout_financial_movements where replaces=p_replaces)
   then raise exception 'Reemplazo requiere mismo hecho bancario y predecesor compensado';end if;
 end if;
 insert into private.checkout_financial_movements(id,order_id,kind,amount,reason,bank_reference,reverses,replaces,actor,occurred_at,version,atomic_replacement)
 values(p_request_id,p_order_id,p_kind,p_amount,reason,ref,p_reverses,p_replaces,auth.uid(),p_occurred_at,c.version+1,p_atomic);
 f:=private.checkout_financial_summary(p_order_id,false);
 if (f->>'retained')::numeric<0 or (f->>'authorized')::numeric+(f->>'overpayment')::numeric>(f->>'received')::numeric
 or (o.status<>'Cancelado' and (f->>'refunded')::numeric>(f->>'obligation')::numeric) then
  raise exception 'Compensación incompatible con obligaciones vigentes';
 end if;
 update private.order_commercial set version=version+1,
  transfer_reported=case when p_kind='received' then false else transfer_reported end where order_id=p_order_id;
 insert into private.checkout_audit(order_id,actor,action,details)
 values(p_order_id,auth.uid(),'financial_'||p_kind,jsonb_build_object('movement_id',p_request_id,'amount',p_amount));
 return public.get_checkout_receipt(p_order_id);
end $$;

-- Existing lifecycle RPC takes the same order lock. Delivered orders are never
-- rewritten by refunds; a NEW delivery must satisfy the common commercial due.
create function private.guard_financial_delivery() returns trigger language plpgsql security definer set search_path='' as $$
declare f jsonb;
begin
 if new.status='Entregado' and new.status is distinct from old.status and new.origin='store' then
  f:=private.checkout_financial_summary(new.id,false);
  if coalesce((f->>'commercial_due')::numeric,0)>0 then raise exception 'Saldo comercial pendiente; no entregar';end if;
 end if;
 return new;
end $$;
create trigger financial_delivery_guard before update of status on public.orders
 for each row execute function private.guard_financial_delivery();
revoke all on function private.guard_financial_delivery() from public,anon,authenticated,service_role;
revoke all on function public.admin_checkout_financial_attempt(uuid,uuid),
 public.admin_resolve_checkout_financial_attempt(uuid,uuid,boolean),
 public.admin_record_checkout_financial_movement(uuid,integer,uuid,text,numeric,text,jsonb,timestamptz,boolean,uuid,uuid,boolean)
 from public,anon,authenticated,service_role;
grant execute on function public.admin_checkout_financial_attempt(uuid,uuid),
 public.admin_resolve_checkout_financial_attempt(uuid,uuid,boolean),
 public.admin_record_checkout_financial_movement(uuid,integer,uuid,text,numeric,text,jsonb,timestamptz,boolean,uuid,uuid,boolean)
 to authenticated;
notify pgrst,'reload schema';
