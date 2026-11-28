// Text extraction for uploaded study material: PDF (pdftotext), DOCX, PPTX, TXT/MD. Images are passed to the AI as-is.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { unzipSync, strFromU8 } from 'fflate';

const run = promisify(execFile);

const decode = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&');

function docxText(buf) {
  const files = unzipSync(new Uint8Array(buf), { filter: (f) => f.name === 'word/document.xml' });
  const xml = strFromU8(files['word/document.xml'] || new Uint8Array());
  return decode(xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/\n{3,}/g, '\n\n').trim();
}

function pptxText(buf) {
  const files = unzipSync(new Uint8Array(buf), { filter: (f) => /^ppt\/(slides|notesSlides)\/\w+\d+\.xml$/.test(f.name) });
  const num = (n) => Number(n.match(/(\d+)\.xml$/)[1]);
  const slides = Object.keys(files).filter((n) => n.startsWith('ppt/slides/')).sort((a, b) => num(a) - num(b));
  const out = [];
  for (const name of slides) {
    const xml = strFromU8(files[name]);
    const paras = xml.split(/<\/a:p>/).map((p) => decode((p.match(/<a:t>([^<]*)<\/a:t>/g) || []).map((t) => t.slice(5, -6)).join(''))).filter((s) => s.trim());
    const notesName = `ppt/notesSlides/notesSlide${num(name)}.xml`;
    let notes = '';
    if (files[notesName]) {
      notes = decode((strFromU8(files[notesName]).match(/<a:t>([^<]*)<\/a:t>/g) || []).map((t) => t.slice(5, -6)).join(' ')).trim();
    }
    out.push(`## Slide ${num(name)}\n${paras.join('\n')}${notes && !/^\d+$/.test(notes) ? `\nNotes: ${notes}` : ''}`);
  }
  return out.join('\n\n');
}

async function pdfText(buf) {
  const tmp = path.join(os.tmpdir(), `turf-${crypto.randomBytes(6).toString('hex')}.pdf`);
  await fs.writeFile(tmp, buf);
  try {
    const { stdout } = await run('pdftotext', ['-layout', '-enc', 'UTF-8', tmp, '-'], { maxBuffer: 50 * 1024 * 1024, timeout: 60000 });
    return stdout.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  } finally {
    fs.unlink(tmp).catch(() => {});
  }
}

const MIME = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', txt: 'text/plain', md: 'text/markdown',
};

/**
 * @returns {{text:string, files:{mime,base64}[], kind:string}}
 * `files` holds the original when the AI should read it directly (images, scanned PDFs).
 */
export async function extract(filename, buf) {
  const ext = (filename.split('.').pop() || '').toLowerCase();
  if (ext === 'docx') return { kind: 'docx', text: docxText(buf), files: [] };
  if (ext === 'pptx') return { kind: 'pptx', text: pptxText(buf), files: [] };
  if (ext === 'txt' || ext === 'md') return { kind: ext, text: buf.toString('utf8'), files: [] };
  if (ext === 'pdf') {
    let text = '';
    try { text = await pdfText(buf); } catch (e) { console.error('[extract] pdftotext failed:', e.message); }
    // Scanned or image-only PDF: let the AI read the pages itself.
    if (text.replace(/\s/g, '').length < 200) return { kind: 'pdf-scan', text: '', files: [{ mime: MIME.pdf, base64: buf.toString('base64') }] };
    return { kind: 'pdf', text, files: [] };
  }
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return { kind: 'image', text: '', files: [{ mime: MIME[ext], base64: buf.toString('base64') }] };
  throw new Error('Unsupported file type. Use PDF, DOCX, PPTX, TXT, MD or a photo (PNG/JPG).');
}

export { docxText, pptxText, pdfText };
