-- Cloudflare D1 Paystack Payments & Subscription Lifecycle Migration

ALTER TABLE users ADD COLUMN subscription_status TEXT DEFAULT 'free';
ALTER TABLE users ADD COLUMN subscription_started_at INTEGER;
ALTER TABLE users ADD COLUMN subscription_expires_at INTEGER;
ALTER TABLE users ADD COLUMN next_renewal_at INTEGER;
ALTER TABLE users ADD COLUMN billing_cycle TEXT DEFAULT 'one_time_monthly';
ALTER TABLE users ADD COLUMN last_payment_reference TEXT;
ALTER TABLE users ADD COLUMN last_payment_amount INTEGER;
ALTER TABLE users ADD COLUMN last_payment_date INTEGER;

CREATE TABLE IF NOT EXISTS payment_transactions (
  id TEXT PRIMARY KEY,
  reference TEXT UNIQUE NOT NULL,
  user_email TEXT NOT NULL,
  user_name TEXT,
  plan TEXT NOT NULL,
  amount_kobo INTEGER NOT NULL,
  amount_ngn INTEGER NOT NULL,
  currency TEXT DEFAULT 'NGN',
  storage_gb INTEGER NOT NULL,
  status TEXT DEFAULT 'pending',
  paystack_status TEXT,
  authorization_url TEXT,
  access_code TEXT,
  channel TEXT,
  gateway_response TEXT,
  paid_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  verified_at INTEGER,
  subscription_started_at INTEGER,
  subscription_expires_at INTEGER,
  webhook_received_at INTEGER,
  raw_metadata TEXT
);

CREATE INDEX IF NOT EXISTS idx_payment_tx_ref ON payment_transactions(reference);
CREATE INDEX IF NOT EXISTS idx_payment_tx_email ON payment_transactions(user_email);
CREATE INDEX IF NOT EXISTS idx_payment_tx_status ON payment_transactions(status);
CREATE INDEX IF NOT EXISTS idx_payment_tx_created ON payment_transactions(created_at DESC);
