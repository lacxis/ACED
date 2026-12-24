import { exportReport } from '@/services/db';

/** Makes the file on the server and saves it. Returns its name. */
export async function downloadReport(input: Parameters<typeof exportReport>[0]): Promise<string> {
  const { name, csv } = await exportReport(input);
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}
