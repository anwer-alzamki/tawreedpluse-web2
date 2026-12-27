import { BadRequestException, StreamableFile } from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import ExcelJS from 'exceljs';

export type ExportFormat = 'csv' | 'xlsx';
export interface Column<T> {
  header: string;
  value: (row: T) => string | number | boolean | null | undefined | Date;
  width?: number;
}

/** Neutralise spreadsheet formula injection (cells starting with = + - @). */
function safeCell(v: unknown): string | number | boolean | Date | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' || typeof v === 'boolean' || v instanceof Date) return v;
  const s = String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export async function buildExport<T>(rows: T[], columns: Column<T>[], format: ExportFormat, baseName: string): Promise<StreamableFile> {
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SHELY';
    const ws = wb.addWorksheet(baseName.slice(0, 31));
    ws.columns = columns.map((c) => ({ header: c.header, key: c.header, width: c.width ?? Math.max(12, c.header.length + 4) }));
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFCE8EF' } };
    for (const r of rows) ws.addRow(columns.map((c) => safeCell(c.value(r))));
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="${baseName}-${stamp}.xlsx"`,
    });
  }
  const csv = stringify([columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => {
    const v = safeCell(c.value(r));
    return v instanceof Date ? v.toISOString() : v;
  }))], { cast: { boolean: (b) => (b ? 'true' : 'false') } });
  // BOM so Excel opens UTF-8 (Arabic) correctly
  return new StreamableFile(Buffer.from('﻿' + csv, 'utf8'), {
    type: 'text/csv; charset=utf-8',
    disposition: `attachment; filename="${baseName}-${stamp}.csv"`,
  });
}

/** Parses an uploaded CSV or XLSX into header-keyed records (max 5,000 rows). */
export async function parseTabular(file: { buffer: Buffer; originalname: string }): Promise<Record<string, string>[]> {
  const name = file.originalname.toLowerCase();
  let rows: Record<string, string>[];
  if (name.endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(file.buffer as unknown as ArrayBuffer);
    } catch {
      throw new BadRequestException('Could not read the Excel file');
    }
    const ws = wb.worksheets[0];
    if (!ws) throw new BadRequestException('Workbook has no sheets');
    const headers: string[] = [];
    ws.getRow(1).eachCell((cell, col) => (headers[col] = String(cell.text ?? '').trim()));
    rows = [];
    ws.eachRow((row, idx) => {
      if (idx === 1) return;
      const rec: Record<string, string> = {};
      headers.forEach((h, col) => {
        if (h) rec[h] = String(row.getCell(col).text ?? '').trim();
      });
      if (Object.values(rec).some((v) => v !== '')) rows.push(rec);
    });
  } else if (name.endsWith('.csv')) {
    try {
      rows = parse(file.buffer.toString('utf8').replace(/^\uFEFF/, ''), { columns: true, skip_empty_lines: true, trim: true });
    } catch (e) {
      throw new BadRequestException(`Invalid CSV: ${(e as Error).message}`);
    }
  } else {
    throw new BadRequestException('Upload a .csv or .xlsx file');
  }
  if (rows.length > 5000) throw new BadRequestException('Imports are limited to 5,000 rows per file');
  return rows;
}
