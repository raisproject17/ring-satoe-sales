/* Adapter Turso (libSQL) — pengganti lib/sheets.js dengan interface IDENTIK.
 *
 * Strategi grid-emulation: spreadsheet disimpan sebagai sel di tabel
 * cells(sheet, r, c, v). Logika bisnis (lib/utils.js, api/*.js) tidak
 * berubah sama sekali; yang berganti hanya tempat data disimpan.
 *
 * Encoding nilai:
 *   'n:<angka>'  -> dibaca kembali sebagai JS number
 *   's:<teks>'   -> dibaca kembali sebagai string (termasuk hasil impor
 *                   FORMATTED_VALUE dari Sheets, verbatim)
 *   sel kosong   -> tidak ada baris di tabel; dibaca sebagai ''
 *
 * Sel formula Sheets terimpor sebagai nilai tampilannya. Turunan S2
 * (GAP/ACV%/TTL/FEE) memang dihitung di kode (recomputeS2Derived_),
 * jadi hasFormula() selalu false di sini dan kode selalu menulis
 * hasil hitungnya — perilaku yang sama dengan sel non-formula di Sheets.
 *
 * Env yang dibutuhkan:
 *   TURSO_URL    (https://<host>.turso.io)
 *   TURSO_TOKEN  (database auth token)
 */

