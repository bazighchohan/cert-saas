#!/usr/bin/env node
/**
 * Post-build security check: scans `.next/static` to confirm that server-only
 * secrets (specifically `SUPABASE_SERVICE_ROLE_KEY` and its runtime value if set)
 * never leak into client-side JavaScript/CSS bundles.
 *
 * Usage:
 *   npm run build && npm run check:secrets
 */
import fs from "node:fs";
import path from "node:path";

const staticDir = path.join(process.cwd(), ".next", "static");

if (!fs.existsSync(staticDir)) {
  console.error(
    `[check:secrets] ERROR: ${staticDir} does not exist. Run "npm run build" first.`,
  );
  process.exit(1);
}

const needles = [
  { label: "env name SUPABASE_SERVICE_ROLE_KEY", value: "SUPABASE_SERVICE_ROLE_KEY" },
  { label: "env name COOKIE_SIGNING_SECRET", value: "COOKIE_SIGNING_SECRET" },
];

const serviceRoleVal = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (serviceRoleVal && serviceRoleVal.length >= 16) {
  needles.push({
    label: "runtime value of SUPABASE_SERVICE_ROLE_KEY",
    value: serviceRoleVal,
  });
}

const cookieSecretVal = process.env.COOKIE_SIGNING_SECRET?.trim();
if (cookieSecretVal && cookieSecretVal.length >= 16) {
  needles.push({
    label: "runtime value of COOKIE_SIGNING_SECRET",
    value: cookieSecretVal,
  });
}

const hits = [];
let filesScanned = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath);
      continue;
    }
    if (!/\.(js|mjs|cjs|css|json|map|txt)$/i.test(entry.name)) {
      continue;
    }
    filesScanned++;
    const content = fs.readFileSync(fullPath, "utf8");
    for (const needle of needles) {
      if (content.includes(needle.value)) {
        hits.push({
          file: path.relative(process.cwd(), fullPath).replace(/\\/g, "/"),
          label: needle.label,
        });
      }
    }
  }
}

walk(staticDir);

if (filesScanned === 0) {
  console.error(
    `[check:secrets] ERROR: Found 0 bundle files in ${staticDir}. Run a complete "npm run build" first.`,
  );
  process.exit(1);
}

if (hits.length > 0) {
  console.error(
    `[check:secrets] FAIL: Found ${hits.length} secret reference(s) in .next/static:`,
  );
  for (const hit of hits) {
    console.error(`  - ${hit.file}: ${hit.label}`);
  }
  process.exit(1);
}

console.log(
  `[check:secrets] PASS: Scanned ${filesScanned} files in .next/static — no service role key or cookie secret found.`,
);
