-- Money owed to customers. A row is written in the same transaction as the decision that creates the debt
-- (an endorsement that lowers the premium, or a charge that has to be reversed), so a crash or gateway outage
-- between deciding and paying cannot lose it. A worker leases a row per attempt; gateway_key is reused on every
-- attempt so the gateway pays at most once however often it is retried.
create table refund_due (
    id               uuid primary key,
    policy_id        uuid        not null references policy (id),
    kind             text        not null check (kind in ('ENDORSEMENT_REFUND', 'COMPENSATION')),
    amount_minor     bigint      not null check (amount_minor > 0),
    gateway_key      text        not null unique,
    payout_token     text,                                   -- encrypted by the application; null while MANUAL
    period_start     timestamptz not null,
    status           text        not null check (status in ('PENDING', 'DONE', 'FAILED', 'MANUAL')),
    attempts         int         not null default 0,
    next_attempt_at  timestamptz not null,
    last_error       text,
    created_at       timestamptz not null,
    completed_at     timestamptz
);
-- the retry sweep only ever looks at rows still owed
create index refund_due_pending on refund_due (next_attempt_at) where status = 'PENDING';
create index refund_due_policy on refund_due (policy_id);
create index refund_due_status_created on refund_due (status, created_at desc);
