// Writes text.pdf and text.docx into the folder given, made from bytes by the test fixtures (never her files),
// for scripts/readfile-packaged-recon.mjs. Usage: npx vite-node scripts/make-document-fixtures.ts <dir>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeDocx, makePdf } from "../tests/fixtures/makeDocuments.ts";

const dir = process.argv[2];
if (dir === undefined) {
  console.log("usage: make-document-fixtures.ts <dir>");
  process.exit(2);
}
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "text.pdf"), makePdf(["The first page of a packaged check.", "The second page."]));
writeFileSync(join(dir, "text.docx"), await makeDocx(["A paragraph for the packaged check.", "And another."]));
console.log(`wrote text.pdf and text.docx to ${dir}`);
