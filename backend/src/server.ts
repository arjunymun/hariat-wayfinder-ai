import { createApp } from "./app.js";
import { getConfig } from "./config/env.js";
import { runMigrations } from "./db/migrate.js";

async function start() {
  const cfg = getConfig();
  const mig = await runMigrations();
  console.log(
    `[db] ready mode=${mig.dbMode} appliedMigrations=${mig.applied.length ? mig.applied.join(",") : "up-to-date"}`,
  );

  const app = createApp();
  app.listen(cfg.PORT, () => {
    console.log(
      `[server] Hariat Wayfinder API listening on http://localhost:${cfg.PORT} | llm=${cfg.LLM_PROVIDER} | maps=${cfg.MAPS_PROVIDER}`,
    );
  });
}

start().catch((err) => {
  console.error("[server] fatal startup error:", err);
  process.exit(1);
});
