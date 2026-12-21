import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withDatabase } from "../src/db/client";
import { buildReport } from "../src/reporting/build";
import {
  closedPeriod,
  monthInput,
  previousMonth,
} from "../src/reporting/period";
import { runMonthly } from "../src/reporting/delivery";
async function main() {
  const [flag, month, action = "--dry-run", ...extra] = process.argv.slice(2);
  if (
    flag !== "--month" ||
    extra.length ||
    !["--dry-run", "--recover"].includes(action)
  )
    throw Error("Invalid arguments");
  const now = new Date();
  if (
    !monthInput.safeParse(month).success ||
    month < "2026-12" ||
    month > previousMonth(now)
  ) {
    console.error(
      "Choose a closed Pacific month in YYYY-MM format, starting with December 2026.",
    );
    process.exitCode = 1;
    return;
  }
  const range = closedPeriod(month, now);
  if (action === "--recover") {
    const status = await runMonthly(month, now);
    console.log("Monthly recovery", status);
    if (status === "failed" || status === "review") process.exitCode = 1;
    return;
  }
  const { payload } = await withDatabase((db) =>
    buildReport(db, range, now, true, AbortSignal.timeout(225000)),
  );
  const dir = await mkdtemp(join(tmpdir(), "salted-owner-"));
  for (const format of ["html", "text"] as const)
    await writeFile(
      join(dir, "report." + (format === "html" ? "html" : "txt")),
      payload[format],
      { mode: 0o600, flag: "wx" },
    );
  console.log("Private dry run saved in", dir);
}
void main().catch(() => {
  console.error(
    "Monthly report incomplete. Check the month, configuration and delivery state.",
  );
  process.exitCode = 1;
});
