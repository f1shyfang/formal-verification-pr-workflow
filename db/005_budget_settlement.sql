ALTER TABLE budget_reservations ADD COLUMN IF NOT EXISTS actual_usd numeric CHECK(actual_usd >= 0);
