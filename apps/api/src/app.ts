import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config";
import { errorHandler, HttpError } from "./http";
import { router } from "./routes";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors({ origin: config.corsOrigin }));
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody: Buffer }).rawBody = buf; // needed to check GitHub signatures
      },
    }),
  );

  app.get("/api/health", (_req, res) => void res.json({ ok: true }));
  app.use("/api", router);
  app.use("/api", (_req, _res, next) => next(new HttpError(404, "Not found")));

  // In production (after `npm run build`) serve the React app from the same server.
  if (fs.existsSync(path.join(config.webDist, "index.html"))) {
    app.use(express.static(config.webDist));
    app.get("*", (_req, res) => void res.sendFile(path.join(config.webDist, "index.html")));
  }

  app.use(errorHandler);
  return app;
}