function tursoUrl() {
  const u = process.env.TURSO_URL || '';
  if (!u) throw new Error('Env TURSO_URL belum diisi');
  return u.replace(/^libsql:\/\//, 'https://').replace(/\/$/, '');
}
function tursoToken() {
  const t = process.env.TURSO_TOKEN || '';
  if (!t) throw new Error('Env TURSO_TOKEN belum diisi');
  return t;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/* Retry error transien (jaringan / 5xx). 4xx tidak di-retry. */
export async function withRetry(fn, maxTries = 4) {
  let last;
  for (let i = 0; i < maxTries; i++) {
    try { return await fn(); }
    catch (e) {
      last = e;
      const code = e && e.status;
      if ((code && code >= 400 && code < 500) || i === maxTries - 1) throw e;
      await sleep(500 * Math.pow(2, i) + Math.random() * 300);
    }
  }
  throw last;
}

function argOf(v) {
  if (typeof v === 'number' && Number.isInteger(v)) return { type: 'integer', value: String(v) };
  if (typeof v === 'number') return { type: 'float', value: v };
  return { type: 'text', value: String(v) };
}

function decodeCell(cell) {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer') return parseInt(cell.value, 10);
  if (cell.type === 'float') return parseFloat(cell.value);
  return cell.value;
}

/** Jalankan daftar statement [(sql, args)] dalam satu pipeline HTTP.
 *  Return array hasil per statement: {rows: [[...]], affected}. */
async function pipeline(stmts) {
  const requests = stmts.map(([sql, args]) => ({
    type: 'execute',
    stmt: { sql, args: (args || []).map(argOf) },
  }));
  requests.push({ type: 'close' });
  const res = await withRetry(async () => {
    const r = await fetch(tursoUrl() + '/v2/pipeline', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + tursoToken(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
    });
    if (!r.ok) {
      const e = new Error('Turso HTTP ' + r.status);
      e.status = r.status;
      throw e;
    }
    return r;
  });
  const out = await res.json();
  const results = [];
  for (const r of out.results || []) {
    if (r.type === 'error') throw new Error('Turso SQL error: ' + (r.error && r.error.message || JSON.stringify(r.error)));
    if (r.type === 'ok' && r.response && r.response.type === 'execute') {
      const result = r.response.result;
      results.push({
        rows: (result.rows || []).map(row => row.map(decodeCell)),
        affected: result.affected_row_count || 0,
      });
    }
  }
  return results;
}

function encodeValue(v) {
  if (v instanceof Date && !isNaN(v.getTime())) {
    const y = v.getFullYear(), m = v.getMonth() + 1, d = v.getDate();
    return 's:' + `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  if (typeof v === 'number') return 'n:' + String(v);
  return 's:' + String(v);
}

function decodeValue(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (s.startsWith('n:')) {
    const n = Number(s.slice(2));
    return isNaN(n) ? s.slice(2) : n;
  }
  if (s.startsWith('s:')) return s.slice(2);
  return s;
}

class Sheet {
  constructor(spreadsheet, name) {
    this.spreadsheet = spreadsheet;
    this.name = name;
    this._updates = new Map(); // "r,c" -> encoded value
    this._clears = new Set();  // "r,c"
  }

  /** Terapkan semua write yang di-buffer (dipanggil otomatis sebelum read). */
  async flush() {
    if (this._updates.size === 0 && this._clears.size === 0) return;
    const stmts = [];
    if (this._updates.size) {
      const entries = [...this._updates.entries()];
      const B = 400;
      for (let i = 0; i < entries.length; i += B) {
        const chunk = entries.slice(i, i + B);
        const ph = chunk.map(() => '(?,?,?,?)').join(',');
        const args = [];
        for (const [k, v] of chunk) {
          const [r, c] = k.split(',').map(Number);
          args.push(this.name, r, c, v);
        }
        stmts.push([`INSERT OR REPLACE INTO cells(sheet,r,c,v) VALUES ${ph}`, args]);
      }
    }
    if (this._clears.size) {
      const keys = [...this._clears];
      const B = 400;
      for (let i = 0; i < keys.length; i += B) {
        const chunk = keys.slice(i, i + B);
        const ph = chunk.map(() => '(?,?)').join(',');
        const args = [this.name];
        for (const k of chunk) {
          const [r, c] = k.split(',').map(Number);
          args.push(r, c);
        }
        stmts.push([`DELETE FROM cells WHERE sheet=? AND (r,c) IN (${ph})`, args]);
      }
    }
    await pipeline(stmts);
    this._updates.clear();
    this._clears.clear();
  }

  // ---------- read (1-based, seperti Range Apps Script) ----------
  async getValues(r, c, nr, nc) {
    await this.flush();
    const [res] = await pipeline([[
      'SELECT r,c,v FROM cells INDEXED BY sqlite_autoindex_cells_1 WHERE sheet=? AND r BETWEEN ? AND ? AND c BETWEEN ? AND ?',
      [this.name, r, r + nr - 1, c, c + nc - 1],
    ]]);
    const out = [];
    for (let i = 0; i < nr; i++) out.push(new Array(nc).fill(''));
    for (const [rr, cc, v] of res.rows) {
      out[rr - r][cc - c] = decodeValue(v);
    }
    return out;
  }

  async getValue(r, c) {
    const v = await this.getValues(r, c, 1, 1);
    return v[0][0];
  }

  /** Di Turso tidak ada formula sel; turunan dihitung kode. */
  async hasFormula(r, c) {
    return false;
  }

  async getFormulaFlags(r, c, nr, nc) {
    const out = [];
    for (let i = 0; i < nr; i++) out.push(new Array(nc).fill(false));
    return out;
  }

  /** Nilai satu kolom penuh sebagai array (index 0 = baris 1). */
  async getColumnValues(c) {
    await this.flush();
    const [res] = await pipeline([[
      'SELECT r,v FROM cells WHERE sheet=? AND c=? ORDER BY r',
      [this.name, c],
    ]]);
    if (!res.rows.length) return [];
    const maxR = res.rows[res.rows.length - 1][0];
    const out = new Array(maxR).fill('');
    for (const [rr, v] of res.rows) out[rr - 1] = decodeValue(v);
    return out;
  }

  /** Sel tanggal blok di kolom A saja (range per awalan hari + ISO).
   *  Memakai idx_cells_sheet_c_v: ~80 rows_read vs ~1.750 getColumnValues(1).
   *  Return [[row, nilai], ...] urut baris. */
  async getDateColumn() {
    await this.flush();
    const days = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
    const parts = [];
    const args = [];
    for (const d of days) {
      parts.push('SELECT r,v FROM cells WHERE sheet=? AND c=1 AND v>=? AND v<?');
      args.push(this.name, 's:' + d + ',', 's:' + d + '-');
    }
    parts.push("SELECT r,v FROM cells WHERE sheet=? AND c=1 AND v>='s:2025' AND v<'s:2028'");
    args.push(this.name);
    const [res] = await pipeline([[parts.join(' UNION ALL '), args]]);
    return res.rows.map(([r, v]) => [Number(r), decodeValue(v)]).sort((a, b) => a[0] - b[0]);
  }

  /** Cari baris pertama yang kolom c-nya bernilai salah satu dari values
   *  (nilai ter-encode 's:'/'n:'). Memakai idx_cells_sheet_c_v — tanpa ini
   *  lookup DAKAR membaca 19 ribu baris x 4 kolom per panggilan.
   *  Return nomor baris, atau 0 bila tidak ketemu. */
  async findRowByValue(c, values) {
    await this.flush();
    const ph = values.map(() => '?').join(',');
    const [res] = await pipeline([[
      `SELECT r FROM cells WHERE sheet=? AND c=? AND v IN (${ph}) ORDER BY r LIMIT 1`,
      [this.name, c, ...values],
    ]]);
    return res.rows.length ? Number(res.rows[0][0]) : 0;
  }

  async getLastRow() {
    await this.flush();
    const [res] = await pipeline([[
      'SELECT MAX(r) FROM cells WHERE sheet=? AND c=1',
      [this.name],
    ]]);
    const v = res.rows.length ? res.rows[0][0] : null;
    return v === null || v === undefined ? 0 : Number(v);
  }

  async getMaxRows() {
    return 1000000000; // grid Turso tidak terbatas
  }

  // ---------- write (di-buffer; panggil flush() / otomatis saat read) ----------
  setValue(r, c, v) {
    const k = `${r},${c}`;
    if (v === null || v === undefined || v === '') {
      this._updates.delete(k);
      this._clears.add(k);
      return;
    }
    this._clears.delete(k);
    this._updates.set(k, encodeValue(v));
  }

  clearCell(r, c) {
    const k = `${r},${c}`;
    this._updates.delete(k);
    this._clears.add(k);
  }

  // ---------- operasi struktural ----------
  /** Salin blok nilai — pengganti Range.copyTo (formula jadi nilai). */
  async copyBlock(srcRow, numRows, numCols, destRow) {
    await this.flush();
    const offset = destRow - srcRow;
    await pipeline([
      ['DELETE FROM cells INDEXED BY sqlite_autoindex_cells_1 WHERE sheet=? AND r BETWEEN ? AND ? AND c BETWEEN 1 AND ?',
        [this.name, destRow, destRow + numRows - 1, numCols]],
      ['INSERT INTO cells(sheet,r,c,v) SELECT sheet, r + ?, c, v FROM cells INDEXED BY sqlite_autoindex_cells_1 WHERE sheet=? AND r BETWEEN ? AND ? AND c BETWEEN 1 AND ?',
        [offset, this.name, srcRow, srcRow + numRows - 1, numCols]],
    ]);
  }

  async insertRowsAfter(row, n) {
    // Grid Turso tidak terbatas; tidak perlu insert baris.
  }
}

class Spreadsheet {
  constructor(id) {
    this.id = id;
    this._sheets = new Map();
  }
  getSheetByName(name) {
    if (!this._sheets.has(name)) this._sheets.set(name, new Sheet(this, name));
    return this._sheets.get(name);
  }
  async flushAll() {
    for (const sh of this._sheets.values()) await sh.flush();
  }
}

export function spreadsheetId() {
  return 'turso';
}

/** Pengganti getDb_() di Apps Script. */
export function getDb() {
  return new Spreadsheet('turso');
}

const openSpreadsheets = new Set();
export function trackSpreadsheet(ss) {
  openSpreadsheets.add(ss);
  return ss;
}
export async function flushAll() {
  for (const ss of openSpreadsheets) await ss.flushAll();
}

/* Client palsu untuk ensureApprovalSheet_/ensureConfigSheet_ di utils.js:
 * di Turso, "sheet" hanyalah nama di tabel cells — selalu dianggap ada,
 * addSheet tidak diperlukan. */
const KNOWN_SHEETS = ['SHIFT1#', 'SHIFT2#', 'SHIFT3#', 'DAKAR', 'TARGET_KHUSUS', 'APPROVAL', 'CONFIG', 'Sheet35', 'WARN!!!!!', 'BL_SHIFT1#', 'BL_SHIFT2#', 'BL_SHIFT3#', 'BL_DAKAR', 'BL_TARGET_KHUSUS', 'BL_APPROVAL', 'BL_CONFIG'];
export function getSheetsClient() {
  return {
    spreadsheets: {
      get: async () => ({
        data: { sheets: KNOWN_SHEETS.map(title => ({ properties: { title } })) },
      }),
      batchUpdate: async () => ({ data: {} }),
    },
  };
}
