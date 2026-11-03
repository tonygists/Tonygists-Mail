import { sqlite } from "./database.js";

export function getAllDomains() {
  const rows = sqlite.prepare("SELECT * FROM domains ORDER BY created_at ASC").all() as any[];
  return rows.map(r => ({
    id: r.id,
    verified: r.verified === 1,
    mxConfigured: r.mx_configured === 1,
    spfConfigured: r.spf_configured === 1,
    dkimConfigured: r.dkim_configured === 1,
    dmarcConfigured: r.dmarc_configured === 1,
    createdAt: r.created_at,
    provider: r.provider || "resend",
    dkimSelector: r.dkim_selector,
    dkimPrivateKey: r.dkim_private_key,
    dkimPublicKey: r.dkim_public_key,
    dkimStatus: r.dkim_status || "verified"
  }));
}

export function getDomainById(id: string) {
  const r = sqlite.prepare("SELECT * FROM domains WHERE id = ?").get(id) as any;
  if (!r) return null;
  return {
    id: r.id,
    verified: r.verified === 1,
    mxConfigured: r.mx_configured === 1,
    spfConfigured: r.spf_configured === 1,
    dkimConfigured: r.dkim_configured === 1,
    dmarcConfigured: r.dmarc_configured === 1,
    createdAt: r.created_at,
    provider: r.provider || "resend",
    dkimSelector: r.dkim_selector,
    dkimPrivateKey: r.dkim_private_key,
    dkimPublicKey: r.dkim_public_key,
    dkimStatus: r.dkim_status || "verified"
  };
}

export function saveDomain(d: any) {
  const insert = sqlite.prepare(`
    INSERT OR REPLACE INTO domains (
      id, verified, mx_configured, spf_configured, dkim_configured, dmarc_configured,
      created_at, provider, dkim_selector, dkim_private_key, dkim_public_key, dkim_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insert.run(
    d.id,
    d.verified !== false ? 1 : 0,
    d.mxConfigured !== false ? 1 : 0,
    d.spfConfigured !== false ? 1 : 0,
    d.dkimConfigured !== false ? 1 : 0,
    d.dmarcConfigured !== false ? 1 : 0,
    d.createdAt || Date.now(),
    d.provider || "resend",
    d.dkimSelector || "",
    d.dkimPrivateKey || "",
    d.dkimPublicKey || "",
    d.dkimStatus || "verified"
  );

  return getDomainById(d.id);
}

export function deleteDomain(id: string): boolean {
  sqlite.prepare("DELETE FROM domains WHERE id = ?").run(id);
  return true;
}

export function getAllAliases() {
  const rows = sqlite.prepare("SELECT * FROM aliases ORDER BY created_at ASC").all() as any[];
  return rows.map(r => ({
    id: r.id,
    targetMailboxId: r.target_mailbox_id,
    domain: r.domain,
    createdAt: r.created_at
  }));
}

export function saveAlias(alias: any) {
  sqlite.prepare(`
    INSERT OR REPLACE INTO aliases (id, target_mailbox_id, domain, created_at)
    VALUES (?, ?, ?, ?)
  `).run(
    alias.id,
    alias.targetMailboxId || alias.target_mailbox_id || "",
    alias.domain || alias.id.split("@")[1] || "",
    alias.createdAt || Date.now()
  );
}

export function deleteAlias(id: string): boolean {
  sqlite.prepare("DELETE FROM aliases WHERE id = ?").run(id);
  return true;
}

export function getAllMailingLists() {
  const rows = sqlite.prepare("SELECT * FROM mailing_lists ORDER BY created_at ASC").all() as any[];
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    domain: r.domain,
    members: r.members ? JSON.parse(r.members) : [],
    createdAt: r.created_at
  }));
}

export function saveMailingList(list: any) {
  sqlite.prepare(`
    INSERT OR REPLACE INTO mailing_lists (id, name, domain, members, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    list.id,
    list.name,
    list.domain || list.id.split("@")[1] || "",
    JSON.stringify(list.members || []),
    list.createdAt || Date.now()
  );
}

export function deleteMailingList(id: string): boolean {
  sqlite.prepare("DELETE FROM mailing_lists WHERE id = ?").run(id);
  return true;
}
