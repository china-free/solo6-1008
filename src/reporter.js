function generateReport(results, format) {
  if (format === "json") {
    return generateJsonReport(results);
  }
  return generateTextReport(results);
}

function generateJsonReport(results) {
  const report = {
    timestamp: new Date().toISOString(),
    summary: computeSummary(results),
    results: results.map((r) => ({
      name: r.name,
      method: r.method,
      url: r.url,
      expectedStatus: r.expectedStatus,
      actualStatus: r.actualStatus,
      statusPass: r.statusPass,
      errors: r.errors,
      errorCount: r.errors.length,
      duration: r.duration,
    })),
  };
  return JSON.stringify(report, null, 2);
}

function generateTextReport(results) {
  const lines = [];
  const summary = computeSummary(results);

  lines.push("╔══════════════════════════════════════════════════════════╗");
  lines.push("║          OpenAPI Contract Test Report                   ║");
  lines.push("╚══════════════════════════════════════════════════════════╝");
  lines.push("");

  for (const r of results) {
    const icon = r.errors.length === 0 && r.statusPass ? "✓" : "✗";
    const statusIcon = r.statusPass ? "✓" : "✗";
    lines.push(`  ${icon} ${r.name}`);
    lines.push(`    URL: ${r.url}`);
    lines.push(`    Status: ${statusIcon} expected ${r.expectedStatus}, got ${r.actualStatus}`);

    if (r.errors.length > 0) {
      lines.push(`    Body violations (${r.errors.length}):`);
      for (const err of r.errors) {
        lines.push(`      [${err.rule}] ${err.path}: ${err.message}`);
      }
    }
    lines.push(`    Duration: ${r.duration}ms`);
    lines.push("");
  }

  lines.push("──────────────────────────────────────────────────────────");
  lines.push(`  Total: ${summary.total}  Passed: ${summary.passed}  Failed: ${summary.failed}`);
  lines.push(`  Duration: ${summary.totalDuration}ms`);
  lines.push("──────────────────────────────────────────────────────────");

  return lines.join("\n");
}

function computeSummary(results) {
  const total = results.length;
  let passed = 0;
  let failed = 0;
  let totalDuration = 0;

  for (const r of results) {
    totalDuration += r.duration || 0;
    if (r.statusPass && r.errors.length === 0) {
      passed++;
    } else {
      failed++;
    }
  }

  return { total, passed, failed, totalDuration };
}

module.exports = { generateReport };
