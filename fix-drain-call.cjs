const fs = require('fs');
let code = fs.readFileSync('server.ts', 'utf8');

code = code.replace(/inboundQueue\.push\(finalEmail\);/, "inboundQueue.push(finalEmail);\n  drainInboundQueue().catch(e => console.error(e));");

fs.writeFileSync('server.ts', code, 'utf8');
