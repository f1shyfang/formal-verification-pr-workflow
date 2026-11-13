BEGIN;
CREATE TABLE IF NOT EXISTS deliveries (
 id bigserial PRIMARY KEY, repository_id bigint NOT NULL, delivery_id text NOT NULL,
 payload_hash text NOT NULL, event text NOT NULL, action text NOT NULL,
 pr_number integer, received_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(repository_id,delivery_id)
);
CREATE TABLE IF NOT EXISTS reviews (
 id text PRIMARY KEY, repository_id bigint NOT NULL, pr_number integer NOT NULL,
 base_sha text NOT NULL, head_sha text NOT NULL, merge_base_sha text NOT NULL,
 configuration_hash text NOT NULL,
 execution text NOT NULL DEFAULT 'queued' CHECK(execution IN ('queued','running','completed','failed')),
 freshness text NOT NULL DEFAULT 'current_as_of_check' CHECK(freshness IN ('current_as_of_check','superseded')),
 publication text NOT NULL DEFAULT 'not_requested' CHECK(publication IN ('not_requested','pending','published','uncertain','failed','suppressed')),
 attempt_count integer NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(),
 lease_until timestamptz, fence bigint NOT NULL DEFAULT 0, latest_result_hash text,
 last_checked_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(repository_id,pr_number,base_sha,head_sha,configuration_hash)
);
CREATE INDEX IF NOT EXISTS reviews_due ON reviews(next_attempt_at) WHERE execution IN ('queued','running');
CREATE TABLE IF NOT EXISTS review_artifacts (
 review_id text NOT NULL REFERENCES reviews(id), kind text NOT NULL, content_hash text NOT NULL,
 content jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(review_id,kind,content_hash)
);
CREATE OR REPLACE FUNCTION immutable_review_artifact() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'review artifacts are immutable'; END; $$;
DROP TRIGGER IF EXISTS review_artifact_immutable ON review_artifacts;
CREATE TRIGGER review_artifact_immutable BEFORE UPDATE OR DELETE ON review_artifacts FOR EACH ROW EXECUTE FUNCTION immutable_review_artifact();
CREATE TABLE IF NOT EXISTS publications (
 repository_id bigint NOT NULL, pr_number integer NOT NULL,
 desired_review_id text NOT NULL REFERENCES reviews(id), desired_hash text NOT NULL,
 comment_id bigint, state text NOT NULL DEFAULT 'pending', retry_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(repository_id,pr_number)
);
CREATE TABLE IF NOT EXISTS budget_reservations (
 key text NOT NULL, kind text NOT NULL CHECK(kind IN ('review','explanation')),
 maximum_usd numeric NOT NULL CHECK(maximum_usd >= 0), state text NOT NULL DEFAULT 'reserved',
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(key,kind)
);
ALTER TABLE budget_reservations ADD COLUMN IF NOT EXISTS review_key text;
CREATE INDEX IF NOT EXISTS budget_reservations_review ON budget_reservations(review_key);
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS retry_limit integer NOT NULL DEFAULT 3;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS manual_retry_count integer NOT NULL DEFAULT 0;
COMMIT;
