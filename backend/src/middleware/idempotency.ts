import type { Request, Response, NextFunction } from "express";
import { getDb } from "../db/pool.js";

/**
 * Idempotency middleware for mutating trip endpoints (`POST /ai/confirm`, `POST /trips/manual`).
 * Prevents duplicate trip creation on retries or double-taps.
 */
export async function idempotencyMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const key = req.header("idempotency-key")?.trim();
  const userId = req.auth?.userId;

  if (!key || !userId) {
    next();
    return;
  }

  if (key.length > 128) {
    res.status(400).json({ error: "invalid_idempotency_key", message: "Idempotency-Key must be <= 128 chars." });
    return;
  }

  try {
    const db = await getDb();
    const existing = await db.query<{ response_status: number; response_body: unknown }>(
      `SELECT response_status, response_body
       FROM idempotency_keys
       WHERE key = $1 AND user_id = $2
       LIMIT 1`,
      [key, userId],
    );

    if (existing.rows.length > 0) {
      res.setHeader("X-Idempotent-Replay", "true");
      res.status(existing.rows[0].response_status).json(existing.rows[0].response_body);
      return;
    }

    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        void db
          .query(
            `INSERT INTO idempotency_keys (key, user_id, endpoint, response_status, response_body)
             VALUES ($1, $2, $3, $4, $5::jsonb)
             ON CONFLICT (key, user_id) DO NOTHING`,
            [key, userId, req.originalUrl, res.statusCode, JSON.stringify(body)],
          )
          .catch(() => {
            // Non-fatal logging failure; primary response already succeeded
          });
      }
      return originalJson(body);
    };

    next();
  } catch (err) {
    next(err);
  }
}
