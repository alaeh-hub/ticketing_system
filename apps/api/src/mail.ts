import nodemailer from "nodemailer";
import { config } from "./config";

// Email is optional. Set SMTP_URL (e.g. smtp://user:pass@smtp.example.com:587) and MAIL_FROM to turn it on.
const transport = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;

export const mailEnabled = transport !== null;

export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  if (!transport) return;
  try {
    await transport.sendMail({ from: config.mailFrom, to, subject, text });
  } catch (err) {
    console.error("mail failed:", (err as Error).message);
  }
}
