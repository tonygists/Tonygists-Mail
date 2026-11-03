import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Maximum allowable attachment size (25MB standard email attachment size)
export const MAX_ATTACHMENT_SIZE_BYTES = 25 * 1024 * 1024;

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  endpoint: string;
}

export function getR2Config(): R2Config {
  const accountId = (
    process.env.R2_ACCOUNT_ID ||
    process.env.CLOUDFLARE_ACCOUNT_ID ||
    process.env.CLOUDFLARE_R2_ACCOUNT_ID ||
    ""
  ).trim();

  const accessKeyId = (
    process.env.R2_ACCESS_KEY_ID ||
    process.env.CLOUDFLARE_R2_ACCESS_KEY_ID ||
    ""
  ).trim();

  const secretAccessKey = (
    process.env.R2_SECRET_ACCESS_KEY ||
    process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY ||
    ""
  ).trim();

  const bucketName = (
    process.env.R2_BUCKET_NAME ||
    process.env.CLOUDFLARE_R2_BUCKET_NAME ||
    "tonygists-mail-attachments"
  ).trim();

  const endpoint = (
    process.env.R2_ENDPOINT ||
    process.env.CLOUDFLARE_R2_ENDPOINT ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "")
  ).trim();

  return { accountId, accessKeyId, secretAccessKey, bucketName, endpoint };
}

let cachedS3Client: S3Client | null = null;
let cachedKeyFingerprint = "";

export function getS3Client(): S3Client | null {
  const config = getR2Config();
  if (!config.accessKeyId || !config.secretAccessKey || (!config.endpoint && !config.accountId)) {
    return null;
  }

  const fingerprint = `${config.endpoint}|${config.accessKeyId}|${config.bucketName}`;
  if (cachedS3Client && cachedKeyFingerprint === fingerprint) {
    return cachedS3Client;
  }

  cachedS3Client = new S3Client({
    region: "auto",
    endpoint: config.endpoint || `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
  cachedKeyFingerprint = fingerprint;
  return cachedS3Client;
}

export function isR2Configured(): boolean {
  const config = getR2Config();
  return Boolean(config.accessKeyId && config.secretAccessKey && (config.endpoint || config.accountId) && config.bucketName);
}

export async function uploadToR2(
  key: string,
  body: Buffer | Uint8Array | string,
  contentType: string = "application/octet-stream",
  metadata?: Record<string, string>
): Promise<{ url: string; r2Key: string; size: number }> {
  const client = getS3Client();
  const config = getR2Config();

  if (!client || !config.bucketName) {
    const missing: string[] = [];
    if (!config.accountId && !config.endpoint) missing.push("R2_ACCOUNT_ID (account id)");
    if (!config.accessKeyId) missing.push("R2_ACCESS_KEY_ID (Access Key ID)");
    if (!config.secretAccessKey) missing.push("R2_SECRET_ACCESS_KEY (Secret Access Key)");
    if (!config.bucketName) missing.push("R2_BUCKET_NAME (Bucket name)");

    const errorMsg = `Cloudflare R2 storage is required for email attachments but is not yet configured. Missing AI Studio Secrets: ${missing.join(", ")}. Please enter these credentials in the AI Studio Secrets panel.`;
    console.error(`[R2 STORAGE ERROR] ${errorMsg}`);
    throw new Error(errorMsg);
  }

  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body);

  if (buffer.length > MAX_ATTACHMENT_SIZE_BYTES) {
    throw new Error(`Attachment exceeds maximum allowable size of ${MAX_ATTACHMENT_SIZE_BYTES / (1024 * 1024)}MB (actual: ${(buffer.length / (1024 * 1024)).toFixed(2)}MB).`);
  }

  const sanitizedKey = key.replace(/[^a-zA-Z0-9_\-./]/g, "_");

  const command = new PutObjectCommand({
    Bucket: config.bucketName,
    Key: sanitizedKey,
    Body: buffer,
    ContentType: contentType,
    Metadata: metadata || {}
  });

  await client.send(command);
  console.log(`[R2 STORAGE] Successfully uploaded object to Cloudflare R2 bucket '${config.bucketName}' with key '${sanitizedKey}' (${buffer.length} bytes)`);

  let signedUrl = "";
  try {
    const getCommand = new GetObjectCommand({
      Bucket: config.bucketName,
      Key: sanitizedKey,
    });
    // Generate secure pre-signed download URL valid for 7 days
    signedUrl = await getSignedUrl(client, getCommand, { expiresIn: 604800 });
  } catch (err) {
    console.warn("[R2 STORAGE] Pre-signed URL generation warning:", err);
  }

  return {
    r2Key: sanitizedKey,
    size: buffer.length,
    url: signedUrl || `/api/r2/download?key=${encodeURIComponent(sanitizedKey)}`
  };
}

export async function getR2SignedUrl(key: string, expiresIn: number = 3600): Promise<string> {
  const client = getS3Client();
  const config = getR2Config();
  if (!client || !config.bucketName) {
    return "";
  }
  const command = new GetObjectCommand({
    Bucket: config.bucketName,
    Key: key,
  });
  return await getSignedUrl(client, command, { expiresIn });
}

export async function getR2Object(key: string): Promise<{ body: Buffer; contentType: string; contentLength: number } | null> {
  const client = getS3Client();
  const config = getR2Config();
  if (!client || !config.bucketName) {
    return null;
  }
  try {
    const command = new GetObjectCommand({
      Bucket: config.bucketName,
      Key: key,
    });
    const response = await client.send(command);
    if (!response.Body) return null;

    const byteArray = await response.Body.transformToByteArray();
    const buffer = Buffer.from(byteArray);
    return {
      body: buffer,
      contentType: response.ContentType || "application/octet-stream",
      contentLength: response.ContentLength || buffer.length
    };
  } catch (err) {
    console.warn(`[R2 STORAGE] Failed to retrieve object '${key}' from R2:`, err);
    return null;
  }
}

export async function deleteFromR2(key: string): Promise<boolean> {
  const client = getS3Client();
  const config = getR2Config();
  if (!client || !config.bucketName) {
    return false;
  }
  try {
    const command = new DeleteObjectCommand({
      Bucket: config.bucketName,
      Key: key,
    });
    await client.send(command);
    console.log(`[R2 STORAGE] Deleted object '${key}' from bucket '${config.bucketName}'`);
    return true;
  } catch (err) {
    console.warn(`[R2 STORAGE] Failed to delete object '${key}' from R2:`, err);
    return false;
  }
}

export async function checkR2Connection(): Promise<{ ok: boolean; bucket: string; message: string }> {
  const client = getS3Client();
  const config = getR2Config();
  if (!client || !config.bucketName) {
    return {
      ok: false,
      bucket: config.bucketName,
      message: "R2 credentials are not configured in AI Studio Secrets (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY)."
    };
  }

  try {
    const command = new HeadObjectCommand({
      Bucket: config.bucketName,
      Key: "healthcheck-test-file"
    });
    await client.send(command).catch((e: any) => {
      // 404 is completely expected if the test object does not exist yet; it confirms bucket access!
      if (e?.$metadata?.httpStatusCode !== 404 && e?.name !== "NotFound") {
        throw e;
      }
    });
    return {
      ok: true,
      bucket: config.bucketName,
      message: `Successfully connected to Cloudflare R2 bucket '${config.bucketName}'.`
    };
  } catch (err: any) {
    return {
      ok: false,
      bucket: config.bucketName,
      message: `Failed to connect to R2 bucket '${config.bucketName}': ${err.message}`
    };
  }
}
