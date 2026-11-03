import test from "node:test";
import assert from "node:assert";
import fs from "fs";
import path from "path";

test("Tonygists Mail — Cloudflare & Resend Migration Test Suite", async (t) => {
  // 1. Verify .env.example definitions for AI Studio Secrets UI
  await t.test("Verify AI Studio Secrets definition in .env.example", () => {
    const envExamplePath = path.resolve(process.cwd(), ".env.example");
    assert.ok(fs.existsSync(envExamplePath), ".env.example must exist");
    const content = fs.readFileSync(envExamplePath, "utf-8");

    assert.ok(content.includes("R2_BUCKET_NAME"), "Must define R2_BUCKET_NAME (Bucket name)");
    assert.ok(content.includes("CLOUDFLARE_ACCOUNT_ID") || content.includes("R2_ACCOUNT_ID"), "Must define account id");
    assert.ok(content.includes("CLOUDFLARE_API_TOKEN"), "Must define CLOUDFLARE_API_TOKEN (Token value)");
    assert.ok(content.includes("R2_ACCESS_KEY_ID"), "Must define R2_ACCESS_KEY_ID (Access Key ID)");
    assert.ok(content.includes("R2_SECRET_ACCESS_KEY"), "Must define R2_SECRET_ACCESS_KEY");
    assert.ok(content.includes("RESEND_API_KEY"), "Must define RESEND_API_KEY");
    assert.ok(content.includes("RESEND_WEBHOOK_SECRET"), "Must define RESEND_WEBHOOK_SECRET");
  });

  // 2. Verify wrangler.toml configuration
  await t.test("Verify wrangler.toml configuration and bindings", () => {
    const wranglerPath = path.resolve(process.cwd(), "wrangler.toml");
    assert.ok(fs.existsSync(wranglerPath), "wrangler.toml must exist");
    const content = fs.readFileSync(wranglerPath, "utf-8");

    assert.ok(content.includes('main = "worker/index.ts"'), "Worker entry point must be worker/index.ts");
    assert.ok(content.includes('binding = "DB"'), "D1 binding DB must be defined");
    assert.ok(content.includes('binding = "ATTACHMENTS_BUCKET"'), "R2 binding ATTACHMENTS_BUCKET must be defined");
    assert.ok(content.includes('binding = "MAIL_KV"'), "KV binding MAIL_KV must be defined");
    assert.ok(content.includes("assets ="), "Static assets must be configured");
  });

  // 3. Verify D1 Database Migration Schema
  await t.test("Verify D1 database schema migration file", () => {
    const migrationPath = path.resolve(process.cwd(), "migrations/0001_initial_schema.sql");
    assert.ok(fs.existsSync(migrationPath), "migrations/0001_initial_schema.sql must exist");
    const sql = fs.readFileSync(migrationPath, "utf-8");

    const requiredTables = [
      "users",
      "mailboxes",
      "emails",
      "deleted_emails",
      "domains",
      "folders",
      "labels",
      "aliases",
      "delivery_logs"
    ];
    for (const table of requiredTables) {
      assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS ${table}`), `Migration must create table: ${table}`);
    }
  });

  // 4. Verify R2 Storage Zero-Fallback Policy
  await t.test("Verify R2 Storage enforcement and size limit", async () => {
    const { uploadToR2, isR2Configured, MAX_ATTACHMENT_SIZE_BYTES } = await import("../server/r2Storage.ts");
    assert.strictEqual(MAX_ATTACHMENT_SIZE_BYTES, 25 * 1024 * 1024, "Max attachment size must be 25MB");

    // If R2 credentials are missing, it must NOT silently return a base64 string
    if (!isR2Configured()) {
      await assert.rejects(
        async () => {
          await uploadToR2("test.txt", Buffer.from("Hello world"), "text/plain");
        },
        /Cloudflare R2 storage is required/,
        "Must throw clear error when R2 is unconfigured rather than falling back to base64"
      );
    }
  });

  // 5. Verify Polling Loop Removal and Webhook Auto-Registration
  await t.test("Verify 15-second polling loop is removed from server startup", () => {
    const serverPath = path.resolve(process.cwd(), "server.ts");
    const serverCode = fs.readFileSync(serverPath, "utf-8");

    assert.strictEqual(
      serverCode.includes("setInterval(() => {\n      syncAllInboundReceivingEmails()"),
      false,
      "15-second recurring polling loop must be removed"
    );
    assert.ok(
      serverCode.includes("autoRegisterResendWebhook"),
      "Server must use autoRegisterResendWebhook for event-driven inbound delivery"
    );
  });

  // 6. Verify Worker Handler module
  await t.test("Verify Cloudflare Worker entry point exports default fetch", async () => {
    const workerModule = await import("../worker/index.ts");
    assert.ok(workerModule.default, "worker/index.ts must export default object");
    assert.strictEqual(typeof workerModule.default.fetch, "function", "Worker must export fetch handler function");
  });
});
