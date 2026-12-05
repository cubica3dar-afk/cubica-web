-- Local-only candidate. No historical comments, orders or analytics are rewritten.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

create function private.public_text_has_contact(p_text text) returns boolean
language plpgsql immutable set search_path='' as $$
declare t text:=normalize(coalesce(p_text,''),NFKC); m text[]; candidate text; digits text;
begin
 t:=regexp_replace(t,U&'[\200B\200C\200D\2060\FEFF]','','g');
 t:=regexp_replace(t,'[[:space:]]+',' ','g');
 if t ~* '[[:alnum:]_.%+!\-]+[[:space:]]*@[[:space:]]*[[:alnum:].\-]+\.[[:alpha:]]{2,}' then return true; end if;
 for m in select regexp_matches(t,'(^|[^[:alnum:]])(\+?[0-9][0-9 ()./\-]{5,}[0-9])([^[:alnum:]]|$)','g') loop
  candidate:=btrim(m[2]);
  -- Dates are legitimate opinion text; this is deliberately not a perfect PII detector.
  if candidate ~ '^([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}/[0-9]{1,2}/[0-9]{4})$' then continue; end if;
  digits:=regexp_replace(candidate,'[^0-9]','','g');
  if length(digits) between 8 and 15 then return true; end if;
 end loop;
 return false;
end;
$$;
revoke all on function private.public_text_has_contact(text) from public,anon,authenticated,service_role;

create table private.community_public_profiles(
 user_id uuid primary key references auth.users(id) on delete cascade,
 public_alias text not null check(char_length(public_alias) between 2 and 60 and public_alias !~ '[[:cntrl:]<>]' and not private.public_text_has_contact(public_alias)),
 version bigint not null default 1 check(version>0),updated_at timestamptz not null default now()
);
alter table private.community_public_profiles enable row level security;
revoke all on private.community_public_profiles from public,anon,authenticated,service_role;

create function public.get_my_community_alias() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r private.community_public_profiles;
begin
 if auth.uid() is null then raise exception 'Iniciá sesión' using errcode='42501'; end if;
 select * into r from private.community_public_profiles where user_id=auth.uid();
 return jsonb_build_object('alias',coalesce(r.public_alias,''),'version',coalesce(r.version,0));
end;
$$;
create function public.set_my_community_alias(p_alias text,p_expected_version bigint) returns jsonb language plpgsql security definer set search_path='' as $$
declare v text:=btrim(p_alias); r private.community_public_profiles;
begin
 perform private.assert_community_participation_allowed();
 if v is null or char_length(v) not between 2 and 60 or v ~ '[[:cntrl:]<>]' or private.public_text_has_contact(v) then
  raise exception 'Elegí un alias de 2 a 60 caracteres sin correo, teléfono ni datos personales' using errcode='22023';
 end if;
 if p_expected_version is null or p_expected_version<0 then raise exception 'Versión inválida' using errcode='22023'; end if;
 if p_expected_version=0 then
  insert into private.community_public_profiles(user_id,public_alias) values(auth.uid(),v) on conflict do nothing returning * into r;
 else
  update private.community_public_profiles set public_alias=v,version=version+1,updated_at=now()
   where user_id=auth.uid() and version=p_expected_version returning * into r;
 end if;
 if r.user_id is null then raise exception 'El alias cambió. Volvé a cargarlo antes de guardar' using errcode='40001'; end if;
 return jsonb_build_object('alias',r.public_alias,'version',r.version);
end;
$$;
revoke all on function public.get_my_community_alias(),public.set_my_community_alias(text,bigint) from public,anon,authenticated,service_role;
grant execute on function public.get_my_community_alias(),public.set_my_community_alias(text,bigint) to authenticated;

-- Defense for every insertion/body edit, including future alternate write routes.
-- Moderating an existing record without changing its body remains possible.
create function private.guard_community_contact() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' and new.body is not distinct from old.body then return new; end if;
 if private.public_text_has_contact(new.body) then raise exception 'No publiques correos ni teléfonos en opiniones o respuestas' using errcode='22023'; end if;
 return new;
