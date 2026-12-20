// Tonygists Mail — Product SEO & Public Content Configuration
// Official Website: https://tonygistsmail.name.ng
// Brand Owner: Tonygists Media and Tech Hub

export interface SEOMetadata {
  title: string;
  description: string;
  keywords: string;
  schema: any;
  content: string;
  titleHeading: string;
  subheading: string;
}

export interface BlogPost {
  slug: string;
  title: string;
  description: string;
  date: string;
  author: string;
  readTime: string;
  category: string;
  image: string;
  keywords: string;
  content: string;
}

export const BRAND_IDENTITY = {
  productName: "Tonygists Mail",
  tagline: "Your Messages. Your Connections. Your Digital World.",
  ownerName: "Tonygists Media and Tech Hub",
  websiteUrl: "https://tonygistsmail.name.ng",
  contactEmail: "tonygists@gmail.com",
  description:
    "Tonygists Mail is a modern email and digital communication platform designed to make sending, receiving and managing electronic messages simple, convenient and efficient.",
  shortMetaDescription:
    "Discover Tonygists Mail, a modern digital email platform designed to make managing messages and staying connected simple and convenient."
};

export const SEO_CONFIG = {
  baseUrl: "https://tonygistsmail.name.ng",
  logoUrl: "https://tonygistsmail.name.ng/logo.jpg",
  brandName: "Tonygists Mail",
  ownerName: "Tonygists Media and Tech Hub",
  contactEmail: "tonygists@gmail.com",
  googleAnalyticsId: "",
  googleTagManagerId: "",
  clarityId: "",
  socialLinks: [] as string[]
};

export const getOrgSchema = () => ({
  "@context": "https://schema.org",
  "@type": "Organization",
  name: SEO_CONFIG.ownerName,
  alternateName: SEO_CONFIG.brandName,
  url: SEO_CONFIG.baseUrl,
  logo: SEO_CONFIG.logoUrl,
  email: SEO_CONFIG.contactEmail,
  contactPoint: {
    "@type": "ContactPoint",
    email: SEO_CONFIG.contactEmail,
    contactType: "customer support",
    availableLanguage: ["English"]
  }
});

export const getWebSiteSchema = () => ({
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: SEO_CONFIG.brandName,
  url: SEO_CONFIG.baseUrl,
  publisher: {
    "@type": "Organization",
    name: SEO_CONFIG.ownerName
  }
});

export const getSoftwareAppSchema = () => ({
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: SEO_CONFIG.brandName,
  operatingSystem: "All",
  applicationCategory: "CommunicationApplication",
  description: BRAND_IDENTITY.shortMetaDescription,
  url: SEO_CONFIG.baseUrl,
  offers: {
    "@type": "Offer",
    price: "0.00",
    priceCurrency: "NGN"
  },
  publisher: {
    "@type": "Organization",
    name: SEO_CONFIG.ownerName
  }
});

const SHARED_KEYWORDS =
  "Tonygists Mail, Tonygists Email, Online Email Platform, Digital Communication Platform, Modern Email Application, Email Management, Send and Receive Emails, Tonygists Media and Tech Hub";

