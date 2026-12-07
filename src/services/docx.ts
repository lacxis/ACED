import { unzipSync, strFromU8 } from 'fflate';
import type { KpiRow } from '@/types';

export interface ParsedAppraisal {
  kpis: KpiRow[];
  position?: string;
  qualification?: string;
  yearsInPosition?: string;
  period?: string;
}

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function cellText(tc: Element): string {
  return Array.from(tc.getElementsByTagNameNS(W, 't')).map((t) => t.textContent ?? '').join('').replace(/\s+/g, ' ').trim();
}

/** Parse an ACED appraisal .docx: pull the Section-2 KPI rows and basic personal fields. */
export async function parseAppraisalDocx(file: File): Promise<ParsedAppraisal> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const files = unzipSync(buf);
  const docXml = files['word/document.xml'];
  if (!docXml) throw new Error('This does not look like a Word document.');
  const xml = strFromU8(docXml);
  const doc = new DOMParser().parseFromString(xml, 'application/xml');

  // --- KPI table: the one whose header mentions the performance indicators ---
  const kpis: KpiRow[] = [];
  const tables = Array.from(doc.getElementsByTagNameNS(W, 'tbl'));
  const kpiTable = tables.find((t) => /KEY PERFORMANCE INDICATORS/i.test(t.textContent ?? ''));
  if (kpiTable) {
    for (const tr of Array.from(kpiTable.getElementsByTagNameNS(W, 'tr'))) {
      const cells = Array.from(tr.children).filter((c) => c.localName === 'tc').map((c) => cellText(c as Element));
      if (cells.length < 4) continue;
      if (!/^\d+$/.test(cells[0])) continue;         // data rows start with an S/N number
      const [, kra, kpi, target] = cells;
      if (kra || kpi) kpis.push({ kra, kpi, target: target ?? '' });
    }
  }

  // --- Personal fields (best-effort, from the whole document text) ---
  const text = (doc.getElementsByTagNameNS(W, 'body')[0]?.textContent ?? '').replace(/\s+/g, ' ');
  const grab = (re: RegExp) => (text.match(re)?.[1] ?? '').trim();
  const position = grab(/Present Position\/Job Title:\s*([^]*?)(?:Years\/months|Highest|Period|$)/i);
  const qualification = grab(/Highest Qualification:\s*([^]*?)(?:Present Position|Period|$)/i);
  const yearsInPosition = grab(/Years\/months in present position:\s*([^]*?)(?:Period being appraised|$)/i);
  const period = grab(/Period being appraised:\s*([^]*?)(?:For all grading|$)/i);

  return { kpis, position, qualification, yearsInPosition, period };
}
