import { PRIORITIES, TICKET_TYPES, type Priority, type TicketType } from "@ticketing/shared";
import type { ImportRow } from "./api";

/** Minimal RFC 4180 parser: quoted fields, escaped quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') (cell += '"', i++);
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") (row.push(cell), (cell = ""));
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

/** Spreadsheet exports prefix risky cells with an apostrophe; drop it when importing back. */
const unquote = (v: string) => (/^'[=+\-@]/.test(v) ? v.slice(1) : v);

export function csvToImportRows(text: string): { rows: ImportRow[]; skipped: number } {
  const [head, ...body] = parseCsv(text);
  if (!head) return { rows: [], skipped: 0 };
  const col = (name: string) => head.findIndex((h) => h.trim().toLowerCase().replace(/[\s_-]/g, "") === name);
  const idx = {
    title: col("title"),
    description: col("description"),
    type: col("type"),
    priority: col("priority"),
    labels: col("labels"),
    due: col("duedate"),
    sprint: col("sprint"),
  };
  if (idx.title < 0) throw new Error('The CSV needs a "title" column');
  const get = (r: string[], i: number) => (i >= 0 ? unquote((r[i] ?? "").trim()) : "");

  const rows: ImportRow[] = [];
  let skipped = 0;
  for (const r of body) {
    const title = get(r, idx.title);
    if (title.length < 3) {
      skipped++;
      continue;
    }
    const type = get(r, idx.type).toUpperCase() as TicketType;
    const priority = get(r, idx.priority).toUpperCase() as Priority;
    const due = get(r, idx.due);
    rows.push({
      title: title.slice(0, 255),
      description: get(r, idx.description),
      type: TICKET_TYPES.includes(type) ? type : undefined,
      priority: PRIORITIES.includes(priority) ? priority : undefined,
      labels: get(r, idx.labels).split(/[;,]/).map((l) => l.trim()).filter(Boolean).slice(0, 10),
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null,
      sprint: get(r, idx.sprint) || null,
    });
  }
  return { rows, skipped };
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
