/**
 * CLI runner for the 5 Q/A gold-set evaluation against a running server.
 * Usage: npm run eval (expects server at http://localhost:3000 or EVAL_BASE_URL)
 */
const baseUrl = process.env.EVAL_BASE_URL || "http://localhost:3000";

async function main() {
  console.log(`Running 5 Q/A gold-set evaluation against ${baseUrl}/api/eval ...`);
  const res = await fetch(`${baseUrl}/api/eval`, { method: "POST" });
  if (!res.ok) {
    console.error(`Eval failed with HTTP ${res.status}:`, await res.text());
    process.exit(1);
  }
  const summary = await res.json();
  console.log("\n=== Summary ===");
  console.log(`Success Rate       : ${(summary.successRate * 100).toFixed(0)}% (${summary.passedCases}/${summary.totalCases})`);
  console.log(`Retrieval Recall@k : ${(summary.retrievalRecallAtK * 100).toFixed(0)}%`);
  console.log(`Rerank Hit@1       : ${(summary.rerankHitRate * 100).toFixed(0)}%`);
  console.log(`Avg Keyword Recall : ${(summary.avgKeywordRecall * 100).toFixed(0)}%`);
  console.log(`Citation Rate      : ${(summary.citationRate * 100).toFixed(0)}%`);
  console.log(`No-Answer Accuracy : ${(summary.noAnswerAccuracy * 100).toFixed(0)}%`);
  console.log(`Avg Latency        : ${summary.avgLatencyMs} ms`);
  console.log("\n=== Per-Question ===");
  for (const r of summary.results) {
    console.log(
      `[${r.passed ? "PASS" : "FAIL"}] ${r.id} | ${r.question} | top=${r.topSource || "none"} (${r.topRerankScore ?? 0}) | kw=${(r.keywordRecall * 100).toFixed(0)}% | ${r.latencyMs}ms`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
