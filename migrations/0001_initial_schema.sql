-- Cloudflare D1 Initial Schema Migration for Tonygists Mail
-- Database: tonygists-mail-db

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  full_name TEXT,
  name TEXT,
  phone TEXT,
  mailbox_id TEXT,
  plan TEXT DEFAULT 'free',
  storage_limit INTEGER DEFAULT 4294967296,
  storage_used INTEGER DEFAULT 0,
  role TEXT DEFAULT 'user',
  status TEXT DEFAULT 'active',
  disabled INTEGER DEFAULT 0,
  email_verified INTEGER DEFAULT 1,
  last_login INTEGER,
  created_at INTEGER,
  updated_at INTEGER,
  profile_data TEXT
);

CREATE TABLE IF NOT EXISTS mailboxes (
  id TEXT PRIMARY KEY,
  name TEXT,
  domain TEXT,
  avatar_color TEXT,
  created_at INTEGER,
  owner_id TEXT,
  signature TEXT,
  auto_reply TEXT,
  filters TEXT,
  smtp_settings TEXT,
  imap_settings TEXT
);

CREATE TABLE IF NOT EXISTS emails (
  id TEXT PRIMARY KEY,
  from_addr TEXT,
  from_name TEXT,
  to_addr TEXT,
  subject TEXT,
  body TEXT,
  timestamp INTEGER,
  read INTEGER DEFAULT 0,
  starred INTEGER DEFAULT 0,
  flagged INTEGER DEFAULT 0,
  folder TEXT DEFAULT 'inbox',
  labels TEXT,
  owner_id TEXT,
  mailbox_id TEXT,
  attachments TEXT,
  raw_headers TEXT,
  message_id TEXT,
  resend_message_id TEXT,
  deleted INTEGER DEFAULT 0,
  trashed_at INTEGER,
  updated_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_emails_owner ON emails(owner_id);
CREATE INDEX IF NOT EXISTS idx_emails_mailbox ON emails(mailbox_id);
CREATE INDEX IF NOT EXISTS idx_emails_folder ON emails(folder);
CREATE INDEX IF NOT EXISTS idx_emails_timestamp ON emails(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_emails_msg_id ON emails(message_id);
CREATE INDEX IF NOT EXISTS idx_emails_resend_id ON emails(resend_message_id);

CREATE TABLE IF NOT EXISTS deleted_emails (
  id TEXT PRIMARY KEY,
  message_id TEXT,
  resend_message_id TEXT,
  resend_email_id TEXT,
  mailbox_id TEXT,
  owner_id TEXT,
  subject TEXT,
  deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_deleted_emails_msg ON deleted_emails(message_id);
CREATE INDEX IF NOT EXISTS idx_deleted_emails_resend ON deleted_emails(resend_message_id);
CREATE INDEX IF NOT EXISTS idx_deleted_emails_mb ON deleted_emails(mailbox_id);

CREATE TABLE IF NOT EXISTS email_user_states (
  id TEXT PRIMARY KEY,
  read INTEGER,
  starred INTEGER,
  flagged INTEGER,
  folder TEXT,
  deleted INTEGER,
  trashed_at INTEGER,
  restored_at INTEGER,
  labels TEXT,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_email_user_states_folder ON email_user_states(folder);
CREATE INDEX IF NOT EXISTS idx_email_user_states_updated ON email_user_states(updated_at DESC);

CREATE TABLE IF NOT EXISTS domains (
  id TEXT PRIMARY KEY,
  verified INTEGER DEFAULT 1,
  mx_configured INTEGER DEFAULT 1,
  spf_configured INTEGER DEFAULT 1,
  dkim_configured INTEGER DEFAULT 1,
  dmarc_configured INTEGER DEFAULT 1,
  created_at INTEGER,
  provider TEXT,
  dkim_selector TEXT,
  dkim_private_key TEXT,
  dkim_public_key TEXT,
  dkim_status TEXT
);

CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  name TEXT,
  mailbox_id TEXT,
  owner_id TEXT,
  color TEXT,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS labels (
  id TEXT PRIMARY KEY,
  name TEXT,
  color TEXT,
  owner_id TEXT
);

CREATE TABLE IF NOT EXISTS aliases (
  id TEXT PRIMARY KEY,
  target_mailbox_id TEXT,
  domain TEXT,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS mailing_lists (
  id TEXT PRIMARY KEY,
  name TEXT,
  domain TEXT,
  members TEXT,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  owner_email TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  company TEXT,
  notes TEXT,
  created_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_contacts_owner ON contacts(owner_email);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  admin_name TEXT,
  admin_email TEXT,
  admin_uid TEXT,
  action_performed TEXT,
  target_user TEXT,
  timestamp INTEGER,
  device TEXT,
  ip_address TEXT,
  details TEXT
);

CREATE TABLE IF NOT EXISTS admin_notifications (
  id TEXT PRIMARY KEY,
  title TEXT,
  message TEXT,
  type TEXT,
  timestamp INTEGER,
  read INTEGER DEFAULT 0,
  target_email TEXT
);

CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  user_email TEXT,
  action TEXT,
  details TEXT,
  timestamp INTEGER
);

CREATE TABLE IF NOT EXISTS delivery_logs (
  id TEXT PRIMARY KEY,
  message_id TEXT,
  resend_message_id TEXT,
  sender TEXT,
  recipient TEXT,
  subject TEXT,
  status TEXT,
  submission_time INTEGER,
  last_event_time INTEGER,
  error_details TEXT,
  saved_to_inbox INTEGER DEFAULT 1,
  r2_references TEXT,
  r2_storage_status TEXT
);
CREATE INDEX IF NOT EXISTS idx_delivery_logs_msg ON delivery_logs(message_id);
CREATE INDEX IF NOT EXISTS idx_delivery_logs_recipient ON delivery_logs(recipient);

CREATE TABLE IF NOT EXISTS custom_domain_requests (
  id TEXT PRIMARY KEY,
  data TEXT,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS custom_domain_audit_logs (
  id TEXT PRIMARY KEY,
  data TEXT,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  user_email TEXT,
  created_at INTEGER,
  expires_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_email ON sessions(user_email);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
