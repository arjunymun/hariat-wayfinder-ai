import cors from "cors";
import express from "express";
import helmet from "helmet";
import { getConfig } from "./config/env.js";
import { sessionMiddleware } from "./middleware/auth.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { apiRateLimiter } from "./middleware/rateLimit.js";
import { apiRouter } from "./routes/api.js";

export function createApp() {
  const app = express();
  const cfg = getConfig();

  app.use(helmet());
  app.use(
    cors({
      origin: [cfg.FRONTEND_ORIGIN, "http://localhost:5173", "http://127.0.0.1:5173"],
      exposedHeaders: ["X-Session-Token", "X-Idempotent-Replay"],
    }),
  );
  // Allow larger image uploads exclusively on the Vision endpoint (up to 6 MB)
  app.use("/api/v1/ai/vision", express.json({ limit: "6mb" }));
  app.use(express.json({ limit: "256kb" }));
  app.use(apiRateLimiter);

  // Scoped session identity for all API endpoints except health probe
  app.use("/api/v1", (req, res, next) => {
    if (req.path === "/health") {
      next();
      return;
    }
    void sessionMiddleware(req, res, next);
  });

  app.use("/api/v1", apiRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found", message: "Endpoint not found." });
  });

  app.use(errorHandler);
  return app;
}
