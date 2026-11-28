import React, { useState, useRef, useEffect } from "react";
import { Mailbox, Email } from "../types";
import { dbService } from "../dbService";
import { safeParseJson } from "../lib/safeFetch";
import { callGeminiApi } from "../lib/geminiClient";
import { 
  Send, 
  Save, 
  Bold, 
  Italic, 
  Underline, 
  AlignLeft, 
  AlignCenter, 
  AlignRight, 
  List, 
  ListOrdered, 
  Palette, 
  Sparkles, 
  Loader2, 
  X,
  Type,
  Code,
  Paperclip,
  FileText,
  Trash2
} from "lucide-react";

interface ComposerProps {
  mailboxes: Mailbox[];
  activeMailbox: Mailbox | null;
  draftData?: {
    id?: string;
    from: string;
    to: string;
    cc?: string;
    bcc?: string;
    subject: string;
    body: string;
    attachments?: Email["attachments"];
    inReplyTo?: string;
    references?: string[];
    threadId?: string;
  };
  onClose: () => void;
  onMailSent: () => void;
}

export default function Composer({
  mailboxes,
  activeMailbox,
  draftData,
  onClose,
  onMailSent
}: ComposerProps) {
  const [fromMailbox, setFromMailbox] = useState<string>(() => {
    if (draftData?.from && (draftData.from.endsWith("@tonygistsmail.name.ng") || draftData.from.endsWith("@tonygists.name.ng"))) {
      return draftData.from;
    }
    if (activeMailbox?.id && (activeMailbox.id.endsWith("@tonygistsmail.name.ng") || activeMailbox.id.endsWith("@tonygists.name.ng"))) {
      return activeMailbox.id;
    }
    const hostedMb = mailboxes.find(m => m.id.endsWith("@tonygistsmail.name.ng") || m.id.endsWith("@tonygists.name.ng"));
    if (hostedMb) return hostedMb.id;
    return "tonygiststv@tonygistsmail.name.ng";
  });
  const [recipients, setRecipients] = useState<string[]>(() => {
    if (draftData?.to) {
      return draftData.to.split(",")
        .map(r => r.trim())
        .filter(r => r.length > 0);
    }
    return [];
  });
  const [toInput, setToInput] = useState("");
  const [toAddress, setToAddress] = useState(draftData?.to || "");

  // CC state
  const [showCc, setShowCc] = useState<boolean>(() => {
    return !!(draftData?.cc && draftData.cc.trim().length > 0);
  });
  const [ccRecipients, setCcRecipients] = useState<string[]>(() => {
    if (draftData?.cc) {
      return draftData.cc.split(",").map(r => r.trim()).filter(r => r.length > 0);
    }
    return [];
  });
  const [ccInput, setCcInput] = useState("");

  // BCC state
  const [showBcc, setShowBcc] = useState<boolean>(() => {
    return !!(draftData?.bcc && draftData.bcc.trim().length > 0);
  });
  const [bccRecipients, setBccRecipients] = useState<string[]>(() => {
    if (draftData?.bcc) {
      return draftData.bcc.split(",").map(r => r.trim()).filter(r => r.length > 0);
    }
    return [];
  });
  const [bccInput, setBccInput] = useState("");

  const [subject, setSubject] = useState(draftData?.subject || "");
  
  // HTML rich text editor reference
  const editorRef = useRef<HTMLDivElement>(null);
  
  // File attachments state & references
  const [attachments, setAttachments] = useState<NonNullable<Email["attachments"]>>(
    draftData?.attachments || []
  );
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Tonygists AI Assistant Compose help
  const [ziaLoading, setZiaLoading] = useState(false);
  const [ziaTone, setZiaTone] = useState<"professional" | "casual" | "persuasive">("professional");
  const [ziaPrompt, setZiaPrompt] = useState("");
  const [showZiaPanel, setShowZiaPanel] = useState(false);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  useEffect(() => {
    if (editorRef.current) {
      editorRef.current.innerHTML = draftData?.body || "";
    }
  }, [draftData]);

  useEffect(() => {
    if (draftData?.to) {
      setRecipients(
        draftData.to.split(",")
          .map(r => r.trim())
          .filter(r => r.length > 0)
      );
    } else {
      setRecipients([]);
    }
    setToInput("");

    if (draftData?.cc) {
      setCcRecipients(
        draftData.cc.split(",")
          .map(r => r.trim())
          .filter(r => r.length > 0)
      );
      setShowCc(true);
    } else {
      setCcRecipients([]);
    }
    setCcInput("");

    if (draftData?.bcc) {
      setBccRecipients(
        draftData.bcc.split(",")
          .map(r => r.trim())
          .filter(r => r.length > 0)
      );
      setShowBcc(true);
    } else {
      setBccRecipients([]);
    }
    setBccInput("");
  }, [draftData]);

  // Keep toAddress in sync with recipients and toInput for compatibility
  useEffect(() => {
    const activeRecipients = [
      ...recipients,
      ...(toInput.trim() ? toInput.split(/[,\s;]+/).map(e => e.trim()).filter(e => e.length > 0) : [])
    ];
    setToAddress(activeRecipients.join(", "));
  }, [recipients, toInput]);

  const addRecipients = (text: string) => {
    const rawEmails = text.split(/[,\s;]+/)
      .map(e => e.trim())
      .filter(e => e.length > 0);
    
    if (rawEmails.length > 0) {
      setRecipients(prev => {
        const combined = [...prev];
        rawEmails.forEach(email => {
          if (!combined.includes(email)) {
            combined.push(email);
          }
        });
        return combined;
      });
    }
    setToInput("");
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    if (value.includes(",") || value.includes(";")) {
      addRecipients(value);
    } else {
      setToInput(value);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === "Tab") {
      if (toInput.trim()) {
        e.preventDefault();
        addRecipients(toInput);
      }
    } else if (e.key === "Backspace" && !toInput) {
      if (recipients.length > 0) {
        setRecipients(prev => prev.slice(0, -1));
      }
    }
  };

  const handleBlur = () => {
    if (toInput.trim()) {
      addRecipients(toInput);
    }
  };

  // CC input handlers
  const addCcRecipients = (text: string) => {
    const rawEmails = text.split(/[,\s;]+/).map(e => e.trim()).filter(e => e.length > 0);
    if (rawEmails.length > 0) {
      setCcRecipients(prev => {
        const combined = [...prev];
        rawEmails.forEach(email => {
          if (!combined.includes(email)) combined.push(email);
        });
        return combined;
      });
    }
    setCcInput("");
  };

  const handleCcInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    if (value.includes(",") || value.includes(";")) {
      addCcRecipients(value);
    } else {
      setCcInput(value);
    }
  };

  const handleCcKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === "Tab") {
      if (ccInput.trim()) {
        e.preventDefault();
        addCcRecipients(ccInput);
      }
    } else if (e.key === "Backspace" && !ccInput) {
      if (ccRecipients.length > 0) {
        setCcRecipients(prev => prev.slice(0, -1));
      }
    }
  };

  const handleCcBlur = () => {
    if (ccInput.trim()) {
      addCcRecipients(ccInput);
    }
  };

  // BCC input handlers
  const addBccRecipients = (text: string) => {
    const rawEmails = text.split(/[,\s;]+/).map(e => e.trim()).filter(e => e.length > 0);
    if (rawEmails.length > 0) {
      setBccRecipients(prev => {
        const combined = [...prev];
        rawEmails.forEach(email => {
          if (!combined.includes(email)) combined.push(email);
        });
        return combined;
      });
    }
    setBccInput("");
  };

  const handleBccInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    if (value.includes(",") || value.includes(";")) {
      addBccRecipients(value);
    } else {
      setBccInput(value);
    }
  };

  const handleBccKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === "Tab") {
      if (bccInput.trim()) {
        e.preventDefault();
        addBccRecipients(bccInput);
      }
    } else if (e.key === "Backspace" && !bccInput) {
      if (bccRecipients.length > 0) {
        setBccRecipients(prev => prev.slice(0, -1));
      }
    }
  };

  const handleBccBlur = () => {
    if (bccInput.trim()) {
      addBccRecipients(bccInput);
    }
  };

  // Execute standard document commands for Rich Text Editor
  const execEditorCommand = (command: string, value: string = "") => {
    document.execCommand(command, false, value);
    if (editorRef.current) editorRef.current.focus();
  };

  const formatBytes = (bytes?: number) => {
    if (bytes === undefined || bytes === null) return "";
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      Array.from(e.target.files).forEach((file: any) => {
        addAttachmentFile(file);
      });
    }
  };

  const MAX_ALLOWED_ATTACHMENT_BYTES = 50 * 1024 * 1024; // 50 MB limit

  const addAttachmentFile = (file: File) => {
    if (file.size > MAX_ALLOWED_ATTACHMENT_BYTES) {
      setStatusMsg({ type: "error", text: "Attachment exceeds the maximum allowed size." });
      return;
    }
    const currentTotal = attachments.reduce((sum, a) => sum + (a.size || 0), 0);
    if (currentTotal + file.size > MAX_ALLOWED_ATTACHMENT_BYTES) {
      setStatusMsg({ type: "error", text: "Attachment exceeds the maximum allowed size." });
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const base64Url = reader.result as string;
      const newAttachment = {
        id: Math.random().toString(36).substring(2, 9),
        filename: file.name,
        contentType: file.type || "application/octet-stream",
        url: base64Url,
        size: file.size,
      };
      setAttachments((prev) => [...prev, newAttachment]);
      setStatusMsg(null);
    };
    reader.onerror = () => {
      setStatusMsg({ type: "error", text: "Upload failed" });
    };
    reader.readAsDataURL(file);
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files) {
      Array.from(e.dataTransfer.files).forEach((file: any) => {
        addAttachmentFile(file);
      });
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);

    const fromMb = mailboxes.find(m => m.id === fromMailbox);
    const fromName = fromMb ? fromMb.name : "Sender";
    const bodyContent = editorRef.current?.innerHTML || "";

    const activeRecipients = [
      ...recipients,
      ...(toInput.trim() ? toInput.split(/[,\s;]+/).map(e => e.trim()).filter(e => e.length > 0) : [])
    ];
    const finalToAddress = activeRecipients.join(", ");

    const activeCcRecipients = [
      ...ccRecipients,
      ...(ccInput.trim() ? ccInput.split(/[,\s;]+/).map(e => e.trim()).filter(e => e.length > 0) : [])
    ];
    const finalCcAddress = activeCcRecipients.join(", ");

    const activeBccRecipients = [
      ...bccRecipients,
      ...(bccInput.trim() ? bccInput.split(/[,\s;]+/).map(e => e.trim()).filter(e => e.length > 0) : [])
    ];
    const finalBccAddress = activeBccRecipients.join(", ");

    if (activeRecipients.length === 0) {
      setStatusMsg({ type: "error", text: "Recipient email address is required" });
      return;
    }

    const totalAttachmentBytes = attachments.reduce((sum, a) => sum + (a.size || 0), 0);
    if (totalAttachmentBytes > MAX_ALLOWED_ATTACHMENT_BYTES) {
      setStatusMsg({ type: "error", text: "Attachment exceeds the maximum allowed size." });
      return;
    }

    try {
      setZiaLoading(true);
      if (attachments.length > 0) {
        setStatusMsg({ type: "info", text: "Uploading attachment..." });
        await new Promise((r) => setTimeout(r, 400));
      }

      setStatusMsg({ type: "info", text: "Sending email..." });

      const sendResult: any = await dbService.sendEmail(
        fromMailbox,
        fromName,
        finalToAddress,
        subject,
        bodyContent,
        false, // Is not draft
        draftData?.id, // Clear draft if we had draft ID
        attachments,
        finalCcAddress,
        finalBccAddress,
        {
          inReplyTo: draftData?.inReplyTo,
          references: draftData?.references,
          threadId: draftData?.threadId,
          replyTo: fromMailbox
        }
      );

      const acceptedStatus = sendResult?.status;
      setStatusMsg({
        type: "success",
        text: acceptedStatus === "delivered"
          ? "Email delivered successfully."
          : "Email submitted and accepted for delivery."
      });
      setTimeout(() => {
        onMailSent();
        onClose();
      }, 1200);
    } catch (err: any) {
      let friendlyError = err.message || "Email failed to send";
      if (friendlyError === "validation_error" || friendlyError.includes("validation_error")) {
        friendlyError = "Email delivery error: please check the recipient email address or message content.";
      } else if (friendlyError.includes("Missing `html` or `text`")) {
        friendlyError = "Email message content cannot be empty.";
      } else if (friendlyError.includes("413") || friendlyError.includes("exceeds")) {
        friendlyError = "Attachment exceeds the maximum allowed size.";
      } else if (friendlyError.includes("Failed to fetch") || friendlyError.includes("Network")) {
        friendlyError = "Network connection lost";
      } else if (friendlyError.includes("SMTP")) {
        friendlyError = "SMTP unavailable";
      }
      setStatusMsg({ type: "error", text: friendlyError });
    } finally {
      setZiaLoading(false);
    }
  };

  const handleSaveDraft = async () => {
    setStatusMsg(null);
    const fromMb = mailboxes.find(m => m.id === fromMailbox);
    const fromName = fromMb ? fromMb.name : "Sender";
    const bodyContent = editorRef.current?.innerHTML || "";

    const activeRecipients = [
      ...recipients,
      ...(toInput.trim() ? toInput.split(/[,\s;]+/).map(e => e.trim()).filter(e => e.length > 0) : [])
    ];
    const finalToAddress = activeRecipients.join(", ");

    const activeCcRecipients = [
      ...ccRecipients,
      ...(ccInput.trim() ? ccInput.split(/[,\s;]+/).map(e => e.trim()).filter(e => e.length > 0) : [])
    ];
    const finalCcAddress = activeCcRecipients.join(", ");

    const activeBccRecipients = [
      ...bccRecipients,
      ...(bccInput.trim() ? bccInput.split(/[,\s;]+/).map(e => e.trim()).filter(e => e.length > 0) : [])
    ];
    const finalBccAddress = activeBccRecipients.join(", ");

    try {
      setZiaLoading(true);
      await dbService.sendEmail(
        fromMailbox,
        fromName,
        finalToAddress,
        subject,
        bodyContent,
        true, // Save as draft
        draftData?.id,
        attachments,
        finalCcAddress,
        finalBccAddress,
        {
          inReplyTo: draftData?.inReplyTo,
          references: draftData?.references,
          threadId: draftData?.threadId,
          replyTo: fromMailbox
        }
      );
      setStatusMsg({ type: "success", text: "Draft successfully saved." });
      setTimeout(() => setStatusMsg(null), 2500);
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err.message || "Failed to save draft" });
    } finally {
      setZiaLoading(false);
    }
  };

  // --- Zia AI Composer Assistants ---
  const handleZiaAction = async (action: "improve" | "shorten" | "expand" | "changeTone") => {
    if (ziaLoading) return;
    setStatusMsg(null);
    const currentBodyText = editorRef.current?.innerText || "";
    if (!currentBodyText.trim()) {
      setStatusMsg({ type: "error", text: "Compose body is empty. Type something for Tonygists AI to work with." });
      return;
    }

    setZiaLoading(true);
    try {
      const data = await callGeminiApi("/api/gemini/zia-compose", {
        action,
        text: currentBodyText,
        tone: action === "changeTone" ? ziaTone : undefined
      });

      if (data && data.text && editorRef.current) {
        editorRef.current.innerHTML = `<div>${data.text.replace(/\n/g, "<br>")}</div>`;
        setStatusMsg({ type: "success", text: "Tonygists AI successfully polished your content!" });
        setTimeout(() => setStatusMsg(null), 2500);
      } else {
        throw new Error(data?.error || "No response received");
      }
    } catch (err: any) {
      const isRateLimit = err.message?.toLowerCase().includes("rate limit") || err.message?.toLowerCase().includes("429");
      const displayMsg = isRateLimit
        ? "Rate limit reached. Please wait a moment and try again."
        : `Tonygists AI Assistant failure: ${err.message}`;
      setStatusMsg({ type: "error", text: displayMsg });
    } finally {
      setZiaLoading(false);
    }
  };

  // Zia generate from prompt
  const handleZiaGenerateFromTopic = async () => {
    if (ziaLoading) return;
    setStatusMsg(null);
    if (!ziaPrompt.trim()) {
      setStatusMsg({ type: "error", text: "Please supply a topic or instructions for Tonygists AI." });
      return;
    }

    setZiaLoading(true);
    try {
      const data = await callGeminiApi("/api/gemini/zia-compose", {
        action: "generate",
        prompt: ziaPrompt,
        context: {
          from: fromMailbox,
          to: toAddress,
          subject: subject
        }
      });

      if (data && data.text) {
        // Separate Subject and Body if Zia returned "Subject: ..."
        let raw = data.text;
        let generatedSubject = "";
        let generatedBody = raw;

        const subjMatch = raw.match(/^Subject:\s*(.*)/i);
        if (subjMatch) {
          generatedSubject = subjMatch[1].trim();
          // Remove Subject line from body
          const lines = raw.split("\n");
          lines.shift(); // remove subject line
          generatedBody = lines.join("\n").trim();
          setSubject(generatedSubject);
        }

        if (editorRef.current) {
          editorRef.current.innerHTML = `<div>${generatedBody.replace(/\n/g, "<br>")}</div>`;
        }
        setShowZiaPanel(false);
        setZiaPrompt("");
        setStatusMsg({ type: "success", text: "Tonygists AI fully formulated your email!" });
        setTimeout(() => setStatusMsg(null), 2500);
      } else {
        throw new Error(data?.error || "No response received");
      }
    } catch (err: any) {
      const isRateLimit = err.message?.toLowerCase().includes("rate limit") || err.message?.toLowerCase().includes("429");
      const displayMsg = isRateLimit
        ? "Rate limit reached. Please wait a moment and try again."
        : `Tonygists AI formulation error: ${err.message}`;
      setStatusMsg({ type: "error", text: displayMsg });
    } finally {
      setZiaLoading(false);
    }
  };

  return (
    <div id="email-composer" className="flex-1 bg-white flex flex-col h-full overflow-hidden select-none">
      
      {/* 1. Composer header */}
      <div className="px-5 py-2 border-b border-gray-200 flex items-center justify-between bg-white flex-shrink-0">
        <h2 className="text-xs font-bold text-gray-800 uppercase tracking-wider flex items-center gap-1.5">
          {draftData ? "Edit Draft" : "New Composition"}
        </h2>
        <div className="flex items-center gap-1.5">
          <button
            onClick={handleSaveDraft}
            disabled={ziaLoading}
            className="px-3 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-100 border border-gray-300 rounded shadow-2xs flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" /> Save Draft
          </button>
          <button
            onClick={onClose}
            className="p-1 hover:bg-gray-100 text-gray-400 hover:text-gray-800 rounded transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Composer workspace panel: Editor on left, Zia AI Composer assistant on right */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden bg-white">
        
        {/* Main form compose fields */}
        <div className="flex-1 flex flex-col h-full p-4 space-y-3 overflow-y-visible lg:overflow-y-auto bg-white min-w-0">
          {statusMsg && (
            <div className={`p-2.5 rounded text-xs font-medium flex items-center gap-2 ${
              statusMsg.type === "success" 
                ? "bg-emerald-50 text-emerald-800 border border-emerald-200" 
                : statusMsg.type === "info"
                  ? "bg-blue-50 text-blue-800 border border-blue-200"
                  : "bg-red-50 text-red-700 border border-red-200"
            }`}>
              <span>{statusMsg.text}</span>
            </div>
          )}

          <form onSubmit={handleSend} className="space-y-3 flex-1 flex flex-col">
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              multiple
              className="hidden"
            />

            {/* From Selector */}
            <div className="flex items-center gap-2 border-b border-gray-100 pb-2">
              <span className="text-[11px] font-bold text-gray-400 w-12 uppercase">From</span>
              <select
                value={fromMailbox}
                onChange={(e) => setFromMailbox(e.target.value)}
                className="flex-1 bg-transparent text-xs text-gray-800 font-semibold outline-none cursor-pointer"
              >
                {(() => {
                  const hosted = mailboxes.filter(m => m.id.endsWith("@tonygistsmail.name.ng") || m.id.endsWith("@tonygists.name.ng"));
                  if (hosted.length === 0) {
                    return (
                      <>
                        <option value="tonygiststv@tonygistsmail.name.ng">
                          Tony Gists &lt;tonygiststv@tonygistsmail.name.ng&gt;
                        </option>
                        <option value="tonygiststv@tonygists.name.ng">
                          Tony Gists &lt;tonygiststv@tonygists.name.ng&gt;
                        </option>
                      </>
                    );
                  }
                  return hosted.map((mb) => (
                    <option key={mb.id} value={mb.id}>
                      {mb.name} &lt;{mb.id}&gt;
                    </option>
                  ));
                })()}
              </select>
            </div>

            {/* To Input (Gmail-style chips with Cc / Bcc toggles) */}
            <div className="flex flex-col gap-1 border-b border-gray-100 pb-2">
              <div className="flex items-start gap-2">
                <span className="text-[11px] font-bold text-gray-400 w-12 uppercase pt-1.5 flex-shrink-0">To</span>
                <div className="flex-1 flex flex-wrap items-center gap-1.5 min-h-[30px] p-0.5 rounded-sm">
                  {recipients.map((email, idx) => (
                    <div 
                      key={idx} 
                      className="inline-flex items-center gap-1 bg-amber-50 text-amber-900 border border-amber-200/60 rounded-full px-2.5 py-0.5 text-[11px] font-medium group transition-all hover:bg-amber-100"
                    >
                      <span>{email}</span>
                      <button
                        type="button"
                        onClick={() => setRecipients(prev => prev.filter((_, i) => i !== idx))}
                        className="p-0.5 hover:bg-amber-200/80 rounded-full text-amber-700/60 hover:text-amber-900 transition-colors cursor-pointer"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  ))}
                  <input
                    type="text"
                    value={toInput}
                    onChange={handleInputChange}
                    onKeyDown={handleKeyDown}
                    onBlur={handleBlur}
                    placeholder={recipients.length === 0 ? "recipient@example.com or user@tonygists.name.ng (comma separated)" : ""}
                    className="flex-1 bg-transparent text-xs text-gray-800 outline-none min-w-[150px] py-1"
                  />
                </div>
                <div className="flex items-center gap-1.5 pt-1 flex-shrink-0">
                  {!showCc && (
                    <button
                      type="button"
                      onClick={() => setShowCc(true)}
                      className="text-[11px] font-semibold text-gray-500 hover:text-blue-600 px-1.5 py-0.5 rounded hover:bg-gray-100 transition-colors cursor-pointer"
                    >
                      Cc
                    </button>
                  )}
                  {!showBcc && (
                    <button
                      type="button"
                      onClick={() => setShowBcc(true)}
                      className="text-[11px] font-semibold text-gray-500 hover:text-blue-600 px-1.5 py-0.5 rounded hover:bg-gray-100 transition-colors cursor-pointer"
                    >
                      Bcc
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* CC Input */}
            {showCc && (
              <div className="flex flex-col gap-1 border-b border-gray-100 pb-2">
                <div className="flex items-start gap-2">
                  <span className="text-[11px] font-bold text-gray-400 w-12 uppercase pt-1.5 flex-shrink-0">Cc</span>
                  <div className="flex-1 flex flex-wrap items-center gap-1.5 min-h-[30px] p-0.5 rounded-sm">
                    {ccRecipients.map((email, idx) => (
                      <div 
                        key={idx} 
                        className="inline-flex items-center gap-1 bg-blue-50 text-blue-900 border border-blue-200/60 rounded-full px-2.5 py-0.5 text-[11px] font-medium group transition-all hover:bg-blue-100"
                      >
                        <span>{email}</span>
                        <button
                          type="button"
                          onClick={() => setCcRecipients(prev => prev.filter((_, i) => i !== idx))}
                          className="p-0.5 hover:bg-blue-200/80 rounded-full text-blue-700/60 hover:text-blue-900 transition-colors cursor-pointer"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    ))}
                    <input
                      type="text"
                      value={ccInput}
                      onChange={handleCcInputChange}
                      onKeyDown={handleCcKeyDown}
                      onBlur={handleCcBlur}
                      placeholder={ccRecipients.length === 0 ? "cc@example.com (comma separated)" : ""}
                      className="flex-1 bg-transparent text-xs text-gray-800 outline-none min-w-[150px] py-1"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCc(false);
                      setCcRecipients([]);
                      setCcInput("");
                    }}
                    className="p-1 hover:bg-gray-100 text-gray-400 hover:text-gray-700 rounded transition-colors cursor-pointer pt-1.5"
                    title="Remove CC field"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* BCC Input */}
            {showBcc && (
              <div className="flex flex-col gap-1 border-b border-gray-100 pb-2">
                <div className="flex items-start gap-2">
                  <span className="text-[11px] font-bold text-gray-400 w-12 uppercase pt-1.5 flex-shrink-0">Bcc</span>
                  <div className="flex-1 flex flex-wrap items-center gap-1.5 min-h-[30px] p-0.5 rounded-sm">
                    {bccRecipients.map((email, idx) => (
                      <div 
                        key={idx} 
                        className="inline-flex items-center gap-1 bg-purple-50 text-purple-900 border border-purple-200/60 rounded-full px-2.5 py-0.5 text-[11px] font-medium group transition-all hover:bg-purple-100"
                      >
                        <span>{email}</span>
                        <button
                          type="button"
                          onClick={() => setBccRecipients(prev => prev.filter((_, i) => i !== idx))}
                          className="p-0.5 hover:bg-purple-200/80 rounded-full text-purple-700/60 hover:text-purple-900 transition-colors cursor-pointer"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    ))}
                    <input
                      type="text"
                      value={bccInput}
                      onChange={handleBccInputChange}
                      onKeyDown={handleBccKeyDown}
                      onBlur={handleBccBlur}
                      placeholder={bccRecipients.length === 0 ? "bcc@example.com (comma separated)" : ""}
                      className="flex-1 bg-transparent text-xs text-gray-800 outline-none min-w-[150px] py-1"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowBcc(false);
                      setBccRecipients([]);
                      setBccInput("");
                    }}
                    className="p-1 hover:bg-gray-100 text-gray-400 hover:text-gray-700 rounded transition-colors cursor-pointer pt-1.5"
                    title="Remove BCC field"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Subject Input */}
            <div className="flex items-center gap-2 border-b border-gray-100 pb-2">
              <span className="text-[11px] font-bold text-gray-400 w-12 uppercase">Subject</span>
              <input
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="What is this email about?"
                className="flex-1 bg-transparent text-xs text-gray-800 font-semibold outline-none"
              />
            </div>

            {/* 2. Visual Rich Text Toolbar formatting options */}
            <div className="flex items-center flex-wrap gap-0.5 bg-gray-50 p-1.5 rounded border border-gray-200">
              <button
                type="button"
                onClick={() => execEditorCommand("bold")}
                className="p-1 hover:bg-gray-200 rounded text-gray-600 transition-colors"
                title="Bold (Ctrl+B)"
              >
                <Bold className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => execEditorCommand("italic")}
                className="p-1 hover:bg-gray-200 rounded text-gray-600 transition-colors"
                title="Italic (Ctrl+I)"
              >
                <Italic className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => execEditorCommand("underline")}
                className="p-1 hover:bg-gray-200 rounded text-gray-600 transition-colors"
                title="Underline (Ctrl+U)"
              >
                <Underline className="w-3.5 h-3.5" />
              </button>

              <div className="w-px h-3.5 bg-gray-300 mx-1" />

              <button
                type="button"
                onClick={() => execEditorCommand("justifyLeft")}
                className="p-1 hover:bg-gray-200 rounded text-gray-600 transition-colors"
                title="Align Left"
              >
                <AlignLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => execEditorCommand("justifyCenter")}
                className="p-1 hover:bg-gray-200 rounded text-gray-600 transition-colors"
                title="Align Center"
              >
                <AlignCenter className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => execEditorCommand("justifyRight")}
                className="p-1 hover:bg-gray-200 rounded text-gray-600 transition-colors"
                title="Align Right"
              >
                <AlignRight className="w-3.5 h-3.5" />
              </button>

              <div className="w-px h-3.5 bg-gray-300 mx-1" />

              <button
                type="button"
                onClick={() => execEditorCommand("insertUnorderedList")}
                className="p-1 hover:bg-gray-200 rounded text-gray-600 transition-colors"
                title="Bullets list"
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => execEditorCommand("insertOrderedList")}
                className="p-1 hover:bg-gray-200 rounded text-gray-600 transition-colors"
                title="Numbered list"
              >
                <ListOrdered className="w-3.5 h-3.5" />
              </button>

              <div className="w-px h-3.5 bg-gray-300 mx-1" />

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowColorPicker(!showColorPicker)}
                  className="p-1 hover:bg-gray-200 rounded text-gray-600 flex items-center gap-0.5 transition-colors cursor-pointer"
                  title="Text Color"
                >
                  <Palette className="w-3.5 h-3.5" />
                </button>
                {showColorPicker && (
                  <div className="absolute left-0 top-7 bg-white border border-gray-200 shadow-lg rounded-md p-2 z-30 flex items-center gap-1.5">
                    {["#1e1e2d", "#2563eb", "#059669", "#dc2626", "#d97706", "#7c3aed"].map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => {
                          execEditorCommand("foreColor", hex);
                          setShowColorPicker(false);
                        }}
                        className="w-4 h-4 rounded-full border border-gray-300 cursor-pointer"
                        style={{ backgroundColor: hex }}
                        title={hex}
                      />
                    ))}
                  </div>
                )}
              </div>

              <div className="w-px h-3.5 bg-gray-300 mx-1" />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="p-1 hover:bg-gray-200 rounded text-gray-600 flex items-center gap-0.5 transition-colors"
                title="Attach Files"
              >
                <Paperclip className="w-3.5 h-3.5 text-gray-600" />
              </button>

              {/* Toggle Zia Assist panel */}
              <button
                type="button"
                onClick={() => setShowZiaPanel(!showZiaPanel)}
                className={`ml-auto px-2 py-0.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-[10px] rounded shadow-2xs flex items-center gap-1 transition-all cursor-pointer`}
              >
                <Sparkles className="w-3 h-3" /> Tonygists AI Tools
              </button>
            </div>

            {/* contentEditable Rich Text Area container */}
            <div 
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`flex-1 min-h-[220px] border rounded p-3 focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-blue-500 bg-white flex flex-col relative transition-colors ${
                isDragging ? "border-blue-500 bg-blue-50/30 border-dashed" : "border-gray-200 hover:border-gray-300"
              }`}
            >
              {isDragging && (
                <div className="absolute inset-0 bg-blue-50/60 flex flex-col items-center justify-center pointer-events-none z-10">
                  <Paperclip className="w-8 h-8 text-blue-600 animate-bounce mb-1" />
                  <span className="text-xs font-bold text-blue-700">Drop files to attach to email</span>
                </div>
              )}
              <div
                ref={editorRef}
                contentEditable
                className="flex-1 outline-none text-gray-800 text-sm leading-relaxed overflow-y-auto whitespace-pre-wrap select-text cursor-text"
                placeholder="Compose your rich text email body here..."
                style={{ minHeight: "100%" }}
              />
            </div>

            {/* Selected attachments list */}
            {attachments.length > 0 && (
              <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 flex-shrink-0">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider flex items-center gap-1.5">
                    <Paperclip className="w-3.5 h-3.5 text-gray-400" /> Attachments ({attachments.length})
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 max-h-[140px] overflow-y-auto pr-1">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="bg-white border border-gray-200 rounded-lg p-2 flex items-center justify-between gap-2 text-xs text-gray-700 hover:bg-gray-100/70 transition-colors shadow-2xs"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <FileText className="w-4 h-4 text-gray-400 flex-shrink-0" />
                        <div className="truncate flex flex-col min-w-0">
                          <span className="font-semibold truncate leading-tight">{att.filename}</span>
                          <span className="text-[9px] text-gray-400 leading-none mt-0.5">{formatBytes(att.size)}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeAttachment(att.id)}
                        className="p-1 hover:bg-gray-200 text-gray-400 hover:text-red-500 rounded transition-colors"
                        title="Remove attachment"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Dispatched Trigger Actions */}
            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="submit"
                disabled={ziaLoading}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold text-xs rounded shadow-md flex items-center gap-1.5 transition-all cursor-pointer"
              >
                {ziaLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                Send Mail
              </button>
              
              <span className="text-[10px] text-gray-400 flex items-center gap-1 leading-none font-medium">
                Sends a copy to Sent, and simulates receiving locally.
              </span>
            </div>
          </form>
        </div>

        {/* Zia Composer AI Assistant Sidebar (Right Docked) */}
        {showZiaPanel && (
          <div className="w-full lg:w-72 border-t lg:border-t-0 lg:border-l border-gray-200 bg-gray-50 p-4 space-y-5 lg:overflow-y-auto flex-shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-blue-600 text-white rounded shadow-2xs">
                  <Sparkles className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-gray-800 uppercase tracking-wider leading-none">Tonygists AI Assist Compose</h4>
                  <p className="text-[10px] text-gray-400 mt-0.5">Polishing drafts with Gemini</p>
                </div>
              </div>
              <button onClick={() => setShowZiaPanel(false)} className="text-gray-400 hover:text-gray-800 cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <hr className="border-gray-200" />

            {/* Formulate email from topic */}
            <div className="space-y-2">
              <h5 className="text-xs font-semibold text-gray-800 flex items-center gap-1.5">
                <Type className="w-3.5 h-3.5 text-blue-600" /> Write from Scratch
              </h5>
              <p className="text-[10px] text-gray-400 leading-normal">
                Describe what you want to write (e.g., "Polite resignation letter" or "Agenda draft").
              </p>
              <textarea
                value={ziaPrompt}
                onChange={(e) => setZiaPrompt(e.target.value)}
                placeholder="Describe your email topic or guidelines here..."
                rows={3}
                className="w-full bg-white p-2 border border-gray-300 rounded text-xs placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              <button
                onClick={handleZiaGenerateFromTopic}
                disabled={ziaLoading || !ziaPrompt.trim()}
                className="w-full py-1.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-semibold text-xs rounded flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {ziaLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                Formulate Email
              </button>
            </div>

            <hr className="border-gray-200" />

            {/* Improve writing actions */}
            <div className="space-y-3">
              <h5 className="text-xs font-semibold text-gray-800 flex items-center gap-1.5">
                <Code className="w-3.5 h-3.5 text-blue-600" /> Refine Draft Selection
              </h5>
              <p className="text-[10px] text-gray-400 leading-normal">
                Tonygists AI will polish the current content in the rich text area:
              </p>

              <div className="grid grid-cols-1 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleZiaAction("improve")}
                  disabled={ziaLoading}
                  className="w-full text-left px-2.5 py-1.5 bg-white hover:bg-gray-100 border border-gray-200 rounded text-xs text-gray-700 flex items-center gap-2 cursor-pointer transition-colors"
                >
                  ✨ Improve Flow & Grammar
                </button>
                <button
                  type="button"
                  onClick={() => handleZiaAction("shorten")}
                  disabled={ziaLoading}
                  className="w-full text-left px-2.5 py-1.5 bg-white hover:bg-gray-100 border border-gray-200 rounded text-xs text-gray-700 flex items-center gap-2 cursor-pointer transition-colors"
                >
                  ✂️ Shorten & Condense
                </button>
                <button
                  type="button"
                  onClick={() => handleZiaAction("expand")}
                  disabled={ziaLoading}
                  className="w-full text-left px-2.5 py-1.5 bg-white hover:bg-gray-100 border border-gray-200 rounded text-xs text-gray-700 flex items-center gap-2 cursor-pointer transition-colors"
                >
                  📝 Expand & Elaborate
                </button>
              </div>

              {/* Change tone selectors */}
              <div className="space-y-2 pt-1">
                <label className="block text-[9px] font-bold text-gray-500 uppercase">Change Style Tone:</label>
                <div className="flex items-center gap-0.5 bg-gray-200 p-0.5 rounded-md border border-gray-300">
                  {(["professional", "casual", "persuasive"] as const).map(t => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setZiaTone(t)}
                      className={`flex-1 text-[10px] py-0.5 font-bold rounded capitalize cursor-pointer ${ziaTone === t ? "bg-blue-600 text-white" : "text-gray-500"}`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => handleZiaAction("changeTone")}
                  disabled={ziaLoading}
                  className="w-full py-1.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-semibold text-xs rounded flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  Modify Writing Tone
                </button>
              </div>
            </div>
          </div>
        )}

      </div>

    </div>
  );
}
