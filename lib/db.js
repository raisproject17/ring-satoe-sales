/* Pemilih sumber data: DB_SOURCE=turso -> Turso, selain itu Google Sheets.
 * Kedua adapter punya interface identik (lihat lib/sheets.js & lib/turso.js),
 * jadi logika bisnis tidak berubah saat sumber data diganti. */
import * as sheets from './sheets.js';
import * as turso from './turso.js';

const impl = process.env.DB_SOURCE === 'turso' ? turso : sheets;

export const getDb = impl.getDb;
export const trackSpreadsheet = impl.trackSpreadsheet;
export const flushAll = impl.flushAll;
export const getSheetsClient = impl.getSheetsClient;
export const withRetry = impl.withRetry;
export const spreadsheetId = impl.spreadsheetId;
