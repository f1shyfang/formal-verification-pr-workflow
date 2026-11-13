BEGIN;
CREATE TABLE IF NOT EXISTS webhook_inbox (
 repository_id bigint NOT NULL, delivery_id text NOT NULL,
 payload_hash text NOT NULL, event text NOT NULL, action text NOT NULL,
 pr_number integer NOT NULL CHECK(pr_number>0), configuration_hash text NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','completed','failed')),
 attempt_count integer NOT NULL DEFAULT 0, fence bigint NOT NULL DEFAULT 0,
 lease_until timestamptz, next_attempt_at timestamptz NOT NULL DEFAULT now(),
 review_id text REFERENCES reviews(id), error text,
 received_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(repository_id,delivery_id)
);
CREATE INDEX IF NOT EXISTS webhook_inbox_due ON webhook_inbox(next_attempt_at) WHERE state IN ('queued','running');
COMMIT;
