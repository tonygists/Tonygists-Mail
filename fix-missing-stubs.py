with open('server.ts', 'r') as f:
    code = f.read()

stubs = """
const isTest = false;
function decodeQuotedPrintable(str: string): string { return str; }
function decodeBase64Text(str: string): string { 
  try { return Buffer.from(str, 'base64').toString('utf8'); } catch(e) { return str; }
}
function parseMultipartBoundaryBody(raw: string, boundary: string): any { return {}; }
function parseJsonSafe(str: string): any { try { return JSON.parse(str); } catch(e) { return {}; } }
function tryGenerateMeetingInvitationHtml(content: string, type: string): string { return ""; }
function parseIcsCalendarContent(content: string): any { return {}; }
function extractAllRecipientEmails(body: any): string[] { 
   const emails = new Set<string>();
   if (body.to) emails.add(body.to);
   if (body.received_for) emails.add(body.received_for[0]);
   return Array.from(emails);
}
"""

if "decodeQuotedPrintable" not in code or "function decodeQuotedPrintable" not in code:
    code = code.replace("export const inboundQueue: any[] = [];", stubs + "\nexport const inboundQueue: any[] = [];")
    with open('server.ts', 'w') as f:
        f.write(code)
    print("Stubs added.")
