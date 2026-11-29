-- Draft: run only after db/core.sql in an isolated test database. Not a production migration.
begin;
create table coord.opencode_requests (
 id uuid primary key default gen_random_uuid(), idempotency_key uuid not null unique,
 host text not null check (host ~ '^[a-zA-Z0-9_-]{1,80}$'),
 type text not null check(type in ('health_check','create_session','start_turn','interrupt_turn','approval_decision')),
 payload jsonb not null default '{}' check(jsonb_typeof(payload)='object'),
 status text not null default 'queued' check(status in ('queued','claimed','dispatching','succeeded','failed','needs_reconciliation')),
 worker uuid, lease_until timestamptz, result jsonb, created_at timestamptz not null default clock_timestamp(),
 check ((status in ('claimed','dispatching'))=(lease_until is not null)),
 check (status not in ('claimed','dispatching') or worker is not null)
);
create unique index opencode_control_host on coord.opencode_requests(host) where status in ('claimed','dispatching');
create table coord.opencode_approvals (
 command_id uuid not null references coord.opencode_commands(id), request_id text not null check(request_id ~ '^per_[A-Za-z0-9_-]+$'),
 digest text not null check(digest ~ '^[a-f0-9]{64}$'), action text not null,
 decision text not null check(decision in ('once','reject')), mode text not null check(mode in ('auto','explicit')),
 worker uuid not null, status text not null default 'intent' check(status in ('intent','applied','uncertain','stale')),
 created_at timestamptz not null default clock_timestamp(), finished_at timestamptz,
 primary key(command_id,request_id)
);
alter table coord.opencode_requests enable row level security;
alter table coord.opencode_approvals enable row level security;
revoke all on coord.opencode_requests,coord.opencode_approvals from public,anon,authenticated,service_role;
grant select,update on coord.opencode_requests to service_role;
grant select,insert,update on coord.opencode_approvals to service_role;
grant insert on coord.opencode_sessions,coord.opencode_commands to service_role;

