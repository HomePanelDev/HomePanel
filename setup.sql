-- HomePanel cloud schema: run once in your own Supabase SQL Editor.
-- No service-role/secret key is needed. All tables are owner-scoped with RLS.
begin;
create table if not exists public.hp_panels (
  id uuid primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  state jsonb not null default '{}'::jsonb check (jsonb_typeof(state)='object' and octet_length(state::text)<=16000),
  last_seen timestamptz not null default now(),
  unique(owner,id)
);
create table if not exists public.hp_commands (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users(id) on delete cascade,
  panel_id uuid not null,
  action text not null check (action in ('video_play','video_stop','display_home','open_security','stop_security','speaker_volume','speaker_mute','speaker_play','speaker_pause','speaker_stop','light_power','light_brightness','light_color')),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload)='object' and octet_length(payload::text)<=2048),
  status text not null default 'pending' check(status in ('pending','claimed','done','error')),
  result text not null default '' check(char_length(result)<=300),
  created_at timestamptz not null default now(),
  foreign key(owner,panel_id) references public.hp_panels(owner,id) on delete cascade
);
create index if not exists hp_commands_lookup on public.hp_commands(owner,panel_id,status,created_at);
alter table public.hp_panels enable row level security;
alter table public.hp_commands enable row level security;
revoke all on public.hp_panels, public.hp_commands from anon, public, authenticated;
grant select, insert, update, delete on public.hp_panels, public.hp_commands to authenticated;
drop policy if exists hp_panels_owner on public.hp_panels;
create policy hp_panels_owner on public.hp_panels for all to authenticated
  using ((select auth.uid())=owner) with check ((select auth.uid())=owner);
drop policy if exists hp_commands_owner on public.hp_commands;
create policy hp_commands_owner on public.hp_commands for all to authenticated
  using ((select auth.uid())=owner) with check ((select auth.uid())=owner);

-- The laptop publishes a restricted state object and claims at most one recent command.
-- SECURITY INVOKER keeps the authenticated user's RLS restrictions in force.
create or replace function public.hp_sync(p_panel uuid,p_name text,p_state jsonb)
returns setof public.hp_commands
language plpgsql security invoker set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in required'; end if;
  insert into public.hp_panels(id,owner,name,state,last_seen)
  values(p_panel,me,left(p_name,80),p_state,now())
  on conflict(id) do update set name=excluded.name,state=excluded.state,last_seen=now()
  where hp_panels.owner=me;
  delete from public.hp_commands where owner=me and panel_id=p_panel and created_at < now()-interval '2 days';
  return query
  update public.hp_commands c set status='claimed'
  where c.id=(select q.id from public.hp_commands q
    where q.owner=me and q.panel_id=p_panel and q.status='pending'
      and q.created_at between now()-interval '30 seconds' and now()
    order by q.created_at limit 1 for update skip locked)
  returning c.*;
end; $$;

create or replace function public.hp_send(p_panel uuid,p_action text,p_payload jsonb)
returns uuid language plpgsql security invoker set search_path = ''
as $$
declare me uuid := auth.uid(); new_id uuid;
begin
  if me is null then raise exception 'Sign in required'; end if;
  if not exists(select 1 from public.hp_panels where id=p_panel and owner=me and last_seen>now()-interval '20 seconds')
  then raise exception 'HomePanel is offline'; end if;
  if (select count(*) from public.hp_commands where owner=me and panel_id=p_panel and status='pending' and created_at>now()-interval '30 seconds')>=5
  then raise exception 'Please wait for queued commands'; end if;
  insert into public.hp_commands(owner,panel_id,action,payload) values(me,p_panel,p_action,p_payload) returning id into new_id;
  return new_id;
end; $$;

create or replace function public.hp_finish(p_panel uuid,p_command uuid,p_ok boolean,p_result text)
returns void language sql security invoker set search_path = ''
as $$
  update public.hp_commands set status=case when p_ok then 'done' else 'error' end,
    result=left(coalesce(p_result,''),300)
  where owner=auth.uid() and panel_id=p_panel and id=p_command and status='claimed';
$$;
create or replace function public.hp_unlink(p_panel uuid)
returns void language sql security invoker set search_path = ''
as $$
  delete from public.hp_panels where owner=auth.uid() and id=p_panel;
$$;
revoke all on function public.hp_unlink(uuid) from public, anon;
grant execute on function public.hp_unlink(uuid) to authenticated;
revoke all on function public.hp_sync(uuid,text,jsonb), public.hp_send(uuid,text,jsonb), public.hp_finish(uuid,uuid,boolean,text) from public, anon;
grant execute on function public.hp_sync(uuid,text,jsonb), public.hp_send(uuid,text,jsonb), public.hp_finish(uuid,uuid,boolean,text) to authenticated;
commit;
