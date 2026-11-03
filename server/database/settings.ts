import { sqlite } from "./database.js";

export function getSetting(key: string, defaultValue: any = null) {
  const row = sqlite.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  if (!row) return defaultValue;
  try {
    return JSON.parse(row.value);
  } catch (e) {
    return row.value;
  }
}

export function setSetting(key: string, value: any) {
  const valStr = typeof value === "string" ? value : JSON.stringify(value);
  sqlite.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(key, valStr);
}

export function getPricingSettings() {
  return getSetting("pricing", {
    professionalPrice: 3500,
    professionalStorage: 10,
    enterprisePrice: 10000,
    enterpriseStorage: 50
  });
}

export function updatePricingSettings(settings: any) {
  setSetting("pricing", settings);
}
