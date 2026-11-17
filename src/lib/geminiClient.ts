import { safeParseJson } from "./safeFetch";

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
      console.log(`[CLIENT GEMINI CACHE HIT - MEMORY] Returning cached AI output for ${endpoint}. Conserving API quota.`);
      return memCached.data as T;
    }

    // Check sessionStorage cache
    if (typeof window !== "undefined" && window.sessionStorage) {
      try {
        const stored = sessionStorage.getItem(cacheKey);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed && parsed.data && (Date.now() - parsed.timestamp) < CACHE_TTL_MS) {
            console.log(`[CLIENT GEMINI CACHE HIT - STORAGE] Returning cached AI output for ${endpoint}. Conserving API quota.`);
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
    console.log(`[CLIENT GEMINI DEDUPLICATION] In-flight request detected for ${endpoint}. Reusing pending promise.`);
    return clientInFlightRequests.get(requestKey)!;
  }

  console.log(`[CLIENT GEMINI REQUEST] Sending payload to ${endpoint} (User Action Triggered):`, payload);

  const fetchPromise = (async () => {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (response.status === 429) {
        console.warn(`[CLIENT GEMINI RATE LIMIT] Endpoint ${endpoint} returned 429 Rate Limit Exceeded.`);
        throw new Error("Rate limit reached. Please wait a moment and try again.");
      }

      const data = await safeParseJson<T>(response);
      console.log(`[CLIENT GEMINI SUCCESS] Received response from ${endpoint}:`, data);

      // Save to cache on success
      if (data && !(data as any).error) {
        const cacheEntry = { data, timestamp: Date.now() };
        memoryAiResponseCache.set(cacheKey, cacheEntry);
        try {
          if (typeof window !== "undefined" && window.sessionStorage) {
            sessionStorage.setItem(cacheKey, JSON.stringify(cacheEntry));
          }
        } catch (e) {}
      }

      return data;
    } catch (error: any) {
      const msg = error?.message || "Failed to communicate with AI server.";
      const isRateLimit = responseErrorIsRateLimit(msg);
      if (isRateLimit) {
        console.warn(`[CLIENT GEMINI ERROR - RATE LIMIT] ${endpoint}: ${msg}`);
        throw new Error("Rate limit reached. Please wait a moment and try again.");
      }
      console.error(`[CLIENT GEMINI ERROR] ${endpoint}:`, error);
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
  return lower.includes("rate limit") || lower.includes("429") || lower.includes("quota exceeded") || lower.includes("resource_exhausted");
}
