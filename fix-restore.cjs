const fs = require('fs');
let webhook = fs.readFileSync('temp_webhook.ts', 'utf8');
let extract = fs.readFileSync('extract.ts', 'utf8');

const restore = `
export const inboundQueue: any[] = [];
export async function updateInMemoryCaches() {}
export async function drainInboundQueue() {}

export function parseAddresses(str: string): any[] {
  if (!str) return [];
  const addrs = str.split(',').map(s => {
     const match = s.match(/<([^>]+)>/);
     if (match) return { email: match[1].trim(), name: s.replace(/<[^>]+>/, '').trim() };
     return { email: s.trim(), name: '' };
  });
  return addrs;
}

export function getResendApiKeysForDomain(domainOrEmail?: string): string[] {
  let domain = (domainOrEmail || "").trim().toLowerCase();
  if (domain.includes("@")) {
    domain = domain.split("@")[1];
  }
  const keys: string[] = [];
  if (domain.includes("tonygistsmail") && process.env.RESEND_API_KEY_TONYGISTSMAIL) {
    keys.push(process.env.RESEND_API_KEY_TONYGISTSMAIL);
  } else if (domain.includes("tonygists") && process.env.RESEND_API_KEY_TONYGISTS) {
    keys.push(process.env.RESEND_API_KEY_TONYGISTS);
  }
  if (process.env.RESEND_API_KEY) keys.push(process.env.RESEND_API_KEY);
  if (process.env.RESEND_API_KEY_TONYGISTSMAIL) keys.push(process.env.RESEND_API_KEY_TONYGISTSMAIL);
  if (process.env.RESEND_API_KEY_TONYGISTS) keys.push(process.env.RESEND_API_KEY_TONYGISTS);
  return Array.from(new Set(keys.filter(Boolean)));
}

export function convertPlainTextToHtml(text: string): string {
  return \`<div style="white-space: pre-wrap; font-family: sans-serif;">\${(text || "").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>\`;
}

export async function resolveRecipients(toAddresses: string[], bccAddresses: string[], ccAddresses: string[]) {
  return { mailboxesMatched: toAddresses, aliasesMatched: [], wasCatchAll: false };
}
`;

webhook = webhook.replace(/[\s\S]*?\}> \{/, 'export async function processInboundEmail(reqBody: any, reqHeaders: any): Promise<any> {');

let server = fs.readFileSync('server.ts', 'utf8');

server = server.replace(/startServer\(\);/, restore + '\n' + extract + '\n' + webhook + '\nstartServer();');

fs.writeFileSync('server.ts', server, 'utf8');
console.log("Restored!");
