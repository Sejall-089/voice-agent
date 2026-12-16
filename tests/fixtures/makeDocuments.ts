import { createHash } from "node:crypto";
import JSZip from "jszip";

// M43c. Real small documents made from bytes in the test, never read from anyone's files, so the reader's
// tests run the REAL pdfjs-dist and mammoth (CLAUDE.md: a fake must never be more lenient than the real thing).

// A PDF with one page per entry: a string is that page's text (Helvetica, which every PDF reader has built
// in), null is a page with no text at all (a grey box, as a scan's page carries no text layer).
// `userPassword` encrypts it (standard security handler, revision 2, 40-bit RC4), so opening it needs that
// password: pdfjs then throws its own PasswordException.
export function makePdf(pages: (string | null)[], userPassword?: string): Buffer {
  const id = "0123456789abcdef0123456789abcdef";
  const crypt = userPassword === undefined ? null : encryption(userPassword, Buffer.from(id, "hex"));
  const objects: string[] = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  const fontId = 3 + pages.length * 2;
  pages.forEach((text, i) => {
    const escaped = text?.replace(/[\\()]/g, (c) => `\\${c}`);
    let stream = text === null ? "0.6 g 72 72 468 648 re f" : `BT /F1 14 Tf 72 700 Td (${escaped}) Tj ET`;
    const objectNumber = 4 + i * 2;
    if (crypt !== null) stream = crypt.encrypt(objectNumber, Buffer.from(stream, "latin1")).toString("latin1");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${objectNumber} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
  });
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  if (crypt !== null) objects.push(crypt.dictionary);
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  const encrypt = crypt === null ? "" : ` /Encrypt ${objects.length} 0 R`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /ID [<${id}> <${id}>]${encrypt} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

// The PDF standard's password padding (ISO 32000-1, 7.6.3.3).
const PAD = Buffer.from("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A", "hex");
const padded = (password: string): Buffer => Buffer.concat([Buffer.from(password, "latin1"), PAD]).subarray(0, 32);
const md5 = (...parts: Buffer[]): Buffer => {
  const hash = createHash("md5");
  for (const part of parts) hash.update(part);
  return hash.digest();
};

function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 255;
    [s[i], s[j]] = [s[j]!, s[i]!];
  }
  const out = Buffer.alloc(data.length);
  let a = 0;
  j = 0;
  for (let n = 0; n < data.length; n++) {
    a = (a + 1) & 255;
    j = (j + s[a]!) & 255;
    [s[a], s[j]] = [s[j]!, s[a]!];
    out[n] = data[n]! ^ s[(s[a]! + s[j]!) & 255]!;
  }
  return out;
}

// Revision 2: a 5-byte file key (algorithms 2, 3 and 4 of the standard), each object keyed by its number.
function encryption(userPassword: string, id: Buffer): { dictionary: string; encrypt: (objectNumber: number, data: Buffer) => Buffer } {
  const owner = rc4(md5(padded("owner-secret")).subarray(0, 5), padded(userPassword));
  const permissions = -4;
  const p = Buffer.alloc(4);
  p.writeInt32LE(permissions);
  const key = md5(padded(userPassword), owner, p, id).subarray(0, 5);
  const user = rc4(key, PAD);
  const hex = (b: Buffer): string => `<${b.toString("hex")}>`;
  return {
    dictionary: `<< /Filter /Standard /V 1 /R 2 /O ${hex(owner)} /U ${hex(user)} /P ${permissions} >>`,
    encrypt: (objectNumber, data) => {
      const objectKey = Buffer.concat([key, Buffer.from([objectNumber & 255, (objectNumber >> 8) & 255, (objectNumber >> 16) & 255, 0, 0])]);
      return rc4(md5(objectKey).subarray(0, 10), data);
    },
  };
}

// A minimal .docx: one paragraph per entry, in the WordprocessingML a real one carries.
export async function makeDocx(paragraphs: string[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  const body = paragraphs.map((p) => `<w:p><w:r><w:t>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</w:t></w:r></w:p>`).join("");
  zip.file(
    "word/document.xml",
    `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}
