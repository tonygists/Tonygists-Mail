import { useState, useEffect, useRef } from "react";
import { Email, Folder, Label } from "../types";
import { safeParseJson } from "../lib/safeFetch";
import { callGeminiApi } from "../lib/geminiClient";
import { getAuthHeaders } from "../dbService";
import { 
  Reply, 
  CornerUpLeft, 
  CornerUpRight, 
  Trash2, 
  Archive, 
  FolderOpen, 
  Tag, 
  Star, 
  Flag, 
  Clock, 
  Sparkles, 
  Loader2, 
  Check, 
  FileText,
  User,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  Terminal,
  Paperclip,
  Download,
  Info,
  Calendar,
  RotateCw,
  RotateCcw,
  X,
  Mail,
  MailOpen,
  Inbox
} from "lucide-react";

// Robust decoder for Quoted-Printable format with proper UTF-8 multi-byte decoding
function decodeQuotedPrintable(str: string): string {
  if (!str) return "";
  const unfolded = str.replace(/=\r?\n/g, "");
  const decoder = new TextDecoder("utf-8");
  return unfolded.replace(/(?:=[0-9A-F]{2})+/gi, (match) => {
    try {
      const hexPairs = match.slice(1).split("=");
      const bytes = new Uint8Array(hexPairs.map((h) => parseInt(h, 16)));
      return decoder.decode(bytes);
    } catch {
      return match;
    }
  });
}

// Robust decoder for Base64 format supporting UTF-8 and latin1 fallback
function decodeBase64(str: string): string {
  if (!str) return "";
  try {
    const cleaned = str.replace(/[^A-Za-z0-9+/=]/g, "");
    if (cleaned.length > 0) {
      const binaryString = window.atob(cleaned);
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      return new TextDecoder("utf-8").decode(bytes);
    }
  } catch (e) {
    try {
      return window.atob(str);
    } catch (err) {
      // Return original on decoding failure
    }
  }
  return str;
}

// Helper to escape regex special characters
function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Parser for raw MIME messages supporting multipart/mixed, multipart/alternative, multipart/related, base64, quoted-printable
function parseRawMimeMessage(raw: string): { html: string; text: string; attachments: any[]; contentType?: string; transferEncoding?: string; boundaryCount?: number } {
  if (!raw || typeof raw !== "string") return { html: "", text: "", attachments: [] };

  let html = "";
  let text = "";
  const attachments: any[] = [];
  let contentType = "";
  let transferEncoding = "";
  let boundaryCount = 0;

  try {
    const trimmed = raw.trim();

    const ctMatch = raw.match(/Content-Type:\s*([^;\r\n]+)/i);
    if (ctMatch) contentType = ctMatch[1].trim();

    const cteMatch = raw.match(/Content-Transfer-Encoding:\s*([^\r\n]+)/i);
    if (cteMatch) transferEncoding = cteMatch[1].trim();

    if (trimmed.startsWith("{")) {
      const parsed = parseJsonSafe(trimmed);
      if (parsed) {
        const extracted = getFieldFromObj(parsed);
        if (extracted.html) html = extracted.html;
        if (extracted.text) text = extracted.text;
        if (parsed.attachments && Array.isArray(parsed.attachments)) {
          attachments.push(...parsed.attachments);
        }
        if (html || text) return { html, text, attachments, contentType, transferEncoding, boundaryCount };
      }
    }

    const boundaryMatch = raw.match(/boundary=["']?([^"';\r\n]+)["']?/i);
    if (boundaryMatch && boundaryMatch[1]) {
      const boundary = boundaryMatch[1].trim();
      const parts = raw.split(new RegExp(`--${escapeRegExp(boundary)}(?:--)?`, "i"));
      boundaryCount = parts.length - 1;

      for (const part of parts) {
        if (!part || !part.trim() || part.trim() === "--") continue;

        const headerBodySplit = part.split(/\r?\n\r?\n/);
        const headers = headerBodySplit[0] || "";
        let body = headerBodySplit.slice(1).join("\n\n") || "";

        const partCTMatch = headers.match(/Content-Type:\s*([^;\r\n]+)/i);
        const partCT = partCTMatch ? partCTMatch[1].trim().toLowerCase() : "";

        const partCTEMatch = headers.match(/Content-Transfer-Encoding:\s*([^\r\n]+)/i);
        const partCTE = partCTEMatch ? partCTEMatch[1].trim().toLowerCase() : "";

        const partCDMatch = headers.match(/Content-Disposition:\s*([^\r\n]+)/i);
        const partCD = partCDMatch ? partCDMatch[1].trim().toLowerCase() : "";

        if (partCTE === "base64") {
          body = decodeBase64(body);
        } else if (partCTE === "quoted-printable") {
          body = decodeQuotedPrintable(body);
        }

        if (partCD.includes("attachment")) {
          const filenameMatch = headers.match(/filename=["']?([^"';\r\n]+)["']?/i);
          const filename = filenameMatch ? filenameMatch[1] : "attachment";
          attachments.push({
            id: filename,
            filename,
            contentType: partCT || "application/octet-stream",
            size: body.length
          });
        } else if (partCT.includes("text/html")) {
          if (!html) html = body;
        } else if (partCT.includes("text/plain")) {
          if (!text) text = body;
        } else if (partCT.includes("multipart/")) {
          const sub = parseRawMimeMessage(body);
          if (sub.html && !html) html = sub.html;
          if (sub.text && !text) text = sub.text;
          if (sub.attachments) attachments.push(...sub.attachments);
        } else {
          if (!html && (body.includes("<html") || body.includes("<p") || body.includes("<div") || body.includes("<body") || body.includes("<!DOCTYPE"))) {
            html = body;
          } else if (!text && body.trim()) {
            text = body;
          }
        }
      }
    } else {
      let body = raw;
      const headerBodySplit = raw.split(/\r?\n\r?\n/);
      if (headerBodySplit.length > 1 && (raw.includes("Content-Type:") || raw.includes("MIME-Version:"))) {
        body = headerBodySplit.slice(1).join("\n\n");
      }

      if (transferEncoding.toLowerCase() === "base64") {
        body = decodeBase64(body);
      } else if (transferEncoding.toLowerCase() === "quoted-printable") {
        body = decodeQuotedPrintable(body);
      }

      if (body.includes("<html") || body.includes("<div") || body.includes("<p") || body.includes("<body") || body.includes("<!DOCTYPE")) {
        html = body;
      } else {
        text = body;
      }
    }
  } catch (err) {
    console.warn("[MIME PARSE EXCEPTION]", err);
  }

  return { html, text, attachments, contentType, transferEncoding, boundaryCount };
}

// Helper to auto-detect and decode encoded email bodies (Base64 or Quoted-Printable)
function decodeEmailBody(body: string): string {
  if (!body) return "";
  let result = body;
  // Detect quoted-printable soft breaks or signs
  if (result.includes("=3D") || result.includes("=\r\n") || result.includes("=\n")) {
    result = decodeQuotedPrintable(result);
  }
  // Detect pure base64 strings with no tags or spaces
  const trimmed = result.trim();
  if (trimmed.length > 20 && /^[A-Za-z0-9+/=\s\n\r]+$/.test(trimmed) && !trimmed.includes("<") && !trimmed.includes(" ")) {
    try {
      result = decodeBase64(trimmed);
    } catch (e) {
      // Keep as-is if failed
    }
  }
  return result;
}

// Safely normalize and validate link hrefs inside untrusted email content
export function normalizeSafeEmailHref(rawHref: string): { href: string; isExternal: boolean; isBlocked: boolean } {
  const cleaned = String(rawHref || "").replace(/[\u0000-\u001F\u007F]+/g, "").trim();
  if (!cleaned) {
    return { href: "#", isExternal: false, isBlocked: true };
  }
  if (cleaned.startsWith("#")) {
    return { href: cleaned, isExternal: false, isBlocked: false };
  }
  if (cleaned.startsWith("//")) {
    return { href: `https:${cleaned}`, isExternal: true, isBlocked: false };
  }
  if (/^www\./i.test(cleaned)) {
    return { href: `https://${cleaned}`, isExternal: true, isBlocked: false };
  }

  const schemeMatch = cleaned.match(/^([a-z][a-z0-9+.-]*):/i);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme === "http" || scheme === "https" || scheme === "mailto" || scheme === "tel" || scheme === "sms") {
      return { href: cleaned, isExternal: true, isBlocked: false };
    }
    if (scheme === "data" && /^data:text\/calendar\b/i.test(cleaned)) {
      return { href: cleaned, isExternal: true, isBlocked: false };
    }
    return { href: "#", isExternal: false, isBlocked: true };
  }

  // Bare domain-like links (e.g. "example.com/verify") without protocol
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/?#:]|$)/i.test(cleaned)) {
    return { href: `https://${cleaned}`, isExternal: true, isBlocked: false };
  }

  return { href: "#", isExternal: false, isBlocked: true };
}

