/**
 * Helper utilities for safe API requests and JSON parsing,
 * preventing 'Unexpected token <' SyntaxErrors when the server returns HTML.
 */

export async function safeParseJson<T = any>(res: Response): Promise<T> {
  const contentType = res.headers.get("content-type") || "";
  const isHtml = contentType.includes("text/html") || res.status === 502 || res.status === 503 || res.status === 504;
  
  const text = await res.text();
  
  if (isHtml || text.trim().startsWith("<!DOCTYPE") || text.trim().startsWith("<html") || text.trim().startsWith("<div")) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(`[safeParseJson] HTML response detected from endpoint: ${res.url}`);
    }
    throw new Error("Authentication service is temporarily unavailable. Please try again.");
  }

  if (!text || !text.trim()) {
    if (!res.ok) {
      throw new Error(`Server returned status ${res.status}: ${res.statusText || "Request failed"}`);
    }
    return {} as T;
  }

  let data: any;
  try {
    data = JSON.parse(text);
  } catch (parseErr) {
    if (!res.ok) {
      throw new Error(`Server error (${res.status}): ${res.statusText || "Unable to process request"}`);
    }
    throw new Error("Authentication service is temporarily unavailable. Please try again.");
  }

  if (!res.ok) {
    const isRateLimit = res.status === 429 ||
      data?.error === "RATE_LIMIT_EXCEEDED" ||
      String(data?.error || data?.message || "").toLowerCase().includes("rate limit") ||
      String(data?.error || data?.message || "").toLowerCase().includes("quota exceeded");

    if (isRateLimit) {
      throw new Error("Rate limit reached. Please wait a moment and try again.");
    }

    const errorMsg = data?.message || data?.error || `Server error (${res.status})`;
    throw new Error(errorMsg);
  }

  return data as T;
}

export async function safeFetchJson<T = any>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  try {
    const res = await fetch(input, init);
    return await safeParseJson<T>(res);
  } catch (err: any) {
    if (err.name === "TypeError" && err.message?.includes("fetch")) {
      throw new Error("Network connection error. Please check your internet connection.");
    }
    throw err;
  }
}
