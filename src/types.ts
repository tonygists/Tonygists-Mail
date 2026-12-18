export interface Domain {
  id: string; // domain name, e.g. "tonygists.name.ng"
  verified: boolean;
  mxConfigured: boolean;
  spfConfigured: boolean;
  dkimConfigured: boolean;
  dmarcConfigured?: boolean;
  createdAt: number;
  provider?: "resend" | "zoho" | "forwardemail" | "mailgun" | "cloudflare";
  dkimSelector?: string;
  dkimPrivateKey?: string;
  dkimPublicKey?: string;
  dkimStatus?: "pending" | "verified" | "failed";
}

export interface Mailbox {
  id: string; // full email address, e.g. "tony@tonygists.name.ng"
  name: string;
  domain: string;
  avatarColor: string;
  createdAt: number;
  ownerId?: string;
  signature?: string;
  autoReply?: {
    enabled: boolean;
    subject: string;
    body: string;
  };
  filters?: {
    id: string;
    field: "subject" | "from" | "body";
    criteria: string;
    action: "folder" | "label";
    value: string;
  }[];
  smtpSettings?: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    passEncrypted: string;
  };
  imapSettings?: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    passEncrypted: string;
    lastUidSynced?: number;
  };
  gmailOAuth?: {
    connected: boolean;
    email: string;
    refreshTokenEncrypted?: string;
    accessToken?: string;
    expiry?: number;
  };
  forwardingRules?: {
    enabled: boolean;
    targetEmail: string;
  }[];
}

export interface Email {
  id: string;
  from: string;
  fromName: string;
  to: string;
  subject: string;
  body: string;
  timestamp: number;
  read: boolean;
  starred: boolean;
  flagged: boolean;
  folder: string; // 'inbox' | 'drafts' | 'sent' | 'trash' | 'archive' | 'spam' | custom folders
  previousFolder?: string | null;
  labels: string[];
  ownerId: string; // mailbox ID owning this copy
  mailboxId?: string; // exact mailbox ID for webhook queries
  cc?: string[];
  bcc?: string[];
  attachments?: {
    id: string;
    filename: string;
    contentType: string;
    url: string;
    size?: number;
  }[];
  textBody?: string;
  htmlBody?: string;
  messageId?: string;
  resendMessageId?: string;
  resendEmailId?: string;
  receivedTimestamp?: number;
  deleted?: boolean;
  trashedAt?: number | null;
  restoredAt?: number | null;
  status?: "queued" | "sent" | "delivered" | "delayed" | "bounced" | "failed" | "complained" | "received" | "pending" | string;
  deliveryStatus?: string;
  providerResponse?: string;
  failureReason?: string;
  inReplyTo?: string;
  references?: string[] | string;
  threadId?: string;
  replyTo?: string;
  retryCount?: number;
  sentVia?: string;
}

export interface Folder {
  id: string;
  name: string;
  ownerId: string;
  isSystem?: boolean;
  createdAt?: number;
}

export const SYSTEM_FOLDER_IDS = ["inbox", "drafts", "sent", "archive", "spam", "trash"] as const;
export type SystemFolderId = (typeof SYSTEM_FOLDER_IDS)[number];
export const SYSTEM_FOLDER_NAMES = ["inbox", "drafts", "sent", "archive", "spam", "trash"] as const;

export function isSystemFolder(folderNameOrId: string | undefined | null): boolean {
  if (!folderNameOrId) return false;
  const clean = String(folderNameOrId).trim().toLowerCase();
  return (SYSTEM_FOLDER_NAMES as readonly string[]).includes(clean);
}

export function getCanonicalFolderId(folderNameOrId: string | undefined | null): string {
  if (!folderNameOrId) return "inbox";
  const clean = String(folderNameOrId).trim().toLowerCase();
  if ((SYSTEM_FOLDER_NAMES as readonly string[]).includes(clean)) {
    return clean;
  }
  return String(folderNameOrId).trim();
}

export interface Label {
  id: string;
  name: string;
  color: string; // tailwind bg color class, e.g., "bg-red-500" or hex code
  ownerId: string;
}

export interface Alias {
  id: string; // e.g., "support@tonygists.name.ng"
  targetMailboxId: string; // e.g., "tony@tonygists.name.ng"
  createdAt: number;
}

export interface MailingList {
  id: string; // e.g., "team@tonygists.name.ng"
  name: string;
  members: string[]; // array of mailbox IDs
  createdAt: number;
}

