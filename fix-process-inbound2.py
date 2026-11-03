import re

with open('server.ts', 'r') as f:
    code = f.read()

target = '''  const { mailboxesMatched, aliasesMatched, wasCatchAll } = await resolveRecipients(
    [parsedTo.email].filter(Boolean),
    [],
    []
  );'''

replacement = '''  const mailboxesMatched = await resolveRecipients(parsedTo.email);
  const aliasesMatched: string[] = [];
  const wasCatchAll = false;'''

if target in code:
    code = code.replace(target, replacement)
    with open('server.ts', 'w') as f:
        f.write(code)
    print("Fixed processInboundEmail resolveRecipients successfully!")
else:
    print("Target not found.")
