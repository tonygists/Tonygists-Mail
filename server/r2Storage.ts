import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const accountId = process.env.CLOUDFLARE_R2_ACCOUNT_ID || process.env.R2_ACCOUNT_ID || "";
const accessKeyId = process.env.CLOUDFLARE_R2_ACCESS_KEY_ID || process.env.R2_ACCESS_KEY_ID || "";
const secretAccessKey = process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY || process.env.R2_SECRET_ACCESS_KEY || "";
const bucketName = process.env.CLOUDFLARE_R2_BUCKET_NAME || process.env.R2_BUCKET_NAME || "tonygists-mail-attachments";

const endpoint = process.env.CLOUDFLARE_R2_ENDPOINT || process.env.R2_ENDPOINT || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "");

let s3Client: S3Client | null = null;

if ((endpoint || accountId) && accessKeyId && secretAccessKey) {
  s3Client = new S3Client({
    region: "auto",
    endpoint: endpoint || `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
}

export function isR2Configured(): boolean {
  return Boolean(s3Client && bucketName);
}

export async function uploadToR2(
  key: string,
  body: Buffer | Uint8Array | string,
  contentType: string = "application/octet-stream",
  metadata?: Record<string, string>
): Promise<{ url?: string; r2Key: string; size: number }> {
  if (!s3Client || !bucketName) {
    console.warn("[R2 STORAGE] Cloudflare R2 is not configured. Falling back to local data/base64 URL.");
    const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body);
    const base64 = buffer.toString("base64");
    return {
      r2Key: key,
      size: buffer.length,
      url: `data:${contentType};base64,${base64}`
    };
  }

  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const command = new PutObjectCommand({
    Bucket: bucketName,
    Key: key,
    Body: buffer,
    ContentType: contentType,
    Metadata: metadata || {}
  });

  await s3Client.send(command);
  console.log(`[R2 STORAGE] Successfully uploaded object to R2 bucket '${bucketName}' with key '${key}' (${buffer.length} bytes)`);

  let signedUrl = "";
  try {
    const getCommand = new GetObjectCommand({
      Bucket: bucketName,
      Key: key,
    });
    signedUrl = await getSignedUrl(s3Client, getCommand, { expiresIn: 604800 }); // 7 days
  } catch (err) {
    console.warn("[R2 STORAGE] Failed to generate signed URL for uploaded object:", err);
  }

  return {
    r2Key: key,
    size: buffer.length,
    url: signedUrl || `r2://${bucketName}/${key}`
  };
}

export async function getR2SignedUrl(key: string, expiresIn: number = 3600): Promise<string> {
  if (!s3Client || !bucketName) {
    return "";
  }
  const command = new GetObjectCommand({
    Bucket: bucketName,
    Key: key,
  });
  return await getSignedUrl(s3Client, command, { expiresIn });
}

export async function getR2Object(key: string): Promise<{ body: Buffer; contentType: string; contentLength: number } | null> {
  if (!s3Client || !bucketName) {
    return null;
  }
  try {
    const command = new GetObjectCommand({
      Bucket: bucketName,
      Key: key,
    });
    const response = await s3Client.send(command);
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
  if (!s3Client || !bucketName) {
    return false;
  }
  try {
    const command = new DeleteObjectCommand({
      Bucket: bucketName,
      Key: key,
    });
    await s3Client.send(command);
    return true;
  } catch (err) {
    console.warn(`[R2 STORAGE] Failed to delete object '${key}' from R2:`, err);
    return false;
  }
}