export interface UserAccount {
  email: string; // User email address
  phone: string; // phone number
  name: string;
  mailboxId: string; // associated custom mailbox
  plan: "Free" | "Professional" | "Enterprise" | "free";
  storageLimit: number | string; // in bytes or string representation
  createdAt: number;
  status?: "active" | "suspended" | "disabled";
  password?: string;
  fullName?: string;
  googleEmail?: string;
  customEmail?: string;
  domain?: string;
  uid?: string;
  username?: string;
  avatar?: string;
  photoURL?: string;
  lastLogin?: number;
  emailVerified?: boolean;
  role?: "admin" | "super_admin" | "user";
  storageUsed?: number;
  mailboxSize?: number | string;
  disabled?: boolean;
  subscriptionStatus?: "free" | "active" | "expiring_soon" | "expired" | "pending" | "cancelled";
  subscriptionStartedAt?: number | null;
  subscriptionExpiresAt?: number | null;
  nextRenewalAt?: number | null;
  billingCycle?: "one_time_monthly" | "recurring_monthly" | string | null;
  lastPaymentReference?: string | null;
  lastPaymentAmountNgn?: number | null;
  lastPaymentDate?: number | null;
}

export interface PaymentTransactionRecord {
  id: string;
  reference: string;
  userEmail: string;
  userName: string;
  plan: "Professional" | "Enterprise";
  amountKobo: number;
  amountNgn: number;
  currency: string;
  storageGb: number;
  status: "pending" | "success" | "failed" | "abandoned" | "cancelled";
  paystackStatus?: string;
  channel?: string;
  gatewayResponse?: string;
  paidAt?: number | null;
  createdAt: number;
  updatedAt: number;
  verifiedAt?: number | null;
  subscriptionStartedAt?: number | null;
  subscriptionExpiresAt?: number | null;
  webhookReceivedAt?: number | null;
}

export interface PaystackPublicConfig {
  configured: boolean;
  publicKeyConfigured: boolean;
  secretKeyConfigured: boolean;
  webhookSecretConfigured: boolean;
  mode: "live" | "test" | "mismatch" | "unconfigured";
  publicKey?: string;
  error?: string;
}

export interface AuditLog {
  id: string;
  adminName: string;
  adminEmail: string;
  adminUid?: string;
  actionPerformed: string;
  targetUser?: string;
  timestamp: number;
  device?: string;
  ipAddress?: string;
  details?: string;
}

export interface AdminNotification {
  id: string;
  title: string;
  message: string;
  type: "registration" | "verification" | "password_reset" | "profile_update" | "send_failure" | "quota_exceeded" | "suspension";
  timestamp: number;
  read: boolean;
  targetEmail?: string;
}

export interface Activity {
  id: string;
  userEmail: string;
  action: string;
  details: string;
  timestamp: number;
}

export type TabType = 'inbox' | 'compose' | 'admin' | 'email-view' | 'settings' | 'custom-domain';

export interface UploadedDoc {
  id: string;
  name: string;
  type: string;
  size: number;
  url: string;
  category?: string;
}

export interface CustomDomainMessage {
  id: string;
  sender: string;
  senderName: string;
  senderRole: "admin" | "applicant";
  text: string;
  timestamp: number;
}

export interface CustomDomainRequest {
  id: string; // doc id
  requestId: string; // formatted e.g. REQ-DOM-2026-0001
  userId: string;
  fullName: string;
  username: string;
  email: string;
  phone: string;
  preferredDomain: string;
  alternativeDomain: string;
  extension: string;
  purpose: string;
  hostingRequirement: string;
  emailServices: string[];
  additionalServices: string[];
  existingDomain: "Yes" | "No";
  existingDomainName?: string;
  registrar?: string;
  registrationPeriod: string;
  description: string;
  notes: string;
  uploadedFiles: UploadedDoc[];
  termsAccepted: boolean;
  status: "Pending" | "Under Review" | "Approved" | "Rejected" | "Completed" | "Cancelled";
  adminNotes?: string;
  assignedAdmin?: string;
  rejectionReason?: string;
  createdAt: number;
  updatedAt: number;
  approvedAt?: number;
  rejectedAt?: number;
  ipAddress?: string;
  deviceInfo?: string;
  isDeleted?: boolean;
  messages?: CustomDomainMessage[];
}

export interface CustomDomainAuditLog {
  id: string;
  adminName: string;
  adminEmail: string;
  action: string;
  requestId: string;
  timestamp: number;
  ipAddress?: string;
}

