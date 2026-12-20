import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { redactString } from "../security/redactor.js";

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: "validation_error",
      message: "Request validation failed.",
      details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
    return;
  }

  if (err && typeof err === "object") {
    const e = err as { type?: string; status?: number; statusCode?: number };
    if (e.type === "entity.too.large" || e.status === 413 || e.statusCode === 413) {
      res.status(413).json({
        error: "payload_too_large",
        message: "Request payload exceeds the allowed size limit (6 MB for images, 256 KB for JSON).",
      });
      return;
    }
    if (e.type === "entity.parse.failed" || (err instanceof SyntaxError && e.status === 400)) {
      res.status(400).json({
        error: "invalid_json",
        message: "Malformed JSON request body.",
      });
      return;
    }
  }

  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: err.code,
      message: redactString(err.message),
    });
    return;
  }

  const rawMsg = err instanceof Error ? err.message : "Unexpected server error";
  console.error("[errorHandler]", redactString(rawMsg));
  res.status(500).json({
    error: "internal_error",
    message: "An unexpected error occurred while processing the request.",
  });
}
