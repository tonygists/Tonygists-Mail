import React from "react";
import {
  ArrowLeft,
  Mail,
  Send,
  Inbox,
  FileText,
  Paperclip,
  Search,
  FolderOpen,
  ShieldAlert,
  Trash2,
  Settings,
  Smartphone,
  Globe,
  CheckCircle2,
  X
} from "lucide-react";

export type PublicPageKey = "about" | "privacy" | "terms" | "contact";

interface PublicInfoModalProps {
  page: PublicPageKey;
  onSelectPage: (page: PublicPageKey) => void;
  onClose: () => void;
  standalone?: boolean;
}

const FEATURES = [
  { icon: Inbox, label: "Email Inbox", desc: "Read and manage incoming messages in a clean layout." },
  { icon: Send, label: "Compose & Send Emails", desc: "Write messages with CC, BCC, and formatting controls." },
  { icon: Mail, label: "Receive Emails", desc: "Receive new messages directly in your active mailbox." },
  { icon: CheckCircle2, label: "Sent Messages", desc: "Review sent correspondence whenever you need it." },
  { icon: FileText, label: "Drafts", desc: "Save messages in progress and continue editing later." },
  { icon: Paperclip, label: "Email Attachments", desc: "Attach, preview, and download files with messages." },
  { icon: Search, label: "Search Messages", desc: "Find emails quickly by sender, subject, or keywords." },
  { icon: FolderOpen, label: "Folders & Labels", desc: "Organize conversations with custom folders and tags." },
  { icon: ShieldAlert, label: "Spam Management", desc: "Keep unwanted mail separated inside the Spam folder." },
  { icon: Trash2, label: "Trash Management", desc: "Delete, restore, or clear removed messages." },
  { icon: Settings, label: "Account & Profile Settings", desc: "Update display name, signatures, and preferences." },
  { icon: Smartphone, label: "Responsive Mobile Experience", desc: "Designed for smooth access on phones, tablets, and desktops." }
];

const NAV_ITEMS: Array<{ key: PublicPageKey; label: string }> = [
  { key: "about", label: "About" },
  { key: "privacy", label: "Privacy Policy" },
  { key: "terms", label: "Terms of Service" },
  { key: "contact", label: "Contact" }
];

