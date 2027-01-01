/**
 * Sends a PDF document from a URL, or generates a small sample PDF offline.
 * Usage: >pdf [url] [fileName]
 */
const { sendPdf } = require("../messages");

/** Builds a minimal, valid single-page PDF buffer (no external dependencies). */
function createSamplePdf(text = "Hello from Nexos Bot!") {
  const escaped = String(text).replace(/[()\\]/g, "\\$&");
  const stream = `BT /F1 18 Tf 72 720 Td (${escaped}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];

  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(body));
    body += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefStart = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body, "utf8");
}

module.exports = {
  name: "pdf",
  description: "Send a PDF document (URL or generated sample).",
  usage: "pdf [url] [fileName]",
  createSamplePdf,
  execute: async (sock, from, args = [], context = {}) => {
    const url = args[0] && /^https?:\/\//i.test(args[0]) ? args[0] : null;
    const fileName = url ? args[1] || "document.pdf" : args[0] || "sample.pdf";
    const media = url ? { url } : createSamplePdf();

    await sendPdf(sock, from, media, { fileName, caption: "Here is your PDF 📄", store: context.store });
  },
};
