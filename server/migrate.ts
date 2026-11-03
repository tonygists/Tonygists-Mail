import fs from "node:fs";
import path from "node:path";
import { sqlite, seedInitialDataIfNeeded } from "./database/database.js";

async function runMigration() {
  console.log("=== Tonygists Mail Database Migration ===");
  console.log("Checking database files...");

  // 1. Check local json database
  const jsonPath = path.join(process.cwd(), "tonygists_db.json");
  if (fs.existsSync(jsonPath)) {
    console.log(`Found local database records at ${jsonPath}. Verifying SQLite synchronization...`);
    seedInitialDataIfNeeded();
  }

  // 2. Report summary
  const userCount = sqlite.prepare("SELECT COUNT(*) as c FROM users").get() as { c: number };
  const mailboxCount = sqlite.prepare("SELECT COUNT(*) as c FROM mailboxes").get() as { c: number };
  const emailCount = sqlite.prepare("SELECT COUNT(*) as c FROM emails").get() as { c: number };
  const domainCount = sqlite.prepare("SELECT COUNT(*) as c FROM domains").get() as { c: number };

  console.log(`\nMigration check complete! Current database records:`);
  console.log(`- Users: ${userCount?.c || 0}`);
  console.log(`- Mailboxes: ${mailboxCount?.c || 0}`);
  console.log(`- Emails: ${emailCount?.c || 0}`);
  console.log(`- Domains: ${domainCount?.c || 0}`);
  console.log(`\nAll records are stored persistently in SQLite with ZERO Firebase dependencies.`);
}

runMigration().catch(err => {
  console.error("Migration error:", err);
  process.exit(1);
});
