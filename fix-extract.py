with open('server.ts', 'r') as f:
    code = f.read()

target = '    senderEmail: senderEmail || "unknown@domain.com",\n\nexport async function processInboundEmail'
replacement = '''    senderEmail: senderEmail || "unknown@domain.com",
    senderName: senderName || "Unknown",
    attachments: attachments,
    rawMimeSource: rawMimeSource,
    replyTo: "",
    headers: {},
    mimeStructure: {}
  };
}

export async function processInboundEmail'''

if target in code:
    code = code.replace(target, replacement)
    with open('server.ts', 'w') as f:
        f.write(code)
    print("Replaced successfully!")
else:
    print("Target not found.")
