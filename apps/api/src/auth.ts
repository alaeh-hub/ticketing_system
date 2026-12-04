import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import type { NextFunction, Request, Response } from "express";
import type { Role } from "@ticketing/shared";
import { config } from "./config";
import { exec, pool, rows } from "./db";
import { HttpError } from "./http";

export interface AuthUser {
  id: number;
  role: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const sha256 = (v: string) => crypto.createHash("sha256").update(v).digest("hex");

export function signToken(user: AuthUser): string {
  return jwt.sign({ role: user.role }, config.jwtSecret, {
    subject: String(user.id),
    expiresIn: "7d",
  });
}

/** Resolve a session JWT or a personal API token ("tkt_...") to a user. */
export async function verifyBearer(token: string): Promise<AuthUser> {
  if (token.startsWith("tkt_")) {
    const [row] = await rows<{ id: number; user_id: number; role: Role }>(
      pool,
      "SELECT t.id, t.user_id, u.role FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?",
      [sha256(token)],
    );
    if (!row) throw new HttpError(401, "Invalid API token");
    void exec(pool, "UPDATE api_tokens SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?", [row.id]).catch(() => {});
    return { id: row.user_id, role: row.role };
  }
  try {
    const payload = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
    return { id: Number(payload.sub), role: payload.role as Role };
  } catch {
    throw new HttpError(401, "Session expired. Sign in again.");
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return next(new HttpError(401, "Sign in required"));
  verifyBearer(header.slice(7))
    .then((user) => {
      req.user = user;
      next();
    })
    .catch(next);
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role !== "ADMIN") return next(new HttpError(403, "Admins only"));
  next();
}

/** The authenticated user, guaranteed by requireAuth. */
export function me(req: Request): AuthUser {
  if (!req.user) throw new HttpError(401, "Sign in required");
  return req.user;
}
