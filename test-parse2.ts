import { simpleParser } from "mailparser";

async function run() {
  const emailData = {
    text: "This is a long writeup about my salary.\nIt is very important."
  };
  
  let extractedHtml = "";
  let extractedText = emailData.text;
  let finalHtml = extractedHtml;
  let finalText = extractedText;
  
  let finalBody = finalHtml || `<div style="white-space: pre-wrap">${finalText}</div>`;
  
  console.log("finalHtml:", finalHtml);
  console.log("finalText:", finalText);
  console.log("finalBody:", finalBody);
  
  const parsedContent = {
     htmlBody: finalHtml || finalBody,
     textBody: finalText,
     body: finalBody
  };
  
  const textBody = parsedContent.textBody || emailData.text || "";
  const htmlBody = parsedContent.htmlBody || "";
  const body = parsedContent.body || htmlBody || textBody || "<div>(No content)</div>";
  
  console.log({ htmlBody, textBody, body });
}
run();
