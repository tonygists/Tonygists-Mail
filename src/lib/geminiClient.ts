import { safeParseJson } from "./safeFetch";
import { getAuthHeaders } from "../dbService";

/**
 * Client-side Gemini API Manager:
 * - In-memory and Session Storage Caching to conserve API quota
 * - Deduplicates in-flight duplicate requests
 * - Prevents multiple rapid clicks
 * - Logs request lifecycle for debugging
 * - Formats rate limit errors consistently
 */

const clientInFlightRequests = new Map<string, Promise<any>>();
const memoryAiResponseCache = new Map<string, { data: any; timestamp: number }>();
const CACHE_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours client cache for AI responses

export function getAiCacheKey(endpoint: string, payload: any): string {
  try {
    return `tg_ai_cache_${endpoint}_${JSON.stringify(payload)}`;
  } catch (e) {
    return `tg_ai_cache_${endpoint}_${String(payload)}`;
  }
}

export async function callGeminiApi<T = any>(endpoint: string, payload: any, options: { skipCache?: boolean } = {}): Promise<T> {
  const cacheKey = getAiCacheKey(endpoint, payload);

  // Check in-memory cache first if not skipping cache
  if (!options.skipCache) {
    const memCached = memoryAiResponseCache.get(cacheKey);
    if (memCached && (Date.now() - memCached.timestamp) < CACHE_TTL_MS) {
      return memCached.data as T;
    }

    // Check sessionStorage cache
    if (typeof window !== "undefined" && window.sessionStorage) {
      try {
        const stored = sessionStorage.getItem(cacheKey);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed && parsed.data && (Date.now() - parsed.timestamp) < CACHE_TTL_MS) {
            memoryAiResponseCache.set(cacheKey, parsed);
            return parsed.data as T;
          }
        }
      } catch (e) {}
    }
  }

  const requestKey = `${endpoint}:${JSON.stringify(payload)}`;

  // Deduplicate identical in-flight requests on the client
  if (clientInFlightRequests.has(requestKey)) {
    return clientInFlightRequests.get(requestKey)!;
  }

  const fetchPromise = (async () => {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
        cache: "no-store"
      });

      if (response.status === 429) {
        const rateErr = await safeParseJson<any>(response).catch(() => null);
        throw new Error(rateErr?.error || "Rate limit reached. Please wait a moment and try again.");
      }

      const data = await safeParseJson<any>(response).catch(() => null);

      if (!response.ok || (data && (data.error || data.success === false))) {
        let errMsg = "";
        if (typeof data?.error === "string") {
          errMsg = data.error;
        } else if (data?.error && typeof data.error?.message === "string") {
          errMsg = data.error.message;
        } else if (typeof data?.message === "string") {
          errMsg = data.message;
        } else {
          errMsg = `Tonygists AI request failed (HTTP ${response.status})`;
        }
        throw new Error(errMsg);
      }

      // Save to cache only on verified success
      if (data && !data.error) {
        const cacheEntry = { data, timestamp: Date.now() };
        memoryAiResponseCache.set(cacheKey, cacheEntry);
        try {
          if (typeof window !== "undefined" && window.sessionStorage) {
            sessionStorage.setItem(cacheKey, JSON.stringify(cacheEntry));
          }
        } catch (e) {}
      }

      return data as T;
    } catch (error: any) {
      const msg = error?.message || "Failed to communicate with AI server.";
      if (responseErrorIsRateLimit(msg)) {
        throw new Error("Rate limit reached. Please wait a moment and try again.");
      }
      throw error;
    }
  })();

  clientInFlightRequests.set(requestKey, fetchPromise);

  try {
    return await fetchPromise;
  } finally {
    clientInFlightRequests.delete(requestKey);
  }
}

function responseErrorIsRateLimit(msg: string): boolean {
  const lower = (msg || "").toLowerCase();
  if (lower.includes("402") || lower.includes("prepayment credits") || lower.includes("credits are depleted") || lower.includes("billing")) {
    return false;
  }
  return lower.includes("rate limit") || lower.includes("429") || lower.includes("quota exceeded") || lower.includes("resource_exhausted");
}
