insert into product_version (product_id, version, line, name, coverages, riders, rating, claim_rules, created_by, created_at)
values ('health-shield',1,'HEALTH','x','[]','[]','{}','{}','seed',now());
insert into policy (id, number, holder_subject, agent_subject, holder_name, holder_email, product_id, product_version,
                    status, first_start, term_start, term_end, lock_version, created_at)
select gen_random_uuid(), 'POL-'||lpad(g::text,8,'0'), 'user-'||(g % 20000), case when g % 20 = 0 then 'agent-'||(g % 50) end,
       'n','e','health-shield',1, (array['ACTIVE','ACTIVE','ACTIVE','LAPSED','EXPIRED'])[1+g%5],
       now()-interval '300 days', now()-interval '300 days', now()+interval '65 days', 0, now()
from generate_series(1,100000) g;
insert into claim (id, number, policy_id, coverage_code, loss_date, reported_at, claimed_minor, reserve_minor, status,
                   payout_token, description, documents_required, created_by, fraud_score)
select gen_random_uuid(), 'CL-'||lpad(g::text,7,'0'), p.id, (array['HOSPITALISATION','SURGERY','OPD'])[1+g%3],
       now()-((g % 700)||' days')::interval - interval '2 days', now()-((g % 700)||' days')::interval,
       10000 + (g*37 % 900000), 1000,
       (array['SETTLED','SETTLED','SETTLED','SETTLED','REJECTED','APPROVED','UNDER_REVIEW','REPORTED'])[1+g%8],
       'tok','d',1,'seed', case when g % 10 = 0 then (g % 100)/100.0 end
from generate_series(1,500000) g join lateral (select id from policy where seq = 1 + (g % 100000)) p on true;
analyze;