export default function PublicInfoModal({
  page,
  onSelectPage,
  onClose,
  standalone = false
}: PublicInfoModalProps) {
  const content = (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-2.5 text-left group cursor-pointer shrink-0"
          >
            <img
              src="/logo.jpg"
              alt="Tonygists Mail"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover border border-violet-200"
            />
            <span className="text-base font-extrabold tracking-tight text-violet-950 whitespace-nowrap">
              Tonygists Mail
            </span>
          </button>

          <nav className="hidden sm:flex items-center gap-6 text-sm font-medium text-slate-600">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectPage(item.key)}
                className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors pb-0.5 border-b-2 ${
                  page === item.key
                    ? "text-violet-800 border-amber-500 font-semibold"
                    : "border-transparent hover:text-violet-700"
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-violet-900 hover:bg-violet-800 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {standalone ? (
              <>
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Mail</span>
              </>
            ) : (
              <>
                <X className="w-3.5 h-3.5" />
                <span>Close</span>
              </>
            )}
          </button>
        </div>

        {/* Mobile Nav Row */}
        <div className="sm:hidden border-t border-slate-100 px-4 py-2 flex items-center gap-4 overflow-x-auto bg-white">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectPage(item.key)}
              className={`text-xs whitespace-nowrap shrink-0 cursor-pointer pb-1 border-b-2 ${
                page === item.key
                  ? "text-violet-900 border-amber-500 font-semibold"
                  : "text-slate-500 border-transparent"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-14">
        {page === "about" && (
          <div className="space-y-12">
            <section className="space-y-5">
              <p className="text-xs font-semibold text-amber-700 tracking-wide">
                Tonygists Media and Tech Hub
              </p>
              <h1 className="text-3xl sm:text-4xl font-extrabold text-violet-950 tracking-tight leading-tight text-balance">
                About Tonygists Mail
              </h1>
              <p className="text-base sm:text-lg font-medium text-violet-800">
                Your Messages. Your Connections. Your Digital World.
              </p>
              <div className="space-y-4 text-base text-slate-600 leading-relaxed max-w-2xl">
                <p>
                  Tonygists Mail is a digital communication solution developed under the Tonygists brand.
                </p>
                <p>
                  Our goal is to provide a convenient and accessible email experience that helps users manage their messages, communicate efficiently and stay organised.
                </p>
                <p>
                  We believe digital communication should be simple, reliable and accessible.
                </p>
                <p>
                  Tonygists Mail is part of the growing Tonygists digital product ecosystem, which focuses on creating practical technology solutions for everyday needs.
                </p>
              </div>
            </section>

            <section className="grid sm:grid-cols-2 gap-6 pt-6 border-t border-slate-200">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2.5">
                <h2 className="text-lg font-bold text-violet-950">Our Mission</h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  To make digital communication more accessible and convenient through innovative email technology and user-focused digital experiences.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2.5">
                <h2 className="text-lg font-bold text-violet-950">Our Vision</h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  To build a trusted digital communication platform that connects individuals, professionals and organisations.
                </p>
              </div>
            </section>

            <section className="space-y-6 pt-6 border-t border-slate-200">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-bold text-violet-950">Platform Features</h2>
                <p className="text-sm text-slate-600">
                  Practical tools currently available inside the Tonygists Mail workspace.
                </p>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {FEATURES.map(({ icon: Icon, label, desc }) => (
                  <div
                    key={label}
                    className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5"
                  >
                    <Icon className="w-4 h-4 text-violet-700" />
                    <h3 className="text-sm font-semibold text-slate-900">{label}</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{desc}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {page === "privacy" && (
          <article className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 space-y-6">
            <div className="space-y-2 border-b border-slate-100 pb-5">
              <p className="text-xs font-semibold text-amber-700">Tonygists Media and Tech Hub</p>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-violet-950 tracking-tight">
                Privacy Policy
              </h1>
              <p className="text-sm text-slate-500">
                How Tonygists Mail collects, uses, and protects your account information.
              </p>
            </div>

            <div className="space-y-5 text-sm text-slate-600 leading-relaxed max-w-2xl">
              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">1. Information We Collect</h2>
                <p>
                  When you register and use Tonygists Mail, we store the information required to operate your account and mailbox: your name, email address, phone number (if supplied during registration), profile preferences, email messages, folders, labels, and uploaded attachments.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">2. How Information Is Used</h2>
                <p>
                  Your information is used to authenticate your session, deliver and organize email messages, display your inbox preferences, send account notifications, and process optional plan upgrades you initiate.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">3. Authentication & Sessions</h2>
                <p>
                  Account sign-in supports email credentials and Google sign-in where enabled. Session records are maintained to keep your account signed in across visits and may be cleared at any time by signing out.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">4. Payments</h2>
                <p>
                  If you choose to upgrade your storage plan, checkout is handled directly by Paystack. Tonygists Mail does not collect or store your payment card number or banking credentials on our servers. We store transaction references, plan names, amounts, and payment statuses to activate and audit subscriptions.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">5. Contact</h2>
                <p>
                  For privacy questions or requests regarding your account data, please email{" "}
                  <a href="mailto:tonygists@gmail.com" className="text-violet-700 font-semibold hover:underline">
                    tonygists@gmail.com
                  </a>.
                </p>
              </section>
            </div>
          </article>
        )}

        {page === "terms" && (
          <article className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 space-y-6">
            <div className="space-y-2 border-b border-slate-100 pb-5">
              <p className="text-xs font-semibold text-amber-700">Tonygists Media and Tech Hub</p>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-violet-950 tracking-tight">
                Terms of Service
              </h1>
              <p className="text-sm text-slate-500">
                Operational guidelines and user responsibilities for Tonygists Mail.
              </p>
            </div>

            <div className="space-y-5 text-sm text-slate-600 leading-relaxed max-w-2xl">
              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">1. Account Responsibility</h2>
                <p>
                  You are responsible for maintaining the confidentiality of your sign-in credentials and for activity conducted through your account. Provide accurate details during registration and promptly report unauthorized access.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">2. Acceptable Use</h2>
                <p>
                  Tonygists Mail may not be used to transmit spam, phishing messages, malware, fraudulent content, or unlawful material. Accounts violating these terms may be suspended by administrators to protect other users.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">3. Storage Plans & Renewal</h2>
                <p>
                  New accounts start on the Free plan with 4GB storage capacity. Optional paid storage upgrades are billed as one-time monthly payments with manual renewal through Paystack. If a paid plan expires without renewal, the account returns to the Free storage limit without deleting existing messages or folders.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">4. Service Availability</h2>
                <p>
                  Tonygists Media and Tech Hub works to keep Tonygists Mail accessible and reliable. Periodic maintenance, updates, or external network interruptions may occasionally affect availability.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">5. Inquiries</h2>
                <p>
                  For questions about these terms, contact{" "}
                  <a href="mailto:tonygists@gmail.com" className="text-violet-700 font-semibold hover:underline">
                    tonygists@gmail.com
                  </a>.
                </p>
              </section>
            </div>
          </article>
        )}

        {page === "contact" && (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 space-y-8">
            <div className="space-y-2 border-b border-slate-100 pb-5">
              <p className="text-xs font-semibold text-amber-700">Tonygists Media and Tech Hub</p>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-violet-950 tracking-tight">
                Contact Tonygists Mail
              </h1>
              <p className="text-sm text-slate-600 max-w-xl leading-relaxed">
                Reach out for account assistance, general inquiries, or feedback about Tonygists Mail.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <a
                href="mailto:tonygists@gmail.com"
                className="p-5 rounded-xl border border-slate-200 hover:border-violet-400 bg-slate-50/70 transition-colors space-y-2 block"
              >
                <Mail className="w-5 h-5 text-violet-700" />
                <div className="text-xs font-semibold text-slate-500">Email</div>
                <div className="text-sm font-bold text-violet-950">tonygists@gmail.com</div>
              </a>

              <a
                href="https://tonygistsmail.name.ng"
                target="_blank"
                rel="noopener noreferrer"
                className="p-5 rounded-xl border border-slate-200 hover:border-violet-400 bg-slate-50/70 transition-colors space-y-2 block"
              >
                <Globe className="w-5 h-5 text-violet-700" />
                <div className="text-xs font-semibold text-slate-500">Official Website</div>
                <div className="text-sm font-bold text-violet-950">https://tonygistsmail.name.ng</div>
              </a>
            </div>

            <div className="pt-4 border-t border-slate-100 text-xs text-slate-500">
              Developed and operated under <strong className="text-slate-800">Tonygists Media and Tech Hub</strong>.
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-slate-200 py-6 px-4 sm:px-6">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <div className="text-center sm:text-left">
            © {new Date().getFullYear()} Tonygists Media and Tech Hub. All rights reserved.
          </div>
          <div className="flex items-center gap-4">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectPage(item.key)}
                className="hover:text-violet-800 transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );

  if (standalone) {
    return content;
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-50">
      {content}
    </div>
  );
}
