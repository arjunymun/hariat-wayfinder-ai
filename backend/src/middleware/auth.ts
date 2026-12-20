import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { getDb } from "../db/pool.js";
import { getConfig } from "../config/env.js";

export interface AuthContext {
  userId: string;
  sessionId: string;
  displayName: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export async function createOrRestoreSession(rawToken?: string, displayName?: string): Promise<{
  token: string;
  userId: string;
  sessionId: string;
  displayName: string;
  expiresAt: string;
}> {
  const db = await getDb();
  const cfg = getConfig();

  if (rawToken && rawToken.length >= 16) {
    const tokenHash = hashSessionToken(rawToken);
    const existing = await db.query<{
      session_id: string;
      user_id: string;
      display_name: string;
      expires_at: string;
    }>(
      `SELECT s.id AS session_id, s.user_id, u.display_name, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > NOW()
       LIMIT 1`,
      [tokenHash],
    );
    if (existing.rows.length > 0) {
      const row = existing.rows[0];
      return {
        token: rawToken,
        userId: row.user_id,
        sessionId: row.session_id,
        displayName: row.display_name,
        expiresAt: new Date(row.expires_at).toISOString(),
      };
    }
  }

  const userId = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const token = crypto.randomBytes(24).toString("base64url");
  const tokenHash = hashSessionToken(token);
  const name = (displayName ?? "Guest Driver").trim().slice(0, 60) || "Guest Driver";
  const expiresAt = new Date(Date.now() + cfg.SESSION_TTL_HOURS * 3600 * 1000).toISOString();

  await db.query("INSERT INTO users (id, display_name) VALUES ($1, $2)", [userId, name]);
  await db.query(
    `INSERT INTO sessions (id, user_id, token_hash, context_json, expires_at)
     VALUES ($1, $2, $3, $4::jsonb, $5)`,
    [sessionId, userId, tokenHash, JSON.stringify({}), expiresAt],
  );

  return { token, userId, sessionId, displayName: name, expiresAt };
}

/**
 * Resolves the caller's session from `X-Session-Token` (or creates a scoped
 * anonymous session for first-time callers). The AI model can NEVER override userId.
 */
export async function sessionMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const headerToken = req.header("x-session-token");
    if (headerToken && headerToken.length >= 16) {
      const db = await getDb();
      const tokenHash = hashSessionToken(headerToken);
      const found = await db.query<{
        session_id: string;
        user_id: string;
        display_name: string;
      }>(
        `SELECT s.id AS session_id, s.user_id, u.display_name
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > NOW()
         LIMIT 1`,
        [tokenHash],
      );
      if (found.rows.length > 0) {
        req.auth = {
          userId: found.rows[0].user_id,
          sessionId: found.rows[0].session_id,
          displayName: found.rows[0].display_name,
        };
        next();
        return;
      }
    }

    // Issue a fresh scoped guest session automatically so curl/demo works cleanly
    const created = await createOrRestoreSession();
    req.auth = {
      userId: created.userId,
      sessionId: created.sessionId,
      displayName: created.displayName,
    };
    res.setHeader("X-Session-Token", created.token);
    next();
  } catch (err) {
    next(err);
  }
}
