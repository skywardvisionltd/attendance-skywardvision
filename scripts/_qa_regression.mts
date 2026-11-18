/**
 * Phase 4, Part 13: every non-browser suite in one run.
 *
 * Each script exits non-zero on its first failure, so the loop keeps going and reports the whole
 * picture at the end rather than the first bad news only. Nothing here touches Chrome — these are
 * the HTTP, database and document suites, and they write into the real Neon branch the way they
 * always have.
 *
 * One run at a time. The suites share the live rows — a gate password the admin-screen run leaves
 * on an employee makes the public-page run report that the biography has vanished — so two
 * overlapping processes produce failures neither of them caused.
 */
import { spawn } from "node:child_process";
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const suites = process.env.QA_SUITES
  ? process.env.QA_SUITES.split(",")
  : [
      "_test_qr",
      "_test_attendance",
      "_test_exports",
      "_test_daily",
      "_test_employee_history",
      "_test_reports",
      "_test_monthly_record",
      "_test_monthly_record_http",
      "_test_account",
      "_test_departments_settings",
      "_test_deletions",
      "_test_face_flow",
      "_test_face_pipeline",
      "_test_face_http",
      "_qa_public_pages",
      "_qa_public_downloads",
      "_qa_admin_screens",
      "_qa_phase4_docs",
      "_qa_db_integrity",
    ];

const results: { name: string; code: number; seconds: number }[] = [];

for (const name of suites) {
  const started = Date.now();
  const code = await new Promise<number>((resolve) => {
    const child = spawn(
      process.execPath,
      ["./node_modules/tsx/dist/cli.mjs", `scripts/${name}.mts`],
      {
        stdio: "inherit",
        env: { ...process.env, NODE_OPTIONS: "--conditions=react-server" },
      },
    );
    child.on("exit", (exitCode) => resolve(exitCode ?? 1));
  });
  results.push({ name, code, seconds: Math.round((Date.now() - started) / 1000) });
  console.log(`\n=== ${name}: ${code === 0 ? "PASS" : `FAIL (exit ${code})`} in ${results.at(-1)!.seconds}s ===\n`);
}

const failed = results.filter((run) => run.code !== 0);
console.log(
  `${results.length} suites run, ${results.length - failed.length} passed${
    failed.length ? `, failed: ${failed.map((run) => run.name).join(", ")}` : ""
  }`,
);
process.exit(failed.length ? 1 : 0);
