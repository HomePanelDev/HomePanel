-- Run once after the original setup.sql. Latest-frame relay, not a recording service.
begin;
create table if not exists public.hp_camera_relay (
 panel_id uuid primary key references public.hp_panels(id) on delete cascade,
 owner uuid not null references auth.users(id) on delete cascade,
 requested_until timestamptz not null default now(),
 captured_at timestamptz,
 laptop text, pc text,
 check (coalesce(length(laptop),0)<=1100000 and coalesce(length(pc),0)<=1100000)
);
alter table public.hp_camera_relay enable row level security;
revoke all on public.hp_camera_relay from public, anon, authenticated;
-- RPCs enforce ownership and freshness; no direct table access.
create or replace function public.hp_camera_view(p_panel uuid,p_watch boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.hp_camera_relay;
begin
 if auth.uid() is null or not exists(select 1 from public.hp_panels where id=p_panel and owner=auth.uid()) then raise exception 'Not authorized'; end if;
 if not p_watch then return '{}'::jsonb; end if;
 insert into public.hp_camera_relay(panel_id,owner,requested_until) values(p_panel,auth.uid(),now()+interval '8 seconds')
 on conflict(panel_id) do update set requested_until=excluded.requested_until;
 select * into r from public.hp_camera_relay where panel_id=p_panel and owner=auth.uid();
 if r.captured_at>now()-interval '4 seconds' then return jsonb_build_object('laptop',r.laptop,'pc',r.pc); end if;
 return '{}'::jsonb;
end; $$;
create or replace function public.hp_camera_publish(p_panel uuid,p_laptop text,p_pc text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.hp_panels where id=p_panel and owner=auth.uid()) then raise exception 'Not authorized'; end if;
 update public.hp_camera_relay set laptop=case when requested_until>now() then p_laptop end, pc=case when requested_until>now() then p_pc end, captured_at=now() where panel_id=p_panel and owner=auth.uid();
 return exists(select 1 from public.hp_camera_relay where panel_id=p_panel and owner=auth.uid() and requested_until>now());
end; $$;
create or replace function public.hp_camera_requested(p_panel uuid)
returns boolean language sql security definer set search_path='' as $$
 select exists(select 1 from public.hp_camera_relay r join public.hp_panels p on p.id=r.panel_id where r.panel_id=p_panel and r.owner=auth.uid() and p.owner=auth.uid() and r.requested_until>now());
$$;
revoke all on function public.hp_camera_view(uuid,boolean),public.hp_camera_publish(uuid,text,text),public.hp_camera_requested(uuid) from public,anon;
grant execute on function public.hp_camera_view(uuid,boolean),public.hp_camera_publish(uuid,text,text),public.hp_camera_requested(uuid) to authenticated;
commit;
