/**
 * A very small PDF writer (PH-63): A4 pages, the two standard Helvetica fonts, text and lines.
 * The repo has no PDF library, and a tax invoice needs only a table of text, so this avoids a new
 * dependency. Text is written in WinAnsi (Latin-1): a character outside it, such as Devanagari,
 * is printed as `?` (see `toWinAnsi`). Swap this for a library with Unicode fonts when invoices
 * must carry Hindi names. Nothing here logs or keeps the text.
 */

export const PAGE_WIDTH = 595.28;
export const PAGE_HEIGHT = 841.89;

/** Replaces what Helvetica (WinAnsi) cannot print. The rupee sign becomes `Rs.`. */
export function toWinAnsi(text: string): string {
  let out = '';
  for (const ch of text.replace(/₹/g, 'Rs.')) {
    const code = ch.codePointAt(0)!;
    // Control characters become spaces; Latin-1 stays; anything else is a question mark.
    out += code < 32 ? ' ' : code <= 255 ? ch : '?';
  }
  return out;
}

const escape = (s: string): string => s.replace(/[\\()]/g, (c) => '\\' + c);

// Glyph widths of Helvetica in 1/1000 em for the characters invoices use most; others use a mean.
const WIDTHS: Record<string, number> = {
  ' ': 278,
  '.': 278,
  ',': 278,
  ':': 278,
  ';': 278,
  '/': 278,
  '-': 333,
  '(': 333,
  ')': 333,
  '%': 889,
  '+': 584,
  '0': 556,
  '1': 556,
  '2': 556,
  '3': 556,
  '4': 556,
  '5': 556,
  '6': 556,
  '7': 556,
  '8': 556,
  '9': 556,
  i: 222,
  l: 222,
  j: 222,
  t: 278,
  f: 278,
  I: 278,
  r: 333,
  m: 833,
  w: 722,
  W: 944,
  M: 833,
};
const BOLD_EXTRA = 1.06;

/** Width of `text` in points, close enough to right-align numbers and centre headings. */
export function textWidth(text: string, size: number, bold = false): number {
  let units = 0;
  for (const ch of toWinAnsi(text)) {
    units += WIDTHS[ch] ?? (ch >= 'A' && ch <= 'Z' ? 667 : 520);
  }
  return (units / 1000) * size * (bold ? BOLD_EXTRA : 1);
}

export interface TextOptions {
  size?: number;
  bold?: boolean;
  /** `x` is the left edge (default), the right edge, or the centre. */
  align?: 'left' | 'right' | 'center';
}

/** Draws on a page with the origin at the top left, in points (y grows downward). */
class Page {
  readonly ops: string[] = [];

  text(x: number, y: number, text: string, o: TextOptions = {}): void {
    const size = o.size ?? 9;
    const w = textWidth(text, size, o.bold);
    const left = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
    this.ops.push(
      `BT /${o.bold ? 'F2' : 'F1'} ${size} Tf ${left.toFixed(2)} ${(PAGE_HEIGHT - y).toFixed(2)} Td (${escape(toWinAnsi(text))}) Tj ET`,
    );
  }

  line(x1: number, y1: number, x2: number, y2: number, width = 0.5): void {
    this.ops.push(
      `${width} w ${x1.toFixed(2)} ${(PAGE_HEIGHT - y1).toFixed(2)} m ${x2.toFixed(2)} ${(PAGE_HEIGHT - y2).toFixed(2)} l S`,
    );
  }
}

export class SimplePdf {
  readonly pages: Page[] = [];

  addPage(): Page {
    const p = new Page();
    this.pages.push(p);
    return p;
  }

  /** The finished file. */
  build(title: string): Buffer {
    const pages = this.pages.length > 0 ? this.pages : [new Page()];
    const objects: string[] = [];
    // 1 catalog, 2 page tree, 3 and 4 the fonts, 5 the info, then a page and a content stream each.
    const kids = pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ');
    objects.push('<< /Type /Catalog /Pages 2 0 R >>');
    objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
    objects.push(
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    );
    objects.push(
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    );
    objects.push(`<< /Title (${escape(toWinAnsi(title))}) /Producer (Doqto) >>`);
    pages.forEach((p, i) => {
      const content = p.ops.join('\n');
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
          `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`,
      );
      objects.push(
        `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
      );
    });

    let out = '%PDF-1.4\n';
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(Buffer.byteLength(out, 'latin1'));
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
  }
}

/** The strings drawn in a PDF made by `SimplePdf`, in order. For tests and checks, not for parsing other PDFs. */
export function pdfStrings(pdf: Buffer): string[] {
  const text = pdf.toString('latin1');
  return [...text.matchAll(/\((?:\\.|[^\\)])*\) Tj/g)].map((m) =>
    m[0].slice(1, -4).replace(/\\([\\()])/g, '$1'),
  );
}
