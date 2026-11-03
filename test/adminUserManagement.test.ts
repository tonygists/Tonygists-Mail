import test from "node:test";
import assert from "node:assert";
import fs from "fs";
import path from "path";
import { getAllUsers, findUserByEmail, createUser, updateUser, deleteUser } from "../server/database/users.ts";
import { getMailboxById, saveMailbox } from "../server/database/mailboxes.ts";
import { executeGetDocs, executeGetDoc } from "../src/lib/localDbEngine.ts";

test("Admin User Management & Catch-All Registration Synchronization Suite", async (t) => {
  console.log("[TEST] Testing user registration dual-database persistence...");

  const testEmail = `testuser_${Date.now()}@tonygistsmail.name.ng`;
  const testName = "Test Registrant";
  const now = Date.now();

  // 1. Create a user
  const user = createUser({
    id: testEmail,
    email: testEmail,
    name: testName,
    full_name: testName,
    role: "user",
    plan: "Free",
    status: "active",
    email_verified: true
  });

  assert.ok(user, "User should be created in SQLite");
  assert.strictEqual(user.email, testEmail, "SQLite email should match");
  assert.strictEqual(user.email_verified, 1, "User should be verified in SQLite");

  // 2. Verify dual-write synchronization to local JSON database
  const jsonUserDoc = executeGetDoc("users", testEmail);
  assert.ok(jsonUserDoc.exists, "User must be synchronized to localDbEngine (tonygists_db.json)");
  const jsonData = jsonUserDoc.data();
  assert.strictEqual(jsonData.email, testEmail, "JSON database email should match");
  assert.strictEqual(jsonData.name, testName, "JSON database name should match");
  assert.strictEqual(jsonData.emailVerified, true, "JSON database emailVerified should be true");

  // 3. Test update synchronization
  updateUser(testEmail, {
    full_name: "Updated Registrant Name",
    email_verified: 0
  });

  const updatedSqlite = findUserByEmail(testEmail);
  assert.strictEqual(updatedSqlite?.full_name, "Updated Registrant Name", "SQLite full_name updated");
  assert.strictEqual(updatedSqlite?.email_verified, 0, "SQLite email_verified updated to 0");

  const updatedJson = executeGetDoc("users", testEmail).data();
  assert.strictEqual(updatedJson.fullName, "Updated Registrant Name", "JSON fullName updated");
  assert.strictEqual(updatedJson.emailVerified, false, "JSON emailVerified updated to false");

  // 4. Test API endpoint /api/admin/users
  const adminRes = await fetch("http://localhost:3000/api/admin/users?search=nandera", {
    headers: {
      "Authorization": "Bearer tonygiststv@gmail.com",
      "x-user-email": "tonygiststv@gmail.com"
    }
  });

  assert.strictEqual(adminRes.status, 200, "Admin users endpoint should return 200 OK");
  const adminData = await adminRes.json();
  assert.strictEqual(adminData.success, true, "Admin users API should return success: true");
  
  // Nandera Ann verification
  const foundNandera = adminData.users.find((u: any) => u.email === "nandera@tonygistsmail.name.ng");
  assert.ok(foundNandera, "nandera@tonygistsmail.name.ng must be visible in admin dashboard users list");
  assert.strictEqual(foundNandera.name, "Nandera Ann", "Nandera name must be 'Nandera Ann'");
  assert.strictEqual(foundNandera.emailVerified, true, "Nandera email verification status must be true");
  assert.strictEqual(foundNandera.status, "active", "Nandera account status must be active");

  // 5. Test Catch-All tracking
  assert.ok(Array.isArray(adminData.catchAllRecipients), "catchAllRecipients array must be returned");
  const nanderaCatchAll = adminData.catchAllRecipients.find((c: any) => c.recipient === "nandera@tonygistsmail.name.ng");
  assert.ok(nanderaCatchAll, "Nandera catch-all email tracking record must exist in catchAllRecipients");
  assert.strictEqual(nanderaCatchAll.isRegistered, true, "Nandera isRegistered must be true now that she is provisioned");

  // 6. Test cleanup of test user
  deleteUser(testEmail);
  assert.strictEqual(findUserByEmail(testEmail), null, "Test user should be removed from SQLite");
  assert.strictEqual(executeGetDoc("users", testEmail).exists, false, "Test user should be removed from JSON DB");

  console.log("Admin user management & catch-all registration test suite passed cleanly!");
});
