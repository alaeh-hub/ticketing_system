import type { NextFunction, Request, Response } from "express";
import { HttpError } from "./http";

/**
 * Small in-memory sliding-window limiter. Good enough for one API process;
 * put a shared store (Redis) behind it before running several instances.
 */
export function rateLimit(opts: { windowMs: number; max: number; key: (req: Request) => string; message?: string }) {
  const hits = new Map<string, number[]>();
  // Drop stale keys now and then so the map cannot grow without bound.
  setInterval(() => {
    const cutoff = Date.now() - opts.windowMs;
    for (const [k, list] of hits) {
      const fresh = list.filter((t) => t > cutoff);
      if (fresh.length) hits.set(k, fresh);
      else hits.delete(k);
    }
  }, opts.windowMs).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const k = opts.key(req);
    const now = Date.now();
    const list = (hits.get(k) ?? []).filter((t) => t > now - opts.windowMs);
    if (list.length >= opts.max) {
      const retry = Math.ceil((list[0]! + opts.windowMs - now) / 1000);
      res.setHeader("Retry-After", String(retry));
      return next(new HttpError(429, opts.message ?? `Too many attempts. Try again in ${retry}s.`));
    }
    list.push(now);
    hits.set(k, list);
    next();
  };
}

export const clientIp = (req: Request) => req.ip ?? req.socket.remoteAddress ?? "unknown";
