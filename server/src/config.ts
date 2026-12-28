import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name} (see .env.example)`);
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required('DATABASE_URL'),
  jwtSecret: required('JWT_SECRET'),
  appUrl: (process.env.APP_URL ?? 'http://localhost:5173').replace(/\/$/, ''),
  s3: {
    endpoint: process.env.S3_ENDPOINT || undefined,
    region: process.env.S3_REGION || 'auto',
    bucket: process.env.S3_BUCKET || '',
    // Proof files for support cases. Best kept in a bucket with no public
    // access; if this is left empty they go in the main bucket.
    privateBucket: process.env.S3_PRIVATE_BUCKET || process.env.S3_BUCKET || '',
    accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
    publicUrl: (process.env.MEDIA_PUBLIC_URL || '').replace(/\/$/, ''),
  },
  // Owners must turn on a 6-digit sign-in code before managing a memorial.
  // Only the automated tests switch this off (REQUIRE_OWNER_CODE=false).
  // Families choose whether to use a 6-digit sign-in code. Set
  // REQUIRE_OWNER_CODE=true in .env to make it required for every owner.
  requireOwnerCode: process.env.REQUIRE_OWNER_CODE === 'true',
    // New accounts confirm their email before creating a memorial.
  // Only the automated tests switch this off (REQUIRE_EMAIL_CONFIRMED=false).
  requireEmailConfirmed: process.env.REQUIRE_EMAIL_CONFIRMED !== 'false',
  // Email (password resets). Leave empty while developing: emails are
  // printed in the server terminal instead.
  mail: {
    resendApiKey: process.env.RESEND_API_KEY || '',
    from: process.env.MAIL_FROM || '', // e.g. Filling in the Dash <hello@yourdomain.com>
  },
};

export const uploadsEnabled = Boolean(
  config.s3.bucket && config.s3.accessKeyId && config.s3.secretAccessKey,
);