export interface MailTab {
  id: string;
  type: TabType;
  title: string;
  emailId?: string; // used for email-view
  draftData?: {
    id?: string;
    from: string;
    to: string;
    cc?: string;
    bcc?: string;
    subject: string;
    body: string;
    attachments?: Email["attachments"];
    inReplyTo?: string;
    references?: string[] | string;
    threadId?: string;
  }; // used for compose
}

export interface VisitorLog {
  id: string;
  ip: string;
  userAgent: string;
  deviceType: "mobile" | "tablet" | "desktop";
  deviceName: string;
  browser: string;
  os: string;
  path: string;
  referrer?: string;
  userEmail?: string;
  visitorId?: string;
  screenWidth?: number;
  screenHeight?: number;
  timestamp: number;
  dateStr: string;
  timeStr: string;
  country?: string;
}

export interface AnalyticsStats {
  totalVisits: number;
  uniqueVisitors: number;
  mobileVisits: number;
  desktopVisits: number;
  tabletVisits: number;
  todayVisits: number;
  topPages: { path: string; count: number }[];
  topDevices: { device: string; count: number }[];
  topBrowsers: { browser: string; count: number }[];
  topCountries: { country: string; count: number }[];
  recentLogs: VisitorLog[];
}

export type DnsRecordType = "CNAME" | "A" | "TXT" | "MX" | "AAAA";

export type CustomDomainVerificationStatus = 
  | "Pending DNS Configuration"
  | "DNS Record Found"
  | "Verification Successful"
  | "DNS Record Not Found"
  | "Incorrect Target"
  | "DNS Propagation Pending"
  | "SSL Certificate Pending"
  | "Active";

export type CustomDomainSslStatus = "Pending" | "Active" | "Provisioning" | "Failed" | "Secure";

export interface CustomDnsRecord {
  id: string; // doc ID or unique ID
  domain: string; // e.g. "sths.tonygists.name.ng"
  subdomain: string; // e.g. "sths"
  parentDomain: string; // e.g. "tonygists.name.ng"
  recordType: DnsRecordType; // "CNAME", etc.
  host: string; // e.g. "sths"
  target: string; // e.g. "tonygistssmarttesthub.ai.studio"
  ttl: number | string; // 3600 or "Automatic"
  application: string; // e.g. "Tonygists Smart Test Hub"
  destinationUrl: string; // e.g. "https://tonygistssmarttesthub.ai.studio"
  verificationStatus: CustomDomainVerificationStatus;
  sslStatus: CustomDomainSslStatus;
  status: "Active" | "Pending" | "Error" | "DNS Pending";
  providerType: "manual" | "cloudflare" | "google-cloud-dns" | "namecheap" | "godaddy";
  providerConnected?: boolean;
  providerRecordId?: string;
  createdAt: number;
  lastChecked?: number;
  lastLookupResult?: {
    resolvedRecords?: string[];
    matchesExpected?: boolean;
    checkedAt: number;
    error?: string;
    dnsServerUsed?: string;
    targetResolvedIps?: string[];
  };
  notes?: string;
  createdBy?: string;
}

export interface DnsAuditEntry {
  id: string;
  user: string;
  action: "ADD_DOMAIN" | "VERIFY_DNS" | "EDIT_DOMAIN" | "DELETE_DOMAIN" | "CONNECT_PROVIDER" | "REFRESH_DNS" | "PROXY_ROUTING";
  domain: string;
  record: string;
  timestamp: number;
  result: "SUCCESS" | "FAILED" | "PENDING";
  details: string;
  ipAddress?: string;
}

export interface DnsProviderIntegration {
  id: string;
  provider: "cloudflare" | "google-cloud-dns" | "namecheap" | "godaddy";
  name: string;
  connected: boolean;
  zoneId?: string;
  accountIdentifier?: string;
  lastSync?: number;
  statusMessage?: string;
}

export interface DeliveryLog {
  id: string;
  messageId?: string;
  resendMessageId?: string;
  direction?: "outbound" | "inbound" | "internal" | string;
  provider?: string;
  sender: string;
  recipient: string;
  subject?: string;
  status: "queued" | "sent" | "delivered" | "delayed" | "bounced" | "failed" | "complained" | "received" | "pending" | string;
  submissionTime: number;
  lastEventTime?: number;
  providerResponse?: string;
  failureReason?: string;
  errorCode?: string;
  retryCount?: number;
  nextRetryAt?: number | null;
  savedToInbox?: boolean;
  r2References?: string[];
  canRetry?: boolean;
}

export interface DeliveryStats {
  totalSent: number;
  totalReceived: number;
  delivered: number;
  pending: number;
  failed: number;
  bounced: number;
  resendApiErrors: number;
  inboundErrors: number;
}
