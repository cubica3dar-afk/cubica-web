begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
-- Public boolean only. Missing singleton fails closed. No administrative metadata.
create function public.get_checkout_availability() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select not closed from private.checkout_maintenance where singleton = true),false);
$$;
revoke all on function public.get_checkout_availability() from public,anon,authenticated;
grant execute on function public.get_checkout_availability() to anon,authenticated;
notify pgrst, 'reload schema';
commit;
