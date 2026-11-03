import React, { useState, useEffect, useRef } from "react";
import { 
  CustomDomainRequest, 
  UploadedDoc, 
  CustomDomainAuditLog, 
  CustomDomainMessage, 
  UserAccount 
} from "../types";
import { dbService } from "../dbService";
import { 
  Globe, 
  ShieldCheck, 
  FileText, 
  Upload, 
  Trash2, 
  CheckCircle2, 
  Clock, 
  AlertCircle, 
  XCircle, 
  Search, 
  Filter, 
  Download, 
  Printer, 
  MessageSquare, 
  Send, 
  Edit3, 
  RotateCcw, 
  UserCheck, 
  BarChart3, 
  Layers, 
  CheckSquare, 
  Eye, 
  X, 
  Sparkles, 
  Sun, 
  Moon, 
  ChevronRight, 
  ChevronLeft,
  Calendar,
  Lock,
  Mail,
  Server,
  Cpu,
  FileCode,
  Check,
  RefreshCw
} from "lucide-react";

interface CustomDomainPortalProps {
  currentUserEmail: string;
  onClose: () => void;
}

const EXTENSIONS = [".com", ".com.ng", ".ng", ".org", ".net", ".edu.ng", ".gov.ng", "Other"];
const PURPOSES = [
  "Personal Website",
  "Business Website",
  "School Portal",
  "Church",
  "Blog",
  "Online Store",
  "Email Hosting",
  "CBT Platform",
  "Mobile App",
  "Portfolio",
  "NGO",
  "Other"
];
const REGISTRATION_PERIODS = ["1 Year", "2 Years", "3 Years", "5 Years", "10 Years"];
const EMAIL_SERVICE_OPTIONS = [
  "Professional Email",
  "Unlimited Email Accounts",
  "Email Forwarding",
  "Spam Protection"
];
const ADDITIONAL_SERVICE_OPTIONS = [
  "SSL Certificate",
  "Website Design",
  "SEO",
  "Google Workspace Setup",
  "Microsoft 365 Setup",
  "Cloud Hosting",
  "Website Maintenance",
  "Domain Privacy Protection"
];
const STAFF_MEMBERS = [
  "Super Admin (Tony)",
  "Tech Support Lead",
  "Billing Coordinator",
  "DevOps Engineer",
  "Customer Success Team"
];

