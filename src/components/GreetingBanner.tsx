import React, { useEffect, useMemo, useRef, useState } from "react";
import { Clock } from "lucide-react";
import { Mailbox, UserAccount } from "../types";

export interface GreetingBannerProps {
  user: UserAccount | null | undefined;
  activeMailbox?: Mailbox | null;
  className?: string;
}

const GENERIC_PLACEHOLDER_NAMES = new Set([
  "my mailbox",
  "user",
  "mail user",
  "tonygists mail user",
  "workspace user",
  "account"
]);

/**
 * Fallback IANA -> standard abbreviation map for zones where browsers in en-US
 * locale return raw numeric offsets (e.g. "GMT+1") instead of regional codes
 * (e.g. "WAT"). Offset is verified against the live Date before applying.
 */
const IANA_ABBR_FALLBACKS: Record<string, { offsetMinutes: number; abbr: string }[]> = {
  "Africa/Lagos": [{ offsetMinutes: 60, abbr: "WAT" }],
  "Africa/Abuja": [{ offsetMinutes: 60, abbr: "WAT" }],
  "Africa/Douala": [{ offsetMinutes: 60, abbr: "WAT" }],
  "Africa/Kinshasa": [{ offsetMinutes: 60, abbr: "WAT" }],
  "Africa/Luanda": [{ offsetMinutes: 60, abbr: "WAT" }],
  "Africa/Niamey": [{ offsetMinutes: 60, abbr: "WAT" }],
  "Africa/Porto-Novo": [{ offsetMinutes: 60, abbr: "WAT" }],
  "Africa/Libreville": [{ offsetMinutes: 60, abbr: "WAT" }],
  "Africa/Malabo": [{ offsetMinutes: 60, abbr: "WAT" }],
  "Africa/Bangui": [{ offsetMinutes: 60, abbr: "WAT" }],
  "Africa/Ndjamena": [{ offsetMinutes: 60, abbr: "WAT" }],
  "Africa/Brazzaville": [{ offsetMinutes: 60, abbr: "WAT" }],
  "Africa/Algiers": [{ offsetMinutes: 60, abbr: "CET" }],
  "Africa/Tunis": [{ offsetMinutes: 60, abbr: "CET" }],
  "Africa/Accra": [{ offsetMinutes: 0, abbr: "GMT" }],
  "Africa/Abidjan": [{ offsetMinutes: 0, abbr: "GMT" }],
  "Africa/Dakar": [{ offsetMinutes: 0, abbr: "GMT" }],
  "Africa/Monrovia": [{ offsetMinutes: 0, abbr: "GMT" }],
  "Africa/Freetown": [{ offsetMinutes: 0, abbr: "GMT" }],
  "Africa/Johannesburg": [{ offsetMinutes: 120, abbr: "SAST" }],
  "Africa/Harare": [{ offsetMinutes: 120, abbr: "CAT" }],
  "Africa/Maputo": [{ offsetMinutes: 120, abbr: "CAT" }],
  "Africa/Lusaka": [{ offsetMinutes: 120, abbr: "CAT" }],
  "Africa/Gaborone": [{ offsetMinutes: 120, abbr: "CAT" }],
  "Africa/Kigali": [{ offsetMinutes: 120, abbr: "CAT" }],
  "Africa/Cairo": [
    { offsetMinutes: 120, abbr: "EET" },
    { offsetMinutes: 180, abbr: "EEST" }
  ],
  "Africa/Nairobi": [{ offsetMinutes: 180, abbr: "EAT" }],
  "Africa/Addis_Ababa": [{ offsetMinutes: 180, abbr: "EAT" }],
  "Africa/Dar_es_Salaam": [{ offsetMinutes: 180, abbr: "EAT" }],
  "Africa/Kampala": [{ offsetMinutes: 180, abbr: "EAT" }],
  "Europe/London": [
    { offsetMinutes: 0, abbr: "GMT" },
    { offsetMinutes: 60, abbr: "BST" }
  ],
  "Europe/Dublin": [
    { offsetMinutes: 0, abbr: "GMT" },
    { offsetMinutes: 60, abbr: "IST" }
  ],
  "Europe/Paris": [
    { offsetMinutes: 60, abbr: "CET" },
    { offsetMinutes: 120, abbr: "CEST" }
  ],
  "Europe/Berlin": [
    { offsetMinutes: 60, abbr: "CET" },
    { offsetMinutes: 120, abbr: "CEST" }
  ],
  "Europe/Amsterdam": [
    { offsetMinutes: 60, abbr: "CET" },
    { offsetMinutes: 120, abbr: "CEST" }
  ],
  "Europe/Madrid": [
    { offsetMinutes: 60, abbr: "CET" },
    { offsetMinutes: 120, abbr: "CEST" }
  ],
  "Europe/Rome": [
    { offsetMinutes: 60, abbr: "CET" },
    { offsetMinutes: 120, abbr: "CEST" }
  ],
  "Asia/Dubai": [{ offsetMinutes: 240, abbr: "GST" }],
  "Asia/Kolkata": [{ offsetMinutes: 330, abbr: "IST" }],
  "Asia/Calcutta": [{ offsetMinutes: 330, abbr: "IST" }],
  "Asia/Tokyo": [{ offsetMinutes: 540, abbr: "JST" }],
  "Asia/Seoul": [{ offsetMinutes: 540, abbr: "KST" }],
  "Asia/Shanghai": [{ offsetMinutes: 480, abbr: "CST" }],
  "Asia/Hong_Kong": [{ offsetMinutes: 480, abbr: "HKT" }],
  "Asia/Singapore": [{ offsetMinutes: 480, abbr: "SGT" }],
  "Asia/Manila": [{ offsetMinutes: 480, abbr: "PHT" }],
  "Australia/Sydney": [
    { offsetMinutes: 600, abbr: "AEST" },
    { offsetMinutes: 660, abbr: "AEDT" }
  ]
};

