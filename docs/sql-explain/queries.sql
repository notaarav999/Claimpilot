\echo === Q1 staff queue: status filter, newest first
explain (analyze, buffers, costs off) select c.*, count(*) over() as total_rows from claim c where c.status = 'REPORTED' order by c.reported_at desc nulls last, c.id desc limit 50 offset 0;
\echo === Q2 customer scope: holder OR agent
explain (analyze, buffers, costs off) select c.*, count(*) over() as total_rows from claim c join policy p on p.id = c.policy_id where (p.holder_subject = 'user-123' or p.agent_subject = 'user-123') order by c.reported_at desc nulls last, c.id desc limit 50;
\echo === Q3 agent scope
explain (analyze, buffers, costs off) select c.*, count(*) over() as total_rows from claim c join policy p on p.id = c.policy_id where (p.holder_subject = 'agent-10' or p.agent_subject = 'agent-10') order by c.reported_at desc nulls last, c.id desc limit 50;
\echo === Q4 claim number prefix
explain (analyze, buffers, costs off) select c.*, count(*) over() as total_rows from claim c where c.number like 'CL-00012%' order by c.reported_at desc nulls last, c.id desc limit 50;
\echo === Q5 claims of one policy, newest first
explain (analyze, buffers, costs off) select c.*, count(*) over() as total_rows from claim c where c.policy_id = (select id from policy where seq = 4242) order by c.reported_at desc nulls last, c.id desc limit 50;
\echo === Q6 policies of an agent
explain (analyze, buffers, costs off) select p.*, count(*) over() as total_rows from policy p where (p.holder_subject = 'agent-10' or p.agent_subject = 'agent-10') order by p.created_at desc, p.id desc limit 50;
\echo === Q7 staff: status + date window
explain (analyze, buffers, costs off) select c.*, count(*) over() as total_rows from claim c where c.status = 'UNDER_REVIEW' and c.reported_at >= now() - interval '30 days' order by c.reported_at desc nulls last, c.id desc limit 50;
\echo === Q8 staff: unfiltered, newest first
explain (analyze, buffers, costs off) select c.*, count(*) over() as total_rows from claim c order by c.reported_at desc nulls last, c.id desc limit 50;
