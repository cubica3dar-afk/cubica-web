-- Installer owns the single transaction, including migration history. No cron activation.
create table private.withdrawal_requests(
 id uuid primary key, code text unique not null default 'ARR-'||upper(encode(extensions.gen_random_bytes(10),'hex')),
 received_at timestamptz not null default clock_timestamp(), email text not null check(length(email)<=180),
 order_hint text not null default '' check(length(order_hint)<=100), description text not null default '' check(length(description)<=1000),
 access_hash text not null check(access_hash~'^[a-f0-9]{64}$'), payload_hash text not null,
 verify_hash text not null check(verify_hash~'^[a-f0-9]{64}$'), verify_until timestamptz not null default clock_timestamp()+interval '7 days',
 recorded_at timestamptz not null default clock_timestamp(),
 origin_channel text not null default 'web' check(origin_channel in ('web','email','other_authorized')),
 recorded_by uuid, canonical_request_id uuid references private.withdrawal_requests(id),
 check ((origin_channel='web')=(recorded_by is null)),
 verified_at timestamptz, state text not null default 'received' check(state in ('received','processing','resolved','closed')),
 version integer not null default 1, order_id uuid references public.orders(id), resolution text not null default '',
 return_status text not null default 'not_recorded' check(return_status in ('not_recorded','coordinated','received_for_inspection'))
);
create table private.withdrawal_history(
 id uuid primary key default gen_random_uuid(), request_id uuid not null references private.withdrawal_requests,
 at timestamptz not null default clock_timestamp(), actor uuid, action text not null, details jsonb not null default '{}',
 operation_id uuid unique, payload_hash text,
 effective_at timestamptz check(isfinite(effective_at) and effective_at<=at),
 corrects_evidence_id uuid references private.withdrawal_history(id),
 measure_id uuid references private.withdrawal_history(id), action_version integer,
 material_required boolean, unique(request_id,action_version)
);
create table private.withdrawal_financial_links(
 sequence_no bigint generated always as identity primary key,
 linked boolean not null default true,
 movement_id uuid not null references private.checkout_financial_movements(id),
 request_id uuid not null references private.withdrawal_requests(id), actor uuid not null, at timestamptz not null default clock_timestamp()
);
create index withdrawal_link_latest on private.withdrawal_financial_links(movement_id,sequence_no desc);
create function private.withdrawal_active_links(p_id uuid)
returns table(movement_id uuid) language sql stable set search_path='' as $$
 select last_link.movement_id
 from (
  select distinct on (l.movement_id) l.movement_id,l.request_id,l.linked
  from private.withdrawal_financial_links l order by l.movement_id,l.sequence_no desc
 ) last_link where last_link.linked and last_link.request_id=p_id;
