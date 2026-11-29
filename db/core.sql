-- Draft for an isolated PostgreSQL 17/Supabase test database. Not a production migration.
begin;
create schema if not exists coord;
create table coord.opencode_sessions (
  id uuid primary key default gen_random_uuid(),
  host text not null check (host ~ '^[a-zA-Z0-9_-]{1,80}$'),
  native_session text not null check (native_session ~ '^ses_[A-Za-z0-9_-]+$'),
  directory text not null check (left(directory,1)='/'),
  unique(host,native_session), unique(id,host)
);
create table coord.opencode_commands (
  id uuid primary key default gen_random_uuid(),
  idempotency_key uuid not null unique,
  session_id uuid not null,
  host text not null,
  text text not null check (length(btrim(text)) between 1 and 65536),
  status text not null default 'queued' check (status in ('queued','claimed','dispatching','running','succeeded','failed','cancelled','needs_reconciliation')),
  worker uuid,
  lease_until timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  final_message text check (length(final_message)<=16000),
  foreign key(session_id,host) references coord.opencode_sessions(id,host),
  check ((status in ('claimed','dispatching','running')) = (lease_until is not null)),
  check (status not in ('claimed','dispatching','running') or worker is not null)
);
-- One live turn per host initially; a quarantined session cannot receive another turn.
create unique index opencode_live_host on coord.opencode_commands(host) where status in ('claimed','dispatching','running');
create unique index opencode_live_session on coord.opencode_commands(session_id) where status in ('claimed','dispatching','running','needs_reconciliation');
create index opencode_queue on coord.opencode_commands(host,created_at,id) where status='queued';
create table coord.opencode_events (
  id bigint generated always as identity primary key,
  command_id uuid not null references coord.opencode_commands(id),
  status text not null,
  reason text,
  created_at timestamptz not null default clock_timestamp()
);
alter table coord.opencode_sessions enable row level security;
alter table coord.opencode_commands enable row level security;
alter table coord.opencode_events enable row level security;
revoke all on coord.opencode_sessions,coord.opencode_commands,coord.opencode_events from public,anon,authenticated,service_role;
grant usage on schema coord to service_role;
grant select on coord.opencode_sessions to service_role;
grant select,update on coord.opencode_commands to service_role;
grant insert,select on coord.opencode_events to service_role;
grant usage on sequence coord.opencode_events_id_seq to service_role;

create function coord.opencode_task(c coord.opencode_commands) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',c.id,'host',c.host,'worker',c.worker,'session',s.native_session,'message','msg_'||replace(c.id::text,'-',''),'directory',s.directory,'text',c.text,'status',c.status)
  from coord.opencode_sessions s where s.id=c.session_id and s.host=c.host
$$;

create function public.opencode_claim(p_host text,p_worker uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c coord.opencode_commands;
begin
  if p_worker is null or p_host is null then raise exception 'Invalid worker identity'; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('opencode:'||p_host,0)) then return null; end if;
  if exists(select 1 from coord.opencode_commands where host=p_host and status in ('claimed','dispatching','running')) then return null; end if;
  select q.* into c from coord.opencode_commands q
    where q.host=p_host and q.status='queued'
    and not exists(select 1 from coord.opencode_commands x where x.session_id=q.session_id and x.status='needs_reconciliation')
    order by q.created_at,q.id for update of q skip locked limit 1;
  if not found then return null; end if;
  update coord.opencode_commands set status='claimed',worker=p_worker,lease_until=clock_timestamp()+interval '120 seconds',updated_at=clock_timestamp() where id=c.id returning * into c;
  insert into coord.opencode_events(command_id,status) values(c.id,c.status);
  return coord.opencode_task(c);
end $$;

create function public.opencode_active(p_host text,p_worker uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(coord.opencode_task(c)),'[]'::jsonb) from coord.opencode_commands c where host=p_host and worker=p_worker and status in ('claimed','dispatching','running')
$$;

create function public.opencode_reap(p_host text,p_worker uuid) returns integer
language sql security invoker set search_path='' as $$
  with expired as (update coord.opencode_commands set status='needs_reconciliation',lease_until=null,updated_at=clock_timestamp() where host=p_host and p_worker is not null and status in ('claimed','dispatching','running') and lease_until<=clock_timestamp() returning id),
  logged as (insert into coord.opencode_events(command_id,status,reason) select id,'needs_reconciliation','lease_expired' from expired returning id)
  select count(*)::integer from logged
$$;

create function public.opencode_renew(p_host text,p_worker uuid,p_id uuid,p_expected text) returns boolean
language sql security invoker set search_path='' as $$
  with renewed as (update coord.opencode_commands set lease_until=clock_timestamp()+interval '120 seconds',updated_at=clock_timestamp() where id=p_id and host=p_host and worker=p_worker and status=p_expected and status in ('claimed','dispatching','running') and lease_until>clock_timestamp() returning id)
  select exists(select 1 from renewed)
$$;

create function public.opencode_move(p_host text,p_worker uuid,p_id uuid,p_expected text,p_next text,p_reason text,p_final_message text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare moved uuid;
begin
  if not coalesce(
    (p_expected='claimed' and p_next='dispatching' and p_reason is null) or
    (p_expected='dispatching' and p_next='running' and p_reason is null) or
    (p_expected='running' and p_next in ('succeeded','failed','cancelled') and p_reason='verified_outcome') or
    (p_next='needs_reconciliation' and ((p_expected in ('claimed','dispatching') and p_reason='orphaned_dispatch') or (p_expected='dispatching' and p_reason='dispatch_uncertain') or (p_expected='running' and p_reason in ('invalid_evidence','outcome_unknown')))),false) then raise exception 'Invalid transition'; end if;
  if p_final_message is not null and (p_next<>'succeeded' or length(p_final_message)>16000) then raise exception 'Invalid result'; end if;
  update coord.opencode_commands set final_message=p_final_message,status=p_next,lease_until=case when p_next in ('claimed','dispatching','running') then clock_timestamp()+interval '120 seconds' else null end,updated_at=clock_timestamp()
  where id=p_id and host=p_host and worker=p_worker and status=p_expected and lease_until>clock_timestamp() returning id into moved;
  if not found then return false; end if;
  insert into coord.opencode_events(command_id,status,reason) values(moved,p_next,p_reason);
  return true;
end $$;

revoke all on function coord.opencode_task(coord.opencode_commands),public.opencode_claim(text,uuid),public.opencode_active(text,uuid),public.opencode_reap(text,uuid),public.opencode_renew(text,uuid,uuid,text),public.opencode_move(text,uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function coord.opencode_task(coord.opencode_commands),public.opencode_claim(text,uuid),public.opencode_active(text,uuid),public.opencode_reap(text,uuid),public.opencode_renew(text,uuid,uuid,text),public.opencode_move(text,uuid,uuid,text,text,text,text) to service_role;
commit;
