import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// Load the repo-root .env regardless of the directory the process starts in.
dotenv.config({ path: path.resolve(here, "../../../.env") });

const isProd = process.env.NODE_ENV === "production";

if (isProd && !process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET must be set in production");
}

export const config = {
  isProd,
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? "mysql://ticketing:ticketing@localhost:3306/ticketing",
  jwtSecret: process.env.JWT_SECRET ?? "dev-only-secret-change-me",
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:5173",
  smtpUrl: process.env.SMTP_URL ?? "",
  mailFrom: process.env.MAIL_FROM ?? "BOSS Tickets <no-reply@localhost>",
  appUrl: process.env.APP_URL ?? "http://localhost:5173",
  githubSecret: process.env.GITHUB_WEBHOOK_SECRET ?? "",
  webDist: path.resolve(here, "../../web/dist"),
};
