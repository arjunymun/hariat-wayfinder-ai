import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EvalCaseSchema } from "@hariat/shared";
import { runMigrations } from "../backend/src/db/migrate.js";
import { closeDb } from "../backend/src/db/pool.js";
import { executeEvalSuite } from "../backend/src/services/evalRunner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CASES_PATH = path.resolve(__dirname, "cases.json");
const OUT_MD = path.resolve(__dirname, "../docs/evaluation-results.md");
const OUT_CSV = path.resolve(__dirname, "../docs/evaluation-results.csv");

function csvEscape(v: unknown): string {
  const s = String(v ?? "");
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function main() {
  await runMigrations();
  const rawCases = JSON.parse(fs.readFileSync(CASES_PATH, "utf8")) as unknown[];
  const cases = rawCases.map((c) => EvalCaseSchema.parse(c));

  const summary = await executeEvalSuite(cases);

  // Generate CSV deliverable
  const header = [
    "case_id",
    "category",
    "title",
    "adversarial",
    "result",
    "expected_outcome",
    "actual_outcome",
    "tool_call_correctness",
    "clarification_quality",
    "latency_ms",
    "estimated_cost_usd",
    "failure_reason",
  ].join(",");

  const rows = summary.results.map((r) =>
    [
      r.caseId,
      r.category,
      r.title,
      r.adversarial,
      r.passed ? "PASS" : "FAIL",
      r.expectedOutcome,
      r.actualOutcome,
      r.toolCallCorrectness,
      r.clarificationQuality ?? "",
      r.latencyMs,
      r.estimatedCostUsd,
      r.failureReason ?? "",
    ]
      .map(csvEscape)
      .join(","),
  );

  fs.mkdirSync(path.dirname(OUT_MD), { recursive: true });
  fs.writeFileSync(OUT_CSV, [header, ...rows].join("\n") + "\n", "utf8");

  // Generate Markdown report deliverable
  const md = [
    `# Evaluation Results — Hariat Wayfinder`,
    ``,
    `> Generated automatically by \`npm run eval\` (\`evals/runner.ts\`) on ${summary.createdAt}.`,
    ``,
    `## Run Summary`,
    ``,
    `| Metric | Value |`,
    `| :--- | :--- |`,
    `| Run ID | \`${summary.runId}\` |`,
    `| Prompt Version | \`${summary.promptVersion}\` |`,
    `| LLM Provider | \`${summary.llmProvider}\` |`,
    `| Maps Provider (Eval) | \`${summary.mapsProvider}\` |`,
    `| Task Success Rate | **${summary.passedCases}/${summary.totalCases} (${(summary.passRate * 100).toFixed(1)}%)** |`,
    `| Avg Tool-Call Correctness | **${(summary.avgToolAccuracy * 100).toFixed(1)}%** |`,
    `| Failure Rate | ${(summary.failureRate * 100).toFixed(1)}% |`,
    `| Avg End-to-End Latency | ${summary.avgLatencyMs} ms |`,
    `| Total Estimated Cost | $${summary.totalEstimatedCostUsd.toFixed(6)} |`,
    ``,
    `## Test Cases (${summary.totalCases} Cases — Including Adversarial, RAG & Edge Cases)`,
    ``,
    `| ID | Category | Adversarial | Test Case | Expected Outcome | Actual Outcome | Tool Acc. | Latency | Result |`,
    `| :--- | :--- | :---: | :--- | :--- | :--- | :---: | :---: | :---: |`,
    ...summary.results.map(
      (r) =>
        `| \`${r.caseId}\` | \`${r.category}\` | ${r.adversarial ? "Yes" : "No"} | ${r.title} | ${r.expectedOutcome} | \`${r.actualOutcome}\` | ${(r.toolCallCorrectness * 100).toFixed(0)}% | ${r.latencyMs}ms | ${r.passed ? "**PASS**" : `**FAIL** (${r.failureReason})`} |`,
    ),
    ``,
    `## Notes & Honest Scope`,
    ``,
    `- Automated CI evaluation uses \`LLM_PROVIDER=deterministic\` and \`MAPS_PROVIDER=fixture\` so regression checks are reproducible, zero-cost, and free from public OpenStreetMap rate-limit flakes.`,
    `- Live runtime supports free **Google Gemini**, **Groq / OpenRouter / Ollama** (\`openai-compatible\`), and live **OpenStreetMap** (Photon + Nominatim + OSRM).`,
    `- CSV export: [evaluation-results.csv](./evaluation-results.csv)`,
    ``,
  ].join("\n");

  fs.writeFileSync(OUT_MD, md, "utf8");

  console.log(
    `[eval] runId=${summary.runId} passed=${summary.passedCases}/${summary.totalCases} avgLatency=${summary.avgLatencyMs}ms toolAcc=${(summary.avgToolAccuracy * 100).toFixed(1)}%`,
  );

  await closeDb();

  if (summary.failedCases > 0) {
    console.error(`[eval] FAILED ${summary.failedCases} case(s). See docs/evaluation-results.md`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[eval] fatal error:", err);
  process.exit(1);
});
