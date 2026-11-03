with open('server.ts', 'r') as f:
    code = f.read()

code = code.replace("function parseMultipartBoundaryBody(raw: string, boundary: string): any { return {}; }", "function parseMultipartBoundaryBody(raw: string, boundary?: string): any { return {}; }")
code = code.replace("function tryGenerateMeetingInvitationHtml(content: string, type: string): string { return \"\"; }", "function tryGenerateMeetingInvitationHtml(content: string, type?: string): string { return \"\"; }")

with open('server.ts', 'w') as f:
    f.write(code)
print("Stubs fixed.")