/**
 * Determine the localized greeting string based on the hour (0-23).
 * - 12:00 AM – 11:59 AM (0..11): "Good Morning"
 * - 12:00 PM – 4:59 PM (12..16): "Good Afternoon"
 * - 5:00 PM – 11:59 PM (17..23): "Good Evening"
 */
export function getTimeGreeting(date: Date): string {
  const hour = date.getHours();
  if (hour < 12) return "Good Morning";
  if (hour < 17) return "Good Afternoon";
  return "Good Evening";
}

/**
 * Extract the user's clean first name from the authenticated account/profile
 * (falling back to activeMailbox display name when appropriate).
 * Returns an empty string when no real name is available so the greeting
 * degrades gracefully without a dangling comma or hardcoded name.
 */
export function getUserFirstName(
  user: UserAccount | null | undefined,
  activeMailbox?: Mailbox | null
): string {
  const candidates = [user?.fullName, user?.name, activeMailbox?.name];

  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.includes("@")) continue;
    if (GENERIC_PLACEHOLDER_NAMES.has(trimmed.toLowerCase())) continue;

    const firstToken = trimmed.split(/\s+/)[0].replace(/^[^a-zA-Z0-9\u00C0-\u024F]+|[^a-zA-Z0-9\u00C0-\u024F'-]+$/g, "");
    if (!firstToken) continue;

    // Normalize all-lowercase names like "tony" -> "Tony", preserve intentional casing like "McCarthy"
    if (firstToken === firstToken.toLowerCase()) {
      return firstToken.charAt(0).toUpperCase() + firstToken.slice(1);
    }
    return firstToken;
  }

  return "";
}

/**
 * Format the full local weekday and date, e.g. "Monday, December 21, 2026".
 */
export function formatFullDate(date: Date, timeZone?: string): string {
  const options: Intl.DateTimeFormatOptions = {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric"
  };
  if (timeZone) options.timeZone = timeZone;
  return new Intl.DateTimeFormat("en-US", options).format(date);
}

/**
 * Format the live digital clock with hours, minutes, seconds and AM/PM,
 * e.g. "7:35:46 AM".
 */
export function formatDigitalClock(date: Date, timeZone?: string): string {
  const options: Intl.DateTimeFormatOptions = {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true
  };
  if (timeZone) options.timeZone = timeZone;
  return new Intl.DateTimeFormat("en-US", options).format(date);
}

/**
 * Compute UTC offset in minutes for a given Date and optional IANA timezone.
 */
function getOffsetMinutes(date: Date, timeZone?: string): number {
  if (!timeZone) {
    return -date.getTimezoneOffset();
  }
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "shortOffset"
    }).formatToParts(date);
    const offsetStr = parts.find((p) => p.type === "timeZoneName")?.value || "";
    if (offsetStr === "GMT" || offsetStr === "UTC") return 0;
    const match = offsetStr.match(/^(?:GMT|UTC)([+-])(\d{1,2})(?::?(\d{2}))?$/);
    if (match) {
      const sign = match[1] === "-" ? -1 : 1;
      const hrs = parseInt(match[2], 10);
      const mins = match[3] ? parseInt(match[3], 10) : 0;
      return sign * (hrs * 60 + mins);
    }
  } catch {
    // Fall back to local system offset
  }
  return -date.getTimezoneOffset();
}

/**
 * Format UTC offset in minutes into "UTC+1", "UTC-5", "UTC+5:30", "UTC+0".
 */
