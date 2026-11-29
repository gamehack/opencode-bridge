-- Isolated-test draft; apply after core.sql and protocol.sql. Never publish prompt/result tables.
begin;
create table coord.opencode_wake (
 host text primary key check (host ~ '^[a-zA-Z0-9_-]{1,80}$'),
 revision bigint not null default 1
);
alter table coord.opencode_wake enable row level security;
revoke all on coord.opencode_wake from public,anon,authenticated,service_role;
grant select,insert,update on coord.opencode_wake to service_role;
create function coord.opencode_notify() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 insert into coord.opencode_wake(host) values(new.host)
 on conflict(host) do update set revision=coord.opencode_wake.revision+1;
 return new;
end $$;
revoke all on function coord.opencode_notify() from public,anon,authenticated;
grant execute on function coord.opencode_notify() to service_role;
create trigger opencode_request_wake after insert on coord.opencode_requests for each row execute function coord.opencode_notify();
create trigger opencode_turn_wake after insert on coord.opencode_commands for each row execute function coord.opencode_notify();
alter publication supabase_realtime add table coord.opencode_wake;
commit;