end;
$$;
revoke all on function private.guard_community_contact() from public,anon,authenticated,service_role;
create trigger community_contact_guard before insert or update of body on private.community_comments for each row execute function private.guard_community_contact();

create or replace function private.validate_community_body(p_body text)
returns text language plpgsql stable security definer set search_path='' as $$
declare
  v_body text:=btrim(coalesce(p_body,''));
  v_normalized text;
  v_term private.community_forbidden_terms;
begin
  if char_length(v_body) not between 1 and 2000 or v_body !~ '[^[:space:]]' then
    raise exception 'Escribí entre 1 y 2000 caracteres';
  end if;
  if coalesce((select s.block_links from private.community_settings s where s.singleton),true)
    and private.community_contains_link(v_body) then
    raise exception 'No se permiten enlaces en Comunidad' using errcode='22023';
  end if;
  v_normalized:=private.community_normalize_text(v_body);
  for v_term in
    select * from private.community_forbidden_terms t where t.active order by t.id
  loop
    if (v_term.whole_word and position(' '||v_term.normalized_expression||' ' in ' '||v_normalized||' ')>0)
      or (not v_term.whole_word and position(v_term.normalized_expression in v_normalized)>0) then
      raise exception 'El contenido incluye una expresión no permitida' using errcode='22023';
    end if;
  end loop;
  if private.public_text_has_contact(v_body) then raise exception 'No publiques correos ni teléfonos en opiniones o respuestas' using errcode='22023'; end if;
  return v_body;
end;
$$;

