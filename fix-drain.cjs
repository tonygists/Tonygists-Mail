const fs = require('fs');
let code = fs.readFileSync('server.ts', 'utf8');

const drainImplementation = `
export async function drainInboundQueue() {
  if (inboundQueue.length === 0) return;
  console.log(\`[DRAIN] Draining \${inboundQueue.length} emails from inboundQueue...\`);
  
  while (inboundQueue.length > 0) {
    const finalEmail = inboundQueue.shift();
    if (!finalEmail) continue;
    
    try {
      const mailboxes = finalEmail.mailboxes || [];
      
      if (mailboxes.length === 0) {
        // Save to unmatched_mail
        const unmatchedDoc = { ...finalEmail };
        await addDoc(collection(db, "unmatched_mail"), unmatchedDoc);
        console.log(\`[DRAIN] Saved to unmatched_mail: \${finalEmail.messageId}\`);
      } else {
        // Save to each mailbox
        for (const mailboxId of mailboxes) {
          const docToSave = { ...finalEmail, ownerId: mailboxId, folder: "inbox" };
          delete docToSave.mailboxes; // not needed in DB
          const newDoc = await addDoc(collection(db, "emails"), docToSave);
          console.log(\`[DRAIN] Delivered to \${mailboxId}, docId: \${newDoc.id}\`);
        }
      }
    } catch (err) {
      console.error("[DRAIN] Error saving inbound email:", err);
      // Put back in queue if we failed, but maybe we shouldn't infinitely loop
      // Actually let's just log it and drop it for now to avoid infinite loops
    }
  }
}
`;

code = code.replace(/export async function drainInboundQueue\(\) \{\}/, drainImplementation);
fs.writeFileSync('server.ts', code, 'utf8');
