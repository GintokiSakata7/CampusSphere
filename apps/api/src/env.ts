export interface Bindings {
  APP_ENV?: "development" | "test" | "staging" | "production";
  WEB_ORIGIN?: string;
  DATABASE_URL?: string;
  AUTH_SECRET?: string;
  HYPERDRIVE?: { connectionString: string };
  FILES_BUCKET?: R2Bucket;
  BACKGROUND_QUEUE?: Queue;
  S3_ENDPOINT?: string;
  S3_REGION?: string;
  S3_BUCKET?: string;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  AWS_ENDPOINT_URL_S3?: string;
  AWS_REGION?: string;
  AWS_ACCESS_KEY_ID?: string;
  AWS_SECRET_ACCESS_KEY?: string;
  TOKEN_ENCRYPTION_KEY?: string;
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_SECURE?: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_REPLY_TO?: string;
  GROQ_API_KEY?: string;
}
