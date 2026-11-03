const fs = require('fs');
let server = fs.readFileSync('server.ts', 'utf8');

server = server.replace(/    senderEmail: senderEmail \|\| "unknown@domain\.com",\nexport async function processInboundEmail/, `    senderEmail: senderEmail || "unknown@domain.com",
    senderName: senderName || "Unknown",
    attachments: attachments,
    rawMimeSource: rawMimeSource,
    replyTo: "",
    headers: {},
    mimeStructure: {}
  };
}
export async function processInboundEmail`);

fs.writeFileSync('server.ts', server, 'utf8');
