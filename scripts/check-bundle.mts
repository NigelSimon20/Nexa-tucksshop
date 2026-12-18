// Release check (SEC-12): a production build made without the demo settings must contain no demo
// password, no demo sign-in shortcuts and no "Reset demo data". Run after `next build`:
//
//   npm run check:bundle
//
// Fails (exit 1) and names the file if any forbidden text is found.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") {
  console.log("check:bundle skipped: this is a demo build (NEXT_PUBLIC_DEMO_MODE=true)");
  process.exit(0);
}

// Text that must not reach the browser in production.
const clientForbidden = ["demo1234", "Reset demo data", "nexa-demo-db", "nexa-demo-session", "Demo shop"];
// Text that must not be anywhere in the build, server included.
const anywhereForbidden = ["demo1234", ...[process.env.DEMO_PASSWORD, process.env.NEXT_PUBLIC_DEMO_PASSWORD].filter((p): p is string => !!p && p.length >= 8)];

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(js|html|json|rsc|body|txt)$/.test(name)) yield p;
  }
}

const problems: string[] = [];
const scan = (dir: string, words: string[]) => {
  for (const f of files(dir)) {
    const text = readFileSync(f, "utf8");
    for (const w of words) if (text.includes(w)) problems.push(`${f}: contains ${w === process.env.DEMO_PASSWORD || w === process.env.NEXT_PUBLIC_DEMO_PASSWORD ? "the demo password" : JSON.stringify(w)}`);
  }
};
scan(".next/static", clientForbidden);
scan(".next/server", anywhereForbidden);
scan(".next/static", anywhereForbidden);

if (problems.length) {
  console.error("Demo artefacts found in the production build:\n" + problems.join("\n"));
  process.exit(1);
}
console.log("check:bundle: no demo password, demo shortcuts or demo reset in the build");
