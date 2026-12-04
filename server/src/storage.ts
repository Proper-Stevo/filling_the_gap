import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config, uploadsEnabled } from './config';

// Talks to Cloudflare R2 or Amazon S3. The browser uploads files straight to
// the bucket using a short-lived signed link, so big videos never pass
// through our server.
const s3 = uploadsEnabled
  ? new S3Client({
      region: config.s3.region,
      endpoint: config.s3.endpoint,
      credentials: {
        accessKeyId: config.s3.accessKeyId,
        secretAccessKey: config.s3.secretAccessKey,
      },
    })
  : null;

export async function signedUploadUrl(key: string, mimeType: string, bucket = config.s3.bucket): Promise<string> {
  if (!s3) throw new Error('Uploads are not configured');
  return getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: mimeType }),
    { expiresIn: 15 * 60 }, // 15 minutes
  );
}

// A link that opens a private file (support-case proof) for 10 minutes.
export async function signedDownloadUrl(key: string, fileName: string, bucket = config.s3.privateBucket): Promise<string | null> {
  if (!s3) return null;
  return getSignedUrl(
    s3,
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentDisposition: `inline; filename="${fileName.replace(/["\\\r\n]/g, '')}"`,
    }),
    { expiresIn: 10 * 60 },
  );
}

export async function deleteObject(key: string, bucket = config.s3.bucket): Promise<void> {
  if (!s3) return;
  await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

// Public address for showing a stored file on the page.
export function mediaUrl(key: string | null | undefined): string | null {
  if (!key) return null;
  const base = config.s3.publicUrl || `${config.appUrl}/media`;
  return `${base}/${key}`;
}