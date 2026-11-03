import re

with open('server.ts', 'r') as f:
    code = f.read()

target = re.compile(r'  const parsedTo = parseAddresses\(rawTo\)\[0\] \|\| \{ email: "" \};\n*startServer\(\);')
replacement = '''  const parsedTo = parseAddresses(rawTo)[0] || { email: "" };

  const { mailboxesMatched, aliasesMatched, wasCatchAll } = await resolveRecipients(
    [parsedTo.email].filter(Boolean),
    [],
    []
  );

  const subject = parsedContent.subject || emailData.subject || "(No Subject)";
  const textBody = parsedContent.textBody || emailData.text || "";
  const htmlBody = parsedContent.htmlBody || emailData.html || "";
  const body = parsedContent.body || htmlBody || textBody || "<div>(No content)</div>";

  const finalEmail = {
    messageId,
    resendMessageId: emailData.id || inboundResendEmailId || "",
    resendEmailId: inboundResendEmailId || "",
    from: emailData.from || senderEmail,
    to: rawTo,
    subject: subject,
    body: body,
    html: htmlBody,
    htmlBody: htmlBody,
    textBody: textBody,
    senderEmail: senderEmail,
    senderName: senderName,
    attachments: parsedContent.attachments || emailData.attachments || [],
    rawSource: parsedContent.rawMimeSource || emailData.rawMime || emailData.rawSource || "",
    rawMime: parsedContent.rawMimeSource || emailData.rawMime || emailData.rawSource || "",
    date: new Date().toISOString(),
    isRead: false,
    folder: "inbox",
    createdAt: Date.now(),
    mailboxes: mailboxesMatched,
    labels: [],
    replyTo: parsedContent.replyTo || ""
  };

  inboundQueue.push(finalEmail);
  return {
    recipientsDetected,
    mailboxesMatched,
    savedEmailIds: [messageId],
    wasCatchAll
  };
}
startServer();'''

if target.search(code):
    code = target.sub(replacement, code)
    with open('server.ts', 'w') as f:
        f.write(code)
    print("Fixed processInboundEmail successfully!")
else:
    print("Target not found.")