$$;
revoke all on function private.withdrawal_active_links(uuid) from public,anon,authenticated,service_role;
create table private.withdrawal_mail(
 id uuid primary key default gen_random_uuid(), request_id uuid not null references private.withdrawal_requests,
 kind text not null check(kind in ('receipt','internal','resolution','alert')), revision integer not null default 1,
 public_text text not null default '', created_at timestamptz not null default clock_timestamp(),
 status text not null default 'pending' check(status in ('pending','leased','accepted','manual','delivered','bounced','failed','suppressed','canceled')),
 attempts integer not null default 0, next_at timestamptz not null default clock_timestamp(),
 first_attempt timestamptz, delivery_observed_at timestamptz, lease uuid, lease_until timestamptz, provider_id text unique,
 provider_event text, tracking_issue text,
 payload jsonb, last_error text, unique(request_id,kind,revision)
);
create table private.withdrawal_limits(key text not null, bucket timestamptz not null, n integer not null, primary key(key,bucket));
create index withdrawal_limit_expiry on private.withdrawal_limits(bucket);
create index withdrawal_received on private.withdrawal_requests(received_at desc,id);
create index withdrawal_mail_pending on private.withdrawal_mail(next_at) where status in ('pending','leased');
create index withdrawal_history_request on private.withdrawal_history(request_id,at);
create index withdrawal_email_candidate on private.withdrawal_requests(email);
create index withdrawal_hint_candidate on private.withdrawal_requests(lower(btrim(order_hint))) where btrim(order_hint)<>'';
create index withdrawal_order on private.withdrawal_requests(order_id) where order_id is not null;
do $$ declare t text;begin
 foreach t in array array['withdrawal_requests','withdrawal_history','withdrawal_financial_links','withdrawal_mail','withdrawal_limits'] loop
 execute format('alter table private.%I enable row level security',t);
 execute format('revoke all on private.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;
create trigger withdrawal_history_immutable before update or delete on private.withdrawal_history for each row execute function private.immutable_financial_movement();
create trigger withdrawal_links_immutable before update or delete on private.withdrawal_financial_links for each row execute function private.immutable_financial_movement();
-- The web receipt is an immutable point in time. A corroborated earlier external
-- contact may advance its deadline without replacing the date on the original receipt.
create trigger withdrawal_origin_immutable before update of id,code,received_at,recorded_at,origin_channel,recorded_by on private.withdrawal_requests
for each row execute function private.immutable_financial_movement();
create function private.withdrawal_first_received(r private.withdrawal_requests)
returns timestamptz language sql stable set search_path='' as $$
 select least(r.received_at, min((h.details->>'external_received_at')::timestamptz))
 from private.withdrawal_history h where h.request_id=r.id and h.action='external_intake';
$$;
revoke all on function private.withdrawal_first_received(private.withdrawal_requests) from public,anon,authenticated,service_role;
create function private.withdrawal_public(r private.withdrawal_requests) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('code',r.code,'received_at',r.received_at,'state',r.state);
$$;
create function public.withdrawal_receive(p_id uuid,p_access_hash text,p_verify_hash text,p_email text,p_order_hint text,p_description text,p_origin_key text,p_email_key text) returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.withdrawal_requests; h text; k text; n integer; b timestamptz:=date_trunc('hour',clock_timestamp());
begin
 if p_id is null or p_access_hash is null or p_verify_hash is null or p_access_hash!~'^[a-f0-9]{64}$' or p_verify_hash!~'^[a-f0-9]{64}$'
 or p_email is null or p_email!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(p_email)>180
 or p_order_hint is null or length(p_order_hint)>100 or p_description is null or length(p_description)>1000
 or p_origin_key is null or p_origin_key!~'^[a-f0-9]{64}$' or p_email_key is null or p_email_key!~'^[a-f0-9]{64}$' then raise exception 'invalid_request' using errcode='22023';end if;
 h:=encode(extensions.digest(jsonb_build_array(lower(btrim(p_email)),btrim(p_order_hint),btrim(p_description))::text,'sha256'),'hex');
 perform pg_advisory_xact_lock(hashtextextended('withdrawal:'||p_id,0));
 select * into r from private.withdrawal_requests where id=p_id;
 if found then
  if r.access_hash<>p_access_hash or r.payload_hash<>h then raise exception 'request_conflict' using errcode='22023';end if;
  return private.withdrawal_public(r);
 end if;
 -- Bounded cleanup of pseudonymous rate buckets, on accepted new requests only.
 delete from private.withdrawal_limits where (key,bucket) in (select key,bucket from private.withdrawal_limits where bucket<b-interval '48 hours' order by bucket,key limit 500);
 -- Stable lock order across IP/email buckets. No raw IP stored. Rollback on rejection.
 foreach k in array array['email:'||p_email_key,'ip:'||p_origin_key] loop
 insert into private.withdrawal_limits(key,bucket,n) values(k,b,1) on conflict(key,bucket) do update set n=private.withdrawal_limits.n+1 returning withdrawal_limits.n into n;
 if n>(case when k like 'email:%' then 3 else 20 end) then raise exception 'rate_limited' using errcode='P0001';end if;
 end loop;
 -- Serialize candidate review with administrative external intake for the same email.
 perform pg_advisory_xact_lock(hashtextextended('withdrawal-contact:'||lower(btrim(p_email)),0));
 if btrim(p_order_hint)<>'' then
  perform pg_advisory_xact_lock(hashtextextended('withdrawal-hint:'||lower(btrim(p_order_hint)),0));
 end if;
 insert into private.withdrawal_requests(id,email,order_hint,description,access_hash,verify_hash,payload_hash)
 values(p_id,lower(btrim(p_email)),btrim(p_order_hint),btrim(p_description),p_access_hash,p_verify_hash,h) returning * into r;
 insert into private.withdrawal_history(request_id,action) values(r.id,'received');
 insert into private.withdrawal_mail(request_id,kind) values(r.id,'receipt'),(r.id,'internal');
 return private.withdrawal_public(r);
end $$;
create function public.withdrawal_lookup(p_id uuid,p_access_hash text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r private.withdrawal_requests;begin
 select * into r from private.withdrawal_requests where id=p_id and access_hash=p_access_hash;
 if not found then return null;end if;return private.withdrawal_public(r);
end $$;
create function public.withdrawal_verify(p_id uuid,p_verify_hash text) returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.withdrawal_requests;begin
 select * into r from private.withdrawal_requests where id=p_id for update;
 if not found or r.verify_hash is distinct from p_verify_hash or r.verified_at is not null or r.verify_until<clock_timestamp() then raise exception 'invalid_or_expired' using errcode='22023';end if;
 update private.withdrawal_requests set verified_at=clock_timestamp(),version=version+1 where id=p_id returning * into r;
 insert into private.withdrawal_history(request_id,action) values(p_id,'email_verified');return private.withdrawal_public(r)||jsonb_build_object('identity_verified',true);
end $$;
-- Corrections append a row. The original is the stable identity and each
-- corrected snapshot is ordered by the serialized case version, not wall-clock time.
create index withdrawal_evidence_corrections on private.withdrawal_history(corrects_evidence_id,action_version desc)
 where corrects_evidence_id is not null;
create unique index withdrawal_measure_fulfilled_once on private.withdrawal_history(measure_id)
 where action='record_fulfillment';
create function private.withdrawal_current_evidence(p_id uuid)
returns table(id uuid, action text, effective_at timestamptz, recorded_at timestamptz,
 corrected_at timestamptz, measure_id uuid, material_required boolean, evidence text,
 purpose text, resolution_version text, return_status text, action_version integer)
language sql stable set search_path='' as $$
 select e.id,e.action,coalesce(c.effective_at,e.effective_at),e.at,c.at,e.measure_id,
        coalesce(c.material_required,e.material_required),
        coalesce(c.details->>'evidence',e.details->>'evidence',e.details->>'reason'),e.details->>'purpose',e.details->>'resolution_version',e.details->>'return_status',e.action_version
 from private.withdrawal_history e left join lateral (
   select h.effective_at,h.at,h.material_required,h.details from private.withdrawal_history h
   where h.corrects_evidence_id=e.id order by h.action_version desc limit 1
 ) c on true
 where e.request_id=p_id and e.action in ('record_measures','record_fulfillment','manual_communication','return');
$$;
revoke all on function private.withdrawal_current_evidence(uuid) from public,anon,authenticated,service_role;
-- Administrative evidence is independent of the workflow state. Only receipt
-- communication and concrete measures are measured against the initial 24h.
create function private.withdrawal_followup(r private.withdrawal_requests)
returns jsonb language sql stable set search_path='' as $$
 with deadline as (
   select private.withdrawal_first_received(r) + interval '24 hours' as due
 ), receipt as (
   select * from private.withdrawal_mail where request_id=r.id and kind='receipt' order by revision desc limit 1
 ), resolution as (
   select * from private.withdrawal_mail where request_id=r.id and kind='resolution' order by revision desc limit 1
 ), active_evidence as materialized (
   select * from private.withdrawal_current_evidence(r.id)
 ), history as (
   select min(effective_at) filter (where action='manual_communication' and purpose='receipt') as alt_code,
          min(effective_at) filter (where action='manual_communication' and purpose='resolution'
                          and resolution_version=(select revision::text from resolution)) as alt_resolution,
          min(effective_at) filter (where action in ('record_measures','return')) as measures,
          count(*) filter (where action='record_measures' and not material_required)>0 as no_further_work,
          max(effective_at) filter (where action='record_fulfillment') as fulfilled,
          coalesce(array_agg(id order by id) filter (where action='record_measures' and material_required
              and not exists(select 1 from active_evidence f where f.measure_id=e.id)),array[]::uuid[]) as pending_ids
     from active_evidence e
 ), order_finance as materialized (
   -- PR14 owns the order balance, including cancellations, overpayments and reversals.
   select case when r.order_id is not null then private.checkout_financial_summary(r.order_id,false) end as summary
 ), linked_work as (
   select r.return_status='coordinated' as return_pending,
          coalesce((summary->>'refund_due')::numeric>0,false) as order_refund_pending,
          -- PR14 does not allocate outgoing transfers to individual authorizations.
          -- Once money has been returned, only attribute a remaining balance when
          -- all possible sources are authorizations linked to this specific case.
          case when (summary->>'refund_due')::numeric>0 and (summary->>'authorized')::numeric>0
                 and exists(select 1 from public.orders where id=r.order_id and status<>'Cancelado')
            then coalesce((
              select bool_or(l.movement_id is not null)
                and ((summary->>'refunded')::numeric=0
                     or ((summary->>'overpayment')::numeric=0 and bool_and(l.movement_id is not null)))
              from jsonb_array_elements(summary->'movements') as entry(m)
              left join private.withdrawal_active_links(r.id) l on l.movement_id=(m->>'id')::uuid
              where m->>'kind'='authorized' and (m->>'effective')::boolean
            ),false)
            else false end as refund_pending
   from order_finance
 ), evidence as (
   select due, measures, fulfilled, alt_code, alt_resolution,pending_ids,return_pending,refund_pending,order_refund_pending,no_further_work,
          cardinality(pending_ids)+return_pending::integer+refund_pending::integer as pending_count,
          receipt.status as receipt_status, resolution.status as resolution_status,
          least(alt_code, case when receipt.status='delivered' then receipt.delivery_observed_at end) as code_at,
          coalesce((receipt.status in ('pending','leased') and receipt.last_error is not null) or (receipt.status='manual' and receipt.last_error in ('idempotency_window_exhausted','provider_conflict')),false) as receipt_uncertain,
          coalesce((resolution.status in ('pending','leased') and resolution.last_error is not null) or (resolution.status='manual' and resolution.last_error in ('idempotency_window_exhausted','provider_conflict')),false) as resolution_uncertain,
          coalesce(receipt.status in ('bounced','failed','suppressed','canceled') or (receipt.status='manual' and receipt.last_error='provider_rejected'),false) as failed_code,
          coalesce(resolution.status in ('bounced','failed','suppressed','canceled') or (resolution.status='manual' and resolution.last_error='provider_rejected'),false) as failed_resolution,
          (receipt.tracking_issue is not null or resolution.tracking_issue is not null
           or receipt.provider_event is not distinct from 'complained' or resolution.provider_event is not distinct from 'complained') as provider_attention,
          (resolution.id is not null or r.state in ('resolved','closed')) as resolution_required
     from deadline cross join history cross join linked_work left join receipt on true left join resolution on true
 ), obligations as (
   select *, (code_at is null or measures is null) as initial_pending,
          (resolution_required and alt_resolution is null and resolution_status is distinct from 'delivered') as resolution_pending
     from evidence
 ), attention as (
   select *, ((failed_code or receipt_uncertain) and alt_code is null)
      or ((failed_resolution or resolution_uncertain) and alt_resolution is null)
      or ((initial_pending or resolution_pending) and statement_timestamp()>=due-interval '6 hours') as communication_attention
     from obligations
 )
 select jsonb_build_object(
   'material_status',case when pending_count>0 then 'pending' when fulfilled is not null then 'fulfilled'
                          when no_further_work then 'not_required' else 'unassessed' end,
   'material_pending_count',pending_count,'pending_measure_ids',pending_ids,
   'return_pending',return_pending,'refund_pending',refund_pending,'order_refund_pending',order_refund_pending,
   'communication_attention',communication_attention,'provider_attention',provider_attention,
   'deadline_at',due, 'measures_at',measures,
   'fulfilled_at',case when pending_count=0 then fulfilled end,'last_fulfillment_at',fulfilled,
   'alternative_code_at',alt_code, 'alternative_resolution_at',alt_resolution,
   'code_communication',case when alt_code is not null then 'alternative' else coalesce(receipt_status,'pending') end,
   'resolution_communication',case when alt_resolution is not null then 'alternative'
                                   when not resolution_required then 'not_due' else coalesce(resolution_status,'pending') end,
   'delivery_failure',failed_code or failed_resolution,
   'send_unconfirmed',receipt_uncertain or resolution_uncertain,
   'failed_code',failed_code,'failed_resolution',failed_resolution,
   'overdue',statement_timestamp()>=due and initial_pending,
   'deadline_missed',statement_timestamp()>=due and
                     (initial_pending or code_at>due or measures>due),
   'attention_needed',communication_attention or provider_attention or pending_count>0 or order_refund_pending
                      or (fulfilled is null and not no_further_work and (r.state in ('resolved','closed') or r.return_status='received_for_inspection'))
 ) from attention;
$$;
revoke all on function private.withdrawal_followup(private.withdrawal_requests) from public,anon,authenticated,service_role;

create function public.admin_withdrawals(p_search text default '',p_state text default '',p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform private.financial_admin();
 if length(p_search)>180 or p_offset<0 or p_offset>100000 then raise exception 'invalid_filter';end if;
 return (select jsonb_build_object('items',coalesce(jsonb_agg(x),'[]'),'offset',p_offset) from (
 select r.id,r.code,r.email,r.order_hint,r.received_at,r.verified_at,r.state,r.version,
 f.followup, (f.followup->>'attention_needed')::boolean as communication_alert,
 (f.followup->>'overdue')::boolean as overdue_attention
 from private.withdrawal_requests r
 cross join lateral (select private.withdrawal_followup(r) as followup offset 0) f where (p_state='' or r.state=p_state or (p_state='attention' and (f.followup->>'attention_needed')::boolean) or (p_state='overdue' and (f.followup->>'overdue')::boolean)) and (p_search='' or position(lower(p_search) in lower(r.code||' '||r.email||' '||r.order_hint))>0)
 order by communication_alert desc,r.received_at desc,r.id limit 25 offset p_offset) x);
end $$;
create function public.admin_withdrawal_detail(p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin perform private.financial_admin();return (
 select jsonb_build_object('request',to_jsonb(r)-array['access_hash','verify_hash','payload_hash'],
 'followup',private.withdrawal_followup(r),
 'current_evidence',coalesce((select jsonb_agg(to_jsonb(e) order by e.recorded_at,e.id)
   from private.withdrawal_current_evidence(r.id) e),'[]'),
 'history',coalesce((select jsonb_agg(to_jsonb(h) order by at,id) from private.withdrawal_history h where request_id=r.id),'[]'),
 'mail',coalesce((select jsonb_agg(to_jsonb(m)-array['payload','lease'] order by created_at,id) from private.withdrawal_mail m where request_id=r.id),'[]'),
 'financial_links',coalesce((select jsonb_agg(movement_id) from private.withdrawal_active_links(r.id)),'[]'))
 from private.withdrawal_requests r where r.id=p_id);
end $$;
create table private.withdrawal_resolutions(id uuid primary key,request_id uuid not null references private.withdrawal_requests,actor uuid not null,at timestamptz not null default clock_timestamp());
alter table private.withdrawal_resolutions enable row level security;
revoke all on private.withdrawal_resolutions from public,anon,authenticated,service_role;
create trigger withdrawal_resolutions_immutable before update or delete on private.withdrawal_resolutions for each row execute function private.immutable_financial_movement();
create function public.admin_withdrawal_resolve_attempt(p_id uuid,p_operation uuid,p_confirmed boolean) returns text language plpgsql security definer set search_path='' as $$
declare prior private.withdrawal_history;rid uuid;begin
 perform private.financial_admin();if p_operation is null or p_confirmed is distinct from true then raise exception 'confirmation_required';end if;
 perform pg_advisory_xact_lock(hashtextextended('withdrawal-admin:'||p_operation,0));
 select * into prior from private.withdrawal_history where operation_id=p_operation;
 if found then if prior.request_id<>p_id then raise exception 'invalid_operation';end if;return 'recorded';end if;
 select request_id into rid from private.withdrawal_resolutions where id=p_operation;
 if found then if rid<>p_id then raise exception 'invalid_operation';end if;return 'voided';end if;
 perform 1 from private.withdrawal_requests where id=p_id for update;if not found then raise exception 'invalid_request';end if;
 insert into private.withdrawal_resolutions(id,request_id,actor) values(p_operation,p_id,auth.uid());
 insert into private.withdrawal_history(request_id,actor,action,details) values(p_id,auth.uid(),'operation_voided',jsonb_build_object('operation_id',p_operation));return 'voided';
end $$;
create function public.admin_withdrawal_action(p_id uuid,p_version integer,p_operation uuid,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.withdrawal_requests; prior private.withdrawal_history; reason text; h text; oid uuid; mid uuid; linked_case uuid; canonical private.withdrawal_requests;
 effective_time timestamptz; commitment uuid; correction uuid;
 material boolean; current_evidence record; pending_ids uuid[];
begin
 perform private.financial_admin();
 if p_operation is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>14000 or (p_data-array['reason','canonical_code','order_id','identity_evidence','movement_id','public_text','evidence','return_status','email_confirmed','purpose','effective_at','material_required','evidence_id','measure_id'])<>'{}'::jsonb then raise exception 'invalid_action';end if;
 reason:=btrim(p_data->>'reason');if reason is null or length(reason) not between 3 and 2000 then raise exception 'reason_required';end if;
 h:=encode(extensions.digest(jsonb_build_array(p_id,p_action,p_data)::text,'sha256'),'hex');
 perform pg_advisory_xact_lock(hashtextextended('withdrawal-admin:'||p_operation,0));
 if exists(select 1 from private.withdrawal_resolutions where id=p_operation) then raise exception 'operation_voided';end if;
 select * into prior from private.withdrawal_history where operation_id=p_operation;
 if found then if prior.request_id<>p_id or prior.payload_hash<>h then raise exception 'operation_conflict';end if;return public.admin_withdrawal_detail(p_id);end if;
 select * into r from private.withdrawal_requests where id=p_id for update;
 if not found or r.version is distinct from p_version then raise exception 'version_conflict' using errcode='PT409';end if;
 if (p_data ? 'effective_at' and p_action not in ('manual_communication','record_measures','record_fulfillment','correct_evidence','return'))
 or (p_data ? 'material_required' and p_action not in ('record_measures','correct_evidence'))
 or (p_data ? 'evidence_id' and p_action<>'correct_evidence')
 or (p_data ? 'measure_id' and p_action<>'record_fulfillment') then raise exception 'invalid_evidence_fields'; end if;
 if p_action in ('manual_communication','record_measures','record_fulfillment','correct_evidence','return') then
   if p_data ? 'effective_at' then
     if jsonb_typeof(p_data->'effective_at') is distinct from 'string'
        or (p_data->>'effective_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
     then raise exception 'invalid_effective_at' using errcode='22023';end if;
     effective_time:=(p_data->>'effective_at')::timestamptz;
   elsif p_action='correct_evidence' then raise exception 'effective_at_required';
   else effective_time:=clock_timestamp();end if;
   if effective_time>clock_timestamp() or effective_time<private.withdrawal_first_received(r)
   then raise exception 'invalid_effective_at' using errcode='22023';end if;
   if p_data ? 'material_required' and jsonb_typeof(p_data->'material_required') is distinct from 'boolean'
   then raise exception 'invalid_material_requirement';end if;
 end if;
 if p_action='processing' and r.state='received' then
 update private.withdrawal_requests set state='processing' where id=p_id;
 elsif p_action='verify_assisted' and r.verified_at is null and r.state in ('received','processing') then
 if p_data->'email_confirmed' is distinct from 'true'::jsonb or length(btrim(coalesce(p_data->>'evidence',''))) not between 20 and 2000 then raise exception 'received_email_evidence_required';end if;
 update private.withdrawal_requests set verified_at=clock_timestamp() where id=p_id;
 elsif p_action='relate_duplicate' then
  -- A human reviews two actual cases. Neither tracking credential gains access to the other.
  select * into canonical from private.withdrawal_requests
   where code=upper(btrim(p_data->>'canonical_code')) for update;
  if not found or canonical.id=r.id or r.canonical_request_id is not null
    or canonical.canonical_request_id is not null or r.verified_at is null or canonical.verified_at is null
    or exists(select 1 from private.withdrawal_requests where canonical_request_id=r.id)
    or (r.order_id is not null and canonical.order_id is distinct from r.order_id)
    or exists(select 1 from private.withdrawal_active_links(r.id))
    or length(btrim(coalesce(p_data->>'evidence',''))) not between 20 and 2000
  then raise exception 'duplicate_evidence_or_links_require_review';end if;
  update private.withdrawal_requests set canonical_request_id=canonical.id where id=r.id;
 elsif p_action='unlink_duplicate' then
  if not exists(select 1 from private.withdrawal_requests where id=r.canonical_request_id and code=upper(btrim(p_data->>'canonical_code')))
  then raise exception 'wrong_current_link';end if;
  update private.withdrawal_requests set canonical_request_id=null where id=r.id;
 elsif p_action='unlink_order' then
  if r.order_id is null or r.order_id is distinct from (p_data->>'order_id')::uuid then raise exception 'wrong_current_link';end if;
  if exists(select 1 from private.withdrawal_active_links(r.id)) then raise exception 'unlink_movements_first';end if;
  update private.withdrawal_requests set order_id=null where id=r.id;
 elsif p_action='link_order' and r.canonical_request_id is null then
 oid:=(p_data->>'order_id')::uuid;
 if r.verified_at is null or r.order_id is not null or not exists(select 1 from public.orders where id=oid) then raise exception 'identity_or_order_required';end if;
 if not exists(select 1 from public.orders where id=oid and lower(btrim(customer_email))=r.email) and length(btrim(coalesce(p_data->>'identity_evidence','')))<20 then raise exception 'independent_identity_evidence_required';end if;
 update private.withdrawal_requests set order_id=oid where id=p_id;
 elsif p_action='unlink_movement' then
  mid:=(p_data->>'movement_id')::uuid;
  perform pg_advisory_xact_lock(hashtextextended('withdrawal-movement:'||mid,0));
  if not exists(select 1 from private.withdrawal_active_links(r.id) l where l.movement_id=mid)
  then raise exception 'wrong_current_link';end if;
  insert into private.withdrawal_financial_links(movement_id,request_id,actor,linked) values(mid,r.id,auth.uid(),false);
 elsif p_action='link_movement' and r.canonical_request_id is null then
 mid:=(p_data->>'movement_id')::uuid;
 if r.order_id is null or not exists(select 1 from private.checkout_financial_movements where id=mid and order_id=r.order_id) then raise exception 'movement_order_mismatch';end if;
 perform pg_advisory_xact_lock(hashtextextended('withdrawal-movement:'||mid,0));
 select case when l.linked then l.request_id end into linked_case
 from private.withdrawal_financial_links l where l.movement_id=mid order by l.sequence_no desc limit 1;
 if linked_case is not null then raise exception 'movement_already_linked' using errcode='23505';end if;
 insert into private.withdrawal_financial_links(movement_id,request_id,actor) values(mid,p_id,auth.uid());
 elsif p_action='return' and r.order_id is not null and p_data->>'return_status' in ('coordinated','received_for_inspection') then
 if exists(select 1 from private.withdrawal_current_evidence(p_id) step
   where step.action='return' and step.effective_at>effective_time) then raise exception 'out_of_sequence_return_time';end if;
 update private.withdrawal_requests set return_status=p_data->>'return_status' where id=p_id;
 elsif p_action='resolve' and r.state in ('received','processing') then
 if r.verified_at is null or length(btrim(coalesce(p_data->>'public_text',''))) not between 3 and 2000 then raise exception 'identity_and_public_response_required';end if;
 update private.withdrawal_requests set state='resolved',resolution=btrim(p_data->>'public_text') where id=p_id;
 insert into private.withdrawal_mail(request_id,kind,revision,public_text) values(p_id,'resolution',r.version+1,btrim(p_data->>'public_text'));
 elsif p_action='close' and r.state='resolved' then
 if private.withdrawal_followup(r)->>'resolution_communication' not in ('delivered','alternative') then
   raise exception 'communication_required';
 end if;
 update private.withdrawal_requests set state='closed' where id=p_id;
 elsif p_action='manual_communication' then
 if coalesce(p_data->>'purpose','') not in ('receipt','resolution')
    or length(btrim(coalesce(p_data->>'evidence',''))) not between 10 and 2000 then
   raise exception 'purpose_and_evidence_required';
 end if;
 if p_data->>'purpose'='resolution' and r.state not in ('resolved','closed') then raise exception 'resolution_required';end if;
 elsif p_action in ('record_measures','record_fulfillment') then
 if length(btrim(coalesce(p_data->>'evidence',''))) not between 10 and 2000 then raise exception 'material_evidence_required';end if;
 if p_action='record_measures' then
   material:=coalesce((p_data->>'material_required')::boolean,true);
 else
   select array_agg(e.id) into pending_ids from private.withdrawal_current_evidence(p_id) e
    where e.action='record_measures' and e.material_required and not exists
    (select 1 from private.withdrawal_history f where f.measure_id=e.id and f.action='record_fulfillment');
   commitment:=(p_data->>'measure_id')::uuid;
   if commitment is null and cardinality(pending_ids)=1 then commitment:=pending_ids[1];end if;
   if commitment is null or not coalesce(commitment=any(pending_ids),false) then raise exception 'pending_measures_required';end if;
   if effective_time < (select e.effective_at from private.withdrawal_current_evidence(p_id) e where e.id=commitment)
   then raise exception 'fulfillment_precedes_measure';end if;
 end if;
 elsif p_action='correct_evidence' then
   if (p_data-array['reason','evidence_id','effective_at','evidence','material_required'])<>'{}'::jsonb
   then raise exception 'invalid_correction_fields';end if;
   correction:=(p_data->>'evidence_id')::uuid;
   select * into current_evidence from private.withdrawal_current_evidence(p_id) e where e.id=correction;
   if not found or length(btrim(coalesce(p_data->>'evidence',''))) not between 10 and 2000
   then raise exception 'original_evidence_required';end if;
   if p_data ? 'material_required' and current_evidence.action<>'record_measures'
   then raise exception 'invalid_material_requirement';end if;
   if current_evidence.action='return' and exists(select 1 from private.withdrawal_current_evidence(p_id) step
     where step.action='return' and ((step.action_version<current_evidence.action_version and step.effective_at>effective_time)
       or (step.action_version>current_evidence.action_version and step.effective_at<effective_time)))
   then raise exception 'out_of_sequence_return_time';end if;
   material:=coalesce((p_data->>'material_required')::boolean,current_evidence.material_required);
   if current_evidence.action='record_measures' and exists(select 1 from private.withdrawal_current_evidence(p_id) f
       where f.measure_id=correction and (not material or effective_time>f.effective_at))
   then raise exception 'correction_conflicts_with_fulfillment';end if;
   if current_evidence.action='record_fulfillment' and effective_time <
      (select e.effective_at from private.withdrawal_current_evidence(p_id) e where e.id=current_evidence.measure_id)
   then raise exception 'fulfillment_precedes_measure';end if;
 else raise exception 'invalid_transition';end if;
 update private.withdrawal_requests set version=version+1 where id=p_id;
 insert into private.withdrawal_history(request_id,actor,action,effective_at,measure_id,corrects_evidence_id,material_required,action_version,details,operation_id,payload_hash)
 values(p_id,auth.uid(),p_action,effective_time,commitment,correction,material,r.version+1,p_data||jsonb_build_object('resolution_version',(select max(revision) from private.withdrawal_mail where request_id=p_id and kind='resolution')),p_operation,h);
 return public.admin_withdrawal_detail(p_id);
end $$;
-- Email work is a separate lease-based queue; no commercial queues or cron changed.
create function public.withdrawal_mail_claim() returns jsonb language plpgsql security definer set search_path='' as $$
declare m private.withdrawal_mail; jobs jsonb:='[]'; r private.withdrawal_requests;begin
 -- Independent alert identities allow a later recipient failure to alert again
 -- even after the initial deadline reminder. No case-state filter is applied.
 insert into private.withdrawal_mail(request_id,kind,revision)
 select req.id,'alert',alert.revision
 from private.withdrawal_requests req
 cross join lateral (select private.withdrawal_followup(req) as f offset 0) evidence
 cross join lateral (values
   (1,(f->>'communication_attention')::boolean and clock_timestamp()>=(f->>'deadline_at')::timestamptz-interval '6 hours'),
   (2,(f->>'failed_code')::boolean and f->>'alternative_code_at' is null),
   (3,(f->>'failed_resolution')::boolean and f->>'alternative_resolution_at' is null)
 ) as alert(revision,required)
 where alert.required
 on conflict(request_id,kind,revision) do nothing;
 for m in select * from private.withdrawal_mail where (status='pending' and next_at<=clock_timestamp()) or (status='leased' and lease_until<clock_timestamp()) order by created_at,id for update skip locked limit 10 loop
 if m.first_attempt is not null and clock_timestamp()-m.first_attempt>interval '20 hours' then
 update private.withdrawal_mail set status='manual',last_error='idempotency_window_exhausted' where id=m.id;continue;end if;
 update private.withdrawal_mail set status='leased',lease=gen_random_uuid(),lease_until=clock_timestamp()+interval '2 minutes',first_attempt=coalesce(first_attempt,clock_timestamp()),attempts=attempts+1 where id=m.id returning * into m;
 select * into r from private.withdrawal_requests where id=m.request_id;
 jobs:=jobs||jsonb_build_array(jsonb_build_object('id',m.id,'lease',m.lease,'kind',m.kind,'request_id',r.id,'code',r.code,'email',r.email,'origin_channel',r.origin_channel,'received_at',r.received_at,'public_text',m.public_text,'payload',m.payload));
 end loop;return jobs;
end $$;
create function public.withdrawal_mail_prepare(p_id uuid,p_lease uuid,p_payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare m private.withdrawal_mail;begin
 select * into m from private.withdrawal_mail where id=p_id and lease=p_lease and status='leased' and lease_until>clock_timestamp() for update;
 if not found then raise exception 'lease_lost';end if;
 if m.payload is null then update private.withdrawal_mail set payload=p_payload where id=p_id returning * into m;end if;return m.payload;
end $$;
create function public.withdrawal_mail_finish(p_id uuid,p_lease uuid,p_provider text,p_error text) returns void language plpgsql security definer set search_path='' as $$
begin
 update private.withdrawal_mail set status=case when p_provider is not null then 'accepted' when p_error in ('provider_rejected','provider_conflict') then 'manual' else 'pending' end,provider_id=p_provider,last_error=left(p_error,80),next_at=clock_timestamp()+interval '10 minutes',lease_until=null,lease=null where id=p_id and lease=p_lease and status='leased';
 if not found then raise exception 'lease_lost';end if;
end $$;
create function public.withdrawal_mail_pending_status() returns jsonb language sql security definer set search_path='' as $$
 with due as (select id from private.withdrawal_mail where (status='accepted' or (status='delivered' and kind in ('receipt','resolution'))) and next_at<=clock_timestamp() order by next_at,id for update skip locked limit 20),
 scheduled as (update private.withdrawal_mail m set next_at=clock_timestamp()+case when m.status='delivered' then interval '1 day' else interval '10 minutes' end from due where m.id=due.id returning m.id,m.provider_id)
 select coalesce(jsonb_agg(x),'[]') from scheduled x;
$$;
create function public.withdrawal_mail_status(p_id uuid,p_provider text,p_status text) returns void language plpgsql security definer set search_path='' as $$
declare
 m private.withdrawal_mail;
 next_status text; next_event text; issue text; observation text;
begin
 if p_status is null or p_status not in ('queued','scheduled','sent','delivery_delayed','delivered','complained',
    'opened','clicked','suppressed','canceled','bounced','failed','lookup_unavailable') then
  raise exception 'invalid_status';
 end if;
 select * into m from private.withdrawal_mail
 where id=p_id and provider_id=p_provider and status in ('accepted','delivered') for update;
 if not found then return; end if;

 next_status:=m.status;
 next_event:=m.provider_event;
 if p_status='lookup_unavailable' then
  issue:='lookup_unavailable';
 elsif p_status in ('bounced','failed','suppressed','canceled') then
  next_status:=p_status; next_event:=p_status;
 elsif p_status in ('delivered','complained') then
  -- Resend defines a complaint as delivery to the mail server followed by a spam report.
  next_status:='delivered';
  if next_event is distinct from 'complained' then next_event:=p_status; end if;
 elsif p_status in ('clicked','opened') then
  -- Engagement is neither a delivery timestamp nor evidence of human reading.
  -- Do not retain whether a particular recipient opened or clicked.
  if next_status='accepted' then issue:='delivery_not_observed'; end if;
 elsif next_status='accepted' then
  next_event:=p_status;
 end if;

 if (next_status,next_event,issue) is not distinct from (m.status,m.provider_event,m.tracking_issue) then return; end if;
 update private.withdrawal_mail set status=next_status,provider_event=next_event,tracking_issue=issue,
  delivery_observed_at=case when next_status='delivered' then coalesce(delivery_observed_at,clock_timestamp()) else delivery_observed_at end
 where id=m.id;
 observation:=coalesce(issue,next_event,'tracking_restored');
 insert into private.withdrawal_history(request_id,action,details)
 values(m.request_id,'provider_'||observation,jsonb_build_object('mail_id',m.id,'status',next_status));
end $$;
-- References supplied by the authorized mailbox/channel identify the external message
-- independently from browser UUIDs. Do not derive uniqueness from email or order alone.
create unique index withdrawal_external_source on private.withdrawal_history
 ((details->>'channel'),(details->>'channel_detail'),(details->>'source_ref')) where action='external_intake';
create table private.withdrawal_intake_voids(
 id uuid primary key, actor uuid not null, at timestamptz not null default clock_timestamp()
);
alter table private.withdrawal_intake_voids enable row level security;
revoke all on private.withdrawal_intake_voids from public,anon,authenticated,service_role;
create trigger withdrawal_intake_voids_immutable before update or delete on private.withdrawal_intake_voids
 for each row execute function private.immutable_financial_movement();

create function public.admin_withdrawal_intake_attempt(p_operation uuid,p_void boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare admin_id uuid := auth.uid(); found_case uuid; owner_id uuid;
begin
 perform private.financial_admin();
 if p_operation is null or p_void is null then raise exception 'invalid_operation';end if;
 perform pg_advisory_xact_lock(hashtextextended('withdrawal-admin:'||p_operation,0));
 select h.request_id,h.actor into found_case,owner_id from private.withdrawal_history h
  where h.operation_id=p_operation and h.action='external_intake';
 if found then
  if owner_id is distinct from admin_id then raise exception 'invalid_operation';end if;
  return jsonb_build_object('status','recorded','request_id',found_case);
 end if;
 select actor into owner_id from private.withdrawal_intake_voids where id=p_operation;
 if found then
  if owner_id is distinct from admin_id then raise exception 'invalid_operation';end if;
  return jsonb_build_object('status','voided');
 end if;
 if p_void then
  insert into private.withdrawal_intake_voids(id,actor) values(p_operation,admin_id);
  return jsonb_build_object('status','voided');
 end if;
 return jsonb_build_object('status','unknown');
end $$;

create function public.admin_withdrawal_intake(
 p_operation uuid,p_received_at timestamptz,p_channel text,p_source_ref text,p_email text,
 p_order_hint text,p_evidence text,p_reason text,p_existing_code text,p_independent boolean,
 p_version integer,p_channel_detail text default ''
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 admin_id uuid := auth.uid(); normalized_email text := lower(btrim(p_email));
 source_ref text := btrim(p_source_ref); existing_code text := upper(btrim(coalesce(p_existing_code,'')));
 channel_detail text := lower(btrim(coalesce(p_channel_detail,''))); note jsonb; fingerprint text;
 prior private.withdrawal_history; r private.withdrawal_requests; candidate boolean;
begin
 perform private.financial_admin();
 if p_operation is null or p_received_at is null or not isfinite(p_received_at) or p_received_at>clock_timestamp()
  or p_channel is null or p_channel not in ('email','other_authorized')
  or (p_channel='email' and channel_detail<>'')
  or (p_channel='other_authorized' and length(channel_detail) not between 8 and 180)
  or source_ref is null or length(source_ref) not between 3 and 240 or source_ref~'[[:cntrl:]]'
  or normalized_email is null or length(normalized_email)>180 or normalized_email!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  or p_order_hint is null or length(p_order_hint)>100
  or p_evidence is null or length(btrim(p_evidence)) not between 10 and 2000
  or p_reason is null or length(btrim(p_reason)) not between 3 and 2000 or p_independent is null
  or (existing_code<>'' and (p_independent or p_version is null))
  or (existing_code='' and p_version is not null)
 then raise exception 'invalid_intake' using errcode='22023';end if;
 note:=jsonb_build_object('external_received_at',to_char(p_received_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'channel',p_channel,'channel_detail',channel_detail,'source_ref',source_ref,
  'evidence',btrim(p_evidence),'reason',btrim(p_reason),'independent',p_independent);
 fingerprint:=encode(extensions.digest(jsonb_build_array(note,normalized_email,btrim(p_order_hint),existing_code)::text,'sha256'),'hex');
 perform pg_advisory_xact_lock(hashtextextended('withdrawal-admin:'||p_operation,0));
 if exists(select 1 from private.withdrawal_intake_voids where id=p_operation) then raise exception 'operation_voided';end if;
 select * into prior from private.withdrawal_history where operation_id=p_operation;
 if found then
  if prior.action<>'external_intake' or prior.actor<>admin_id or prior.payload_hash is distinct from fingerprint
  then raise exception 'operation_conflict';end if;
  return public.admin_withdrawal_detail(prior.request_id);
 end if;
 perform pg_advisory_xact_lock(hashtextextended('withdrawal-contact:'||normalized_email,0));
 if btrim(p_order_hint)<>'' then
  perform pg_advisory_xact_lock(hashtextextended('withdrawal-hint:'||lower(btrim(p_order_hint)),0));
 end if;
 if exists(select 1 from private.withdrawal_history where action='external_intake'
  and details->>'channel'=p_channel and details->>'channel_detail'=channel_detail and details->>'source_ref'=source_ref)
 then raise exception 'external_reference_already_recorded';end if;
 if existing_code<>'' then
  select * into r from private.withdrawal_requests where code=existing_code for update;
  if not found or r.email<>normalized_email then raise exception 'case_or_contact_mismatch';end if;
  if r.version is distinct from p_version then raise exception 'version_conflict' using errcode='PT409';end if;
  update private.withdrawal_requests set version=version+1 where id=r.id;
 else
  select exists(select 1 from private.withdrawal_requests q where q.email=normalized_email or
   (btrim(p_order_hint)<>'' and lower(btrim(q.order_hint))=lower(btrim(p_order_hint)))) into candidate;
  if candidate and not p_independent then raise exception 'duplicate_review_required';end if;
  insert into private.withdrawal_requests(id,email,order_hint,description,received_at,origin_channel,recorded_by,
    access_hash,verify_hash,payload_hash)
  values(gen_random_uuid(),normalized_email,btrim(p_order_hint),'',p_received_at,p_channel,admin_id,
    encode(extensions.gen_random_bytes(32),'hex'),encode(extensions.gen_random_bytes(32),'hex'),fingerprint)
  returning * into r;
  insert into private.withdrawal_mail(request_id,kind) values(r.id,'receipt'),(r.id,'internal');
 end if;
 insert into private.withdrawal_history(request_id,actor,action,details,operation_id,payload_hash)
 values(r.id,admin_id,'external_intake',note,p_operation,fingerprint);
 return public.admin_withdrawal_detail(r.id);
end $$;

-- Explicit ACL allowlist. Defaults do not expose any new table or helper.
revoke all on function private.withdrawal_public(private.withdrawal_requests) from public,anon,authenticated,service_role;
do $$ declare p record;begin
 for p in select oid::regprocedure sig,proname from pg_proc where pronamespace='public'::regnamespace and proname in ('withdrawal_receive','withdrawal_lookup','withdrawal_verify','withdrawal_mail_claim','withdrawal_mail_prepare','withdrawal_mail_finish','admin_withdrawals','admin_withdrawal_detail','admin_withdrawal_action','admin_withdrawal_resolve_attempt','admin_withdrawal_intake','admin_withdrawal_intake_attempt','withdrawal_mail_pending_status','withdrawal_mail_status') loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',p.sig);
 execute format('grant execute on function %s to %I',p.sig,case when p.proname like 'admin_%' then 'authenticated' else 'service_role' end);
 end loop;
end $$;
notify pgrst,'reload schema';
