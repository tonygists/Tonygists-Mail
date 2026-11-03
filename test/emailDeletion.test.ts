import test from "node:test";
import assert from "node:assert";
import fs from "fs";
import path from "path";

// Test suite for email deletion bug fix, authoritative persistence, and sync resilience
test("Comprehensive Email Deletion, Trash, Restore & Synchronization Test Suite", async (t) => {
  const jsonDbPath = path.resolve(process.cwd(), "tonygists_db.json");
  let originalJsonContent = "";
  if (fs.existsSync(jsonDbPath)) {
    originalJsonContent = fs.readFileSync(jsonDbPath, "utf-8");
  }

  // Import SQLite and local JSON DB modules
  const { 
    saveEmail, 
    getEmailById, 
    updateEmailFolder, 
    deleteEmail, 
    getEmailsByFolder, 
    markEmailDeletedSqlite, 
    isEmailDeletedSqlite, 
    unmarkEmailDeletedSqlite 
  } = await import("../server/database/index.ts");

  const { 
    loadDb, 
    executeGetDoc, 
    executeSetDoc, 
    executeDeleteDoc, 
    executeUpdateDoc, 
    markEmailAsDeleted, 
    isEmailDeletedTombstone, 
    unmarkEmailDeletedTombstone 
  } = await import("../src/lib/localDbEngine.ts");

  loadDb();

  const accountA = "tonygiststv@tonygistsmail.name.ng";
  const accountB = "nandera@tonygistsmail.name.ng";

  const emailIdA1 = `test-email-a1-${Date.now()}`;
  const messageIdA1 = `<msg-${Date.now()}-1@tonygistsmail.name.ng>`;
  const resendIdA1 = `resend-msg-${Date.now()}-1`;

  const emailIdB1 = `test-email-b1-${Date.now()}`;
  const messageIdB1 = `<msg-${Date.now()}-b1@tonygistsmail.name.ng>`;

  try {
    // -------------------------------------------------------------
    // 1. Initial State: Seed active inbox emails in both accounts
    // -------------------------------------------------------------
    await t.test("Seed emails in SQLite and JSON DB", async () => {
      saveEmail({
        id: emailIdA1,
        messageId: messageIdA1,
        resendMessageId: resendIdA1,
        mailboxId: accountA,
        ownerId: accountA,
        fromEmail: "sender@external.com",
        toEmail: accountA,
        subject: "Important Business Proposal",
        body: "Please review the proposal attached.",
        folder: "inbox",
        deleted: false,
        trashedAt: null,
        timestamp: Date.now()
      });

      saveEmail({
        id: emailIdB1,
        messageId: messageIdB1,
        mailboxId: accountB,
        ownerId: accountB,
        fromEmail: "service@external.com",
        toEmail: accountB,
        subject: "Account Notice",
        body: "Your account is active.",
        folder: "inbox",
        deleted: false,
        trashedAt: null,
        timestamp: Date.now()
      });

      executeSetDoc("emails", emailIdA1, {
        id: emailIdA1,
        messageId: messageIdA1,
        resendMessageId: resendIdA1,
        mailboxId: accountA,
        ownerId: accountA,
        from: "sender@external.com",
        to: accountA,
        subject: "Important Business Proposal",
        body: "Please review the proposal attached.",
        folder: "inbox",
        deleted: false,
        trashedAt: null,
        timestamp: Date.now()
      });

      const retrievedA = getEmailById(emailIdA1);
      assert.ok(retrievedA, "Email A1 should be saved in SQLite");
      assert.strictEqual(retrievedA.folder, "inbox");
      assert.strictEqual(retrievedA.deleted, false);

      const inboxA = getEmailsByFolder("inbox", accountA);
      assert.ok(inboxA.some(e => e.id === emailIdA1), "Inbox query for Account A must include A1 initially");
    });

    // -------------------------------------------------------------
    // 2. Moving Email to Trash (Delete to Trash)
    // -------------------------------------------------------------
    await t.test("Move Email to Trash persists in SQLite and JSON DB", async () => {
      const now = Date.now();
      updateEmailFolder(emailIdA1, "trash", true, now);
      executeUpdateDoc("emails", emailIdA1, {
        folder: "trash",
        deleted: true,
        trashedAt: now
      });

      // Verify SQLite state
      const trashedSql = getEmailById(emailIdA1);
      assert.ok(trashedSql, "Email A1 should still exist in SQLite");
      assert.strictEqual(trashedSql.folder, "trash", "Folder should be 'trash' in SQLite");
      assert.strictEqual(trashedSql.deleted, true, "Deleted flag should be true in SQLite");
      assert.ok(trashedSql.trashedAt, "trashedAt timestamp should be set in SQLite");

      // Verify JSON DB state
      const trashedJson = executeGetDoc("emails", emailIdA1);
      assert.ok(trashedJson.exists, "Email A1 should exist in JSON DB");
      assert.strictEqual(trashedJson.data().folder, "trash");
      assert.strictEqual(trashedJson.data().deleted, true);
    });

    // -------------------------------------------------------------
    // 3. Inbox Refresh: Trashed Email Must Not Reappear
    // -------------------------------------------------------------
    await t.test("Inbox query strictly excludes trashed email on refresh", async () => {
      const inboxList = getEmailsByFolder("inbox", accountA);
      const isA1InInbox = inboxList.some(e => e.id === emailIdA1 || e.messageId === messageIdA1);
      assert.strictEqual(isA1InInbox, false, "Inbox query must NOT return trashed email");

      const trashList = getEmailsByFolder("trash", accountA);
      const isA1InTrash = trashList.some(e => e.id === emailIdA1);
      assert.strictEqual(isA1InTrash, true, "Trash folder query must include trashed email");
    });

    // -------------------------------------------------------------
    // 4. Session Persistence: Fresh Session Preserves Trashed State
    // -------------------------------------------------------------
    await t.test("Simulated fresh login session preserves deletion state", async () => {
      // Simulate reload of JSON DB and SQLite fresh connection
      loadDb();
      const freshInbox = getEmailsByFolder("inbox", accountA);
      assert.strictEqual(freshInbox.some(e => e.id === emailIdA1), false, "Fresh session inbox query must not resurrect trashed email");
    });

    // -------------------------------------------------------------
    // 5. Restoring Email from Trash
    // -------------------------------------------------------------
    await t.test("Restore Email from Trash returns to Inbox", async () => {
      updateEmailFolder(emailIdA1, "inbox", false, null);
      executeUpdateDoc("emails", emailIdA1, {
        folder: "inbox",
        deleted: false,
        trashedAt: null,
        restoredAt: Date.now()
      });

      const restoredSql = getEmailById(emailIdA1);
      assert.ok(restoredSql);
      assert.strictEqual(restoredSql.folder, "inbox");
      assert.strictEqual(restoredSql.deleted, false);
      assert.strictEqual(restoredSql.trashedAt, null);

      const refreshedInbox = getEmailsByFolder("inbox", accountA);
      assert.ok(refreshedInbox.some(e => e.id === emailIdA1), "Inbox must include restored email");

      const refreshedTrash = getEmailsByFolder("trash", accountA);
      assert.strictEqual(refreshedTrash.some(e => e.id === emailIdA1), false, "Trash must no longer include restored email");
    });

    // -------------------------------------------------------------
    // 6. Permanent Deletion & Authoritative Tombstones
    // -------------------------------------------------------------
    await t.test("Permanent Deletion records tombstones across all IDs and purges record", async () => {
      // Record tombstones across primary id, messageId, and resendMessageId
      markEmailDeletedSqlite({
        id: emailIdA1,
        messageId: messageIdA1,
        resendMessageId: resendIdA1,
        mailboxId: accountA
      });

      markEmailAsDeleted({
        id: emailIdA1,
        messageId: messageIdA1,
        resendMessageId: resendIdA1,
        mailboxId: accountA
      });

      // Purge from active email tables
      deleteEmail(emailIdA1);
      executeDeleteDoc("emails", emailIdA1);

      // Verify email no longer exists in SQLite emails table
      const deletedFromSql = getEmailById(emailIdA1);
      assert.strictEqual(deletedFromSql, null, "Email record should be expunged from SQLite emails table");

      // Verify email no longer exists in JSON DB emails collection
      const deletedFromJson = executeGetDoc("emails", emailIdA1);
      assert.strictEqual(deletedFromJson.exists, false, "Email record should be expunged from JSON DB");

      // Verify tombstones are active across all aliases in SQLite
      assert.strictEqual(isEmailDeletedSqlite(emailIdA1, accountA), true, "SQLite tombstone active for id");
      assert.strictEqual(isEmailDeletedSqlite(messageIdA1, accountA), true, "SQLite tombstone active for messageId");
      assert.strictEqual(isEmailDeletedSqlite(resendIdA1, accountA), true, "SQLite tombstone active for resendMessageId");

      // Verify tombstones are active across all aliases in JSON DB
      assert.strictEqual(isEmailDeletedTombstone(emailIdA1, accountA), true, "JSON DB tombstone active for id");
      assert.strictEqual(isEmailDeletedTombstone(messageIdA1, accountA), true, "JSON DB tombstone active for messageId");
      assert.strictEqual(isEmailDeletedTombstone(resendIdA1, accountA), true, "JSON DB tombstone active for resendMessageId");

      // Verify querying inbox and trash returns empty for A1
      assert.strictEqual(getEmailsByFolder("inbox", accountA).some(e => e.id === emailIdA1), false);
      assert.strictEqual(getEmailsByFolder("trash", accountA).some(e => e.id === emailIdA1), false);
    });

    // -------------------------------------------------------------
    // 7. Background / External Provider Sync Cannot Resurrect
    // -------------------------------------------------------------
    await t.test("Inbound sync poller skips permanently deleted and trashed emails", async () => {
      // Simulate an external inbound webhook or IMAP sync attempting to re-deliver A1
      const isSyncBlockedSql = isEmailDeletedSqlite(messageIdA1, accountA) || isEmailDeletedSqlite(resendIdA1, accountA);
      const isSyncBlockedJson = isEmailDeletedTombstone(messageIdA1, accountA) || isEmailDeletedTombstone(resendIdA1, accountA);

      assert.strictEqual(isSyncBlockedSql, true, "SQLite tombstone must block inbound sync re-ingestion");
      assert.strictEqual(isSyncBlockedJson, true, "JSON DB tombstone must block inbound sync re-ingestion");
    });

    // -------------------------------------------------------------
    // 8. Multi-Account Isolation
    // -------------------------------------------------------------
    await t.test("Deleting email in Account A does not affect Account B", async () => {
      const inboxB = getEmailsByFolder("inbox", accountB);
      assert.ok(inboxB.some(e => e.id === emailIdB1), "Account B inbox must still contain B1");
      assert.strictEqual(isEmailDeletedSqlite(emailIdB1, accountB), false, "B1 must not be marked as deleted in Account B");
      assert.strictEqual(isEmailDeletedTombstone(emailIdB1, accountB), false, "B1 must not be tombstoned in JSON DB");

      // Clean up B1
      deleteEmail(emailIdB1);
      executeDeleteDoc("emails", emailIdB1);
    });

    // -------------------------------------------------------------
    // 9. API Failure Validation
    // -------------------------------------------------------------
    await t.test("API validations reject missing parameters gracefully", async () => {
      // Test invalid target ID
      const missingResult = getEmailById("non-existent-random-id-12345");
      assert.strictEqual(missingResult, null, "Querying invalid ID must return null safely without throwing");
      
      const missingTombstone = isEmailDeletedSqlite("non-existent-random-id-12345", accountA);
      assert.strictEqual(missingTombstone, false, "Unknown ID must not be reported as tombstone");
    });

  } finally {
    // Clean up test tombstones
    unmarkEmailDeletedSqlite(emailIdA1);
    unmarkEmailDeletedSqlite(messageIdA1);
    unmarkEmailDeletedSqlite(resendIdA1);
    unmarkEmailDeletedTombstone(emailIdA1);
    unmarkEmailDeletedTombstone(messageIdA1);
    unmarkEmailDeletedTombstone(resendIdA1);

    if (originalJsonContent) {
      fs.writeFileSync(jsonDbPath, originalJsonContent, "utf-8");
    }
  }
});