export const LANDING_PAGES: Record<string, SEOMetadata> = {
  "/": {
    title: "Tonygists Mail | Modern Email and Digital Communication",
    description: BRAND_IDENTITY.shortMetaDescription,
    keywords: SHARED_KEYWORDS,
    titleHeading: "Tonygists Mail",
    subheading: "Your Messages. Your Connections. Your Digital World.",
    schema: {
      "@context": "https://schema.org",
      "@graph": [getOrgSchema(), getWebSiteSchema(), getSoftwareAppSchema()]
    },
    content: `
      <h2>About Tonygists Mail</h2>
      <p>Tonygists Mail is a modern email and digital communication platform designed to make sending, receiving and managing electronic messages simple, convenient and efficient.</p>
      <p>With a clean interface and practical communication tools, Tonygists Mail provides users with a convenient environment to manage their email conversations and stay connected.</p>
      <h3>Key Features</h3>
      <ul>
        <li>Email Inbox with real-time message updates</li>
        <li>Compose and send emails with attachments</li>
        <li>Sent Messages, Drafts, Archive, Spam, and Trash folders</li>
        <li>Custom folders, color labels, and message search</li>
        <li>Account and profile settings with signature management</li>
        <li>Responsive layout across desktop and mobile browsers</li>
      </ul>
      <p>Operated under Tonygists Media and Tech Hub.</p>
    `
  },
  "/about": {
    title: "About Tonygists Mail | Tonygists Media and Tech Hub",
    description:
      "Learn about Tonygists Mail, our mission, and our vision to provide simple and convenient digital communication under Tonygists Media and Tech Hub.",
    keywords: `About Tonygists Mail, ${SHARED_KEYWORDS}`,
    titleHeading: "About Tonygists Mail",
    subheading: "A digital communication solution developed under the Tonygists brand.",
    schema: {
      "@context": "https://schema.org",
      "@type": "AboutPage",
      name: "About Tonygists Mail",
      url: `${SEO_CONFIG.baseUrl}/about`
    },
    content: `
      <h2>About Tonygists Mail</h2>
      <p>Tonygists Mail is a digital communication solution developed under the Tonygists brand.</p>
      <p>Our goal is to provide a convenient and accessible email experience that helps users manage their messages, communicate efficiently and stay organised.</p>
      <p>We believe digital communication should be simple, reliable and accessible.</p>
      <p>Tonygists Mail is part of the growing Tonygists digital product ecosystem, which focuses on creating practical technology solutions for everyday needs.</p>
      <h3>Our Mission</h3>
      <p>To make digital communication more accessible and convenient through innovative email technology and user-focused digital experiences.</p>
      <h3>Our Vision</h3>
      <p>To build a trusted digital communication platform that connects individuals, professionals and organisations.</p>
    `
  },
  "/privacy": {
    title: "Privacy Policy | Tonygists Mail",
    description:
      "Review how Tonygists Mail handles account details, email messages, session data, and optional subscription billing.",
    keywords: `Tonygists Mail Privacy Policy, ${SHARED_KEYWORDS}`,
    titleHeading: "Privacy Policy",
    subheading: "Clear information about how Tonygists Mail handles account and message data.",
    schema: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: "Privacy Policy",
      url: `${SEO_CONFIG.baseUrl}/privacy`
    },
    content: `
      <h2>Privacy Policy</h2>
      <p>Tonygists Mail is operated under Tonygists Media and Tech Hub. When you create an account or use the platform, we process the information needed to run your mailbox, including your name, email address, account preferences, messages, folders, labels, and uploaded attachments.</p>
      <p>Authentication and session tokens are used strictly to keep you signed in and protect account access. Optional subscription upgrades are processed through Paystack, and payment confirmation is verified server-side.</p>
      <p>For questions about your data or account, contact us at tonygists@gmail.com.</p>
    `
  },
  "/terms": {
    title: "Terms of Service | Tonygists Mail",
    description:
      "Read the terms governing use of Tonygists Mail, operated under Tonygists Media and Tech Hub.",
    keywords: `Tonygists Mail Terms of Service, ${SHARED_KEYWORDS}`,
    titleHeading: "Terms of Service",
    subheading: "Guidelines and conditions for using Tonygists Mail.",
    schema: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: "Terms of Service",
      url: `${SEO_CONFIG.baseUrl}/terms`
    },
    content: `
      <h2>Terms of Service</h2>
      <p>By accessing Tonygists Mail, you agree to use the platform lawfully and responsibly. Sending spam, phishing, malware, or abusive content is prohibited and may result in account suspension.</p>
      <p>Storage plans are billed as one-time monthly payments with manual renewal. If a paid plan expires without renewal, the account returns to the Free storage tier without deleting existing messages.</p>
      <p>Tonygists Mail is operated under Tonygists Media and Tech Hub. Questions may be sent to tonygists@gmail.com.</p>
    `
  },
  "/contact": {
    title: "Contact Tonygists Mail | Tonygists Media and Tech Hub",
    description:
      "Get in touch with Tonygists Mail for general inquiries, account support, and platform feedback.",
    keywords: `Contact Tonygists Mail, ${SHARED_KEYWORDS}`,
    titleHeading: "Contact Tonygists Mail",
    subheading: "Reach the team behind Tonygists Mail for support and inquiries.",
    schema: {
      "@context": "https://schema.org",
      "@type": "ContactPage",
      name: "Contact Tonygists Mail",
      url: `${SEO_CONFIG.baseUrl}/contact`
    },
    content: `
      <h2>Contact Us</h2>
      <p>Operated under Tonygists Media and Tech Hub.</p>
      <p>Email: tonygists@gmail.com</p>
      <p>Website: https://tonygistsmail.name.ng</p>
    `
  },
  "/webmail": {
    title: "Online Email Platform & Webmail | Tonygists Mail",
    description:
      "Access your inbox directly from your browser with Tonygists Mail. Manage emails, folders, labels, drafts, and attachments on desktop or mobile.",
    keywords: SHARED_KEYWORDS,
    titleHeading: "Clean Webmail for Everyday Communication",
    subheading: "Send, receive, and organize your messages directly from your browser.",
    schema: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: "Webmail Interface",
      url: `${SEO_CONFIG.baseUrl}/webmail`
    },
    content: `
      <h2>Browser-Based Email Management</h2>
      <p>Tonygists Mail brings your Inbox, Sent Messages, Drafts, Archive, Spam, Trash, custom folders, and labels into one streamlined web interface that adapts smoothly to desktop and mobile screens.</p>
    `
  },
  "/free-email": {
    title: "Create Your Email Account | Tonygists Mail",
    description:
      "Sign up for Tonygists Mail to send, receive, and organize emails with a clean interface and 4GB starting storage.",
    keywords: SHARED_KEYWORDS,
    titleHeading: "Start Using Tonygists Mail",
    subheading: "Simple email management for everyday digital communication.",
    schema: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: "Create Email Account",
      url: `${SEO_CONFIG.baseUrl}/free-email`
    },
    content: `
      <h2>Get Started with 4GB Storage</h2>
      <p>Create your Tonygists Mail account and start managing messages, attachments, folders, and labels right away. Optional monthly storage upgrades are available whenever you need extra space.</p>
    `
  }
};

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "introducing-tonygists-mail",
    title: "Introducing Tonygists Mail: Modern Digital Communication",
    description:
      "An overview of Tonygists Mail, our practical webmail features, and how Tonygists Media and Tech Hub builds accessible communication tools.",
    date: "December 20, 2026",
    author: "Tonygists Media and Tech Hub",
    readTime: "3 min read",
    category: "Product",
    image: "/logo.jpg",
    keywords: SHARED_KEYWORDS,
    content: `
      <h2>Your Messages. Your Connections. Your Digital World.</h2>
      <p>Tonygists Mail is a modern email and digital communication platform developed under Tonygists Media and Tech Hub. Designed to keep everyday messaging straightforward, it combines an organized inbox, composing with attachments, custom folders and labels, search, and account preferences in one responsive interface.</p>
      <p>Whether you are checking messages from a desktop browser or on your phone, Tonygists Mail helps you keep conversations tidy and accessible.</p>
    `
  },
  {
    slug: "organizing-your-inbox-with-folders-and-labels",
    title: "How to Organize Your Inbox with Folders and Labels",
    description:
      "Practical tips for keeping incoming messages easy to find using custom folders, color labels, stars, and search inside Tonygists Mail.",
    date: "December 15, 2026",
    author: "Tonygists Media and Tech Hub",
    readTime: "4 min read",
    category: "Guides",
    image: "/logo.jpg",
    keywords: SHARED_KEYWORDS,
    content: `
      <h2>Keep Every Conversation Easy to Find</h2>
      <p>Create custom folders for ongoing topics, tag priority threads with color-coded labels, and use the search bar to locate messages by sender, subject, or keywords across your mailbox.</p>
    `
  },
  {
    slug: "managing-attachments-and-drafts",
    title: "Composing Emails with Attachments and Drafts",
    description:
      "Save works in progress as drafts, attach documents when composing, and review sent correspondence cleanly inside Tonygists Mail.",
    date: "December 10, 2026",
    author: "Tonygists Media and Tech Hub",
    readTime: "3 min read",
    category: "Guides",
    image: "/logo.jpg",
    keywords: SHARED_KEYWORDS,
    content: `
      <h2>Draft, Review, and Send with Confidence</h2>
      <p>Use the built-in composer to add CC and BCC recipients, attach files, format your message, and save drafts automatically so you can finish writing later.</p>
    `
  }
];

