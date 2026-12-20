import rateLimit from "express-rate-limit";
import { getConfig } from "../config/env.js";

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => getConfig().NODE_ENV === "test",
  message: {
    error: "rate_limited",
    message: "Too many requests. Please wait a moment and try again.",
  },
});

export const aiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => getConfig().NODE_ENV === "test",
  message: {
    error: "ai_rate_limited",
    message: "AI planning rate limit reached (30/min). Use conventional address entry or retry shortly.",
  },
});
