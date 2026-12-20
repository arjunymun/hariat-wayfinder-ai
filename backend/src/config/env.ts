import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  FRONTEND_ORIGIN: z.string().default("http://localhost:5173"),

  DATABASE_URL: z.string().optional().default(""),
  DB_MODE: z.enum(["auto", "postgres", "pglite"]).default("auto"),
  PGLITE_DATA_DIR: z.string().default(".pglite"),

  LLM_PROVIDER: z.enum(["gemini", "openai-compatible", "deterministic"]).default("deterministic"),
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().default("gemini-3.5-flash-lite"),

  LLM_API_KEY: z.string().optional().default(""),
  LLM_BASE_URL: z.string().default("https://api.groq.com/openai/v1"),
  LLM_MODEL: z.string().default("llama-3.3-70b-versatile"),

  AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(10000),
  AI_MAX_STEPS: z.coerce.number().int().min(1).max(12).default(6),

  MAPS_PROVIDER: z.enum(["osm", "google", "fixture"]).default("osm"),
  GOOGLE_MAPS_API_KEY: z.string().optional().default(""),
  OSM_USER_AGENT: z.string().default("HariatWayfinder/1.0 (https://github.com/arjunymun/hariat-wayfinder-ai)"),

  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
  HISTORY_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  OFF_ROUTE_THRESHOLD_METERS: z.coerce.number().min(20).max(2000).default(120),
});

export type AppConfig = z.infer<typeof EnvSchema>;

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (!cachedConfig) {
    cachedConfig = EnvSchema.parse(process.env);
  }
  return cachedConfig;
}

export function resetConfigForTests(): void {
  cachedConfig = null;
}