export const FAQS = [
  {
    question: "What is Tonygists Mail?",
    answer:
      "Tonygists Mail is a modern email and digital communication platform operated under Tonygists Media and Tech Hub to help users send, receive, and organize electronic messages."
  },
  {
    question: "What features are available in Tonygists Mail?",
    answer:
      "Tonygists Mail includes Inbox, Compose and Send with attachments, Sent Messages, Drafts, Archive, Spam, Trash, search, custom folders and labels, account settings, and responsive mobile access."
  },
  {
    question: "How much storage comes with a new account?",
    answer:
      "New accounts start with 4GB of storage on the Free plan. Optional monthly plans are available if you need additional storage capacity."
  },
  {
    question: "How can I contact Tonygists Mail?",
    answer:
      "You can reach Tonygists Media and Tech Hub by email at tonygists@gmail.com or visit https://tonygistsmail.name.ng."
  }
];

export const getFAQSchema = () => ({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQS.map((faq) => ({
    "@type": "Question",
    name: faq.question,
    acceptedAnswer: {
      "@type": "Answer",
      text: faq.answer
    }
  }))
});

export const getBreadcrumbSchema = (pathname: string) => {
  const parts = pathname.split("/").filter(Boolean);
  const items = [
    {
      "@type": "ListItem",
      position: 1,
      name: "Home",
      item: SEO_CONFIG.baseUrl
    }
  ];

  let currentPath = "";
  parts.forEach((part, index) => {
    currentPath += `/${part}`;
    const name = part.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    items.push({
      "@type": "ListItem",
      position: index + 2,
      name,
      item: `${SEO_CONFIG.baseUrl}${currentPath}`
    });
  });

  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items
  };
};

