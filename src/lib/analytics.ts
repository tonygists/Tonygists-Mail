export function getOrCreateVisitorId(): string {
  return "v_guest";
}

// Completely disabled to prevent cloud database writes and eliminate all visitor billing charges
export async function trackPageView(path?: string, userEmail?: string) {
  // No-op: zero network requests, zero database writes, zero costs
  return;
}
