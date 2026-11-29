/**
 * A small CSV reader and writer for the product import (PH-17). Reads RFC 4180: quoted cells may
 * hold commas, doubled quotes and line breaks; lines end in CRLF, LF or CR; a UTF-8 byte order
 * mark is dropped. Nothing here logs or keeps the cells.
 */

/** Rows of cells. Empty lines come back as a row with one empty cell. */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let atCellStart = true;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += c;
      }
      continue;
    }
    if (c === '"' && atCellStart) {
      quoted = true;
      atCellStart = false;
    } else if (c === ',') {
      row.push(cell);
      cell = '';
      atCellStart = true;
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      atCellStart = true;
    } else {
      cell += c;
      atCellStart = false;
    }
  }
  if (quoted) throw new CsvError('A quoted cell is not closed');
  // A last line without a line break; a file that ends in a line break adds no extra row.
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export class CsvError extends Error {}

/** Characters that make a spreadsheet read a cell as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

/** True when a text cell starts like a formula (`=`, `+`, `-`, `@`, tab or carriage return). */
export function startsLikeFormula(cell: string): boolean {
  return FORMULA_START.test(cell);
}

/** For export: a leading quote keeps a spreadsheet from running a text cell as a formula. */
export function neutraliseFormula(cell: string): string {
  return startsLikeFormula(cell) ? "'" + cell : cell;
}

function quote(cell: string): string {
  return /[",\r\n]/.test(cell) ? '"' + cell.replace(/"/g, '""') + '"' : cell;
}

/** Writes rows as CSV with CRLF line ends. Text cells are made formula-safe; pass numbers as-is. */
export function toCsv(rows: readonly (readonly (string | number)[])[]): string {
  return (
    rows
      .map((r) =>
        r.map((c) => quote(typeof c === 'number' ? String(c) : neutraliseFormula(c))).join(','),
      )
      .join('\r\n') + '\r\n'
  );
}
