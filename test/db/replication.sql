\set ON_ERROR_STOP on
-- Disposable CI only: test actual pgoutput changes, not just publication metadata.
select * from pg_create_logical_replication_slot('opencode_ci_wake','pgoutput');
insert into coord.opencode_requests(idempotency_key,host,type,payload) values
 (gen_random_uuid(),'logical','health_check','{"marker":"CI_PRIVATE_PAYLOAD_NOT_PUBLISHED"}'),
 (gen_random_uuid(),'logical','health_check','{"marker":"CI_PRIVATE_PAYLOAD_NOT_PUBLISHED"}');
create temp table decoded as select data from pg_logical_slot_get_binary_changes('opencode_ci_wake',null,null,'proto_version','1','publication_names','supabase_realtime');
do $$begin
 if (select count(*) from decoded where get_byte(data,0)=73)<>1 or (select count(*) from decoded where get_byte(data,0)=85)<>1 then raise exception 'Unexpected logical change counts';end if;
 if not exists(select 1 from decoded where get_byte(data,0)=82 and position(convert_to('opencode_wake','UTF8') in data)>0) then raise exception 'Missing wake relation';end if;
 if exists(select 1 from decoded where position(convert_to('CI_PRIVATE_PAYLOAD_NOT_PUBLISHED','UTF8') in data)>0) then raise exception 'Private payload leaked';end if;
 raise notice 'PASS: real pgoutput wake insert/update, no private payload';
end$$;
select pg_drop_replication_slot('opencode_ci_wake');
