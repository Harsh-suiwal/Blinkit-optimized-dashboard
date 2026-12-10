/**
 * Modern look (Dec 2026): opens a finished report (the HTML from renderReport) on its own in a new browser tab,
 * pages one under the other on a grey background like a PDF viewer, and opens the browser's print window there,
 * where "Save as PDF" keeps the landscape pages with no margins (the report's own @page rule).
 */
export function openReportWindow(reportHtml: string, fileName: string, print = true): boolean {
  const doc = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeText(fileName)}</title>`
    + '<style>html,body{margin:0;background:#525659}body{padding:24px 0}@media print{html,body{background:none;padding:0}}</style>'
    + `</head><body>${reportHtml}</body></html>`;
  const url = URL.createObjectURL(new Blob([doc], { type: 'text/html' }));
  const win = window.open(url, '_blank');
  if (!win) { URL.revokeObjectURL(url); return false; }
  win.addEventListener('load', () => {
    if (print) setTimeout(() => win.print(), 300);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
  return true;
}

/** "Oicia-Blinkit-report-Sep-Dec-2026": safe for a file name. */
export function reportFileName(brand: string, period: string): string {
  return `${brand}-Blinkit-report-${period}`.replace(/[^\w-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

function escapeText(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
}
