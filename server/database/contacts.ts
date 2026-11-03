import { sqlite } from "./database.js";

export function getContactsByOwner(ownerEmail: string) {
  const rows = sqlite.prepare("SELECT * FROM contacts WHERE owner_email = ? ORDER BY name ASC").all(ownerEmail.toLowerCase()) as any[];
  return rows.map(r => ({
    id: r.id,
    ownerEmail: r.owner_email,
    name: r.name,
    email: r.email,
    phone: r.phone,
    company: r.company,
    notes: r.notes,
    createdAt: r.created_at
  }));
}

export function saveContact(c: any) {
  const id = c.id || `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  sqlite.prepare(`
    INSERT OR REPLACE INTO contacts (id, owner_email, name, email, phone, company, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    c.ownerEmail.toLowerCase(),
    c.name || "",
    c.email.toLowerCase(),
    c.phone || "",
    c.company || "",
    c.notes || "",
    c.createdAt || Date.now()
  );
  return id;
}

export function deleteContact(id: string, ownerEmail?: string): boolean {
  if (ownerEmail) {
    sqlite.prepare("DELETE FROM contacts WHERE id = ? AND owner_email = ?").run(id, ownerEmail.toLowerCase());
  } else {
    sqlite.prepare("DELETE FROM contacts WHERE id = ?").run(id);
  }
  return true;
}