create or replace function private.get_product_community(
  p_product_id text,p_parent_id bigint default null,p_before_id bigint default null,p_limit integer default 10
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare lim integer:=greatest(1,least(coalesce(p_limit,10),20)); result jsonb; restricted boolean:=false;
begin
  if not exists(select 1 from public.products where id=p_product_id and active and published) then raise exception 'Producto no disponible'; end if;
  if p_parent_id is not null and not exists(
    select 1 from private.community_comments
    where id=p_parent_id and product_id=p_product_id and parent_id is null
      and status='published' and coalesce(deletion_kind,'')<>'admin'
  ) then raise exception 'Comentario no disponible'; end if;
  if auth.uid() is not null then restricted:=private.community_participation_blocked(auth.uid()); end if;
  with selected as (
    select c.* from private.community_comments c
    where c.product_id=p_product_id and c.parent_id is not distinct from p_parent_id
      and c.status='published' and coalesce(c.deletion_kind,'')<>'admin'
      and (c.deleted_at is null or (
        c.parent_id is null and exists(
          select 1 from private.community_comments r
          where r.parent_id=c.id and r.status='published' and r.deleted_at is null
            and coalesce(r.deletion_kind,'')<>'admin'
        )
      ))
      and (p_before_id is null or c.id<p_before_id)
    order by c.id desc limit lim+1
  ), page as(select * from selected order by id desc limit lim),
  likes as(
    select l.comment_id,count(*) n,bool_or(l.user_id=auth.uid()) mine
    from private.comment_likes l join page c on c.id=l.comment_id group by l.comment_id
  ), replies as(
    select c.parent_id,count(*) n from private.community_comments c join page p on p.id=c.parent_id
    where c.status='published' and c.deleted_at is null and coalesce(c.deletion_kind,'')<>'admin'
    group by c.parent_id
  ), verified as(
    select distinct o.user_id from public.orders o join public.order_items i on i.order_id=o.id
    where o.origin='store' and o.status='Entregado' and i.product_id=p_product_id
      and o.user_id in(select user_id from page)
  )
  select jsonb_build_object(
    'comments',coalesce(jsonb_agg(jsonb_build_object(
      'id',c.id,'parent_id',c.parent_id,
      'body',case when c.deleted_at is null then c.body end,
      'deleted',c.deleted_at is not null,'created_at',c.created_at,'edited_at',c.edited_at,
      'author',case when c.deleted_at is null then private.community_identity(p.public_alias,coalesce(u.raw_user_meta_data->>'avatar_url',u.raw_user_meta_data->>'picture')) end,
      'is_owner',c.deleted_at is null and c.user_id=auth.uid(),
      'verified_purchase',c.deleted_at is null and v.user_id is not null,
      'likes',case when c.deleted_at is null then coalesce(l.n,0) else 0 end,
      'my_like',c.deleted_at is null and coalesce(l.mine,false),
      'reply_count',coalesce(r.n,0),
      'can_edit',not restricted and c.deleted_at is null and c.status='published'
        and c.user_id=auth.uid() and not exists(select 1 from private.community_comments child where child.parent_id=c.id)
    ) order by c.id desc),'[]'::jsonb),
    'has_more',(select count(*)>lim from selected),
    'next_cursor',(select min(id) from page)
  ) into result
  from page c
  left join private.community_public_profiles p on p.user_id=c.user_id
  left join auth.users u on u.id=c.user_id
  left join likes l on l.comment_id=c.id
  left join replies r on r.parent_id=c.id
  left join verified v on v.user_id=c.user_id;
  return result||jsonb_build_object(
    'product_likes',(select count(*) from private.product_reactions where product_id=p_product_id and reaction=1),
    'my_reaction',coalesce((select reaction from private.product_reactions where product_id=p_product_id and user_id=auth.uid()),0),
    'participation_restricted',restricted
  );
end;
$$;

create or replace function public.track_public_event(p_event_name text,p_product_id text default null,p_session_id text default null,p_metadata jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare m jsonb:=coalesce(p_metadata,'{}'::jsonb); allowed text[]; k text; n numeric; pid text:=nullif(p_product_id,'');
begin
 case p_event_name
  when 'page_view' then allowed:=array['section'];
  when 'product_view' then allowed:=array[]::text[];
  when 'add_to_cart' then allowed:=array['qty','price'];
  when 'checkout_started' then allowed:=array['items'];
  when 'purchase' then allowed:=array['order_number','total','units'];
  else raise exception 'Evento no permitido' using errcode='22023';
 end case;
 if jsonb_typeof(m)<>'object' or octet_length(m::text)>2048 then raise exception 'Metadatos inválidos' using errcode='22023'; end if;
 for k in select jsonb_object_keys(m) loop
  if not k=any(allowed) then raise exception 'Campo de analítica no permitido' using errcode='22023'; end if;
 end loop;
 if p_session_id is not null and (char_length(p_session_id)>120 or p_session_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') then raise exception 'Sesión analítica inválida' using errcode='22023'; end if;
 if p_event_name in ('product_view','add_to_cart') then
  if pid is null or char_length(pid)>120 or not exists(select 1 from public.products where id=pid and active and published) then raise exception 'Producto no disponible' using errcode='22023'; end if;
 elsif pid is not null then raise exception 'Producto no permitido para este evento' using errcode='22023'; end if;
 if p_event_name='page_view' then
  if not m ? 'section' or jsonb_typeof(m->'section')<>'string' or m->>'section' not in ('store','product','cart','checkout','login','home') then raise exception 'Sección inválida' using errcode='22023'; end if;
 end if;
 foreach k in array allowed loop
  if k in ('qty','price','items','total','units') then
   if not m ? k or jsonb_typeof(m->k)<>'number' then raise exception 'Métrica numérica requerida' using errcode='22023'; end if;
   n:=(m->>k)::numeric;
   if n<0 or n>1000000000000 or (k in ('qty','items','units') and (n<1 or n<>trunc(n) or n>1000000)) then raise exception 'Métrica fuera de rango' using errcode='22023'; end if;
  end if;
 end loop;
 if p_event_name='purchase' and (not m ? 'order_number' or jsonb_typeof(m->'order_number')<>'string' or m->>'order_number' !~ '^CUB-[0-9]{8}-[0-9]{4,12}$') then raise exception 'Número de pedido inválido' using errcode='22023'; end if;
 insert into public.analytics_events(event_name,product_id,session_id,metadata) values(p_event_name,pid,p_session_id,m);
end;
$$;
revoke all on function public.track_public_event(text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.track_public_event(text,text,text,jsonb) to anon,authenticated;
commit;