export const generateRssFeed = (): string => {
  const itemsXml = BLOG_POSTS.map(
    (post) => `
    <item>
      <title><![CDATA[${post.title}]]></title>
      <link>${SEO_CONFIG.baseUrl}/blog/${post.slug}</link>
      <guid isPermaLink="true">${SEO_CONFIG.baseUrl}/blog/${post.slug}</guid>
      <description><![CDATA[${post.description}]]></description>
      <category>${post.category}</category>
      <author>${SEO_CONFIG.contactEmail} (${post.author})</author>
      <pubDate>${new Date(post.date).toUTCString()}</pubDate>
    </item>`
  ).join("\n");

  return `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${SEO_CONFIG.brandName} — Updates & Guides</title>
    <link>${SEO_CONFIG.baseUrl}/blog</link>
    <description>${BRAND_IDENTITY.shortMetaDescription}</description>
    <language>en-us</language>
    <copyright>Copyright ${new Date().getFullYear()} ${SEO_CONFIG.ownerName}. All rights reserved.</copyright>
    <atom:link href="${SEO_CONFIG.baseUrl}/rss.xml" rel="self" type="application/rss+xml" />
    <image>
      <url>${SEO_CONFIG.logoUrl}</url>
      <title>${SEO_CONFIG.brandName}</title>
      <link>${SEO_CONFIG.baseUrl}</link>
    </image>
    ${itemsXml}
  </channel>
</rss>`;
};