export function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  return mins === 0
    ? `UTC${sign}${hours}`
    : `UTC${sign}${hours}:${String(mins).padStart(2, "0")}`;
}

/**
 * Detect and format the timezone label and UTC offset, e.g. "WAT (UTC+1)",
 * "EST (UTC-5)", "BST (UTC+1)", "JST (UTC+9)". Falls back to just "UTC+X"
 * if no alphabetic abbreviation exists for the zone.
 */
export function formatTimezoneLabel(date: Date, overrideTimeZone?: string): string {
  let timeZone = overrideTimeZone;
  if (!timeZone) {
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
    } catch {
      timeZone = undefined;
    }
  }

  const offsetMinutes = getOffsetMinutes(date, timeZone);
  const utcOffset = formatUtcOffset(offsetMinutes);

  let shortName = "";
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short"
    }).formatToParts(date);
    shortName = parts.find((p) => p.type === "timeZoneName")?.value?.trim() || "";
  } catch {
    shortName = "";
  }

  const isNumericOffset = /^(?:GMT|UTC)[+-]\d/i.test(shortName);
  let abbr = shortName && !isNumericOffset ? shortName : "";

  if (!abbr && timeZone) {
    const candidates = IANA_ABBR_FALLBACKS[timeZone];
    const match = candidates?.find((entry) => entry.offsetMinutes === offsetMinutes);
    if (match) {
      abbr = match.abbr;
    }
  }

  // Handle standard UTC+0 abbreviation cleanly
  if (!abbr && offsetMinutes === 0) {
    abbr = "UTC";
  }

  return abbr ? `${abbr} (${utcOffset})` : utcOffset;
}

export default function GreetingBanner({
  user,
  activeMailbox,
  className = ""
}: GreetingBannerProps) {
  const [now, setNow] = useState<Date | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const syncNow = () => setNow(new Date());
    syncNow();

    // Align the first tick to the next second boundary to prevent visual drift
    const msUntilNextSecond = 1000 - (Date.now() % 1000);
    timeoutRef.current = setTimeout(() => {
      syncNow();
      intervalRef.current = setInterval(syncNow, 1000);
    }, msUntilNextSecond);

    return () => {
      if (timeoutRef.current !== null) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      if (intervalRef.current !== null) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, []);

  const firstName = useMemo(
    () => getUserFirstName(user, activeMailbox),
    [user?.fullName, user?.name, activeMailbox?.name]
  );

  // Cache date and timezone strings keyed by local day, hour, and offset so Intl only runs when needed
  const dayHourKey = now
    ? `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getTimezoneOffset()}`
    : "";

  const dateAndTz = useMemo(() => {
    if (!now) {
      return { greeting: "", fullDate: "", timezoneLabel: "" };
    }
    return {
      greeting: getTimeGreeting(now),
      fullDate: formatFullDate(now),
      timezoneLabel: formatTimezoneLabel(now)
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayHourKey]);

  const timeString = now ? formatDigitalClock(now) : "";
  const fullGreeting = dateAndTz.greeting
    ? firstName
      ? `${dateAndTz.greeting}, ${firstName}`
      : dateAndTz.greeting
    : "";

  return (
    <section
      aria-label="Greeting, date, and local time"
      className={`bg-slate-50 border-b border-gray-200 px-3 sm:px-4 py-2 flex-shrink-0 ${className}`}
    >
      <div className="bg-white rounded-xl border border-gray-200/80 shadow-xs px-3.5 sm:px-5 py-2.5 sm:py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-4 min-h-[60px]">
        {now ? (
          <>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-extrabold text-violet-950 tracking-tight leading-snug truncate">
                {fullGreeting}
              </h2>
              <p className="text-xs sm:text-[13px] text-slate-500 font-medium leading-tight mt-0.5 truncate">
                {dateAndTz.fullDate}
              </p>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap sm:flex-nowrap shrink-0 sm:pl-4 sm:border-l sm:border-slate-100">
              <Clock
                className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-600 shrink-0"
                aria-hidden="true"
              />
              <time
                dateTime={now.toISOString()}
                className="font-display text-sm sm:text-base font-bold text-violet-800 tabular-nums tracking-tight whitespace-nowrap"
              >
                {timeString}
              </time>
              <span className="text-[11px] sm:text-xs font-semibold text-slate-500 whitespace-nowrap">
                {dateAndTz.timezoneLabel}
              </span>
            </div>
          </>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between w-full gap-2">
            <div className="space-y-1.5">
              <div className="h-5 w-44 rounded bg-slate-100 animate-pulse" />
              <div className="h-3.5 w-36 rounded bg-slate-100 animate-pulse" />
            </div>
            <div className="h-5 w-40 rounded bg-slate-100 animate-pulse" />
          </div>
        )}
      </div>
    </section>
  );
}