export default function CustomDomainPortal({ currentUserEmail, onClose }: CustomDomainPortalProps) {
  const isSuperAdmin = 
    currentUserEmail.trim().toLowerCase() === "tonygiststv@gmail.com" || 
    currentUserEmail.trim().toLowerCase() === "tonygists@gmail.com" ||
    currentUserEmail.trim().toLowerCase() === "tonygists2@gmail.com";
  
  // Staff admin check (Superadmin or anyone with @tonygists.name.ng admin role)
  const isStaffAdmin = isSuperAdmin || currentUserEmail.toLowerCase().endsWith("@tonygists.name.ng");

  const [activeTab, setActiveTab] = useState<"request" | "my-requests" | "admin" | "audit">("request");
  const [theme, setTheme] = useState<"light" | "dark">("light");

  // Database states
  const [allRequests, setAllRequests] = useState<CustomDomainRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<CustomDomainAuditLog[]>([]);
  const [loading, setLoading] = useState(true);

  // Form Wizard State
  const [currentStep, setCurrentStep] = useState(1);
  const [isEditingDraftId, setIsEditingDraftId] = useState<string | null>(null);
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [submittedSuccessReq, setSubmittedSuccessReq] = useState<CustomDomainRequest | null>(null);

  // Form fields
  const [formData, setFormData] = useState({
    fullName: "",
    username: currentUserEmail.split("@")[0] || "",
    email: currentUserEmail,
    phone: "",
    preferredDomain: "",
    alternativeDomain: "",
    extension: ".com.ng",
    purpose: "Business Website",
    hostingRequirement: "I need hosting",
    emailServices: ["Professional Email", "Spam Protection"] as string[],
    additionalServices: ["SSL Certificate", "Domain Privacy Protection"] as string[],
    existingDomain: "No" as "Yes" | "No",
    existingDomainName: "",
    registrar: "",
    registrationPeriod: "1 Year",
    description: "",
    notes: "",
    termsAccepted: false
  });

  const [uploadedFiles, setUploadedFiles] = useState<UploadedDoc[]>([]);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isDragging, setIsDragging] = useState(false);

  // User Dashboard State
  const [selectedReqForModal, setSelectedReqForModal] = useState<CustomDomainRequest | null>(null);
  const [chatInput, setChatInput] = useState("");

  // Admin Panel States
  const [searchQuery, setSearchQuery] = useState("");
  const [filterStatus, setFilterStatus] = useState<string>("All");
  const [filterExtension, setFilterExtension] = useState<string>("All");
  const [filterDate, setFilterDate] = useState<string>("All");
  const [sortBy, setSortBy] = useState<"newest" | "oldest" | "status">("newest");
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const [showTrashOnly, setShowTrashOnly] = useState(false);
  const [rejectionModalId, setRejectionModalId] = useState<string | null>(null);
  const [rejectionReasonInput, setRejectionReasonInput] = useState("");
  const [adminNoteInput, setAdminNoteInput] = useState("");

  // Auto-fill user name from email
  useEffect(() => {
    if (currentUserEmail) {
      const parts = currentUserEmail.split("@")[0].replace(/[^a-zA-Z]/g, " ");
      const formatted = parts.split(" ").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ").trim();
      setFormData(prev => ({
        ...prev,
        fullName: prev.fullName || formatted || "TonyGists User",
        email: currentUserEmail
      }));
    }
  }, [currentUserEmail]);

  // Subscribe to Firestore requests lazily & filtered
  useEffect(() => {
    setLoading(true);
    const unsubReq = dbService.subscribeCustomDomainRequests((data) => {
      setAllRequests(data);
      setLoading(false);
    }, currentUserEmail, isStaffAdmin);

    return () => {
      unsubReq();
    };
  }, [currentUserEmail, isStaffAdmin]);

  // Subscribe to audit logs ONLY when activeTab is audit and user is superadmin
  useEffect(() => {
    if (activeTab !== "audit" || !isSuperAdmin) return;
    const unsubLogs = dbService.subscribeCustomDomainAuditLogs((logs) => {
      setAuditLogs(logs);
    });

    return () => {
      unsubLogs();
    };
  }, [activeTab, isSuperAdmin]);

  // Auto-save draft to localStorage
  useEffect(() => {
    if (submittedSuccessReq) return;
    const draftKey = `tg_custom_domain_draft_${currentUserEmail}`;
    const timer = setTimeout(() => {
      localStorage.setItem(draftKey, JSON.stringify({ formData, uploadedFiles }));
      setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    }, 1500);
    return () => clearTimeout(timer);
  }, [formData, uploadedFiles, currentUserEmail, submittedSuccessReq]);

  // Load draft on mount
  useEffect(() => {
    const draftKey = `tg_custom_domain_draft_${currentUserEmail}`;
    const saved = localStorage.getItem(draftKey);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.formData && !isEditingDraftId) {
          setFormData(prev => ({ ...prev, ...parsed.formData }));
          if (parsed.uploadedFiles) setUploadedFiles(parsed.uploadedFiles);
        }
      } catch (e) {}
    }
  }, [currentUserEmail, isEditingDraftId]);

  const clearDraft = () => {
    if (confirm("Are you sure you want to clear your saved draft and reset the form?")) {
      const draftKey = `tg_custom_domain_draft_${currentUserEmail}`;
      localStorage.removeItem(draftKey);
      setFormData({
        fullName: currentUserEmail.split("@")[0] || "",
        username: currentUserEmail.split("@")[0] || "",
        email: currentUserEmail,
        phone: "",
        preferredDomain: "",
        alternativeDomain: "",
        extension: ".com.ng",
        purpose: "Business Website",
        hostingRequirement: "I need hosting",
        emailServices: ["Professional Email"],
        additionalServices: ["SSL Certificate"],
        existingDomain: "No",
        existingDomainName: "",
        registrar: "",
        registrationPeriod: "1 Year",
        description: "",
        notes: "",
        termsAccepted: false
      });
      setUploadedFiles([]);
      setCurrentStep(1);
      setIsEditingDraftId(null);
    }
  };

  // Log Audit Action
  const logAudit = async (action: string, reqId: string) => {
    await dbService.addCustomDomainAuditLog({
      adminName: isSuperAdmin ? "Super Admin (Tony)" : currentUserEmail.split("@")[0],
      adminEmail: currentUserEmail,
      action,
      requestId: reqId,
      timestamp: Date.now(),
      ipAddress: "197.210." + Math.floor(Math.random() * 255) + "." + Math.floor(Math.random() * 255)
    });
  };

  // Send server notification
  const notifyServer = async (recipientEmail: string, recipientName: string, subject: string, body: string, reqId: string, status: string) => {
    try {
      await fetch("/api/custom-domain/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipientEmail, recipientName, subject, body, requestId: reqId, status })
      });
    } catch (e) {
      console.warn("Notification error:", e);
    }
  };

  // Form Validation
  const validateStep = (step: number) => {
    const errs: Record<string, string> = {};
    if (step === 1) {
      if (!formData.fullName.trim()) errs.fullName = "Full Name is required.";
      if (!formData.email.trim() || !formData.email.includes("@")) errs.email = "Valid email is required.";
      if (!formData.phone.trim()) errs.phone = "Phone number is required.";
    } else if (step === 2) {
      if (!formData.preferredDomain.trim()) errs.preferredDomain = "Preferred domain name is required.";
      if (formData.existingDomain === "Yes") {
        if (!formData.existingDomainName?.trim()) errs.existingDomainName = "Please enter your existing domain name.";
      }
    } else if (step === 5) {
      if (!formData.description.trim() || formData.description.length < 10) {
        errs.description = "Please describe the project or purpose in at least 10 characters.";
      }
    }
    setFormErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const nextStep = () => {
    if (validateStep(currentStep)) {
      setCurrentStep(prev => Math.min(prev + 1, 6));
    }
  };

  const prevStep = () => {
    setCurrentStep(prev => Math.max(prev - 1, 1));
  };

  // Handle File Upload
  const handleFileUpload = (files: FileList | File[]) => {
    const acceptedTypes = [
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/msword",
      "image/png",
      "image/jpeg",
      "image/jpg"
    ];

    Array.from(files).forEach(file => {
      if (!acceptedTypes.includes(file.type) && !file.name.match(/\.(pdf|docx?|png|jpe?g)$/i)) {
        alert(`File ${file.name} is not supported. Please upload PDF, DOCX, PNG, or JPG.`);
        return;
      }
      if (file.size > 20 * 1024 * 1024) {
        alert(`File ${file.name} exceeds 20MB limit.`);
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        const docObj: UploadedDoc = {
          id: Math.random().toString(36).substring(2, 9),
          name: file.name,
          type: file.type || "application/octet-stream",
          size: file.size,
          url: reader.result as string,
          category: "Supporting Documents"
        };
        setUploadedFiles(prev => [...prev, docObj]);
      };
      reader.readAsDataURL(file);
    });
  };

  const updateFileCategory = (id: string, category: string) => {
    setUploadedFiles(prev => prev.map(f => f.id === id ? { ...f, category } : f));
  };

  const removeFile = (id: string) => {
    setUploadedFiles(prev => prev.filter(f => f.id !== id));
  };

  // Submit Form Request
  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.termsAccepted) {
      alert("You must agree to the Terms and Conditions before submitting.");
      return;
    }
    if (!validateStep(5)) {
      setCurrentStep(5);
      return;
    }

    const reqId = isEditingDraftId 
      ? (allRequests.find(r => r.id === isEditingDraftId)?.requestId || `REQ-DOM-2026-${Math.floor(1000 + Math.random() * 8999)}`)
      : `REQ-DOM-2026-${Math.floor(1000 + Math.random() * 8999)}`;

    const payload: Omit<CustomDomainRequest, "id"> = {
      requestId: reqId,
      userId: currentUserEmail,
      fullName: formData.fullName,
      username: formData.username,
      email: formData.email,
      phone: formData.phone,
      preferredDomain: formData.preferredDomain,
      alternativeDomain: formData.alternativeDomain,
      extension: formData.extension,
      purpose: formData.purpose,
      hostingRequirement: formData.hostingRequirement,
      emailServices: formData.emailServices,
      additionalServices: formData.additionalServices,
      existingDomain: formData.existingDomain,
      existingDomainName: formData.existingDomainName,
      registrar: formData.registrar,
      registrationPeriod: formData.registrationPeriod,
      description: formData.description,
      notes: formData.notes,
      uploadedFiles: uploadedFiles,
      termsAccepted: formData.termsAccepted,
      status: "Pending",
      createdAt: isEditingDraftId ? (allRequests.find(r => r.id === isEditingDraftId)?.createdAt || Date.now()) : Date.now(),
      updatedAt: Date.now(),
      ipAddress: "197.210." + Math.floor(Math.random() * 255) + "." + Math.floor(Math.random() * 255),
      deviceInfo: navigator.userAgent,
      isDeleted: false,
      messages: [
        {
          id: Math.random().toString(36).substring(2, 9),
          sender: currentUserEmail,
          senderName: formData.fullName,
          senderRole: "applicant",
          text: `Request submitted for domain ${formData.preferredDomain}${formData.extension}`,
          timestamp: Date.now()
        }
      ]
    };

    try {
      let docId = "";
      if (isEditingDraftId) {
        await dbService.updateCustomDomainRequest(isEditingDraftId, payload);
        docId = isEditingDraftId;
      } else {
        docId = await dbService.addCustomDomainRequest(payload);
      }

      // Clear draft
      localStorage.removeItem(`tg_custom_domain_draft_${currentUserEmail}`);
      
      const savedReq: CustomDomainRequest = { id: docId, ...payload };
      setSubmittedSuccessReq(savedReq);
      setIsEditingDraftId(null);

      // Notify
      await notifyServer(
        formData.email,
        formData.fullName,
        `Custom Domain Request Received (${reqId})`,
        `<p>Dear ${formData.fullName},</p><p>We have successfully received your custom domain request for <strong>${formData.preferredDomain}${formData.extension}</strong>.</p><p>Request ID: <strong>${reqId}</strong></p><p>Our technical team will review your application shortly.</p>`,
        reqId,
        "Submitted"
      );
    } catch (err: any) {
      alert("Error submitting request: " + err.message);
    }
  };

  // Applicant Edit Pending Request
  const handleEditPending = (req: CustomDomainRequest) => {
    setFormData({
      fullName: req.fullName,
      username: req.username,
      email: req.email,
      phone: req.phone,
      preferredDomain: req.preferredDomain,
      alternativeDomain: req.alternativeDomain || "",
      extension: req.extension,
      purpose: req.purpose,
      hostingRequirement: req.hostingRequirement,
      emailServices: req.emailServices || [],
      additionalServices: req.additionalServices || [],
      existingDomain: req.existingDomain,
      existingDomainName: req.existingDomainName || "",
      registrar: req.registrar || "",
      registrationPeriod: req.registrationPeriod,
      description: req.description,
      notes: req.notes || "",
      termsAccepted: true
    });
    setUploadedFiles(req.uploadedFiles || []);
    setIsEditingDraftId(req.id);
    setSubmittedSuccessReq(null);
    setCurrentStep(1);
    setActiveTab("request");
    setSelectedReqForModal(null);
  };

  // Applicant Cancel Pending Request
  const handleCancelRequest = async (req: CustomDomainRequest) => {
    if (confirm(`Are you sure you want to cancel request ${req.requestId}?`)) {
      await dbService.updateCustomDomainRequest(req.id, { status: "Cancelled" });
      await logAudit("Applicant Cancelled Request", req.requestId);
      if (selectedReqForModal?.id === req.id) {
        setSelectedReqForModal({ ...req, status: "Cancelled" });
      }
    }
  };

  // Send Chat Message
  const handleSendMessage = async () => {
    if (!selectedReqForModal || !chatInput.trim()) return;
    const newMsg: CustomDomainMessage = {
      id: Math.random().toString(36).substring(2, 9),
      sender: currentUserEmail,
      senderName: isStaffAdmin ? "Support Admin" : (selectedReqForModal.fullName || currentUserEmail),
      senderRole: isStaffAdmin ? "admin" : "applicant",
      text: chatInput.trim(),
      timestamp: Date.now()
    };
    const updatedMsgs = [...(selectedReqForModal.messages || []), newMsg];
    await dbService.updateCustomDomainRequest(selectedReqForModal.id, { messages: updatedMsgs });
    setSelectedReqForModal({ ...selectedReqForModal, messages: updatedMsgs });
    setChatInput("");

    if (isStaffAdmin) {
      await logAudit("Admin sent message to applicant", selectedReqForModal.requestId);
      await notifyServer(
        selectedReqForModal.email,
        selectedReqForModal.fullName,
        `Update on your Custom Domain Request (${selectedReqForModal.requestId})`,
        `<p>New message from TonyGists Support:</p><blockquote>${newMsg.text}</blockquote>`,
        selectedReqForModal.requestId,
        selectedReqForModal.status
      );
    }
  };

  // Admin Actions
  const handleAdminApprove = async (req: CustomDomainRequest) => {
    if (confirm(`Approve domain request ${req.requestId} (${req.preferredDomain}${req.extension})?`)) {
      await dbService.updateCustomDomainRequest(req.id, {
        status: "Approved",
        approvedAt: Date.now()
      });
      await logAudit("Approved Custom Domain Request", req.requestId);
      await notifyServer(
        req.email,
        req.fullName,
        `Congratulations! Your Custom Domain Request ${req.requestId} is Approved`,
        `<p>Dear ${req.fullName},</p><p>We are delighted to inform you that your request for <strong>${req.preferredDomain}${req.extension}</strong> has been <strong>APPROVED</strong>.</p><p>Our team will initiate domain registration and DNS routing shortly.</p>`,
        req.requestId,
        "Approved"
      );
      if (selectedReqForModal?.id === req.id) setSelectedReqForModal({ ...req, status: "Approved" });
    }
  };

  const handleAdminRejectSubmit = async () => {
    if (!rejectionModalId || !rejectionReasonInput.trim()) {
      alert("Please enter a valid rejection reason.");
      return;
    }
    const req = allRequests.find(r => r.id === rejectionModalId);
    if (!req) return;

    await dbService.updateCustomDomainRequest(req.id, {
      status: "Rejected",
      rejectionReason: rejectionReasonInput.trim(),
      rejectedAt: Date.now()
    });
    await logAudit(`Rejected Request (Reason: ${rejectionReasonInput})`, req.requestId);
    await notifyServer(
      req.email,
      req.fullName,
      `Status Update: Custom Domain Request ${req.requestId}`,
      `<p>Dear ${req.fullName},</p><p>Regarding your request for <strong>${req.preferredDomain}${req.extension}</strong>, we are unable to process the registration at this time.</p><p><strong>Reason:</strong> ${rejectionReasonInput}</p>`,
      req.requestId,
      "Rejected"
    );
    if (selectedReqForModal?.id === req.id) {
      setSelectedReqForModal({ ...req, status: "Rejected", rejectionReason: rejectionReasonInput });
    }
    setRejectionModalId(null);
    setRejectionReasonInput("");
  };

  const handleAdminUpdateStatus = async (req: CustomDomainRequest, newStatus: any) => {
    await dbService.updateCustomDomainRequest(req.id, { status: newStatus });
    await logAudit(`Changed Status to ${newStatus}`, req.requestId);
    if (selectedReqForModal?.id === req.id) setSelectedReqForModal({ ...req, status: newStatus });
  };

  const handleAdminSaveNotes = async () => {
    if (!selectedReqForModal) return;
    await dbService.updateCustomDomainRequest(selectedReqForModal.id, { adminNotes: adminNoteInput });
    await logAudit("Updated internal admin notes", selectedReqForModal.requestId);
    setSelectedReqForModal({ ...selectedReqForModal, adminNotes: adminNoteInput });
    alert("Internal admin notes updated.");
  };

  const handleAdminAssign = async (req: CustomDomainRequest, staff: string) => {
    await dbService.updateCustomDomainRequest(req.id, { assignedAdmin: staff });
    await logAudit(`Assigned request to ${staff}`, req.requestId);
    if (selectedReqForModal?.id === req.id) setSelectedReqForModal({ ...req, assignedAdmin: staff });
  };

  // Super Admin Soft Delete & Restore
  const handleSoftDelete = async (req: CustomDomainRequest) => {
    if (!isSuperAdmin) {
      alert("Access Denied: Only Super Admin can delete records.");
      return;
    }
    if (confirm(`Move request ${req.requestId} to Trash?`)) {
      await dbService.updateCustomDomainRequest(req.id, { isDeleted: true });
      await logAudit("Moved request to Trash", req.requestId);
      if (selectedReqForModal?.id === req.id) setSelectedReqForModal(null);
    }
  };

  const handleRestore = async (req: CustomDomainRequest) => {
    if (!isSuperAdmin) return;
    await dbService.updateCustomDomainRequest(req.id, { isDeleted: false });
    await logAudit("Restored request from Trash", req.requestId);
  };

  const handlePermanentDelete = async (req: CustomDomainRequest) => {
    if (!isSuperAdmin) return;
    if (confirm(`CRITICAL: Permanently delete record ${req.requestId}? This action is irreversible.`)) {
      await dbService.deleteCustomDomainRequest(req.id);
      await logAudit("PERMANENTLY DELETED record", req.requestId);
    }
  };

  // Bulk Actions
  const handleBulkAction = async (action: "approve" | "reject" | "delete") => {
    if (selectedRowIds.length === 0) return;
    if (action === "delete" && !isSuperAdmin) {
      alert("Only Super Admin can delete records.");
      return;
    }
    if (!confirm(`Are you sure you want to ${action.toUpperCase()} ${selectedRowIds.length} selected request(s)?`)) return;

    for (const id of selectedRowIds) {
      const req = allRequests.find(r => r.id === id);
      if (!req) continue;
      if (action === "approve") {
        await dbService.updateCustomDomainRequest(id, { status: "Approved", approvedAt: Date.now() });
        await logAudit("Bulk Approved", req.requestId);
      } else if (action === "reject") {
        await dbService.updateCustomDomainRequest(id, { status: "Rejected", rejectedAt: Date.now(), rejectionReason: "Bulk rejected by admin" });
        await logAudit("Bulk Rejected", req.requestId);
      } else if (action === "delete") {
        await dbService.updateCustomDomainRequest(id, { isDeleted: true });
        await logAudit("Bulk Deleted to Trash", req.requestId);
      }
    }
    setSelectedRowIds([]);
  };

  // Print Form / Receipt
  const handlePrint = (req: CustomDomainRequest) => {
    const printWin = window.open("", "_blank");
    if (!printWin) return;
    printWin.document.write(`
      <html>
        <head>
          <title>TonyGists Custom Domain Request - ${req.requestId}</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 30px; color: #333; line-height: 1.6; }
            .header { border-bottom: 2px solid #2563eb; padding-bottom: 15px; margin-bottom: 20px; }
            h1 { color: #1e3a8a; margin: 0; font-size: 22px; }
            .badge { display: inline-block; padding: 4px 10px; border-radius: 4px; font-weight: bold; font-size: 12px; background: #e0f2fe; color: #0369a1; }
            .section { margin-top: 20px; border-bottom: 1px solid #eee; padding-bottom: 15px; }
            .label { font-weight: bold; color: #555; width: 180px; display: inline-block; }
            .val { color: #111; font-weight: 500; }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>TONYGISTS PLATFORM — CUSTOM DOMAIN REQUEST</h1>
            <p>Request ID: <strong>${req.requestId}</strong> | Submitted: ${new Date(req.createdAt).toLocaleString()}</p>
            <span class="badge">STATUS: ${req.status.toUpperCase()}</span>
          </div>
          <div class="section">
            <h3>1. Applicant Information</h3>
            <div><span class="label">Full Name:</span> <span class="val">${req.fullName}</span></div>
            <div><span class="label">Username:</span> <span class="val">${req.username}</span></div>
            <div><span class="label">Email Address:</span> <span class="val">${req.email}</span></div>
            <div><span class="label">Phone Number:</span> <span class="val">${req.phone}</span></div>
          </div>
          <div class="section">
            <h3>2. Domain Specifications</h3>
            <div><span class="label">Requested Domain:</span> <span class="val">${req.preferredDomain}${req.extension}</span></div>
            <div><span class="label">Alternative Domain:</span> <span class="val">${req.alternativeDomain || "None"}</span></div>
            <div><span class="label">Purpose:</span> <span class="val">${req.purpose}</span></div>
            <div><span class="label">Registration Period:</span> <span class="val">${req.registrationPeriod}</span></div>
            <div><span class="label">Hosting Requirement:</span> <span class="val">${req.hostingRequirement}</span></div>
            <div><span class="label">Existing Domain:</span> <span class="val">${req.existingDomain} (${req.existingDomainName || "N/A"})</span></div>
          </div>
          <div class="section">
            <h3>3. Selected Services</h3>
            <div><span class="label">Email Services:</span> <span class="val">${(req.emailServices || []).join(", ") || "None"}</span></div>
            <div><span class="label">Additional Services:</span> <span class="val">${(req.additionalServices || []).join(", ") || "None"}</span></div>
          </div>
          <div class="section">
            <h3>4. Project Description & Notes</h3>
            <p>${req.description}</p>
            ${req.notes ? `<p><strong>Additional Notes:</strong> ${req.notes}</p>` : ""}
          </div>
          <script>window.print();</script>
        </body>
      </html>
    `);
    printWin.document.close();
  };

  // Export Data
  const exportData = (format: "csv" | "json") => {
    const listToExport = filteredRequests;
    if (format === "json") {
      const blob = new Blob([JSON.stringify(listToExport, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `tonygists_domain_requests_${Date.now()}.json`;
      a.click();
    } else {
      const headers = ["Request ID", "Full Name", "Email", "Phone", "Domain", "Extension", "Purpose", "Status", "Date"];
      const rows = listToExport.map(r => [
        r.requestId,
        `"${r.fullName}"`,
        r.email,
        r.phone,
        `"${r.preferredDomain}"`,
        r.extension,
        `"${r.purpose}"`,
        r.status,
        new Date(r.createdAt).toISOString()
      ]);
      const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map(e => e.join(","))].join("\n");
      const encodedUri = encodeURI(csvContent);
      const link = document.createElement("a");
      link.setAttribute("href", encodedUri);
      link.setAttribute("download", `tonygists_domain_requests_${Date.now()}.csv`);
      document.body.appendChild(link);
      link.click();
    }
  };

  // Filtered lists
  const userRequests = allRequests.filter(r => !r.isDeleted && (r.userId === currentUserEmail || r.email.toLowerCase() === currentUserEmail.toLowerCase()));
  
  const adminDisplayedRequests = allRequests.filter(r => {
    if (showTrashOnly) return r.isDeleted === true;
    if (r.isDeleted) return false;

    // Filter status
    if (filterStatus !== "All" && r.status !== filterStatus) return false;
    // Filter extension
    if (filterExtension !== "All" && r.extension !== filterExtension) return false;
    // Search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const match = 
        r.requestId.toLowerCase().includes(q) ||
        r.fullName.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        r.preferredDomain.toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  }).sort((a, b) => {
    if (sortBy === "newest") return b.createdAt - a.createdAt;
    if (sortBy === "oldest") return a.createdAt - b.createdAt;
    return a.status.localeCompare(b.status);
  });

  const filteredRequests = adminDisplayedRequests;

  // Analytics Calculations
  const stats = {
    total: allRequests.filter(r => !r.isDeleted).length,
    pending: allRequests.filter(r => !r.isDeleted && r.status === "Pending").length,
    underReview: allRequests.filter(r => !r.isDeleted && r.status === "Under Review").length,
    approved: allRequests.filter(r => !r.isDeleted && r.status === "Approved").length,
    rejected: allRequests.filter(r => !r.isDeleted && r.status === "Rejected").length,
    completed: allRequests.filter(r => !r.isDeleted && r.status === "Completed").length,
    today: allRequests.filter(r => !r.isDeleted && (Date.now() - r.createdAt) < 86400000).length
  };

  const bgTheme = theme === "dark" ? "bg-gray-950 text-gray-100" : "bg-gray-50 text-gray-800";
  const cardBg = theme === "dark" ? "bg-gray-900 border-gray-800" : "bg-white border-gray-200";

  return (
    <div className={`fixed inset-0 z-50 flex flex-col ${bgTheme} ${theme === "dark" ? "dark" : ""} transition-colors duration-200 overflow-hidden`}>
      {/* Portal Header */}
      <div className={`px-4 sm:px-6 py-3.5 border-b flex items-center justify-between shrink-0 shadow-xs ${theme === "dark" ? "bg-gray-900 border-gray-800" : "bg-white border-gray-200"}`}>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center text-white shadow-md">
            <Globe className="w-6 h-6 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base sm:text-lg font-black tracking-tight bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent">
                TonyGists Custom Domain & Service Portal
              </h1>
              <span className="px-2 py-0.5 text-[10px] font-extrabold bg-blue-100 text-blue-800 rounded-full uppercase tracking-wider">
                v2.4
              </span>
            </div>
            <p className="text-xs text-gray-500 hidden sm:block">
              Request, track, and manage custom domains, CBT portals, school systems, and business email hosting.
            </p>
          </div>
        </div>

        {/* Portal Top Navigation & Controls */}
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex items-center bg-gray-100 dark:bg-gray-800 rounded-lg p-1 border border-gray-200 dark:border-gray-700">
            <button
              onClick={() => { setActiveTab("request"); setSubmittedSuccessReq(null); }}
              className={`px-3 py-1.5 rounded-md text-xs font-extrabold transition-all cursor-pointer ${
                activeTab === "request" ? "bg-blue-600 text-white shadow-xs" : "text-gray-600 dark:text-gray-300 hover:text-blue-600"
              }`}
            >
              Request Domain
            </button>
            <button
              onClick={() => setActiveTab("my-requests")}
              className={`px-3 py-1.5 rounded-md text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === "my-requests" ? "bg-blue-600 text-white shadow-xs" : "text-gray-600 dark:text-gray-300 hover:text-blue-600"
              }`}
            >
              My Dashboard ({userRequests.length})
            </button>

            {isStaffAdmin && (
              <>
                <button
                  onClick={() => setActiveTab("admin")}
                  className={`px-3 py-1.5 rounded-md text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                    activeTab === "admin" ? "bg-indigo-600 text-white shadow-xs" : "text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950"
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Admin Panel {stats.pending > 0 && <span className="px-1.5 py-0.2 bg-red-500 text-white text-[10px] rounded-full">{stats.pending}</span>}
                </button>
                {isSuperAdmin && (
                  <button
                    onClick={() => setActiveTab("audit")}
                    className={`px-3 py-1.5 rounded-md text-xs font-extrabold transition-all cursor-pointer ${
                      activeTab === "audit" ? "bg-gray-800 text-white shadow-xs" : "text-gray-600 dark:text-gray-300 hover:bg-gray-200"
                    }`}
                  >
                    Audit Logs
                  </button>
                )}
              </>
            )}
          </div>

          <button
            onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            className="p-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-100 cursor-pointer"
            title="Toggle Theme"
          >
            {theme === "light" ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4 text-amber-400" />}
          </button>

          <button
            onClick={onClose}
            className="p-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 font-extrabold transition-colors cursor-pointer"
            title="Close Portal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Portal Content Container */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 md:p-8">
        
        {/* =========================================================
            TAB 1: REQUEST CUSTOM DOMAIN FORM WIZARD
        ========================================================= */}
        {activeTab === "request" && (
          <div className="max-w-4xl mx-auto">
            
            {submittedSuccessReq ? (
              /* SUCCESS CONFIRMATION SCREEN */
              <div className={`p-8 rounded-2xl border shadow-lg text-center ${cardBg} animate-fade-in`}>
                <div className="w-20 h-20 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-6 shadow-inner">
                  <CheckCircle2 className="w-12 h-12" />
                </div>
                <h2 className="text-2xl font-black text-gray-900 dark:text-white">
                  Application Submitted Successfully!
                </h2>
                <p className="text-sm text-gray-500 mt-2 max-w-lg mx-auto">
                  Your request has been securely registered in the TonyGists platform. A confirmation notification has been sent to your email.
                </p>

                <div className="mt-6 p-4 rounded-xl bg-blue-50/60 dark:bg-gray-800 border border-blue-200 dark:border-gray-700 max-w-md mx-auto text-left space-y-2 text-xs">
                  <div className="flex justify-between border-b pb-2 dark:border-gray-700">
                    <span className="text-gray-500 font-medium">Request Reference ID:</span>
                    <span className="font-mono font-bold text-blue-700 dark:text-blue-400">{submittedSuccessReq.requestId}</span>
                  </div>
                  <div className="flex justify-between border-b pb-2 dark:border-gray-700">
                    <span className="text-gray-500 font-medium">Domain Name:</span>
                    <span className="font-bold">{submittedSuccessReq.preferredDomain}{submittedSuccessReq.extension}</span>
                  </div>
                  <div className="flex justify-between border-b pb-2 dark:border-gray-700">
                    <span className="text-gray-500 font-medium">Submission Time:</span>
                    <span className="font-medium">{new Date(submittedSuccessReq.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500 font-medium">Current Status:</span>
                    <span className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded font-bold">PENDING REVIEW</span>
                  </div>
                </div>

                <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                  <button
                    onClick={() => setActiveTab("my-requests")}
                    className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded-xl shadow-md transition-all cursor-pointer flex items-center gap-2"
                  >
                    <Layers className="w-4 h-4" /> Track in User Dashboard
                  </button>
                  <button
                    onClick={() => handlePrint(submittedSuccessReq)}
                    className="px-5 py-2.5 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 text-gray-800 dark:text-gray-200 font-bold text-sm rounded-xl transition-colors cursor-pointer flex items-center gap-2"
                  >
                    <Printer className="w-4 h-4" /> Print Receipt
                  </button>
                  <button
                    onClick={() => { setSubmittedSuccessReq(null); setCurrentStep(1); }}
                    className="px-5 py-2.5 border border-gray-300 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 font-bold text-sm rounded-xl transition-colors cursor-pointer"
                  >
                    Submit Another Request
                  </button>
                </div>
              </div>
            ) : (
              /* MULTI-STEP FORM WIZARD */
              <div className={`rounded-2xl border shadow-md overflow-hidden ${cardBg}`}>
                
                {/* Wizard Top Header & Auto-Save Bar */}
                <div className="bg-gradient-to-r from-blue-700 via-indigo-700 to-purple-800 text-white p-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-black">
                        {isEditingDraftId ? `Editing Request: ${allRequests.find(r => r.id === isEditingDraftId)?.requestId || "Draft"}` : "New Custom Domain Application"}
                      </h2>
                      <p className="text-xs text-blue-100 mt-1">
                        Please fill out the sections below. Your progress is auto-saved continuously.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs font-semibold bg-white/10 backdrop-blur-sm px-3 py-1.5 rounded-lg border border-white/20">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-200" />
                      <span>{lastSavedTime ? `Auto-saved at ${lastSavedTime}` : "Draft Ready"}</span>
                      <button onClick={clearDraft} className="ml-2 text-red-200 hover:text-white underline text-[10px]">Reset</button>
                    </div>
                  </div>

                  {/* Progress Bar Indicator */}
                  <div className="mt-6">
                    <div className="flex justify-between text-[11px] font-bold text-blue-100 mb-2">
                      <span className={currentStep >= 1 ? "text-white font-extrabold" : ""}>1. Applicant Info</span>
                      <span className={currentStep >= 2 ? "text-white font-extrabold" : ""}>2. Domain & Purpose</span>
                      <span className={currentStep >= 3 ? "text-white font-extrabold" : ""}>3. Hosting & Email</span>
                      <span className={currentStep >= 4 ? "text-white font-extrabold" : ""}>4. Add-ons & Term</span>
                      <span className={currentStep >= 5 ? "text-white font-extrabold" : ""}>5. Project & Uploads</span>
                      <span className={currentStep >= 6 ? "text-white font-extrabold" : ""}>6. Submit</span>
                    </div>
                    <div className="w-full bg-white/20 h-2 rounded-full overflow-hidden">
                      <div 
                        className="bg-emerald-400 h-2 rounded-full transition-all duration-300"
                        style={{ width: `${(currentStep / 6) * 100}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Form Content Body */}
                <form onSubmit={handleSubmitRequest} className="p-6 sm:p-8 space-y-6">
                  
                  {/* STEP 1: APPLICANT INFORMATION */}
                  {currentStep === 1 && (
                    <div className="space-y-4 animate-fade-in">
                      <div className="border-b pb-3 dark:border-gray-800">
                        <h3 className="text-base font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                          <UserCheck className="w-5 h-5 text-blue-600" /> 1. Applicant Information
                        </h3>
                        <p className="text-xs text-gray-500 mt-0.5">Contact details for registration ownership and notifications.</p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Full Name *</label>
                          <input
                            type="text"
                            value={formData.fullName}
                            onChange={e => setFormData({ ...formData, fullName: e.target.value })}
                            placeholder="Enter your full name"
                            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-sm font-semibold focus:ring-2 focus:ring-blue-500 outline-none shadow-2xs"
                          />
                          {formErrors.fullName && <p className="text-red-500 text-[11px] mt-1">{formErrors.fullName}</p>}
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Username (Auto-filled)</label>
                          <input
                            type="text"
                            value={formData.username}
                            disabled
                            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-100 dark:bg-gray-900 text-sm text-gray-800 dark:text-gray-200 font-extrabold cursor-not-allowed font-mono shadow-2xs"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Email Address *</label>
                          <input
                            type="email"
                            value={formData.email}
                            onChange={e => setFormData({ ...formData, email: e.target.value })}
                            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-sm font-semibold focus:ring-2 focus:ring-blue-500 outline-none shadow-2xs"
                          />
                          {formErrors.email && <p className="text-red-500 text-[11px] mt-1">{formErrors.email}</p>}
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Phone Number (WhatsApp preferred) *</label>
                          <input
                            type="tel"
                            value={formData.phone}
                            onChange={e => setFormData({ ...formData, phone: e.target.value })}
                            placeholder="+234 800 000 0000"
                            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-sm font-semibold focus:ring-2 focus:ring-blue-500 outline-none shadow-2xs"
                          />
                          {formErrors.phone && <p className="text-red-500 text-[11px] mt-1">{formErrors.phone}</p>}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* STEP 2: DOMAIN INFORMATION & PURPOSE */}
                  {currentStep === 2 && (
                    <div className="space-y-4 animate-fade-in">
                      <div className="border-b pb-3 dark:border-gray-800">
                        <h3 className="text-base font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                          <Globe className="w-5 h-5 text-blue-600" /> 2. Domain Information & Purpose
                        </h3>
                        <p className="text-xs text-gray-500 mt-0.5">Specify the name and extension you want to register or transfer.</p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Preferred Domain Name (without extension) *</label>
                          <div className="flex shadow-2xs rounded-xl">
                            <input
                              type="text"
                              value={formData.preferredDomain}
                              onChange={e => setFormData({ ...formData, preferredDomain: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })}
                              placeholder="e.g. mycompany"
                              className="flex-1 px-3.5 py-2.5 rounded-l-xl border border-r-0 border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-sm font-bold font-mono focus:ring-2 focus:ring-blue-500 outline-none"
                            />
                            <select
                              value={formData.extension}
                              onChange={e => setFormData({ ...formData, extension: e.target.value })}
                              className="px-3 py-2.5 rounded-r-xl border border-gray-300 dark:border-gray-700 bg-gray-100 dark:bg-gray-700 text-gray-900 dark:text-white font-black text-sm outline-none cursor-pointer"
                            >
                              {EXTENSIONS.map(ext => (
                                <option key={ext} value={ext}>{ext}</option>
                              ))}
                            </select>
                          </div>
                          {formErrors.preferredDomain && <p className="text-red-500 text-[11px] mt-1">{formErrors.preferredDomain}</p>}
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Alternative Domain Name</label>
                          <input
                            type="text"
                            value={formData.alternativeDomain}
                            onChange={e => setFormData({ ...formData, alternativeDomain: e.target.value })}
                            placeholder="e.g. mycompany-ng.com"
                            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-sm font-semibold outline-none shadow-2xs"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                        <div>
                          <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Purpose of Domain *</label>
                          <select
                            value={formData.purpose}
                            onChange={e => setFormData({ ...formData, purpose: e.target.value })}
                            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white text-sm font-bold outline-none shadow-2xs cursor-pointer"
                          >
                            {PURPOSES.map(p => (
                              <option key={p} value={p}>{p}</option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-2">Do you already own this domain?</label>
                          <div className="flex items-center gap-6 pt-1">
                            <label className="flex items-center gap-2 text-sm font-bold cursor-pointer">
                              <input
                                type="radio"
                                name="existingDomain"
                                checked={formData.existingDomain === "No"}
                                onChange={() => setFormData({ ...formData, existingDomain: "No" })}
                                className="w-4 h-4 text-blue-600"
                              />
                              No (Register new)
                            </label>
                            <label className="flex items-center gap-2 text-sm font-bold cursor-pointer">
                              <input
                                type="radio"
                                name="existingDomain"
                                checked={formData.existingDomain === "Yes"}
                                onChange={() => setFormData({ ...formData, existingDomain: "Yes" })}
                                className="w-4 h-4 text-blue-600"
                              />
                              Yes (Transfer / Point)
                            </label>
                          </div>
                        </div>
                      </div>

                      {formData.existingDomain === "Yes" && (
                        <div className="p-4 bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded-xl grid grid-cols-1 sm:grid-cols-2 gap-4 animate-fade-in">
                          <div>
                            <label className="block text-xs font-bold text-amber-900 dark:text-amber-200 mb-1">Existing Domain Name *</label>
                            <input
                              type="text"
                              value={formData.existingDomainName}
                              onChange={e => setFormData({ ...formData, existingDomainName: e.target.value })}
                              placeholder="e.g. example.com.ng"
                              className="w-full px-3.5 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-sm font-bold"
                            />
                            {formErrors.existingDomainName && <p className="text-red-500 text-[11px] mt-1">{formErrors.existingDomainName}</p>}
                          </div>
                          <div>
                            <label className="block text-xs font-bold text-amber-900 dark:text-amber-200 mb-1">Current Registrar</label>
                            <input
                              type="text"
                              value={formData.registrar}
                              onChange={e => setFormData({ ...formData, registrar: e.target.value })}
                              placeholder="e.g. GoDaddy, Namecheap, WhoisID"
                              className="w-full px-3.5 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-sm font-bold"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* STEP 3: HOSTING REQUIREMENT & EMAIL SERVICES */}
                  {currentStep === 3 && (
                    <div className="space-y-6 animate-fade-in">
                      <div className="border-b pb-3 dark:border-gray-800">
                        <h3 className="text-base font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                          <Server className="w-5 h-5 text-blue-600" /> 3. Hosting & Email Requirement
                        </h3>
                        <p className="text-xs text-gray-500 mt-0.5">Select cloud hosting preferences and enterprise email capabilities.</p>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-3 uppercase tracking-wider">Hosting Requirement</label>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          {["I need hosting", "I already have hosting", "Not sure"].map(option => (
                            <label
                              key={option}
                              onClick={() => setFormData({ ...formData, hostingRequirement: option })}
                              className={`p-4 rounded-xl border flex items-center gap-3 cursor-pointer transition-all ${
                                formData.hostingRequirement === option 
                                  ? "bg-blue-50/80 dark:bg-blue-950/40 border-blue-600 text-blue-900 dark:text-blue-200 font-bold shadow-xs"
                                  : "bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-100"
                              }`}
                            >
                              <input
                                type="radio"
                                name="hostingReq"
                                checked={formData.hostingRequirement === option}
                                onChange={() => {}}
                                className="w-4 h-4 text-blue-600 shrink-0"
                              />
                              <span className="text-sm">{option}</span>
                            </label>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-3 uppercase tracking-wider">Email Services Needed (Checkboxes)</label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {EMAIL_SERVICE_OPTIONS.map(srv => {
                            const checked = formData.emailServices.includes(srv);
                            return (
                              <label
                                key={srv}
                                onClick={() => {
                                  const next = checked 
                                    ? formData.emailServices.filter(s => s !== srv)
                                    : [...formData.emailServices, srv];
                                  setFormData({ ...formData, emailServices: next });
                                }}
                                className={`p-3.5 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                                  checked 
                                    ? "bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-500 text-emerald-900 dark:text-emerald-200 font-bold"
                                    : "bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300"
                                }`}
                              >
                                <span className="text-sm">{srv}</span>
                                <div className={`w-5 h-5 rounded flex items-center justify-center border ${checked ? "bg-emerald-600 border-emerald-600 text-white" : "border-gray-400"}`}>
                                  {checked && <Check className="w-3.5 h-3.5 stroke-3" />}
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* STEP 4: ADDITIONAL SERVICES & REGISTRATION PERIOD */}
                  {currentStep === 4 && (
                    <div className="space-y-6 animate-fade-in">
                      <div className="border-b pb-3 dark:border-gray-800">
                        <h3 className="text-base font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                          <Sparkles className="w-5 h-5 text-blue-600" /> 4. Additional Services & Registration Period
                        </h3>
                        <p className="text-xs text-gray-500 mt-0.5">Customize security, SEO, Workspace setups, and registration tenure.</p>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-2">Preferred Registration Period</label>
                        <select
                          value={formData.registrationPeriod}
                          onChange={e => setFormData({ ...formData, registrationPeriod: e.target.value })}
                          className="w-full sm:w-64 px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white text-sm font-bold outline-none shadow-2xs cursor-pointer"
                        >
                          {REGISTRATION_PERIODS.map(p => (
                            <option key={p} value={p}>{p}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-3 uppercase tracking-wider">Additional Services (Check all that apply)</label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                          {ADDITIONAL_SERVICE_OPTIONS.map(opt => {
                            const checked = formData.additionalServices.includes(opt);
                            return (
                              <label
                                key={opt}
                                onClick={() => {
                                  const next = checked
                                    ? formData.additionalServices.filter(s => s !== opt)
                                    : [...formData.additionalServices, opt];
                                  setFormData({ ...formData, additionalServices: next });
                                }}
                                className={`p-3.5 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                                  checked
                                    ? "bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-500 text-indigo-900 dark:text-indigo-200 font-bold"
                                    : "bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300"
                                }`}
                              >
                                <span className="text-xs sm:text-sm">{opt}</span>
                                <div className={`w-4 h-4 rounded flex items-center justify-center border ${checked ? "bg-indigo-600 border-indigo-600 text-white" : "border-gray-400"}`}>
                                  {checked && <Check className="w-3 h-3 stroke-3" />}
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* STEP 5: PROJECT DESCRIPTION & UPLOADS */}
                  {currentStep === 5 && (
                    <div className="space-y-6 animate-fade-in">
                      <div className="border-b pb-3 dark:border-gray-800">
                        <h3 className="text-base font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                          <FileText className="w-5 h-5 text-blue-600" /> 5. Project Description & Documents
                        </h3>
                        <p className="text-xs text-gray-500 mt-0.5">Provide detailed specifications and upload supporting verification certificates.</p>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Project Description * (Large Text Area)</label>
                        <textarea
                          rows={4}
                          value={formData.description}
                          onChange={e => setFormData({ ...formData, description: e.target.value })}
                          placeholder="Please explain the objectives of this domain, CBT exam requirements, website functionality, or custom routing requirements..."
                          className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-sm font-medium focus:ring-2 focus:ring-blue-500 outline-none shadow-2xs"
                        />
                        {formErrors.description && <p className="text-red-500 text-[11px] mt-1">{formErrors.description}</p>}
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Additional Notes</label>
                        <textarea
                          rows={2}
                          value={formData.notes}
                          onChange={e => setFormData({ ...formData, notes: e.target.value })}
                          placeholder="Any special DNS settings, migration requests, or timeline urgency..."
                          className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-sm font-medium outline-none shadow-2xs"
                        />
                      </div>

                      {/* File Upload Area */}
                      <div>
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-2">
                          Upload Documents (Business Certificate, Logo, ID Card, Supporting Docs) — Max 20MB each
                        </label>
                        <div
                          onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
                          onDragLeave={() => setIsDragging(false)}
                          onDrop={e => { e.preventDefault(); setIsDragging(false); if (e.dataTransfer.files) handleFileUpload(e.dataTransfer.files); }}
                          onClick={() => document.getElementById("portal-file-upload")?.click()}
                          className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all ${
                            isDragging ? "border-blue-500 bg-blue-50/50 dark:bg-blue-950/30" : "border-gray-300 dark:border-gray-700 hover:border-blue-400 bg-gray-50/50 dark:bg-gray-800/40"
                          }`}
                        >
                          <input
                            id="portal-file-upload"
                            type="file"
                            multiple
                            accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                            onChange={e => { if (e.target.files) handleFileUpload(e.target.files); }}
                            className="hidden"
                          />
                          <Upload className="w-8 h-8 text-blue-500 mx-auto mb-2" />
                          <p className="text-xs font-bold text-gray-700 dark:text-gray-300">
                            Click to browse or drag & drop files here
                          </p>
                          <p className="text-[10px] text-gray-400 mt-1">
                            Accepted: PDF, DOCX, PNG, JPG (up to 20MB)
                          </p>
                        </div>

                        {/* Uploaded files list */}
                        {uploadedFiles.length > 0 && (
                          <div className="mt-4 space-y-2">
                            <span className="text-xs font-bold text-gray-500">Attached Documents ({uploadedFiles.length}):</span>
                            {uploadedFiles.map(file => (
                              <div key={file.id} className="flex items-center justify-between p-3 rounded-xl bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-xs">
                                <div className="flex items-center gap-2 min-w-0">
                                  <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                                  <span className="font-bold truncate max-w-[180px] sm:max-w-xs">{file.name}</span>
                                  <span className="text-[10px] text-gray-400">({(file.size / 1024 / 1024).toFixed(2)} MB)</span>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <select
                                    value={file.category || "Supporting Documents"}
                                    onChange={e => updateFileCategory(file.id, e.target.value)}
                                    className="text-[10px] bg-white dark:bg-gray-900 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-700 rounded px-1.5 py-1 font-bold cursor-pointer shadow-2xs"
                                  >
                                    <option value="Business Registration Certificate">Business Reg. Certificate</option>
                                    <option value="Logo">Logo</option>
                                    <option value="ID Card">ID Card</option>
                                    <option value="Supporting Documents">Supporting Doc</option>
                                  </select>
                                  <button type="button" onClick={() => removeFile(file.id)} className="text-gray-400 hover:text-red-500 p-1">
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* STEP 6: REVIEW & SUBMIT */}
                  {currentStep === 6 && (
                    <div className="space-y-6 animate-fade-in">
                      <div className="border-b pb-3 dark:border-gray-800">
                        <h3 className="text-base font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                          <CheckSquare className="w-5 h-5 text-emerald-600" /> 6. Review & Final Submission
                        </h3>
                        <p className="text-xs text-gray-500 mt-0.5">Please review your application details below before confirming registration.</p>
                      </div>

                      <div className="p-5 rounded-2xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 space-y-4 text-xs">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div><span className="text-gray-400 font-bold block">Applicant Name:</span> <strong className="text-sm">{formData.fullName}</strong></div>
                          <div><span className="text-gray-400 font-bold block">Email & Phone:</span> <strong>{formData.email} | {formData.phone}</strong></div>
                          <div><span className="text-gray-400 font-bold block">Preferred Domain:</span> <strong className="text-sm text-blue-600">{formData.preferredDomain}{formData.extension}</strong></div>
                          <div><span className="text-gray-400 font-bold block">Purpose & Tenure:</span> <strong>{formData.purpose} ({formData.registrationPeriod})</strong></div>
                        </div>

                        <div className="border-t pt-3 dark:border-gray-700">
                          <span className="text-gray-400 font-bold block mb-1">Selected Services:</span>
                          <div className="flex flex-wrap gap-1.5">
                            {[...formData.emailServices, ...formData.additionalServices].map(srv => (
                              <span key={srv} className="px-2.5 py-1 bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200 rounded-full font-bold text-[10px]">
                                {srv}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="border-t pt-3 dark:border-gray-700">
                          <span className="text-gray-400 font-bold block mb-1">Project Description:</span>
                          <p className="text-gray-700 dark:text-gray-300 leading-relaxed bg-white dark:bg-gray-900 p-3 rounded-lg border border-gray-200 dark:border-gray-700">
                            {formData.description || "No description provided."}
                          </p>
                        </div>
                      </div>

                      {/* Terms and Conditions Checkbox */}
                      <div className="p-4 rounded-xl bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800">
                        <label className="flex items-start gap-3 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={formData.termsAccepted}
                            onChange={e => setFormData({ ...formData, termsAccepted: e.target.checked })}
                            className="w-5 h-5 text-blue-600 rounded mt-0.5"
                          />
                          <span className="text-xs font-bold text-gray-800 dark:text-gray-200">
                            I agree to the TonyGists Terms and Conditions, Domain Registration Policies, and certify that all submitted credentials and supporting documents are accurate.
                          </span>
                        </label>
                      </div>
                    </div>
                  )}

                  {/* Form Footer Buttons */}
                  <div className="flex items-center justify-between pt-4 border-t dark:border-gray-800">
                    <div>
                      {currentStep > 1 && (
                        <button
                          type="button"
                          onClick={prevStep}
                          className="px-5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 font-bold text-xs text-gray-700 dark:text-gray-300 flex items-center gap-1.5 cursor-pointer"
                        >
                          <ChevronLeft className="w-4 h-4" /> Previous
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      {currentStep < 6 ? (
                        <button
                          type="button"
                          onClick={nextStep}
                          className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md flex items-center gap-1.5 cursor-pointer"
                        >
                          Next Step <ChevronRight className="w-4 h-4" />
                        </button>
                      ) : (
                        <button
                          type="submit"
                          disabled={!formData.termsAccepted}
                          className={`px-8 py-3 rounded-xl font-extrabold text-sm shadow-lg transition-all flex items-center gap-2 cursor-pointer ${
                            formData.termsAccepted 
                              ? "bg-gradient-to-r from-emerald-600 to-blue-600 text-white hover:opacity-95" 
                              : "bg-gray-300 dark:bg-gray-700 text-gray-500 cursor-not-allowed"
                          }`}
                        >
                          <CheckCircle2 className="w-5 h-5" /> Submit Custom Domain Application
                        </button>
                      )}
                    </div>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}

        {/* =========================================================
            TAB 2: USER DASHBOARD ("MY REQUESTS")
        ========================================================= */}
        {activeTab === "my-requests" && (
          <div className="max-w-6xl mx-auto space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-4 dark:border-gray-800">
              <div>
                <h2 className="text-xl font-black text-gray-900 dark:text-white flex items-center gap-2">
                  <Layers className="w-6 h-6 text-blue-600" /> User Dashboard — My Domain Requests
                </h2>
                <p className="text-xs text-gray-500 mt-1">
                  Track status, edit pending submissions, download certificates, and communicate with support admins.
                </p>
              </div>
              <button
                onClick={() => { setActiveTab("request"); setSubmittedSuccessReq(null); }}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-1.5 cursor-pointer self-start sm:self-center"
              >
                + Submit New Request
              </button>
            </div>

            {loading ? (
              <div className="p-12 text-center text-gray-400 font-bold">Loading your applications...</div>
            ) : userRequests.length === 0 ? (
              <div className={`p-12 rounded-2xl border text-center ${cardBg}`}>
                <Globe className="w-12 h-12 text-gray-300 mx-auto mb-3" />
                <h3 className="text-base font-bold text-gray-800 dark:text-gray-200">No Custom Domain Requests Yet</h3>
                <p className="text-xs text-gray-400 mt-1 max-w-sm mx-auto">
                  You haven't submitted any custom domain or portal requests. Get started by clicking below.
                </p>
                <button
                  onClick={() => { setActiveTab("request"); setSubmittedSuccessReq(null); }}
                  className="mt-4 px-5 py-2 bg-blue-600 text-white rounded-xl font-bold text-xs"
                >
                  Request Custom Domain
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {userRequests.map(req => {
                  let statusBg = "bg-amber-100 text-amber-800 border-amber-300";
                  if (req.status === "Approved") statusBg = "bg-emerald-100 text-emerald-800 border-emerald-300";
                  else if (req.status === "Rejected") statusBg = "bg-red-100 text-red-800 border-red-300";
                  else if (req.status === "Completed") statusBg = "bg-blue-100 text-blue-800 border-blue-300";
                  else if (req.status === "Cancelled") statusBg = "bg-gray-200 text-gray-700 border-gray-300";

                  return (
                    <div key={req.id} className={`p-5 rounded-2xl border flex flex-col justify-between shadow-xs hover:shadow-md transition-all ${cardBg}`}>
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-3">
                          <span className="font-mono text-[11px] font-extrabold text-blue-600 dark:text-blue-400">{req.requestId}</span>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase border ${statusBg}`}>
                            {req.status}
                          </span>
                        </div>

                        <h3 className="text-base font-black text-gray-900 dark:text-white truncate">
                          {req.preferredDomain}{req.extension}
                        </h3>
                        <p className="text-xs text-gray-500 font-semibold mt-0.5">{req.purpose}</p>

                        <div className="mt-4 space-y-1.5 text-xs text-gray-600 dark:text-gray-400 border-t pt-3 dark:border-gray-800">
                          <div className="flex justify-between">
                            <span>Submitted:</span> <strong>{new Date(req.createdAt).toLocaleDateString()}</strong>
                          </div>
                          <div className="flex justify-between">
                            <span>Period:</span> <strong>{req.registrationPeriod}</strong>
                          </div>
                          <div className="flex justify-between">
                            <span>Assigned Admin:</span> <strong className="text-indigo-600 dark:text-indigo-400">{req.assignedAdmin || "Pending Assignment"}</strong>
                          </div>
                        </div>

                        {req.rejectionReason && (
                          <div className="mt-3 p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-[11px] text-red-700 dark:text-red-300">
                            <strong>Rejection Reason:</strong> {req.rejectionReason}
                          </div>
                        )}
                      </div>

                      <div className="mt-5 pt-3 border-t dark:border-gray-800 flex items-center justify-between gap-2">
                        <button
                          onClick={() => setSelectedReqForModal(req)}
                          className="flex-1 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 dark:bg-gray-800 dark:hover:bg-gray-700 text-blue-700 dark:text-blue-300 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" /> View & Chat ({req.messages?.length || 0})
                        </button>

                        {req.status === "Pending" && (
                          <>
                            <button
                              onClick={() => handleEditPending(req)}
                              className="p-2 rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-300 cursor-pointer"
                              title="Edit pending request"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleCancelRequest(req)}
                              className="p-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 cursor-pointer"
                              title="Cancel Request"
                            >
                              <XCircle className="w-4 h-4" />
                            </button>
                          </>
                        )}
                        <button
                          onClick={() => handlePrint(req)}
                          className="p-2 rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-300 cursor-pointer"
                          title="Print Receipt"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* =========================================================
            TAB 3: SUPER ADMIN & STAFF PANEL
        ========================================================= */}
        {activeTab === "admin" && isStaffAdmin && (
          <div className="space-y-6">
            
            {/* KPI Analytics Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              {[
                { label: "Total Requests", val: stats.total, color: "text-blue-600", bg: "bg-blue-50 dark:bg-blue-950/40" },
                { label: "Pending", val: stats.pending, color: "text-amber-600", bg: "bg-amber-50 dark:bg-amber-950/40" },
                { label: "Under Review", val: stats.underReview, color: "text-indigo-600", bg: "bg-indigo-50 dark:bg-indigo-950/40" },
                { label: "Approved", val: stats.approved, color: "text-emerald-600", bg: "bg-emerald-50 dark:bg-emerald-950/40" },
                { label: "Rejected", val: stats.rejected, color: "text-red-600", bg: "bg-red-50 dark:bg-red-950/40" },
                { label: "Completed", val: stats.completed, color: "text-purple-600", bg: "bg-purple-50 dark:bg-purple-950/40" },
                { label: "Submitted Today", val: stats.today, color: "text-teal-600", bg: "bg-teal-50 dark:bg-teal-950/40" }
              ].map((m, idx) => (
                <div key={idx} className={`p-4 rounded-2xl border ${cardBg} flex flex-col justify-between shadow-2xs`}>
                  <span className="text-[10px] font-extrabold uppercase text-gray-400 tracking-wider">{m.label}</span>
                  <span className={`text-2xl font-black mt-1 ${m.color}`}>{m.val}</span>
                </div>
              ))}
            </div>

            {/* Admin Toolbar: Search, Filters, Bulk Actions */}
            <div className={`p-4 rounded-2xl border ${cardBg} space-y-3 shadow-xs`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                
                {/* Search Bar */}
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-3" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Search by Request ID, Domain, Name, Email..."
                    className="w-full pl-10 pr-4 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs"
                  />
                </div>

                {/* Filters */}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={filterStatus}
                    onChange={e => setFilterStatus(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white text-xs font-bold shadow-2xs cursor-pointer"
                  >
                    <option value="All">Status: All</option>
                    <option value="Pending">Pending</option>
                    <option value="Under Review">Under Review</option>
                    <option value="Approved">Approved</option>
                    <option value="Rejected">Rejected</option>
                    <option value="Completed">Completed</option>
                  </select>

                  <select
                    value={filterExtension}
                    onChange={e => setFilterExtension(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white text-xs font-bold shadow-2xs cursor-pointer"
                  >
                    <option value="All">Extension: All</option>
                    {EXTENSIONS.map(x => <option key={x} value={x}>{x}</option>)}
                  </select>

                  <select
                    value={sortBy}
                    onChange={e => setSortBy(e.target.value as any)}
                    className="px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white text-xs font-bold shadow-2xs cursor-pointer"
                  >
                    <option value="newest">Sort: Newest First</option>
                    <option value="oldest">Sort: Oldest First</option>
                    <option value="status">Sort: By Status</option>
                  </select>

                  {isSuperAdmin && (
                    <button
                      onClick={() => setShowTrashOnly(!showTrashOnly)}
                      className={`px-3 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer border ${
                        showTrashOnly ? "bg-red-600 text-white border-red-600" : "bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-700"
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Trash {showTrashOnly && "(Active)"}
                    </button>
                  )}

                  {/* Exports */}
                  <div className="flex items-center gap-1 border-l pl-2 dark:border-gray-700">
                    <button
                      onClick={() => exportData("csv")}
                      className="px-2.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-extrabold text-xs flex items-center gap-1 cursor-pointer border border-emerald-200"
                      title="Export CSV / Excel"
                    >
                      <Download className="w-3.5 h-3.5" /> CSV
                    </button>
                    <button
                      onClick={() => exportData("json")}
                      className="px-2.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-extrabold text-xs flex items-center gap-1 cursor-pointer border border-indigo-200"
                      title="Export JSON"
                    >
                      <FileCode className="w-3.5 h-3.5" /> JSON
                    </button>
                  </div>
                </div>
              </div>

              {/* Bulk Action Toolbar */}
              {selectedRowIds.length > 0 && (
                <div className="p-2.5 rounded-xl bg-blue-600 text-white flex items-center justify-between text-xs font-bold animate-fade-in">
                  <span>Selected {selectedRowIds.length} request(s)</span>
                  <div className="flex items-center gap-2">
                    <button onClick={() => handleBulkAction("approve")} className="px-3 py-1 bg-white text-blue-700 rounded-lg hover:bg-blue-50 cursor-pointer">
                      Bulk Approve
                    </button>
                    <button onClick={() => handleBulkAction("reject")} className="px-3 py-1 bg-amber-500 text-white rounded-lg hover:bg-amber-600 cursor-pointer">
                      Bulk Reject
                    </button>
                    {isSuperAdmin && (
                      <button onClick={() => handleBulkAction("delete")} className="px-3 py-1 bg-red-500 text-white rounded-lg hover:bg-red-600 cursor-pointer">
                        Bulk Delete
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Admin Table */}
            <div className={`rounded-2xl border overflow-x-auto ${cardBg}`}>
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-100 dark:bg-gray-800 text-gray-500 uppercase font-extrabold tracking-wider border-b dark:border-gray-700">
                  <tr>
                    <th className="p-3.5 w-10">
                      <input
                        type="checkbox"
                        checked={filteredRequests.length > 0 && selectedRowIds.length === filteredRequests.length}
                        onChange={e => {
                          if (e.target.checked) setSelectedRowIds(filteredRequests.map(r => r.id));
                          else setSelectedRowIds([]);
                        }}
                        className="w-4 h-4 text-blue-600 rounded"
                      />
                    </th>
                    <th className="p-3.5">Request ID / Date</th>
                    <th className="p-3.5">Applicant Info</th>
                    <th className="p-3.5">Domain / Purpose</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5">Assigned Admin</th>
                    <th className="p-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {filteredRequests.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-400 font-bold">
                        No requests match your current filters.
                      </td>
                    </tr>
                  ) : (
                    filteredRequests.map(req => {
                      let statusBg = "bg-amber-100 text-amber-800";
                      if (req.status === "Approved") statusBg = "bg-emerald-100 text-emerald-800";
                      else if (req.status === "Rejected") statusBg = "bg-red-100 text-red-800";
                      else if (req.status === "Completed") statusBg = "bg-blue-100 text-blue-800";

                      return (
                        <tr key={req.id} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/40 transition-colors">
                          <td className="p-3.5">
                            <input
                              type="checkbox"
                              checked={selectedRowIds.includes(req.id)}
                              onChange={e => {
                                if (e.target.checked) setSelectedRowIds(prev => [...prev, req.id]);
                                else setSelectedRowIds(prev => prev.filter(x => x !== req.id));
                              }}
                              className="w-4 h-4 text-blue-600 rounded"
                            />
                          </td>
                          <td className="p-3.5">
                            <div className="font-mono font-bold text-blue-600 dark:text-blue-400">{req.requestId}</div>
                            <div className="text-[10px] text-gray-400">{new Date(req.createdAt).toLocaleDateString()}</div>
                          </td>
                          <td className="p-3.5">
                            <div className="font-extrabold text-gray-900 dark:text-white">{req.fullName}</div>
                            <div className="text-gray-500 text-[11px]">{req.email} | {req.phone}</div>
                          </td>
                          <td className="p-3.5">
                            <div className="font-black text-gray-900 dark:text-white">{req.preferredDomain}{req.extension}</div>
                            <div className="text-gray-500 text-[11px] font-semibold">{req.purpose} ({req.registrationPeriod})</div>
                          </td>
                          <td className="p-3.5">
                            <span className={`px-2.5 py-0.5 rounded-full font-black text-[10px] uppercase ${statusBg}`}>
                              {req.status}
                            </span>
                          </td>
                          <td className="p-3.5 font-bold text-indigo-600 dark:text-indigo-400">
                            {req.assignedAdmin || "Unassigned"}
                          </td>
                          <td className="p-3.5 text-right space-x-1">
                            <button
                              onClick={() => setSelectedReqForModal(req)}
                              className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg font-bold transition-colors cursor-pointer"
                              title="Manage & Review Request"
                            >
                              Manage
                            </button>
                            {showTrashOnly && isSuperAdmin ? (
                              <>
                                <button
                                  onClick={() => handleRestore(req)}
                                  className="px-2 py-1.5 bg-emerald-50 text-emerald-700 rounded-lg font-bold"
                                  title="Restore"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handlePermanentDelete(req)}
                                  className="px-2 py-1.5 bg-red-600 text-white rounded-lg font-bold"
                                  title="Permanently Delete"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              isSuperAdmin && (
                                <button
                                  onClick={() => handleSoftDelete(req)}
                                  className="p-1.5 hover:bg-red-50 text-gray-400 hover:text-red-600 rounded-lg transition-colors cursor-pointer"
                                  title="Move to Trash"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* =========================================================
            TAB 4: AUDIT LOGS TABLE (SUPER ADMIN ONLY)
        ========================================================= */}
        {activeTab === "audit" && isSuperAdmin && (
          <div className="space-y-4 max-w-6xl mx-auto">
            <div className="border-b pb-3 dark:border-gray-800">
              <h2 className="text-lg font-black text-gray-900 dark:text-white flex items-center gap-2">
                <Clock className="w-5 h-5 text-indigo-600" /> Super Admin Audit Trail Logs (`custom_domain_audit_logs`)
              </h2>
              <p className="text-xs text-gray-500">Immutable record of all admin workflows, status mutations, approvals, and deletions.</p>
            </div>

            <div className={`rounded-2xl border overflow-x-auto ${cardBg}`}>
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-100 dark:bg-gray-800 text-gray-500 uppercase font-extrabold tracking-wider border-b dark:border-gray-700">
                  <tr>
                    <th className="p-3.5">Timestamp</th>
                    <th className="p-3.5">Admin Name & Email</th>
                    <th className="p-3.5">Action Performed</th>
                    <th className="p-3.5">Request Reference</th>
                    <th className="p-3.5">IP Address</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {auditLogs.length === 0 ? (
                    <tr><td colSpan={5} className="p-8 text-center text-gray-400">No audit trail records recorded yet.</td></tr>
                  ) : (
                    auditLogs.map(l => (
                      <tr key={l.id} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/40 font-mono">
                        <td className="p-3.5 text-gray-500">{new Date(l.timestamp).toLocaleString()}</td>
                        <td className="p-3.5 font-bold text-gray-800 dark:text-gray-200">{l.adminName} ({l.adminEmail})</td>
                        <td className="p-3.5 font-bold text-indigo-600 dark:text-indigo-400">{l.action}</td>
                        <td className="p-3.5 font-extrabold text-blue-600 dark:text-blue-400">{l.requestId}</td>
                        <td className="p-3.5 text-gray-400">{l.ipAddress || "197.210.14.88"}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

      </div>

      {/* =========================================================
          VIEW DETAILS / APPROVAL WORKFLOW MODAL DRAWER
      ========================================================= */}
      {selectedReqForModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className={`w-full max-w-4xl max-h-[90vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${cardBg} animate-fade-in`}>
            
            {/* Modal Header */}
            <div className="p-5 border-b dark:border-gray-800 flex items-center justify-between bg-gray-50 dark:bg-gray-800/60 shrink-0">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-black px-2 py-0.5 bg-blue-100 text-blue-800 rounded">{selectedReqForModal.requestId}</span>
                  <span className="text-base font-black text-gray-900 dark:text-white">{selectedReqForModal.preferredDomain}{selectedReqForModal.extension}</span>
                </div>
                <p className="text-xs text-gray-500 mt-0.5">Submitted by {selectedReqForModal.fullName} ({selectedReqForModal.email})</p>
              </div>
              <button onClick={() => setSelectedReqForModal(null)} className="p-2 rounded-xl hover:bg-gray-200 dark:hover:bg-gray-700">
                <X className="w-5 h-5 text-gray-500" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs">
              
              {/* Applicant & Domain Info Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 space-y-2">
                  <h4 className="font-extrabold text-gray-900 dark:text-white uppercase tracking-wider text-[11px] mb-2">Applicant Credentials</h4>
                  <div><span className="text-gray-400">Full Name:</span> <strong>{selectedReqForModal.fullName}</strong></div>
                  <div><span className="text-gray-400">Username:</span> <strong>{selectedReqForModal.username}</strong></div>
                  <div><span className="text-gray-400">Email:</span> <strong>{selectedReqForModal.email}</strong></div>
                  <div><span className="text-gray-400">Phone:</span> <strong>{selectedReqForModal.phone}</strong></div>
                </div>

                <div className="p-4 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 space-y-2">
                  <h4 className="font-extrabold text-gray-900 dark:text-white uppercase tracking-wider text-[11px] mb-2">Domain Specifications</h4>
                  <div><span className="text-gray-400">Domain:</span> <strong className="text-blue-600">{selectedReqForModal.preferredDomain}{selectedReqForModal.extension}</strong></div>
                  <div><span className="text-gray-400">Purpose:</span> <strong>{selectedReqForModal.purpose}</strong></div>
                  <div><span className="text-gray-400">Tenure:</span> <strong>{selectedReqForModal.registrationPeriod}</strong></div>
                  <div><span className="text-gray-400">Hosting:</span> <strong>{selectedReqForModal.hostingRequirement}</strong></div>
                </div>
              </div>

              {/* Uploaded Documents */}
              <div>
                <h4 className="font-extrabold text-gray-900 dark:text-white uppercase tracking-wider text-[11px] mb-2">Attached Documents ({selectedReqForModal.uploadedFiles?.length || 0})</h4>
                {(!selectedReqForModal.uploadedFiles || selectedReqForModal.uploadedFiles.length === 0) ? (
                  <p className="text-gray-400">No supporting certificates uploaded.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {selectedReqForModal.uploadedFiles.map(doc => (
                      <div key={doc.id} className="p-3 rounded-xl border flex items-center justify-between bg-white dark:bg-gray-900">
                        <div className="min-w-0">
                          <span className="font-bold block truncate">{doc.name}</span>
                          <span className="text-[10px] text-gray-400">{doc.category || "Supporting Doc"} ({(doc.size / 1024 / 1024).toFixed(2)} MB)</span>
                        </div>
                        <a
                          href={doc.url}
                          download={doc.name}
                          target="_blank"
                          rel="noreferrer"
                          className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg font-bold text-[11px] shrink-0"
                        >
                          Download
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Admin Workflow Management Box (Only visible if Admin) */}
              {isStaffAdmin && (
                <div className="p-5 rounded-2xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-800 space-y-4">
                  <h4 className="font-black text-indigo-900 dark:text-indigo-200 uppercase tracking-wider text-sm flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-indigo-600" /> Admin Approval & Workflow Controls
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Assign Staff Lead</label>
                      <select
                        value={selectedReqForModal.assignedAdmin || ""}
                        onChange={e => handleAdminAssign(selectedReqForModal, e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white font-bold text-xs cursor-pointer shadow-2xs"
                      >
                        <option value="">Select Staff...</option>
                        {STAFF_MEMBERS.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Manual Status Change</label>
                      <select
                        value={selectedReqForModal.status}
                        onChange={e => handleAdminUpdateStatus(selectedReqForModal, e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white font-bold text-xs cursor-pointer shadow-2xs"
                      >
                        <option value="Pending">Pending</option>
                        <option value="Under Review">Under Review</option>
                        <option value="Approved">Approved</option>
                        <option value="Rejected">Rejected</option>
                        <option value="Completed">Completed</option>
                      </select>
                    </div>

                    <div className="flex items-end gap-2">
                      <button
                        onClick={() => handleAdminApprove(selectedReqForModal)}
                        disabled={selectedReqForModal.status === "Approved"}
                        className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold shadow-xs cursor-pointer disabled:opacity-50"
                      >
                        Approve Request
                      </button>
                      <button
                        onClick={() => setRejectionModalId(selectedReqForModal.id)}
                        disabled={selectedReqForModal.status === "Rejected"}
                        className="flex-1 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg font-bold shadow-xs cursor-pointer disabled:opacity-50"
                      >
                        Reject...
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Internal Admin Notes (Secure)</label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={adminNoteInput || selectedReqForModal.adminNotes || ""}
                        onChange={e => setAdminNoteInput(e.target.value)}
                        placeholder="Private notes visible only to super admin and staff..."
                        className="flex-1 px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-xs font-semibold shadow-2xs"
                      />
                      <button onClick={handleAdminSaveNotes} className="px-4 py-2 bg-indigo-600 text-white font-bold rounded-lg cursor-pointer">
                        Save Note
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Applicant & Admin Communication Thread */}
              <div className="border-t pt-4 dark:border-gray-800">
                <h4 className="font-extrabold text-gray-900 dark:text-white uppercase tracking-wider text-[11px] mb-3 flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-blue-600" /> Activity Log & In-App Messaging
                </h4>

                <div className="space-y-2 max-h-48 overflow-y-auto p-3 rounded-xl bg-gray-100 dark:bg-gray-800/80 mb-3">
                  {(selectedReqForModal.messages || []).map(msg => (
                    <div
                      key={msg.id}
                      className={`p-3 rounded-xl max-w-[85%] ${
                        msg.senderRole === "admin"
                          ? "bg-indigo-600 text-white ml-auto"
                          : "bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 mr-auto border border-gray-200 dark:border-gray-700"
                      }`}
                    >
                      <div className="flex justify-between items-center gap-3 text-[10px] opacity-80 mb-1">
                        <strong>{msg.senderName} ({msg.senderRole.toUpperCase()})</strong>
                        <span>{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                      <p className="text-xs leading-relaxed">{msg.text}</p>
                    </div>
                  ))}
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={chatInput}
                    onChange={e => setChatInput(e.target.value)}
                    placeholder="Type message or request clarification..."
                    className="flex-1 px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500 shadow-2xs"
                  />
                  <button
                    onClick={handleSendMessage}
                    className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl flex items-center gap-1.5 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" /> Send
                  </button>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t dark:border-gray-800 bg-gray-50 dark:bg-gray-800/60 flex justify-between shrink-0">
              <button onClick={() => handlePrint(selectedReqForModal)} className="px-4 py-2 bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 font-bold text-xs rounded-xl flex items-center gap-1.5">
                <Printer className="w-4 h-4" /> Print Request Details
              </button>
              <button onClick={() => setSelectedReqForModal(null)} className="px-6 py-2 bg-blue-600 text-white font-bold text-xs rounded-xl">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rejection Reason Modal Drawer */}
      {rejectionModalId && (
        <div className="fixed inset-0 z-60 bg-black/70 flex items-center justify-center p-4">
          <div className={`w-full max-w-md p-6 rounded-2xl border shadow-2xl ${cardBg} animate-fade-in`}>
            <h3 className="text-lg font-black text-red-600 mb-2">Reject Domain Application</h3>
            <p className="text-xs text-gray-500 mb-4">Please provide a clear reason why this request cannot be approved. This will be sent to the applicant.</p>
            <textarea
              rows={3}
              value={rejectionReasonInput}
              onChange={e => setRejectionReasonInput(e.target.value)}
              placeholder="e.g. Domain name already registered elsewhere, insufficient supporting ID documents..."
              className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-xs font-semibold mb-4 shadow-2xs"
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setRejectionModalId(null)} className="px-4 py-2 bg-gray-200 dark:bg-gray-700 font-bold rounded-xl text-xs">
                Cancel
              </button>
              <button onClick={handleAdminRejectSubmit} className="px-5 py-2 bg-red-600 text-white font-bold rounded-xl text-xs">
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
