/* Pemilih sumber data: DB_SOURCE=turso -> Turso, selain itu Google Sheets.
 * Kedua adapter punya interface identik (lihat lib/sheets.js & lib/turso.js),
 * jadi logika bisnis tidak berubah saat sumber data diganti. */
/* Lazy import: jalur turso tidak menarik googleapis (lib/sheets.js),
 * jadi di VPS tanpa node_modules googleapis tetap jalan. */
const impl = process.env.DB_SOURCE === 'turso'
  ? await import('./turso.js')
  : await import('./sheets.js');

export const getDb = impl.getDb;
export const trackSpreadsheet = impl.trackSpreadsheet;
export const flushAll = impl.flushAll;
export const getSheetsClient = impl.getSheetsClient;
export const withRetry = impl.withRetry;
export const spreadsheetId = impl.spreadsheetId;
