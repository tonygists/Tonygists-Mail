const fs = require('fs');
let code = fs.readFileSync('server.ts', 'utf8');

const updated = `
function extractAllRecipientEmails(body: any): string[] { 
   const emails = new Set<string>();
   if (body.to) emails.add(body.to);
   if (body.recipient) emails.add(body.recipient);
   if (body.data?.to) emails.add(body.data.to);
   if (body.received_for) emails.add(body.received_for[0]);
   if (body.data?.received_for) emails.add(body.data.received_for[0]);
   return Array.from(emails);
}
`;

code = code.replace(/function extractAllRecipientEmails.*?\n.*?return Array\.from\(emails\);\n\}/s, updated.trim());
fs.writeFileSync('server.ts', code, 'utf8');