function splitTrailingUrlPunctuation(rawUrl: string): { url: string; trailing: string } {
  let url = rawUrl;
  let trailing = "";

  while (url.length > 0) {
    const lastChar = url[url.length - 1];
    if (/[.,;:!?'"<>]/.test(lastChar)) {
      trailing = lastChar + trailing;
      url = url.slice(0, -1);
      continue;
    }
    if (lastChar === ")" || lastChar === "]" || lastChar === "}") {
      const openChar = lastChar === ")" ? "(" : lastChar === "]" ? "[" : "{";
      const openCount = (url.match(new RegExp(`\\${openChar}`, "g")) || []).length;
      const closeCount = (url.match(new RegExp(`\\${lastChar}`, "g")) || []).length;
      if (closeCount > openCount) {
        trailing = lastChar + trailing;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }

  return { url, trailing };
}

// Lightweight HTML sanitizer to strip active content, script tags, base tags, refresh redirects, and inline handlers
export function sanitizeEmailHtml(html: string): string {
  if (!html) return "";
  let clean = html;
  clean = clean.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  clean = clean.replace(/<(iframe|object|embed|form)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  clean = clean.replace(/<(iframe|object|embed|base)\b[^>]*\/?>/gi, "");
  clean = clean.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?\s*refresh\b[^>]*\/?>/gi, "");
  clean = clean.replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  clean = clean.replace(/(href|xlink:href|src|action)\s*=\s*(["'])\s*(?:javascript|vbscript):[^"']*\2/gi, '$1="#"');
  clean = clean.replace(/(href|xlink:href|src|action)\s*=\s*(?:javascript|vbscript):[^\s>]*/gi, '$1="#"');
  clean = clean.replace(/(href|src)\s*=\s*(["'])\s*data:text\/html[^"']*\2/gi, '$1="#"');
  return clean;
}

// Normalize all <a>/<area> links to open in new tabs cleanly and linkify bare URLs in HTML text nodes
export function linkifyEmailHtml(htmlStr: string): string {
  if (!htmlStr) return "";
  if (typeof window === "undefined" || typeof DOMParser === "undefined") {
    return htmlStr.replace(/<a\b([^>]*\bhref\s*=\s*["'](?:https?:\/\/|mailto:|tel:)[^"']+["'][^>]*)>/gi, (full, attrs) => {
      const stripped = attrs
        .replace(/\btarget\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/\brel\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
      return `<a ${stripped.trim()} target="_blank" rel="noopener noreferrer">`;
    });
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlStr, "text/html");

    // 1. Ensure all existing <a> and <area> links open safely outside the sandboxed iframe
    doc.querySelectorAll("a, area").forEach((el) => {
      const rawHref = el.getAttribute("href") || el.getAttribute("xlink:href") || "";
      const normalized = normalizeSafeEmailHref(rawHref);
      el.setAttribute("href", normalized.href);

      if (normalized.isBlocked || !normalized.isExternal) {
        el.removeAttribute("target");
        el.removeAttribute("rel");
      } else {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
    });

    // 2. Linkify plain-text https://, http://, and www. URLs outside links/scripts/styles
    const walk = (node: Node) => {
      if (
        node.nodeName === "SCRIPT" ||
        node.nodeName === "STYLE" ||
        node.nodeName === "A" ||
        node.nodeName === "AREA" ||
        node.nodeName === "IMG" ||
        node.nodeName === "TEXTAREA" ||
        node.nodeName === "TITLE" ||
        node.nodeName === "NOSCRIPT"
      ) {
        return;
      }

      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent || "";
        const searchRegex = /((?:https?:\/\/|www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+)[^\s<"']*)/gi;
        if (!searchRegex.test(text)) return;
        searchRegex.lastIndex = 0;

        const parent = node.parentNode;
        if (!parent) return;

        const fragment = doc.createDocumentFragment();
        let lastIndex = 0;
        let match: RegExpExecArray | null;

        while ((match = searchRegex.exec(text)) !== null) {
          const rawMatch = match[0];
          const index = match.index;
          const { url, trailing } = splitTrailingUrlPunctuation(rawMatch);

          if (index > lastIndex) {
            fragment.appendChild(doc.createTextNode(text.substring(lastIndex, index)));
          }

          if (url) {
            const normalized = normalizeSafeEmailHref(url);
            if (!normalized.isBlocked && normalized.isExternal) {
              const a = doc.createElement("a");
              a.setAttribute("href", normalized.href);
              a.setAttribute("target", "_blank");
              a.setAttribute("rel", "noopener noreferrer");
              a.setAttribute("style", "color: #2563eb; text-decoration: underline; word-break: break-all;");
              a.textContent = url;
              fragment.appendChild(a);
            } else {
              fragment.appendChild(doc.createTextNode(url));
            }
          }

          if (trailing) {
            fragment.appendChild(doc.createTextNode(trailing));
          }

          lastIndex = index + rawMatch.length;
        }

        if (lastIndex < text.length) {
          fragment.appendChild(doc.createTextNode(text.substring(lastIndex)));
        }

        parent.replaceChild(fragment, node);
      } else {
        Array.from(node.childNodes).forEach(walk);
      }
    };

    walk(doc.body);
    return doc.body.innerHTML;
  } catch (err) {
    console.error("Error linkifying HTML:", err);
    return htmlStr;
  }
}

function renderPlainTextWithLinks(text: string) {
  if (!text) return null;
  const regex = /((?:https?:\/\/|www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+)[^\s<"']*)/gi;
  const nodes: any[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = regex.exec(text)) !== null) {
    const rawMatch = match[0];
    const index = match.index;
    const { url, trailing } = splitTrailingUrlPunctuation(rawMatch);

    if (index > lastIndex) {
      nodes.push(text.substring(lastIndex, index));
    }

    if (url) {
      const normalized = normalizeSafeEmailHref(url);
      if (!normalized.isBlocked && normalized.isExternal) {
        nodes.push(
          <a
            key={`pt-link-${keyIdx++}`}
            href={normalized.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 dark:text-blue-400 font-medium underline hover:text-blue-700 dark:hover:text-blue-300 break-all cursor-pointer"
          >
            {url}
          </a>
        );
      } else {
        nodes.push(url);
      }
    }

    if (trailing) {
      nodes.push(trailing);
    }

    lastIndex = index + rawMatch.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.substring(lastIndex));
  }

  return nodes.length > 0 ? nodes : text;
}

// Secure Iframe sandbox renderer for isolated responsive email templates
interface SecureEmailIframeProps {
  html: string;
  attachments?: any[];
}

export function SecureEmailIframe({ html, attachments }: SecureEmailIframeProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState("420px");

  useEffect(() => {
    const handleResize = () => {
      if (iframeRef.current && iframeRef.current.contentWindow) {
        try {
          const doc = iframeRef.current.contentDocument || iframeRef.current.contentWindow.document;
          if (doc && doc.body) {
            doc.body.style.margin = "0";
            doc.body.style.padding = "0";
            const scrollHeight = doc.documentElement.scrollHeight || doc.body.scrollHeight;
            if (scrollHeight > 100) {
              setHeight(`${scrollHeight + 24}px`);
            }
          }
        } catch (e) {
          // Cross-origin opaque sandbox fallback
        }
      }
    };

    const iframe = iframeRef.current;
    if (iframe) {
      iframe.addEventListener("load", handleResize);
    }

    const interval = setInterval(handleResize, 600);

    return () => {
      if (iframe) {
        iframe.removeEventListener("load", handleResize);
      }
      clearInterval(interval);
    };
  }, [html]);

  // Resolve embedded image CIDs to real attachment URLs if present
  let processedHtml = html;
  if (attachments && attachments.length > 0) {
    attachments.forEach((att) => {
      if (!att || !att.url) return;
      const candidates = [att.contentId, att.cid, att.id, att.filename]
        .filter(Boolean)
        .map((val) => String(val).replace(/^<|>$/g, "").trim())
        .filter(Boolean);
      candidates.forEach((cidVal) => {
        const escapedCid = escapeRegExp(cidVal);
        const cidAttrRegex = new RegExp(`src=["']cid:${escapedCid}["']`, "gi");
        processedHtml = processedHtml.replace(cidAttrRegex, `src="${att.url}"`);
        const cidPlainRegex = new RegExp(`cid:${escapedCid}`, "gi");
        processedHtml = processedHtml.replace(cidPlainRegex, att.url);
      });
    });
  }

  const sanitizedHtml = linkifyEmailHtml(sanitizeEmailHtml(processedHtml));

  // Wrap in a mobile-ready responsive shell with <base target="_blank"> so all links escape the iframe
  const finalSrcDoc = `
    <!DOCTYPE html>
    <html style="margin:0; padding:0;">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <base target="_blank">
        <style>
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            font-size: 14px;
            line-height: 1.6;
            color: #334155;
            background-color: #ffffff;
            margin: 0;
            padding: 8px 8px 24px 8px;
            word-wrap: break-word;
            word-break: break-word;
          }
          img {
            max-width: 100% !important;
            height: auto !important;
          }
          table {
            max-width: 100% !important;
            border-collapse: collapse;
          }
          a {
            color: #2563eb;
            text-decoration: underline;
            cursor: pointer;
            pointer-events: auto;
          }
          @media (prefers-color-scheme: dark) {
            body {
              background-color: #ffffff;
              color: #334155;
            }
          }
        </style>
      </head>
      <body style="margin:0; padding:4px 4px 20px 4px;">
        ${sanitizedHtml}
      </body>
    </html>
  `;

  return (
    <iframe
      ref={iframeRef}
      srcDoc={finalSrcDoc}
      title="Secure Email Body Frame"
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      className="w-full block transition-all duration-150"
      style={{
        height: height,
        minHeight: "320px",
        width: "100%",
        border: "none",
        display: "block"
      }}
    />
  );
}

// Interface for extracted core fields
interface ExtractedContent {
  html: string;
  text: string;
  isJsonParsed: boolean;
  subject?: string;
  from?: string;
  fromName?: string;
  to?: string;
  cc?: string[];
  bcc?: string[];
  attachments?: any[];
}

// Helper to parse JSON safely
const parseJsonSafe = (str: string): any | null => {
  if (!str) return null;
  const trimmed = str.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      return JSON.parse(trimmed);
    } catch (e) {
      return null;
    }
  }
  return null;
};

// Helper to detect and return the payload type (Requirement 5)
const detectPayloadType = (payload: any): "webhook_event" | "email_object" | "email_retrieval_response" | "unknown" => {
  if (!payload || typeof payload !== "object") return "unknown";
  
  // 1. Webhook Event: contains event/type or action, with a nested data object
  if ((payload.type && typeof payload.type === "string" && (payload.type.includes("email.") || payload.type.includes("webhook"))) || (payload.event && payload.data)) {
    return "webhook_event";
  }
  
  // 2. Email Retrieval Response: direct API return containing created_at and no folders or labels
  if (payload.id && (payload.html !== undefined || payload.text !== undefined) && payload.created_at && !payload.folder && !payload.labels) {
    return "email_retrieval_response";
  }
  
  // 3. Email Object: our app's stored representation
  if (payload.id && payload.folder && payload.labels !== undefined) {
    return "email_object";
  }

  return "unknown";
};

// Helper to detect if a string is a valid JSON string to avoid extracting raw stringified JSON payloads as text
const isJsonString = (str: string): boolean => {
  if (typeof str !== "string") return false;
  const trimmed = str.trim();
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try {
      JSON.parse(trimmed);
      return true;
    } catch (e) {}
  }
  return false;
};

// Helper to determine if the email body/html is merely a fallback "no content" placeholder
const isNoContentPlaceholder = (html: string, text: string): boolean => {
  const cleanHtml = (html || "").trim().toLowerCase();
  const cleanText = (text || "").trim().toLowerCase();
  
  if (!cleanHtml && !cleanText) return true;
  
  const placeholders = ["<div>(no content)</div>", "(no content)", "no content", "<div>(no content)</div>"];
  if (placeholders.includes(cleanHtml) || cleanHtml.includes("(no content)")) return true;
  if (placeholders.includes(cleanText) || cleanText.includes("(no content)")) return true;
  
  return false;
};

// Extensively check and extract fields based on Requirement 2 & 10
const getFieldFromObj = (obj: any): { html: string; text: string } => {
  let extractedHtml = "";
  let extractedText = "";
  if (!obj || typeof obj !== "object") return { html: "", text: "" };

  // Helper to decode or stringify safely
  const processValue = (val: any): string => {
    if (!val) return "";
    if (typeof val === "string") {
      return decodeEmailBody(val);
    }
    if (typeof val === "object") {
      try {
        return JSON.stringify(val);
      } catch (e) {
        return "";
      }
    }
    return String(val);
  };

  // Safely check every field listed in Requirement 2:
  // - html
  // - text
  // - body
  // - content
  // - react
  // - message
  // - email.html
  // - email.text

  // First, check nested email object
  const nestedEmail = obj.email;
  if (nestedEmail && typeof nestedEmail === "object") {
    const nested = getFieldFromObj(nestedEmail);
    if (nested.html) extractedHtml = nested.html;
    if (nested.text) extractedText = nested.text;
  }

  // Also check nested data object (for webhooks or API wrappers)
  const nestedData = obj.data;
  if (nestedData && typeof nestedData === "object") {
    const nested = getFieldFromObj(nestedData);
    if (nested.html) extractedHtml = nested.html;
    if (nested.text) extractedText = nested.text;
  }

  // Direct properties checks (Requirement 2 & 10)
  const htmlVal = obj.html || obj.htmlBody || obj.html_body || obj.bodyHtml || obj.body_html;
  if (htmlVal) {
    const processed = processValue(htmlVal);
    if (processed.trim() && !isJsonString(processed)) extractedHtml = processed;
  }

  const textVal = obj.text || obj.textBody || obj.text_body || obj.bodyText || obj.body_text;
  if (textVal) {
    const processed = processValue(textVal);
    if (processed.trim() && !isJsonString(processed)) extractedText = processed;
  }

  const bodyVal = obj.body;
  if (bodyVal) {
    const processed = processValue(bodyVal);
    if (processed.trim() && !isJsonString(processed)) {
      if (processed.includes("<div") || processed.includes("<p") || processed.includes("<html") || processed.includes("<body")) {
        if (!extractedHtml) extractedHtml = processed;
      } else {
        if (!extractedText) extractedText = processed;
      }
    }
  }

  const contentVal = obj.content;
  if (contentVal) {
    const processed = processValue(contentVal);
    if (processed.trim() && !isJsonString(processed)) {
      if (processed.includes("<div") || processed.includes("<p") || processed.includes("<html") || processed.includes("<body")) {
        if (!extractedHtml) extractedHtml = processed;
      } else {
        if (!extractedText) extractedText = processed;
      }
    }
  }

  const reactVal = obj.react;
  if (reactVal) {
    const processed = processValue(reactVal);
    if (processed.trim() && !isJsonString(processed) && !extractedHtml) {
      extractedHtml = processed;
    }
  }

  const messageVal = obj.message;
  if (messageVal) {
    const processed = processValue(messageVal);
    if (processed.trim() && !isJsonString(processed)) {
      if (processed.includes("<div") || processed.includes("<p") || processed.includes("<html") || processed.includes("<body")) {
        if (!extractedHtml) extractedHtml = processed;
      } else {
        if (!extractedText) extractedText = processed;
      }
    }
  }

  return { html: extractedHtml, text: extractedText };
};

// Extractor of email values from diverse payload structures
function extractEmailContent(email: Email): ExtractedContent {
  let html = "";
  let text = "";
  let isJsonParsed = false;
  let subject = email.subject || "";
  let from = email.from || "";
  let fromName = email.fromName || "";
  let to = email.to || "";
  let cc = email.cc || [];
  let bcc = email.bcc || [];
  let attachments = email.attachments || [];

  const emailAny = email as any;

  // 1. Extract from direct properties
  const directFields = getFieldFromObj(emailAny);
  if (directFields.html) html = directFields.html;
  if (directFields.text) text = directFields.text;

  const checkAndExtractFromJson = (jsonStr: string): boolean => {
    if (!jsonStr) return false;
    const parsed = parseJsonSafe(jsonStr);
    if (parsed && typeof parsed === "object") {
      isJsonParsed = true;
      if (parsed.subject) subject = parsed.subject;
      if (parsed.from) {
        if (typeof parsed.from === "object") {
          from = parsed.from.email || parsed.from.address || from;
          fromName = parsed.from.name || fromName;
        } else {
          from = parsed.from;
        }
      }
      if (parsed.fromName) fromName = parsed.fromName;
      if (parsed.to) to = typeof parsed.to === "string" ? parsed.to : (Array.isArray(parsed.to) ? parsed.to.join(", ") : to);
      if (parsed.cc) cc = Array.isArray(parsed.cc) ? parsed.cc : [parsed.cc];
      if (parsed.bcc) bcc = Array.isArray(parsed.bcc) ? parsed.bcc : [parsed.bcc];
      if (parsed.attachments && Array.isArray(parsed.attachments)) attachments = parsed.attachments;

      const extractedFields = getFieldFromObj(parsed);
      if (extractedFields.html && !html) html = extractedFields.html;
      if (extractedFields.text && !text) text = extractedFields.text;
      
      return true;
    }
    return false;
  };

  if (email.body) {
    const isJson = checkAndExtractFromJson(email.body);
    if (!isJson && !html && !text) {
      const decoded = decodeEmailBody(email.body);
      if (decoded.includes("<div") || decoded.includes("<p") || decoded.includes("<html") || decoded.includes("<body")) {
        html = decoded;
      } else {
        text = decoded;
      }
    }
  }

  if (!html && email.htmlBody) {
    const isJson = checkAndExtractFromJson(email.htmlBody);
    if (!isJson) html = decodeEmailBody(email.htmlBody);
  }

  if (!text && email.textBody) {
    const isJson = checkAndExtractFromJson(email.textBody);
    if (!isJson) text = decodeEmailBody(email.textBody);
  }

  // 2. Parse raw MIME/rawSource/raw/payload if present
  const rawCandidate = emailAny.rawMime || emailAny.rawSource || emailAny.raw || emailAny.payload;
  if (rawCandidate && typeof rawCandidate === "string") {
    checkAndExtractFromJson(rawCandidate);
    const parsedMime = parseRawMimeMessage(rawCandidate);
    if (parsedMime.html && !html) html = parsedMime.html;
    if (parsedMime.text && !text) text = parsedMime.text;
    if (parsedMime.attachments && parsedMime.attachments.length > 0) {
      attachments = [...attachments, ...parsedMime.attachments];
    }
  }

  // 3. Fallback: if html & text are still empty, inspect any available raw source, body, or snippet
  if (!html && !text) {
    const fallbackSource = email.body || email.htmlBody || email.textBody || emailAny.rawMime || emailAny.rawSource || emailAny.snippet || "";
    if (fallbackSource && typeof fallbackSource === "string") {
      const decoded = decodeEmailBody(fallbackSource);
      if (decoded.includes("<div") || decoded.includes("<p") || decoded.includes("<html") || decoded.includes("<body") || decoded.includes("<table")) {
        html = decoded;
      } else {
        text = decoded;
      }
    }
  }

  if (!fromName && from) {
    const parts = from.split("@");
    fromName = parts[0] ? parts[0].charAt(0).toUpperCase() + parts[0].slice(1) : "Sender";
  }

  return {
    html,
    text,
    isJsonParsed,
    subject,
    from,
    fromName,
    to,
    cc,
    bcc,
    attachments
  };
}

// Helper to parse ICS / VCALENDAR content using regex
const parseIcsCalendarContent = (icsText: string): any | null => {
  if (!icsText || !icsText.includes("BEGIN:VCALENDAR")) return null;
  
  const summaryMatch = icsText.match(/SUMMARY:(.*)/i);
  const descMatch = icsText.match(/DESCRIPTION:(.*)/i);
  const locMatch = icsText.match(/LOCATION:(.*)/i);
  const orgMatch = icsText.match(/ORGANIZER(?:;CN=([^:\r\n]+))?/i) || icsText.match(/ORGANIZER:mailto:([^\r\n]+)/i);
  const startMatch = icsText.match(/DTSTART:([^\r\n]+)/i);
  const endMatch = icsText.match(/DTEND:([^\r\n]+)/i);

  let meetingTitle = summaryMatch ? summaryMatch[1].trim() : "Meeting Invitation";
  let description = descMatch ? descMatch[1].trim() : "";
  let meetingLink = locMatch ? locMatch[1].trim() : "";
  let host = orgMatch && orgMatch[1] ? orgMatch[1].trim() : "Tonygists Mail User";
  
  let date = "";
  let time = "";
  let duration = "";

  if (startMatch) {
    const rawStart = startMatch[1].trim();
    const match = rawStart.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/);
    if (match) {
      const year = match[1];
      const month = match[2];
      const day = match[3];
      const hour = match[4];
      const min = match[5];
      
      const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
      const dateObj = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
      const dayName = dateObj.toLocaleDateString("en-US", { weekday: "long" });
      
      date = `${dayName}, ${monthNames[parseInt(month) - 1]} ${parseInt(day)}, ${year}`;
      
      let hr = parseInt(hour);
      const ampm = hr >= 12 ? "PM" : "AM";
      hr = hr % 12;
      hr = hr ? hr : 12;
      time = `${hr}:${min} ${ampm} WAT`;
    }
  }

  if (startMatch && endMatch) {
    const sStr = startMatch[1].trim();
    const eStr = endMatch[1].trim();
    const sMatch = sStr.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/);
    const eMatch = eStr.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/);
    if (sMatch && eMatch) {
      const sDate = new Date(parseInt(sMatch[1]), parseInt(sMatch[2]) - 1, parseInt(sMatch[3]), parseInt(sMatch[4]), parseInt(sMatch[5]));
      const eDate = new Date(parseInt(eMatch[1]), parseInt(eMatch[2]) - 1, parseInt(eMatch[3]), parseInt(eMatch[4]), parseInt(eMatch[5]));
      const diffMs = eDate.getTime() - sDate.getTime();
      const diffMins = Math.round(diffMs / 60000);
      if (diffMins > 0) {
        if (diffMins < 60) {
          duration = `${diffMins} Minutes`;
        } else {
          const hrs = Math.floor(diffMins / 60);
          const mins = diffMins % 60;
          duration = mins > 0 ? `${hrs} Hour ${mins} Mins` : `${hrs} ${hrs > 1 ? "Hours" : "Hour"}`;
        }
      }
    }
  }

  let meetingCode = "";
  if (meetingLink) {
    const parts = meetingLink.split("/");
    meetingCode = parts[parts.length - 1] || "";
  }

  return {
    meetingTitle,
    description,
    meetingLink,
    host,
    date,
    time,
    duration,
    meetingCode
  };
};

// Helper to generate a stunning purple meeting invitation HTML identical to Gmail
const tryGenerateMeetingInvitationHtml = (data: any): string | null => {
  if (!data) return null;
  
  const meetingTitle = data.meetingTitle || data.title || data.subject || data.summary || "";
  const host = data.host || data.organizer || data.sender || data.fromName || "Tonygists Workspace";
  const date = data.date || data.meetingDate || "";
  const time = data.time || data.meetingTime || "";
  const duration = data.duration || data.meetingDuration || "";
  const meetingCode = data.meetingCode || data.code || "";
  const meetingLink = data.meetingLink || data.joinUrl || data.link || data.location || "";
  const description = data.description || data.notes || data.descriptionText || "";

  const hasMeetingKeys = (data.meetingTitle || data.meetingCode || data.meetingLink || data.meetingDate || data.time || data.duration) && 
                         (meetingTitle && (meetingLink || meetingCode));

  if (!hasMeetingKeys) return null;

  return `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; background-color: #ffffff; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05);">
  <div style="background: linear-gradient(135deg, #7c3aed, #a855f7); padding: 24px; text-align: center; color: #ffffff;">
    <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; font-weight: 700; margin-bottom: 8px; opacity: 0.9;">Tonygists Mail Workspace</div>
    <h1 style="font-size: 20px; font-weight: 800; margin: 0; letter-spacing: -0.5px; line-height: 1.3;">Meeting Invitation</h1>
  </div>
  
  <div style="padding: 32px 24px;">
    <h2 style="font-size: 22px; font-weight: 700; color: #1e293b; margin-top: 0; margin-bottom: 8px; line-height: 1.2;">${meetingTitle}</h2>
    
    <div style="display: flex; align-items: center; margin-bottom: 24px; font-family: sans-serif;">
      <div style="width: 36px; height: 36px; background-color: #f3e8ff; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-weight: bold; color: #7c3aed; margin-right: 12px; font-size: 16px;">
        ${host ? host[0].toUpperCase() : "M"}
      </div>
      <div>
        <div style="font-size: 12px; color: #64748b; font-weight: 500;">Hosted by</div>
        <div style="font-size: 15px; color: #0f172a; font-weight: 600;">${host}</div>
      </div>
    </div>
    
    <div style="background-color: #f8fafc; border-radius: 8px; padding: 20px; margin-bottom: 28px; border: 1px solid #f1f5f9;">
      <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
        ${date ? `<tr>
          <td style="padding-bottom: 12px; font-size: 13px; color: #64748b; font-weight: 600; width: 120px; text-align: left; vertical-align: top;">Date</td>
          <td style="padding-bottom: 12px; font-size: 14px; color: #1e293b; font-weight: 500; text-align: left;">${date}</td>
        </tr>` : ""}
        ${time ? `<tr>
          <td style="padding-bottom: 12px; font-size: 13px; color: #64748b; font-weight: 600; text-align: left; vertical-align: top;">Time</td>
          <td style="padding-bottom: 12px; font-size: 14px; color: #1e293b; font-weight: 500; text-align: left;">${time}</td>
        </tr>` : ""}
        ${duration ? `<tr>
          <td style="padding-bottom: 12px; font-size: 13px; color: #64748b; font-weight: 600; text-align: left; vertical-align: top;">Duration</td>
          <td style="padding-bottom: 12px; font-size: 14px; color: #1e293b; font-weight: 500; text-align: left;">${duration}</td>
        </tr>` : ""}
        ${meetingCode ? `<tr>
          <td style="font-size: 13px; color: #64748b; font-weight: 600; text-align: left; vertical-align: top;">Meeting Code</td>
          <td style="font-size: 14px; color: #7c3aed; font-weight: 700; font-family: monospace; text-align: left;">${meetingCode}</td>
        </tr>` : ""}
      </table>
    </div>
    
    ${description ? `
    <div style="margin-bottom: 28px;">
      <h3 style="font-size: 12px; color: #64748b; font-weight: 600; margin-top: 0; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 0.5px;">About this meeting</h3>
      <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0; white-space: pre-wrap;">${description}</p>
    </div>
    ` : ""}
    
    <div style="text-align: center; margin-bottom: 24px;">
      <a href="${meetingLink || '#'}" target="_blank" style="display: inline-block; background-color: #7c3aed; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 32px; border-radius: 9999px; box-shadow: 0 4px 6px -1px rgba(124, 58, 237, 0.2), 0 2px 4px -1px rgba(124, 58, 237, 0.1);">
        Join Meeting
      </a>
    </div>

    <div style="text-align: center; border-top: 1px solid #f1f5f9; padding-top: 20px;">
      <a href="data:text/calendar;charset=utf-8,BEGIN:VCALENDAR%0AVERSION:2.0%0ABEGIN:VEVENT%0ASUMMARY:${encodeURIComponent(meetingTitle)}%0ADESCRIPTION:${encodeURIComponent(description || "")}%0ALOCATION:${encodeURIComponent(meetingLink || "")}%0AEND:VEVENT%0AEND:VCALENDAR" download="invite.ics" style="display: inline-flex; align-items: center; color: #7c3aed; text-decoration: none; font-weight: 600; font-size: 13px;">
        <span style="font-size: 14px; margin-right: 6px;">📅</span> Add to Calendar
      </a>
    </div>
  </div>
  
  <div style="background-color: #f8fafc; border-top: 1px solid #e2e8f0; padding: 20px; text-align: center; font-size: 11px; color: #94a3b8; line-height: 1.5;">
    This is an automated meeting invitation from Tonygists Mail Workspace.<br>
    Please ensure you have configured your local timezone before joining.<br>
    &copy; 2026 TonyGists Mail. All rights reserved. Nigeria's Secure Workspace.
  </div>
</div>
`;
};

interface MailViewerProps {
  email: Email;
  customFolders: Folder[];
  customLabels: Label[];
  currentUserEmail?: string;
  onUpdateReadStatus: (id: string, read: boolean) => void;
  onToggleStar: (id: string, starred: boolean) => void;
  onToggleFlag: (id: string, flagged: boolean) => void;
  onMoveToFolder: (id: string, folder: string) => void;
  onDeleteEmail: (id: string) => void;
  onRestoreEmail?: (id: string) => void;
  isRestoring?: boolean;
  onUpdateLabels: (id: string, labels: string[]) => void;
  onTriggerComposeAction: (actionType: "reply" | "replyAll" | "forward", originalEmail: Email, draftedText?: string) => void;
}

export default function MailViewer({
  email,
  customFolders,
  customLabels,
  currentUserEmail,
  onUpdateReadStatus,
  onToggleStar,
  onToggleFlag,
  onMoveToFolder,
  onDeleteEmail,
  onRestoreEmail,
  isRestoring = false,
  onUpdateLabels,
  onTriggerComposeAction
}: MailViewerProps) {
  const [showFolderMenu, setShowFolderMenu] = useState(false);
  const [showLabelMenu, setShowLabelMenu] = useState(false);
  const [copied, setCopied] = useState(false);

  // Requirement 9 & 10 States
  const [developerMode, setDeveloperMode] = useState(false);
  const [activeTab, setActiveTab] = useState<"email" | "attachments" | "headers">("email");

  // Zia AI States
  const [ziaLoading, setZiaLoading] = useState(false);
  const [ziaSummary, setZiaSummary] = useState<string | null>(null);
  const [ziaSummaryError, setZiaSummaryError] = useState<string | null>(null);
  const [ziaReplyDraft, setZiaReplyDraft] = useState<string | null>(null);
  const [ziaDraftError, setZiaDraftError] = useState<string | null>(null);
  const [ziaReplyTone, setZiaReplyTone] = useState<"positive" | "negative" | "clarify">("positive");
  const [customZiaPrompt, setCustomZiaPrompt] = useState("");

  // Check if current user is Admin (for Developer Mode access)
  const isAdmin = currentUserEmail?.trim().toLowerCase() === "tonygiststv@gmail.com" || currentUserEmail?.trim().toLowerCase() === "tonygists@gmail.com" || currentUserEmail?.trim().toLowerCase() === "tonygists2@gmail.com";

  // If developer mode is disabled, reset to activeTab="email" if currently on "headers"
  useEffect(() => {
    if (!developerMode && activeTab === "headers") {
      setActiveTab("email");
    }
  }, [developerMode, activeTab]);

  // Local active email state to support dynamically retrieved/healed content from DB
  const [activeEmail, setActiveEmail] = useState<Email>(email);
  const [previewAttachment, setPreviewAttachment] = useState<any | null>(null);

  // Local storage cache lookup for instant reopening (preserving live read/metadata props)
  useEffect(() => {
    const liveMetadata = {
      read: email.read,
      isRead: (email as any).isRead ?? email.read,
      starred: email.starred,
      flagged: email.flagged,
      folder: email.folder,
      labels: email.labels,
    };
    const targetId = email.id || email.messageId;
    if (targetId) {
      try {
        const cachedStr = localStorage.getItem(`email_body_cache_${targetId}`);
        if (cachedStr) {
          const cachedObj = JSON.parse(cachedStr);
          if (cachedObj && (cachedObj.html || cachedObj.body || cachedObj.textBody || cachedObj.htmlBody)) {
            setActiveEmail({ ...email, ...cachedObj, ...liveMetadata });
            return;
          }
        }
      } catch (e) {}
    }
    setActiveEmail(email);
  }, [
    email.id,
    email.messageId,
    email.read,
    (email as any).isRead,
    email.starred,
    email.flagged,
    email.folder,
    email.labels,
    email.body,
    (email as any).html,
    (email as any).htmlBody,
    (email as any).textBody,
  ]);

  // Self-healing and database retrieval state
  const [healing, setHealing] = useState(false);
  const [healError, setHealError] = useState<string | null>(null);
  const [isLoadingContent, setIsLoadingContent] = useState(true);
  
  // Progressive loading stages
  const [loadingStage, setLoadingStage] = useState<"idle" | "loading-email" | "retrieving-message" | "rendering-content">("idle");

  // Extract content parameters safely from activeEmail
  const extracted = extractEmailContent(activeEmail);

  // Detailed payload logging
  useEffect(() => {
    const isDev = (import.meta as any).env?.DEV || (process.env as any).NODE_ENV !== "production";
    if (isDev) {
      const pType = detectPayloadType(activeEmail);
      console.log(`[Resend Payload Audit] Active Email Object Details (Classification: ${pType}):`, activeEmail);
    }
  }, [activeEmail]);

  // Reset state variables when active email ID changes to ensure clean transition
  useEffect(() => {
    setHealing(false);
    setHealError(null);
    setLoadingStage("idle");
    setZiaSummary(null);
    setZiaSummaryError(null);
    setZiaReplyDraft(null);
    setZiaDraftError(null);
    setCustomZiaPrompt("");
  }, [activeEmail.id]);

  // Check and extract meeting structures
  const getRenderedBodyHtml = (): string => {
    if (extracted.html && extracted.html.includes("BEGIN:VCALENDAR")) {
      const parsed = parseIcsCalendarContent(extracted.html);
      if (parsed) {
        const generated = tryGenerateMeetingInvitationHtml(parsed);
        if (generated) return generated;
      }
    }
    if (extracted.text && extracted.text.includes("BEGIN:VCALENDAR")) {
      const parsed = parseIcsCalendarContent(extracted.text);
      if (parsed) {
        const generated = tryGenerateMeetingInvitationHtml(parsed);
        if (generated) return generated;
      }
    }
    
    const parsedBodyJson = parseJsonSafe(activeEmail.body);
    if (parsedBodyJson) {
      const generated = tryGenerateMeetingInvitationHtml(parsedBodyJson);
      if (generated) return generated;
    }

    return extracted.html || "";
  };

  const finalHtmlBody = getRenderedBodyHtml();
  const rawBodyFallback = activeEmail.body || (activeEmail as any).snippet || (activeEmail as any).rawMime || (activeEmail as any).rawSource || "";
  
  const isEmptyPlaceholder = isNoContentPlaceholder(finalHtmlBody, extracted.text || "");
  const hasContentToDisplay = Boolean(!isEmptyPlaceholder && (finalHtmlBody?.trim() || extracted.text?.trim() || rawBodyFallback?.trim()));

  // Merge attachments if they are defined inside parsed JSON or MIME
  const mergedAttachments = [...(activeEmail.attachments || [])];
  if (extracted.attachments && extracted.attachments.length > 0) {
    const existingUrls = new Set(mergedAttachments.map(a => a.url));
    extracted.attachments.forEach((att: any) => {
      if (att && (att.url || att.filename) && !existingUrls.has(att.url)) {
        mergedAttachments.push(att);
      }
    });
  }

  const getAttachmentDownloadUrl = (att: any): string => {
    if (!att) return "";
    if (att.url && typeof att.url === "string" && att.url.trim()) {
      return att.url.trim();
    }
    const key = att.r2Key || att.key || att.r2_key;
    if (key && typeof key === "string" && key.trim()) {
      return `/api/r2/download?key=${encodeURIComponent(key.trim())}`;
    }
    if (att.id && typeof att.id === "string" && att.id.includes("/")) {
      return `/api/r2/download?key=${encodeURIComponent(att.id.trim())}`;
    }
    return "";
  };

  const hydratedFullIdsRef = useRef<Set<string>>(new Set());

  // Database retrieval & self-healing effect (also hydrates truncated large bodies & on-demand attachments)
  useEffect(() => {
    const targetId = activeEmail.id || activeEmail.messageId;
    if (!targetId || healing) return;
    if (hydratedFullIdsRef.current.has(targetId)) return;

    const isBodyTruncated = Boolean((activeEmail as any).bodyTruncated);
    if (hasContentToDisplay && !isBodyTruncated) return;

    hydratedFullIdsRef.current.add(targetId);
    setHealing(true);
    setLoadingStage("retrieving-message");

    const userEmailParam = encodeURIComponent(currentUserEmail || activeEmail.mailboxId || activeEmail.ownerId || activeEmail.to || activeEmail.from || "");

    let retryCount = 0;
    const attemptFetch = () => {
      fetch(`/api/mail/message/${encodeURIComponent(targetId)}?userEmail=${userEmailParam}`, {
        headers: getAuthHeaders(),
        cache: "no-store"
      })
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (data && data.success && data.email) {
            const fetchedExtracted = extractEmailContent(data.email);
            const fetchedHtml = fetchedExtracted.html || data.email.html || data.email.htmlBody || data.email.body || "";
            const fetchedText = fetchedExtracted.text || data.email.text || data.email.textBody || "";
            if (fetchedHtml || fetchedText || data.email.body) {
              setActiveEmail(prev => ({
                ...prev,
                ...data.email,
                read: prev.id === data.email.id ? prev.read : data.email.read,
                isRead: prev.id === data.email.id ? ((prev as any).isRead ?? prev.read) : (data.email.isRead ?? data.email.read),
                starred: prev.id === data.email.id ? prev.starred : data.email.starred,
                flagged: prev.id === data.email.id ? prev.flagged : data.email.flagged,
                folder: prev.id === data.email.id ? prev.folder : data.email.folder,
                labels: prev.id === data.email.id ? prev.labels : data.email.labels,
                bodyTruncated: false
              }));
              setHealing(false);
              setLoadingStage("idle");
              setHealError(null);
              return;
            }
          }

          if (retryCount < 2) {
            retryCount++;
            setTimeout(attemptFetch, 1000);
            return;
          }

          return fetch(`/api/mail/heal/${encodeURIComponent(targetId)}`, {
            method: "POST",
            headers: getAuthHeaders(),
            cache: "no-store"
          })
            .then(res => res.ok ? res.json() : null)
            .then(healData => {
              if (healData && healData.success) {
                return fetch(`/api/mail/message/${encodeURIComponent(targetId)}?userEmail=${userEmailParam}`, {
                  headers: getAuthHeaders(),
                  cache: "no-store"
                })
                  .then(res => res.ok ? res.json() : null)
                  .then(finalDbData => {
                    if (finalDbData && finalDbData.success && finalDbData.email) {
                      setActiveEmail(prev => ({
                        ...prev,
                        ...finalDbData.email,
                        read: prev.id === finalDbData.email.id ? prev.read : finalDbData.email.read,
                        isRead: prev.id === finalDbData.email.id ? ((prev as any).isRead ?? prev.read) : (finalDbData.email.isRead ?? finalDbData.email.read),
                        starred: prev.id === finalDbData.email.id ? prev.starred : finalDbData.email.starred,
                        flagged: prev.id === finalDbData.email.id ? prev.flagged : finalDbData.email.flagged,
                        folder: prev.id === finalDbData.email.id ? prev.folder : finalDbData.email.folder,
                        labels: prev.id === finalDbData.email.id ? prev.labels : finalDbData.email.labels,
                        bodyTruncated: false
                      }));
                      setHealError(null);
                      return;
                    }
                  });
              }
            });
        })
        .catch(err => {
          console.warn("[EMAIL FETCH ERROR] Error attempting to retrieve stored body:", err);
        })
        .finally(() => {
          setHealing(false);
          setLoadingStage("idle");
        });
    };

    attemptFetch();
  }, [activeEmail.id, activeEmail.messageId, hasContentToDisplay]);

  const handleCopyEmail = () => {
    const tempDiv = document.createElement("div");
    tempDiv.innerHTML = finalHtmlBody || extracted.text;
    const plainText = tempDiv.textContent || tempDiv.innerText || "";
    const headerDetails = `Subject: ${extracted.subject}\nFrom: ${extracted.fromName} <${extracted.from}>\nTo: <${extracted.to}>\nDate: ${new Date(email.timestamp).toLocaleString()}\n\n`;
    navigator.clipboard.writeText(headerDetails + plainText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const linkifyHtml = (htmlStr: string) => linkifyEmailHtml(htmlStr);

  const handleToggleLabel = (labelName: string) => {
    const currentLabels = activeEmail.labels || [];
    const isTagged = currentLabels.includes(labelName);
    const updated = isTagged 
      ? currentLabels.filter(l => l !== labelName)
      : [...currentLabels, labelName];
    onUpdateLabels(activeEmail.id, updated);
  };

  // Zia Summarize Email
  const handleZiaSummarize = async () => {
    if (ziaLoading) return;
    setZiaLoading(true);
    setZiaSummaryError(null);
    try {
      const data = await callGeminiApi(
        "/api/gemini/zia-summary",
        {
          emailBody: finalHtmlBody || extracted.text || activeEmail.body || email.body,
          subject: extracted.subject,
          sender: `${extracted.fromName} <${extracted.from}>`
        },
        { skipCache: Boolean(ziaSummaryError) }
      );
      if (data && data.summary) {
        setZiaSummary(data.summary);
      } else {
        setZiaSummaryError("Tonygists AI could not formulate a summary for this content.");
      }
    } catch (err: any) {
      const isRateLimit = err.message?.toLowerCase().includes("rate limit") || err.message?.toLowerCase().includes("429");
      const displayMsg = isRateLimit
        ? "Rate limit reached. Please wait a moment and try again."
        : (err.message || "Failed to reach Tonygists AI server.");
      setZiaSummaryError(displayMsg);
    } finally {
      setZiaLoading(false);
    }
  };

  // Zia Draft Reply
  const handleZiaDraftReply = async () => {
    if (ziaLoading) return;
    setZiaLoading(true);
    setZiaDraftError(null);
    try {
      let promptText = "";
      if (ziaReplyTone === "positive") {
        promptText = "Draft a polite, positive reply accepting the inquiry or agreeing with the points.";
      } else if (ziaReplyTone === "negative") {
        promptText = "Draft a polite decline or professional rejection of the request/proposal.";
      } else {
        promptText = "Draft a follow-up asking for more details or clarification on their requests.";
      }

      if (customZiaPrompt.trim()) {
        promptText += ` Keep this specific user request in mind: "${customZiaPrompt.trim()}"`;
      }

      const rawEmailContent = finalHtmlBody || extracted.text || activeEmail.body || email.body || "";
      const plainEmailContent = rawEmailContent.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 6000);

      const data = await callGeminiApi(
        "/api/gemini/zia-compose",
        {
          action: "generate",
          prompt: promptText,
          emailBody: plainEmailContent,
          context: {
            from: extracted.to,
            to: extracted.from,
            subject: `Re: ${extracted.subject}`,
            body: plainEmailContent
          }
        },
        { skipCache: Boolean(ziaReplyDraft || ziaDraftError) }
      );

      if (data && data.text) {
        let cleanText = data.text;
        const subjectIndex = cleanText.toLowerCase().indexOf("subject:");
        if (subjectIndex !== -1) {
          const bodyIndex = cleanText.indexOf("\n\n", subjectIndex);
          if (bodyIndex !== -1) {
            cleanText = cleanText.substring(bodyIndex + 2);
          }
        }
        setZiaReplyDraft(cleanText);
      } else {
        setZiaDraftError("Failed to generate draft. Please try again.");
      }
    } catch (err: any) {
      const isRateLimit = err.message?.toLowerCase().includes("rate limit") || err.message?.toLowerCase().includes("429");
      const displayMsg = isRateLimit
        ? "Rate limit reached. Please wait a moment and try again."
        : (err.message || "Failed to reach Tonygists AI server.");
      setZiaDraftError(displayMsg);
    } finally {
      setZiaLoading(false);
    }
  };

  // Deciding visibility constraints on BCC metadata to users (Requirement 3)
  const isSenderOfMail = extracted.from?.trim().toLowerCase() === currentUserEmail?.trim().toLowerCase();
  const isSentFolderMail = activeEmail.folder === "sent";
  const permittedBccVisibility = isSenderOfMail || isSentFolderMail;
  const replyToAddress = (activeEmail as any).replyTo || (email as any).replyTo || "";

  return (
    <div id="mail-viewer" className="flex-1 min-h-0 bg-slate-50 dark:bg-slate-900 flex flex-col h-full overflow-hidden select-text">
      
      {/* 1. Detail top toolbar */}
      <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-white dark:bg-slate-900 flex-shrink-0 shadow-sm">
        <div className="flex items-center gap-0.5 flex-wrap">
          <button
            onClick={() => onTriggerComposeAction("reply", activeEmail)}
            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition-all"
            title="Reply"
          >
            <CornerUpLeft className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Reply</span>
          </button>
          <button
            onClick={() => onTriggerComposeAction("replyAll", activeEmail)}
            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition-all"
            title="Reply All"
          >
            <Reply className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Reply All</span>
          </button>
          <button
            onClick={() => onTriggerComposeAction("forward", activeEmail)}
            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition-all"
            title="Forward"
          >
            <CornerUpRight className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Forward</span>
          </button>

          <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1.5" />

          <button
            onClick={() => onUpdateReadStatus(activeEmail.id, !activeEmail.read)}
            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 rounded cursor-pointer transition-all"
            title={activeEmail.read ? "Mark as Unread" : "Mark as Read"}
          >
            {activeEmail.read ? <Mail className="w-3.5 h-3.5" /> : <MailOpen className="w-3.5 h-3.5" />}
          </button>

          <button
            onClick={() => onDeleteEmail(activeEmail.id)}
            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-red-600 rounded cursor-pointer transition-all"
            title={activeEmail.folder === "trash" || (activeEmail as any).deleted ? "Delete Permanently" : "Move to Trash"}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          {onRestoreEmail && (activeEmail.folder === "trash" || (activeEmail as any).deleted) && (
            <button
              onClick={() => onRestoreEmail(activeEmail.id)}
              disabled={isRestoring}
              className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-blue-600 dark:text-blue-400 hover:text-blue-700 rounded flex items-center gap-1 text-xs font-semibold cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              title={isRestoring ? "Restoring..." : "Restore from Trash"}
            >
              {isRestoring ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isRestoring ? "Restoring..." : "Restore"}</span>
            </button>
          )}
          {activeEmail.folder === "spam" && (
            <button
              onClick={() => onMoveToFolder(activeEmail.id, "inbox")}
              className="p-1.5 hover:bg-emerald-50 text-emerald-700 hover:text-emerald-800 rounded flex items-center gap-1 text-xs font-semibold cursor-pointer transition-all"
              title="Remove from Spam (Move to Inbox)"
            >
              <Inbox className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Not Spam</span>
            </button>
          )}
          <button
            onClick={() => onMoveToFolder(activeEmail.id, "archive")}
            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded cursor-pointer transition-all"
            title="Archive"
          >
            <Archive className="w-3.5 h-3.5" />
          </button>

          <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1.5" />

          {/* Move to folder */}
          <div className="relative">
            <button
              onClick={() => {
                setShowFolderMenu(!showFolderMenu);
                setShowLabelMenu(false);
              }}
              className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded flex items-center gap-0.5 text-xs font-semibold cursor-pointer transition-all"
              title="Folder moves"
            >
              <FolderOpen className="w-3.5 h-3.5" /> <span>Folder</span> <ChevronDown className="w-3 h-3" />
            </button>
            {showFolderMenu && (
              <div className="absolute left-0 top-7 mt-1 w-48 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-xl rounded-md py-1 z-30">
                <div className="text-[9px] uppercase font-bold text-slate-400 dark:text-slate-500 px-3 py-1 border-b border-slate-100 dark:border-slate-700">Move to:</div>
                {(["inbox", "archive", "spam", "trash"] as const).map(folder => (
                  <button
                    key={folder}
                    onClick={() => {
                      onMoveToFolder(activeEmail.id, folder);
                      setShowFolderMenu(false);
                    }}
                    className={`w-full text-left px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-700 capitalize cursor-pointer ${activeEmail.folder === folder ? "font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40" : "text-slate-700 dark:text-slate-300"}`}
                  >
                    {folder}
                  </button>
                ))}
                {customFolders.map(folder => (
                  <button
                    key={folder.id}
                    onClick={() => {
                      onMoveToFolder(activeEmail.id, folder.id);
                      setShowFolderMenu(false);
                    }}
                    className={`w-full text-left px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer ${activeEmail.folder === folder.id ? "font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40" : "text-slate-700 dark:text-slate-300"}`}
                  >
                    {folder.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Toggle label */}
          <div className="relative">
            <button
              onClick={() => {
                setShowLabelMenu(!showLabelMenu);
                setShowFolderMenu(false);
              }}
              className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded flex items-center gap-0.5 text-xs font-semibold cursor-pointer transition-all"
              title="Tag details"
            >
              <Tag className="w-3.5 h-3.5" /> <span>Tag</span> <ChevronDown className="w-3 h-3" />
            </button>
            {showLabelMenu && (
              <div className="absolute left-0 top-7 mt-1 w-48 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-xl rounded-md py-1 z-30">
                <div className="text-[9px] uppercase font-bold text-slate-400 dark:text-slate-500 px-3 py-1 border-b border-slate-100 dark:border-slate-700">Toggle Labels:</div>
                {customLabels.map(label => {
                  const isTagged = (activeEmail.labels || []).includes(label.name);
                  return (
                    <button
                      key={label.id}
                      onClick={() => handleToggleLabel(label.name)}
                      className="w-full text-left px-3 py-1.5 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-between cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5">
                        <div className={`w-2 h-2 rounded-full ${label.color}`} />
                        <span>{label.name}</span>
                      </div>
                      {isTagged && <Check className="w-3 h-3 text-blue-600 dark:text-blue-400" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1.5" />

          {/* Copy email body */}
          <button
            onClick={handleCopyEmail}
            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition-all"
            title="Copy email content"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-700 dark:text-emerald-400">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Email</span>
              </>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2">
          {/* Admin-only Developer Mode Toggle (Requirement 10) */}
          {isAdmin && (
            <button
              onClick={() => setDeveloperMode(!developerMode)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-bold transition-all border ${
                developerMode
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-800"
                  : "bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700 dark:hover:bg-slate-700"
              }`}
              title="Admin Developer Console Trigger"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Dev Mode:</span>
              <span>{developerMode ? "ON" : "OFF"}</span>
            </button>
          )}

          <button
            onClick={() => onToggleStar(activeEmail.id, !activeEmail.starred)}
            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded text-slate-400 hover:text-amber-500 cursor-pointer transition-all"
            title={activeEmail.starred ? "Unstar email" : "Star email"}
          >
            <Star className={`w-4 h-4 ${activeEmail.starred ? "fill-amber-500 text-amber-500" : ""}`} />
          </button>
          <button
            onClick={() => onToggleFlag(activeEmail.id, !activeEmail.flagged)}
            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded text-slate-400 hover:text-indigo-600 cursor-pointer transition-all"
            title={activeEmail.flagged ? "Unflag email" : "Flag email"}
          >
            <Flag className={`w-4 h-4 ${activeEmail.flagged ? "fill-indigo-600 text-indigo-600" : ""}`} />
          </button>
        </div>
      </div>

      {/* Main viewer workspace split: Content on left, Zia AI assistant on right */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden bg-slate-50 dark:bg-slate-950">
        
        {/* Email content reading column: independent scroll container + dedicated bottom action bar */}
        <div className="flex-none lg:flex-1 min-w-0 lg:min-h-0 flex flex-col lg:overflow-hidden bg-white dark:bg-slate-900">
          
          {/* Independently scrollable email content area with generous bottom breathing room */}
          <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto p-4 sm:p-6 pb-8 space-y-4">
          
          {/* Metadata Clean Header (Requirement 3 & 4 - Hides internal IDs/payloads) */}
          <div className="p-5 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-950/35 space-y-3.5 shadow-3xs">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-50 tracking-tight leading-tight select-text">
              {extracted.subject || "(No Subject)"}
            </h1>

            <div className="flex items-start gap-3.5 pt-1">
              <div className="w-10 h-10 bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-400 rounded-full flex items-center justify-center font-bold flex-shrink-0 text-base shadow-sm border border-indigo-200 dark:border-indigo-900">
                {extracted.fromName ? extracted.fromName[0].toUpperCase() : <User className="w-5 h-5" />}
              </div>
              
              <div className="flex-1 min-w-0 space-y-1 text-slate-600 dark:text-slate-300">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{extracted.fromName}</span>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500 font-medium flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {new Date(activeEmail.timestamp || email.timestamp).toLocaleString()}
                  </span>
                </div>
                
                <div className="grid grid-cols-1 gap-0.5 text-xs font-mono">
                  <div className="truncate"><span className="font-semibold text-slate-400 dark:text-slate-500">From:</span> &lt;{extracted.from}&gt;</div>
                  {replyToAddress && (
                    <div className="truncate"><span className="font-semibold text-slate-400 dark:text-slate-500">Reply-To:</span> &lt;{replyToAddress}&gt;</div>
                  )}
                  <div className="truncate"><span className="font-semibold text-slate-400 dark:text-slate-500">To:</span> &lt;{extracted.to}&gt;</div>
                  
                  {extracted.cc && extracted.cc.length > 0 && (
                    <div className="truncate"><span className="font-semibold text-slate-400 dark:text-slate-500">Cc:</span> {extracted.cc.join(", ")}</div>
                  )}
                  
                  {permittedBccVisibility && extracted.bcc && extracted.bcc.length > 0 && (
                    <div className="truncate text-purple-600 dark:text-purple-400 font-semibold"><span className="text-slate-400 dark:text-slate-500 font-normal">Bcc:</span> {extracted.bcc.join(", ")}</div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Email View Navigation Tabs (Requirement 9) */}
          <div className="flex border-b border-slate-200 dark:border-slate-800 gap-1 mt-1 flex-shrink-0">
            <button
              onClick={() => setActiveTab("email")}
              className={`px-4 py-2 text-xs font-bold transition-all flex items-center gap-1.5 border-b-2 ${
                activeTab === "email"
                  ? "border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400"
                  : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              <FileText className="w-3.5 h-3.5" /> Email
            </button>
            <button
              onClick={() => setActiveTab("attachments")}
              className={`px-4 py-2 text-xs font-bold transition-all flex items-center gap-1.5 border-b-2 relative ${
                activeTab === "attachments"
                  ? "border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400"
                  : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              <Paperclip className="w-3.5 h-3.5" /> Attachments
              {mergedAttachments.length > 0 && (
                <span className="ml-1 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 px-1.5 py-0.2 text-[9px] rounded-full font-bold">
                  {mergedAttachments.length}
                </span>
              )}
            </button>
            
            {developerMode && (
              <button
                onClick={() => setActiveTab("headers")}
                className={`px-4 py-2 text-xs font-bold transition-all flex items-center gap-1.5 border-b-2 ${
                  activeTab === "headers"
                    ? "border-emerald-500 text-emerald-600 dark:border-emerald-400 dark:text-emerald-400"
                    : "border-transparent text-slate-500 hover:text-emerald-600"
                }`}
              >
                <Terminal className="w-3.5 h-3.5" /> Headers & Logs
              </button>
            )}
          </div>

          {/* Tab Workspaces (natural block flow prevents flex clamping and iframe overflow overlap) */}
          <div className="w-full space-y-4 pb-2">
            
            {/* 1. EMAIL TAB BODY */}
            {activeTab === "email" && (
              <div className="space-y-4">
                {/* Progressive Loading Stages */}
                {(loadingStage === "loading-email" || loadingStage === "retrieving-message" || healing) ? (
                  <div className="border border-dashed border-blue-250 dark:border-blue-800 rounded-xl p-8 flex flex-col items-center justify-center text-center select-none bg-blue-50/10 dark:bg-blue-950/5 min-h-[200px]">
                    <Loader2 className="w-8 h-8 text-blue-500 animate-spin mb-3" />
                    <p className="text-sm font-semibold text-blue-600 dark:text-blue-400">Loading email...</p>
                    <p className="text-xs text-slate-400 dark:text-slate-500 mt-1.5">Retrieving complete message body...</p>
                  </div>
                ) : finalHtmlBody ? (
                  /* Safe Sanitized HTML View */
                  <div className="bg-white border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-5 select-text shadow-3xs max-w-full overflow-x-auto overflow-y-hidden">
                    <SecureEmailIframe 
                      html={linkifyHtml(finalHtmlBody)} 
                      attachments={mergedAttachments} 
                    />
                  </div>
                ) : extracted.text ? (
                  /* Plain Text View */
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 select-text shadow-3xs min-h-[200px] max-w-full overflow-x-auto">
                    <div className="font-sans text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap break-words select-text">
                      {renderPlainTextWithLinks(extracted.text)}
                    </div>
                  </div>
                ) : rawBodyFallback ? (
                  /* Raw Body / Snippet Fallback View */
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 select-text shadow-3xs min-h-[200px] max-w-full overflow-x-auto">
                    <div className="font-mono text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap break-words select-text">
                      {renderPlainTextWithLinks(rawBodyFallback)}
                    </div>
                  </div>
                ) : (
                  /* Clean Empty Body Banner with Re-sync */
                  <div className="border border-dashed border-slate-200 dark:border-slate-800 rounded-xl p-8 flex flex-col items-center justify-center text-center select-none bg-slate-50/50 dark:bg-slate-950/20 min-h-[200px]">
                    <Info className="w-8 h-8 text-slate-400 dark:text-slate-600 mb-2.5" />
                    <p className="text-base font-semibold text-slate-600 dark:text-slate-400 max-w-md text-center">
                      This email has no message body content.
                    </p>
                    <button
                      onClick={() => {
                        setHealing(true);
                        const targetId = activeEmail.id || activeEmail.messageId;
                        const userEmailParam = encodeURIComponent(currentUserEmail || activeEmail.mailboxId || activeEmail.ownerId || activeEmail.to || activeEmail.from || "");
                        fetch(`/api/mail/heal/${encodeURIComponent(targetId)}`, { method: "POST", headers: getAuthHeaders(), cache: "no-store" })
                          .then(() => fetch(`/api/mail/message/${encodeURIComponent(targetId)}?userEmail=${userEmailParam}`, { headers: getAuthHeaders(), cache: "no-store" }))
                          .then(r => r.ok ? r.json() : null)
                          .then(d => {
                            if (d && d.success && d.email) setActiveEmail(prev => ({ ...prev, ...d.email }));
                          })
                          .finally(() => setHealing(false));
                      }}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white text-xs font-bold transition-colors shadow-xs cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5" /> Re-sync Email Content
                    </button>
                  </div>
                )}

                {/* Inlined Attachments under Email body for convenience */}
                {mergedAttachments.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-slate-150 dark:border-slate-800">
                    <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2.5 flex items-center gap-1 select-none">
                      <Paperclip className="w-3.5 h-3.5" /> Attached Files ({mergedAttachments.length})
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                      {mergedAttachments.map((att) => (
                        <div
                          key={att.id || att.filename}
                          className="flex items-center justify-between gap-2 p-2.5 border border-slate-250 dark:border-slate-750 rounded-lg bg-white dark:bg-slate-900 shadow-3xs"
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <div className="p-2 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 rounded-lg">
                              <FileText className="w-4 h-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate" title={att.filename}>
                                {att.filename}
                              </p>
                              <p className="text-[10px] text-slate-400 dark:text-slate-500 font-mono mt-0.5">
                                {att.contentType?.split("/")[1]?.toUpperCase() || "FILE"}
                                {att.size ? ` • ${(att.size / 1024).toFixed(1)} KB` : ""}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            {(att.contentType?.startsWith("image/") || att.contentType?.includes("pdf") || att.filename?.match(/\.(png|jpg|jpeg|gif|webp|svg|pdf)$/i)) && (
                              <button
                                onClick={() => setPreviewAttachment(att)}
                                title="Preview File"
                                className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-md transition-colors cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <a
                              href={getAttachmentDownloadUrl(att) || "#"}
                              target="_blank"
                              rel="noreferrer"
                              download={att.filename}
                              title="Download File"
                              className="p-1.5 hover:bg-blue-50 dark:hover:bg-blue-950 text-blue-600 dark:text-blue-400 rounded-md transition-colors cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 2. ATTACHMENTS TAB */}
            {activeTab === "attachments" && (
              <div className="py-4 space-y-4 flex-1">
                {mergedAttachments.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                    {mergedAttachments.map((att) => {
                      const isImageOrPdf = att.contentType?.startsWith("image/") || att.contentType?.includes("pdf") || att.filename?.match(/\.(png|jpg|jpeg|gif|webp|svg|pdf)$/i);
                      return (
                        <div
                          key={att.id || att.filename}
                          className="flex flex-col justify-between p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-3xs hover:border-blue-500 dark:hover:border-blue-500 transition-all group relative"
                        >
                          <div className="flex items-start gap-3">
                            <div className="p-3 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 rounded-lg">
                              <FileText className="w-5 h-5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate mb-1" title={att.filename}>
                                {att.filename}
                              </p>
                              <p className="text-[10px] text-slate-400 dark:text-slate-500 font-mono">
                                Content-Type: {att.contentType || "application/octet-stream"}
                              </p>
                              {att.size && (
                                <p className="text-[10px] text-slate-400 dark:text-slate-500 font-mono mt-0.5">
                                  File Size: {(att.size / 1024).toFixed(1)} KB
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2">
                            {isImageOrPdf && (
                              <button
                                onClick={() => setPreviewAttachment(att)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs rounded-lg transition-colors cursor-pointer"
                              >
                                <Eye className="w-3 h-3" /> Preview
                              </button>
                            )}
                            <a
                              href={getAttachmentDownloadUrl(att) || "#"}
                              target="_blank"
                              rel="noreferrer"
                              download={att.filename}
                              className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-xs rounded-lg transition-colors cursor-pointer"
                            >
                              <Download className="w-3 h-3" /> Download
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="border border-dashed border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center select-none bg-slate-50/50 dark:bg-slate-950/25 flex flex-col items-center justify-center">
                    <Paperclip className="w-8 h-8 text-slate-400 dark:text-slate-600 mb-2.5" />
                    <p className="text-sm font-semibold text-slate-600 dark:text-slate-400">No attachments in this email.</p>
                    <p className="text-xs text-slate-400 mt-1">Files attached to this email will be listed here for quick access.</p>
                  </div>
                )}
              </div>
            )}

            {/* Attachment Preview Modal */}
            {previewAttachment && (() => {
              const previewUrl = getAttachmentDownloadUrl(previewAttachment);
              const isImage = previewAttachment.contentType?.startsWith("image/") || previewAttachment.filename?.match(/\.(png|jpg|jpeg|gif|webp|svg)$/i);
              const isPdf = previewAttachment.contentType?.includes("pdf") || previewAttachment.filename?.match(/\.pdf$/i);
              return (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 p-4 backdrop-blur-xs">
                  <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
                    <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="w-4 h-4 text-blue-500" />
                        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 truncate">{previewAttachment.filename}</h3>
                      </div>
                      <button
                        onClick={() => setPreviewAttachment(null)}
                        className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>
                    <div className="p-4 flex-1 overflow-auto flex items-center justify-center bg-slate-50 dark:bg-slate-950 min-h-[300px]">
                      {previewUrl ? (
                        isImage ? (
                          <img src={previewUrl} alt={previewAttachment.filename} className="max-w-full max-h-[60vh] object-contain rounded-lg shadow-sm" />
                        ) : isPdf ? (
                          <iframe src={previewUrl} title={previewAttachment.filename} className="w-full h-[60vh] border-0 rounded-lg shadow-sm" />
                        ) : (
                          <div className="flex flex-col items-center justify-center text-center p-8 space-y-3">
                            <FileText className="w-12 h-12 text-blue-500 opacity-80" />
                            <p className="text-sm font-bold text-slate-800 dark:text-slate-200">{previewAttachment.filename}</p>
                            <p className="text-xs text-slate-400">File ready for download.</p>
                          </div>
                        )
                      ) : (
                        <div className="flex flex-col items-center justify-center text-center p-8 space-y-3">
                          <FileText className="w-12 h-12 text-slate-400" />
                          <p className="text-sm font-bold text-slate-800 dark:text-slate-200">{previewAttachment.filename}</p>
                          <p className="text-xs text-slate-400">Preview not available for this attachment.</p>
                        </div>
                      )}
                    </div>
                    <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 bg-white dark:bg-slate-900">
                      <a
                        href={previewUrl || "#"}
                        target="_blank"
                        rel="noreferrer"
                        download={previewAttachment.filename}
                        className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" /> Download
                      </a>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* 3. HEADERS & LOGS TAB (Requirement 10 - Admin Developer Console) */}
            {activeTab === "headers" && developerMode && (
              <div className="py-4 space-y-5 flex-1 select-text">
                
                {/* Delivery Logs */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Delivery & Routing Log</h4>
                  <div className="bg-slate-900 text-slate-200 font-mono p-4 rounded-xl text-xs space-y-1.5 border border-slate-800 select-text">
                    <div><span className="text-slate-500">Log Timestamp:</span> {new Date().toISOString()}</div>
                    <div><span className="text-slate-500">Internal Message ID:</span> {email.id}</div>
                    <div><span className="text-slate-500">MIME messageId:</span> {email.messageId || "N/A"}</div>
                    <div><span className="text-slate-500">Owner Mailbox:</span> {email.ownerId}</div>
                    <div><span className="text-slate-500">Folder Storage:</span> {email.folder}</div>
                    <div><span className="text-slate-500">Read Status:</span> {email.read ? "TRUE" : "FALSE"}</div>
                    <div><span className="text-slate-500">Starred:</span> {email.starred ? "TRUE" : "FALSE"}</div>
                    <div><span className="text-slate-500">Webhook Event:</span> {String((email as any).deliveryStatus || "No Webhook Logged")}</div>
                    <div><span className="text-slate-500">SMTP Router status:</span> {email.folder === "spam" ? "SPAM FILTER MATCH" : "ACCEPTED"}</div>
                  </div>
                </div>

                {/* SMTP Headers */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">MIME SMTP Headers</h4>
                  <div className="bg-slate-900 text-slate-200 font-mono p-4 rounded-xl text-xs space-y-1 overflow-x-auto border border-slate-800 max-h-64 select-text">
                    <div><span className="text-emerald-400">Received:</span> from mail.tonygistsmail.name.ng (unknown [127.0.0.1]) by postfix-smtp-relay; {new Date(email.timestamp).toUTCString()}</div>
                    <div><span className="text-emerald-400">MIME-Version:</span> 1.0</div>
                    <div><span className="text-emerald-400">Content-Type:</span> multipart/alternative; boundary="boundary-tonygists-mail-v1"</div>
                    <div><span className="text-emerald-400">From:</span> {extracted.fromName} &lt;{extracted.from}&gt;</div>
                    <div><span className="text-emerald-400">To:</span> &lt;{extracted.to}&gt;</div>
                    {extracted.cc && extracted.cc.length > 0 && (
                      <div><span className="text-emerald-400">Cc:</span> {extracted.cc.join(", ")}</div>
                    )}
                    <div><span className="text-emerald-400">Subject:</span> {extracted.subject}</div>
                    <div><span className="text-emerald-400">Message-ID:</span> &lt;{email.messageId || `msg-${email.id}@tonygistsmail.name.ng`}&gt;</div>
                    <div><span className="text-emerald-400">X-Priority:</span> 3 (Normal)</div>
                    <div><span className="text-emerald-400">X-Mailer:</span> Tonygists SMTP Engine v2.4</div>
                    <div><span className="text-emerald-400">X-Processed-By:</span> Tonygists AI Inbound Route Gateway</div>
                    <div><span className="text-emerald-400">X-Spam-Status:</span> {email.folder === "spam" ? "Yes" : "No"}</div>
                  </div>
                </div>

                {/* Raw JSON payload (Perfect formatting for debugging) */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Raw JSON Database Payload</h4>
                  <div className="relative">
                    <pre className="bg-slate-900 text-slate-200 font-mono p-4 rounded-xl text-xs overflow-x-auto border border-slate-800 max-h-96 select-text whitespace-pre-wrap break-all">
                      {JSON.stringify(activeEmail, null, 2)}
                    </pre>
                  </div>
                </div>
              </div>
            )}
          </div>
          </div>

          {/* Dedicated bottom email action toolbar (non-overlapping, high-contrast, responsive) */}
          <div className="flex-shrink-0 px-4 sm:px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center gap-2.5 select-none shadow-[0_-2px_8px_rgba(15,23,42,0.04)] relative z-10">
            <button
              type="button"
              onClick={() => onTriggerComposeAction("reply", activeEmail)}
              className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 min-h-[40px] bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-lg text-xs font-bold cursor-pointer transition-colors shadow-xs whitespace-nowrap shrink-0"
            >
              <CornerUpLeft className="w-3.5 h-3.5" />
              <span>Reply</span>
            </button>
            <button
              type="button"
              onClick={() => onTriggerComposeAction("forward", activeEmail)}
              className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 min-h-[40px] bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 active:bg-slate-200 dark:active:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-600 rounded-lg text-xs font-bold cursor-pointer transition-colors shadow-2xs whitespace-nowrap shrink-0"
            >
              <CornerUpRight className="w-3.5 h-3.5" />
              <span>Forward</span>
            </button>
          </div>
        </div>

        {/* Tonygists AI Smart Assistant Panel (Docked on Right) */}
        <div className="w-full lg:w-64 xl:w-72 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 flex flex-col justify-between lg:overflow-y-auto flex-shrink-0 text-slate-700 dark:text-slate-300 select-text">
          <div className="space-y-5">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-blue-600 text-white rounded-lg shadow-2xs">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-xs font-bold text-slate-850 dark:text-slate-100 uppercase tracking-wider leading-none">TONYGISTS AI SMART ASSIST</h3>
                <p className="text-[10px] text-slate-400 mt-0.5">Manage mail productivity seamlessly</p>
              </div>
            </div>

            <hr className="border-slate-200 dark:border-slate-800" />

            {/* AI Summary Block */}
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-blue-600" /> Executive Summary
              </h4>
              <p className="text-[10px] text-slate-400 dark:text-slate-500 leading-normal">
                Let Tonygists AI analyze and summarize the core objectives or action items of this email.
              </p>
              
              {ziaSummaryError ? (
                <div className="p-2.5 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-lg text-[11px] text-red-700 dark:text-red-300 leading-snug">
                  {ziaSummaryError}
                </div>
              ) : ziaSummary ? (
                <div className="p-3 bg-blue-50/50 dark:bg-blue-950/20 border border-blue-100 dark:border-blue-900/50 rounded-lg text-xs text-blue-900 dark:text-blue-300 whitespace-pre-line leading-relaxed shadow-3xs">
                  {ziaSummary}
                </div>
              ) : null}

              <button
                disabled={ziaLoading}
                onClick={handleZiaSummarize}
                className="w-full py-1.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold text-xs rounded-lg shadow-2xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {ziaLoading ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                Summarize Email
              </button>
            </div>

            <hr className="border-slate-200 dark:border-slate-800" />

            {/* AI Reply Drafting Panel */}
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <Reply className="w-3.5 h-3.5 text-blue-600" /> Smart Reply Composer
              </h4>
              
              <div className="flex items-center gap-0.5 bg-slate-200 dark:bg-slate-800 p-0.5 rounded-lg select-none">
                {(["positive", "negative", "clarify"] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setZiaReplyTone(t)}
                    className={`flex-1 text-[10px] py-0.5 font-bold rounded-md capitalize transition-all cursor-pointer ${
                      ziaReplyTone === t 
                        ? "bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-2xs" 
                        : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    }`}
                  >
                    {t === "clarify" ? "Clarify" : t === "positive" ? "Accept" : "Reject"}
                  </button>
                ))}
              </div>

              <textarea
                value={customZiaPrompt}
                onChange={(e) => setCustomZiaPrompt(e.target.value)}
                placeholder="Include custom guidelines..."
                rows={2}
                className="w-full bg-white dark:bg-slate-900 p-2 border border-slate-300 dark:border-slate-700 rounded-lg text-[11px] placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500 text-slate-800 dark:text-slate-100"
              />

              {ziaDraftError ? (
                <div className="p-2.5 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-lg text-[11px] text-red-700 dark:text-red-300 leading-snug">
                  {ziaDraftError}
                </div>
              ) : ziaReplyDraft ? (
                <div className="p-2.5 bg-blue-50/50 dark:bg-blue-950/20 border border-blue-100 dark:border-blue-900/50 rounded-lg text-xs text-blue-900 dark:text-blue-300 space-y-1.5 max-h-40 overflow-y-auto">
                  <div className="font-semibold text-[9px] text-blue-600 dark:text-blue-400 uppercase">Tonygists AI Draft Response:</div>
                  <div className="whitespace-pre-wrap leading-normal font-sans text-[11px]">{ziaReplyDraft}</div>
                  <button
                    onClick={() => onTriggerComposeAction("reply", activeEmail, ziaReplyDraft)}
                    className="w-full py-1 bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-bold rounded-md cursor-pointer transition-colors"
                  >
                    Open in Composer Tab
                  </button>
                </div>
              ) : null}

              <button
                disabled={ziaLoading}
                onClick={handleZiaDraftReply}
                className="w-full py-1.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold text-xs rounded-lg shadow-2xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {ziaLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                Draft Response
              </button>
            </div>
          </div>

          <div className="text-[9px] text-slate-400 text-center mt-3 leading-tight select-none">
            Tonygists AI helps you formulate emails with contextual intelligence. Always check critical details.
          </div>
        </div>

      </div>

    </div>
  );
}
