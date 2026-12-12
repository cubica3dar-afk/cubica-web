-- Installer owns the single transaction, including migration history. No cron activation.
create table private.withdrawal_requests(
 id uuid primary key, code text unique not null default 'ARR-'||upper(encode(extensions.gen_random_bytes(10),'hex')),
 received_at timestamptz not null default clock_timestamp(), email text not null check(length(email)<=180),
 order_hint text not null default '' check(length(order_hint)<=100), description text not null default '' check(length(description)<=1000),
 access_hash text not null check(access_hash~'^[a-f0-9]{64}$'), payload_hash text not null,
 verify_hash text not null check(verify_hash~'^[a-f0-9]{64}$'), verify_until timestamptz not null default clock_timestamp()+interval '7 days',
 verified_at timestamptz, state text not null default 'received' check(state in ('received','processing','resolved','closed')),
 version integer not null default 1, order_id uuid references public.orders(id), resolution text not null default '',
 return_status text not null default 'not_recorded' check(return_status in ('not_recorded','coordinated','received_for_inspection'))
);
create table private.withdrawal_history(
 id uuid primary key default gen_random_uuid(), request_id uuid not null references private.withdrawal_requests,
 at timestamptz not null default clock_timestamp(), actor uuid, action text not null, details jsonb not null default '{}',
 operation_id uuid unique, payload_hash text
);
create table private.withdrawal_financial_links(
 movement_id uuid primary key references private.checkout_financial_movements(id),
 request_id uuid not null references private.withdrawal_requests(id), actor uuid not null, at timestamptz not null default clock_timestamp()
);
create table private.withdrawal_mail(
 id uuid primary key default gen_random_uuid(), request_id uuid not null references private.withdrawal_requests,
 kind text not null check(kind in ('receipt','internal','resolution','alert')), revision integer not null default 1,
 public_text text not null default '', created_at timestamptz not null default clock_timestamp(),
 status text not null default 'pending' check(status in ('pending','leased','accepted','manual','delivered','bounced')),
 attempts integer not null default 0, next_at timestamptz not null default clock_timestamp(),
 first_attempt timestamptz, lease uuid, lease_until timestamptz, provider_id text unique,
 payload jsonb, last_error text, unique(request_id,kind,revision)
);
create table private.withdrawal_limits(key text not null, bucket timestamptz not null, n integer not null, primary key(key,bucket));
create index withdrawal_limit_expiry on private.withdrawal_limits(bucket);
create index withdrawal_received on private.withdrawal_requests(received_at desc,id);
create index withdrawal_mail_pending on private.withdrawal_mail(next_at) where status in ('pending','leased');
create index withdrawal_history_request on private.withdrawal_history(request_id,at);
create index withdrawal_order on private.withdrawal_requests(order_id) where order_id is not null;
do $$ declare t text;begin
 foreach t in array array['withdrawal_requests','withdrawal_history','withdrawal_financial_links','withdrawal_mail','withdrawal_limits'] loop
 execute format('alter table private.%I enable row level security',t);
 execute format('revoke all on private.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;
create trigger withdrawal_history_immutable before update or delete on private.withdrawal_history for each row execute function private.immutable_financial_movement();
create trigger withdrawal_links_immutable before update or delete on private.withdrawal_financial_links for each row execute function private.immutable_financial_movement();
create function private.withdrawal_public(r private.withdrawal_requests) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('code',r.code,'received_at',r.received_at,'identity_verified',r.verified_at is not null,'state',r.state,'resolution',r.resolution);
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
 insert into private.withdrawal_history(request_id,action) values(p_id,'email_verified');return private.withdrawal_public(r);
end $$;
create function public.admin_withdrawals(p_search text default '',p_state text default '',p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform private.financial_admin();
 if length(p_search)>180 or p_offset<0 or p_offset>100000 then raise exception 'invalid_filter';end if;
 return (select jsonb_build_object('items',coalesce(jsonb_agg(x),'[]'),'offset',p_offset) from (
 select r.id,r.code,r.email,r.order_hint,r.received_at,r.verified_at,r.state,r.version,
 exists(select 1 from private.withdrawal_mail m where m.request_id=r.id and m.status in ('pending','leased','manual','bounced') and (clock_timestamp()-r.received_at>interval '18 hours' or m.status in ('manual','bounced'))) communication_alert,
 clock_timestamp()>r.received_at+interval '24 hours' and r.state in ('received','processing') overdue_attention
 from private.withdrawal_requests r where (p_state='' or r.state=p_state) and (p_search='' or position(lower(p_search) in lower(r.code||' '||r.email||' '||r.order_hint))>0)
 order by r.received_at desc,r.id limit 25 offset p_offset) x);
end $$;
create function public.admin_withdrawal_detail(p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin perform private.financial_admin();return (
 select jsonb_build_object('request',to_jsonb(r)-array['access_hash','verify_hash','payload_hash'],
 'history',coalesce((select jsonb_agg(to_jsonb(h) order by at,id) from private.withdrawal_history h where request_id=r.id),'[]'),
 'mail',coalesce((select jsonb_agg(to_jsonb(m)-array['payload','lease'] order by created_at,id) from private.withdrawal_mail m where request_id=r.id),'[]'),
 'financial_links',coalesce((select jsonb_agg(movement_id) from private.withdrawal_financial_links where request_id=r.id),'[]'))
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
declare r private.withdrawal_requests; prior private.withdrawal_history; reason text; h text; oid uuid; mid uuid;
begin
 perform private.financial_admin();
 if p_operation is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>14000 or (p_data-array['reason','order_id','identity_evidence','movement_id','public_text','evidence','return_status','email_confirmed'])<>'{}'::jsonb then raise exception 'invalid_action';end if;
 reason:=btrim(p_data->>'reason');if reason is null or length(reason) not between 3 and 2000 then raise exception 'reason_required';end if;
 h:=encode(extensions.digest(jsonb_build_array(p_id,p_action,p_data)::text,'sha256'),'hex');
 perform pg_advisory_xact_lock(hashtextextended('withdrawal-admin:'||p_operation,0));
 if exists(select 1 from private.withdrawal_resolutions where id=p_operation) then raise exception 'operation_voided';end if;
 select * into prior from private.withdrawal_history where operation_id=p_operation;
 if found then if prior.request_id<>p_id or prior.payload_hash<>h then raise exception 'operation_conflict';end if;return public.admin_withdrawal_detail(p_id);end if;
 select * into r from private.withdrawal_requests where id=p_id for update;
 if not found or r.version is distinct from p_version then raise exception 'version_conflict' using errcode='40001';end if;
 if p_action='processing' and r.state='received' then
 update private.withdrawal_requests set state='processing' where id=p_id;
 elsif p_action='verify_assisted' and r.verified_at is null and r.state in ('received','processing') then
 if p_data->'email_confirmed' is distinct from 'true'::jsonb or length(btrim(coalesce(p_data->>'evidence',''))) not between 20 and 2000 then raise exception 'received_email_evidence_required';end if;
 update private.withdrawal_requests set verified_at=clock_timestamp() where id=p_id;
 elsif p_action='link_order' and r.state in ('received','processing') then
 oid:=(p_data->>'order_id')::uuid;
 if r.verified_at is null or r.order_id is not null or not exists(select 1 from public.orders where id=oid) then raise exception 'identity_or_order_required';end if;
 if not exists(select 1 from public.orders where id=oid and lower(btrim(customer_email))=r.email) and length(btrim(coalesce(p_data->>'identity_evidence','')))<20 then raise exception 'independent_identity_evidence_required';end if;
 update private.withdrawal_requests set order_id=oid where id=p_id;
 elsif p_action='link_movement' then
 mid:=(p_data->>'movement_id')::uuid;
 if r.order_id is null or not exists(select 1 from private.checkout_financial_movements where id=mid and order_id=r.order_id) then raise exception 'movement_order_mismatch';end if;
 insert into private.withdrawal_financial_links(movement_id,request_id,actor) values(mid,p_id,auth.uid());
 elsif p_action='return' and r.order_id is not null and p_data->>'return_status' in ('coordinated','received_for_inspection') then
 update private.withdrawal_requests set return_status=p_data->>'return_status' where id=p_id;
 elsif p_action='resolve' and r.state in ('received','processing') then
 if r.verified_at is null or length(btrim(coalesce(p_data->>'public_text',''))) not between 3 and 2000 then raise exception 'identity_and_public_response_required';end if;
 update private.withdrawal_requests set state='resolved',resolution=btrim(p_data->>'public_text') where id=p_id;
 insert into private.withdrawal_mail(request_id,kind,revision,public_text) values(p_id,'resolution',r.version+1,btrim(p_data->>'public_text'));
 elsif p_action='close' and r.state='resolved' then
 if not exists(select 1 from private.withdrawal_mail where request_id=p_id and kind='resolution' and status in ('accepted','delivered')) and not exists(select 1 from private.withdrawal_history where request_id=p_id and action='manual_communication' and details->>'resolution_version'=(select max(revision)::text from private.withdrawal_mail where request_id=p_id and kind='resolution')) then raise exception 'communication_required';end if;
 update private.withdrawal_requests set state='closed' where id=p_id;
 elsif p_action='manual_communication' then
 if length(btrim(coalesce(p_data->>'evidence','')))<10 then raise exception 'evidence_required';end if;
 else raise exception 'invalid_transition';end if;
 update private.withdrawal_requests set version=version+1 where id=p_id;
 insert into private.withdrawal_history(request_id,actor,action,details,operation_id,payload_hash) values(p_id,auth.uid(),p_action,p_data||jsonb_build_object('resolution_version',(select max(revision) from private.withdrawal_mail where request_id=p_id and kind='resolution')),p_operation,h);
 return public.admin_withdrawal_detail(p_id);
end $$;
-- Email work is a separate lease-based queue; no commercial queues or cron changed.
create function public.withdrawal_mail_claim() returns jsonb language plpgsql security definer set search_path='' as $$
declare m private.withdrawal_mail; jobs jsonb:='[]'; r private.withdrawal_requests;begin
 insert into private.withdrawal_mail(request_id,kind)
 select req.id,'alert' from private.withdrawal_requests req where req.state in ('received','processing') and req.received_at<clock_timestamp()-interval '18 hours'
 on conflict(request_id,kind,revision) do nothing;
 for m in select * from private.withdrawal_mail where (status='pending' and next_at<=clock_timestamp()) or (status='leased' and lease_until<clock_timestamp()) order by created_at,id for update skip locked limit 10 loop
 if m.first_attempt is not null and clock_timestamp()-m.first_attempt>interval '20 hours' then
 update private.withdrawal_mail set status='manual',last_error='idempotency_window_exhausted' where id=m.id;continue;end if;
 update private.withdrawal_mail set status='leased',lease=gen_random_uuid(),lease_until=clock_timestamp()+interval '2 minutes',first_attempt=coalesce(first_attempt,clock_timestamp()),attempts=attempts+1 where id=m.id returning * into m;
 select * into r from private.withdrawal_requests where id=m.request_id;
 jobs:=jobs||jsonb_build_array(jsonb_build_object('id',m.id,'lease',m.lease,'kind',m.kind,'request_id',r.id,'code',r.code,'email',r.email,'received_at',r.received_at,'public_text',m.public_text,'payload',m.payload));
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
 update private.withdrawal_mail set status=case when p_provider is not null then 'accepted' else 'pending' end,provider_id=p_provider,last_error=left(p_error,80),next_at=clock_timestamp()+interval '10 minutes',lease_until=null,lease=null where id=p_id and lease=p_lease and status='leased';
 if not found then raise exception 'lease_lost';end if;
end $$;
create function public.withdrawal_mail_pending_status() returns jsonb language sql security definer set search_path='' as $$
 with due as (select id from private.withdrawal_mail where status='accepted' and next_at<=clock_timestamp() order by next_at,id for update skip locked limit 20),
 scheduled as (update private.withdrawal_mail m set next_at=clock_timestamp()+interval '10 minutes' from due where m.id=due.id returning m.id,m.provider_id)
 select coalesce(jsonb_agg(x),'[]') from scheduled x;
$$;
create function public.withdrawal_mail_status(p_id uuid,p_provider text,p_status text) returns void language plpgsql security definer set search_path='' as $$
declare rid uuid;begin
 if p_status not in ('delivered','bounced') then raise exception 'invalid_status';end if;
 update private.withdrawal_mail set status=p_status where id=p_id and provider_id=p_provider and status='accepted' returning request_id into rid;
 if found then insert into private.withdrawal_history(request_id,action,details) values(rid,'provider_'||p_status,jsonb_build_object('mail_id',p_id));end if;
end $$;
-- Explicit ACL allowlist. Defaults do not expose any new table or helper.
revoke all on function private.withdrawal_public(private.withdrawal_requests) from public,anon,authenticated,service_role;
do $$ declare p record;begin
 for p in select oid::regprocedure sig,proname from pg_proc where pronamespace='public'::regnamespace and proname in ('withdrawal_receive','withdrawal_lookup','withdrawal_verify','withdrawal_mail_claim','withdrawal_mail_prepare','withdrawal_mail_finish','admin_withdrawals','admin_withdrawal_detail','admin_withdrawal_action','admin_withdrawal_resolve_attempt','withdrawal_mail_pending_status','withdrawal_mail_status') loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',p.sig);
 execute format('grant execute on function %s to %I',p.sig,case when p.proname like 'admin_%' then 'authenticated' else 'service_role' end);
 end loop;
end $$;
notify pgrst,'reload schema';
