const fs = require('fs');
let code = fs.readFileSync('server.ts', 'utf8');

const resolveImplementation = `
export async function resolveRecipients(recipient: string): Promise<string[]> {
  if (!recipient) return [];
  const cleanRecipient = recipient.toLowerCase().trim();
  const mailboxes = new Set<string>();

  try {
    // Check if it's a direct mailbox
    const mbRef = doc(db, "mailboxes", cleanRecipient);
    const mbSnap = await getDocs(query(collection(db, "mailboxes"), where("id", "==", cleanRecipient)));
    if (!mbSnap.empty) {
      mailboxes.add(cleanRecipient);
    }
    
    // Check aliases
    const aliasesSnap = await getDocs(collection(db, "aliases"));
    aliasesSnap.forEach(aDoc => {
      const aliasData = aDoc.data();
      if (aliasData.alias && aliasData.alias.toLowerCase() === cleanRecipient && aliasData.targetMailboxId) {
        mailboxes.add(aliasData.targetMailboxId.toLowerCase());
      }
    });

    // Check catch-all
    if (mailboxes.size === 0) {
      const domain = cleanRecipient.split("@")[1];
      if (domain) {
        const catchAllsSnap = await getDocs(query(collection(db, "aliases"), where("alias", "==", "*@" + domain)));
        catchAllsSnap.forEach(aDoc => {
          const catchAllData = aDoc.data();
          if (catchAllData.targetMailboxId) {
            mailboxes.add(catchAllData.targetMailboxId.toLowerCase());
          }
        });
      }
    }
    
    // If still empty, just return the recipient so it goes to unmatched or creates a mailbox
    if (mailboxes.size === 0) {
      mailboxes.add(cleanRecipient);
    }
  } catch(e) {
    console.error("[RESOLVE] Error:", e);
    mailboxes.add(cleanRecipient);
  }
  
  return Array.from(mailboxes);
}
`;

code = code.replace(/export async function resolveRecipients.*?\{[\s\S]*?\}/, resolveImplementation.trim());
fs.writeFileSync('server.ts', code, 'utf8');