create function public.opencode_control_claim(p_host text,p_worker uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare r coord.opencode_requests;
begin
 if p_host is null or p_worker is null then raise exception 'Invalid worker identity';end if;
 if not pg_try_advisory_xact_lock(hashtextextended('opencode-control:'||p_host,0)) then return null;end if;
 update coord.opencode_requests set status='needs_reconciliation',lease_until=null,result=jsonb_build_object('reason','lease_expired') where host=p_host and status in ('claimed','dispatching') and lease_until<=clock_timestamp();
 if exists(select 1 from coord.opencode_requests where host=p_host and status in ('claimed','dispatching')) then return null;end if;
 select * into r from coord.opencode_requests where host=p_host and status='queued' order by created_at,id for update skip locked limit 1;
 if not found then return null;end if;
 update coord.opencode_requests set status='claimed',worker=p_worker,lease_until=clock_timestamp()+interval '180 seconds' where id=r.id returning * into r;
 return jsonb_build_object('id',r.id,'host',r.host,'worker',r.worker,'type',r.type,'payload',r.payload);
end $$;
create function public.opencode_control_begin(p_host text,p_worker uuid,p_id uuid) returns boolean language sql security invoker set search_path='' as $$
 with moved as (update coord.opencode_requests set status='dispatching',lease_until=clock_timestamp()+interval '180 seconds' where id=p_id and host=p_host and worker=p_worker and status='claimed' and lease_until>clock_timestamp() returning id) select exists(select 1 from moved)
$$;
create function public.opencode_control_finish(p_host text,p_worker uuid,p_id uuid,p_status text,p_result jsonb) returns boolean language sql security invoker set search_path='' as $$
 with moved as (update coord.opencode_requests set status=p_status,lease_until=null,result=p_result where id=p_id and host=p_host and worker=p_worker and status='dispatching' and lease_until>clock_timestamp() and p_status in ('succeeded','failed','needs_reconciliation') and octet_length(p_result::text)<=4096 returning id) select exists(select 1 from moved)
$$;
create function public.opencode_control_register(p_host text,p_worker uuid,p_id uuid,p_native text) returns boolean language plpgsql security invoker set search_path='' as $$
declare r coord.opencode_requests; s uuid;
begin
 select * into r from coord.opencode_requests where id=p_id and host=p_host and worker=p_worker and type='create_session' and status='dispatching' and lease_until>clock_timestamp() for update;
 if not found then return false;end if;
 insert into coord.opencode_sessions(host,native_session,directory) values(p_host,p_native,r.payload->>'directory') returning id into s;
 update coord.opencode_requests set status='succeeded',lease_until=null,result=jsonb_build_object('session_id',s,'native_session',p_native) where id=r.id;
 return true;
end $$;
create function public.opencode_control_enqueue(p_host text,p_worker uuid,p_id uuid) returns boolean language plpgsql security invoker set search_path='' as $$
declare r coord.opencode_requests; s uuid;
begin
 select * into r from coord.opencode_requests where id=p_id and host=p_host and worker=p_worker and type='start_turn' and status='dispatching' and lease_until>clock_timestamp() for update;
 if not found then return false;end if;
 select id into s from coord.opencode_sessions where id=(r.payload->>'session')::uuid and host=p_host;
 if not found then raise exception 'Unknown session';end if;
 insert into coord.opencode_commands(id,idempotency_key,session_id,host,text) values(r.id,r.idempotency_key,s,p_host,r.payload->>'text');
 update coord.opencode_requests set status='succeeded',lease_until=null,result=jsonb_build_object('turn_id',r.id,'accepted',true) where id=r.id;
 return true;
end $$;
create function public.opencode_control_target(p_host text,p_worker uuid,p_id uuid) returns jsonb language sql security invoker set search_path='' as $$
 select coord.opencode_task(c) from coord.opencode_commands c join coord.opencode_requests r on r.id=p_id and r.host=c.host and (r.payload->>'session')::uuid=c.session_id and (r.payload->>'target')::uuid=c.id
 where c.host=p_host and c.worker=p_worker and c.status='running' and c.lease_until>clock_timestamp()+interval '45 seconds' and r.worker=p_worker and r.status='dispatching' and r.type in ('interrupt_turn','approval_decision') and r.lease_until>clock_timestamp()+interval '45 seconds'
$$;
create function public.opencode_approval_begin(p_host text,p_worker uuid,p_id uuid,p_expected text,p_request text,p_digest text,p_action text,p_decision text,p_mode text) returns boolean language plpgsql security invoker set search_path='' as $$
declare inserted text;
begin
 perform 1 from coord.opencode_commands where id=p_id and host=p_host and worker=p_worker and status='running' and p_expected='running' and lease_until>clock_timestamp() for update;
 if not found then return false;end if;
 if p_mode='auto' and p_decision<>'once' then return false;end if;
 insert into coord.opencode_approvals(command_id,request_id,digest,action,decision,mode,worker) values(p_id,p_request,p_digest,p_action,p_decision,p_mode,p_worker) on conflict do nothing returning request_id into inserted;
 return inserted is not null;
end $$;
create function public.opencode_approval_guard(p_host text,p_worker uuid,p_id uuid,p_expected text,p_request text,p_digest text) returns boolean language sql security invoker set search_path='' as $$
 with renewed as (update coord.opencode_commands c set lease_until=clock_timestamp()+interval '120 seconds',updated_at=clock_timestamp() where c.id=p_id and c.host=p_host and c.worker=p_worker and c.status='running' and p_expected='running' and c.lease_until>clock_timestamp() and exists(select 1 from coord.opencode_approvals a where a.command_id=c.id and a.worker=p_worker and a.request_id=p_request and a.digest=p_digest and a.status='intent') returning c.id) select exists(select 1 from renewed)
$$;
create function public.opencode_approval_finish(p_host text,p_worker uuid,p_id uuid,p_expected text,p_request text,p_digest text,p_outcome text) returns boolean language sql security invoker set search_path='' as $$
 with moved as (update coord.opencode_approvals a set status=p_outcome,finished_at=clock_timestamp() where a.command_id=p_id and a.worker=p_worker and a.request_id=p_request and a.digest=p_digest and a.status='intent' and p_expected='running' and p_outcome in ('applied','uncertain','stale') and exists(select 1 from coord.opencode_commands c where c.id=a.command_id and c.host=p_host and c.worker=p_worker) returning a.request_id) select exists(select 1 from moved)
$$;
-- Explicitly revoke PostgREST function access from untrusted roles (including PUBLIC).
revoke all on function public.opencode_control_claim(text,uuid),public.opencode_control_begin(text,uuid,uuid),public.opencode_control_finish(text,uuid,uuid,text,jsonb),public.opencode_control_register(text,uuid,uuid,text),public.opencode_control_enqueue(text,uuid,uuid),public.opencode_control_target(text,uuid,uuid),public.opencode_approval_begin(text,uuid,uuid,text,text,text,text,text,text),public.opencode_approval_guard(text,uuid,uuid,text,text,text),public.opencode_approval_finish(text,uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.opencode_control_claim(text,uuid),public.opencode_control_begin(text,uuid,uuid),public.opencode_control_finish(text,uuid,uuid,text,jsonb),public.opencode_control_register(text,uuid,uuid,text),public.opencode_control_enqueue(text,uuid,uuid),public.opencode_control_target(text,uuid,uuid),public.opencode_approval_begin(text,uuid,uuid,text,text,text,text,text,text),public.opencode_approval_guard(text,uuid,uuid,text,text,text),public.opencode_approval_finish(text,uuid,uuid,text,text,text,text) to service_role;
commit;
