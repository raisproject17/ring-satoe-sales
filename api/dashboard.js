/* Dashboard — port dari 10_api.gs:
 * apiStatus, apiRanking, apiRekap, apiPershift, apiTokoDash, apiTren */
import { TAB, N_STORES, DEADLINE_LABEL, LAPOR_WINDOW_, S2_FIELDS, hasS3_, compNameOf_, BLOCK_SIZE, MKT_WIDTH, S2_WIDTH, APP_MODE, ATIEN_STORES, inModeStores_ } from '../lib/config.js';
import {
  tabOf_, findBlockRow_, getAllBlocks_, readBlockMkt_, readBlockS2_,
  parseBlockMkt_, parseBlockS2_, getDb_,
  parts_, fmtTglID_, todayID_,
  fmtPct_, deadlineLate_, NAMA_BULAN_ABBR_,
  apiGetStores, requireResumeNik_, parseNum_,
} from '../lib/utils.js';
import * as cache from '../lib/cache.js';

/** Baca blok S2 sekali saja per baris dalam satu panggilan API (hemat read).
 *  Loop MTD (ranking/rekap/tokodash) dulu membaca tiap blok 2x — sekali untuk
 *  cari target flat, sekali lagi untuk agregasi. Map diisi malas (lazy),
 *  jadi scan yang berhenti dini tetap hemat. Blok terparse hanya dibaca,
 *  tidak diubah — aman dipakai ulang. */
async function readS2Once_(map, row) {
  if (!map.has(row)) map.set(row, await readBlockS2_(row));
  return map.get(row);
}

/** Status laporan harian: per shift daftar toko + DONE/BELUM + telat (S3 hanya 5 toko) */
export async function apiStatus(iso) {
  if (!iso) iso = todayID_();
  const hit = cache.get('status_' + iso);
  if (hit) return JSON.parse(hit);
  const isToday = (iso === todayID_());
  const shifts = {};
  for (const shift of [1, 2, 3]) {
    const tab = tabOf_(shift);
    const dr = await findBlockRow_(tab, iso);
    let list = [];
    if (dr) {
      const blk = (shift === 2) ? await readBlockS2_(dr) : await readBlockMkt_(tab, dr);
      blk.stores.forEach((s) => {
        const hasDone = s.report.toUpperCase().indexOf('DONE') >= 0;
        // Validasi data: S2 cek nett > 0, S1/S3 cek ada data
        let valid = true;
        if (shift === 2) {
          const nettA = s.vals.nett ? s.vals.nett.a : 0;
          valid = (nettA || 0) > 0;
        }
        const done = hasDone && valid;
        list.push({ kode: s.kode, toko: s.toko, done });
      });
    } else {
      (await apiGetStores()).forEach((t) => { list.push({ kode: t.kode, toko: t.nama, done: false }); });
    }
    if (APP_MODE === 'atien') {
      const byKode = {};
      list.forEach((x) => { byKode[String(x.kode).toUpperCase()] = x; });
      list = ATIEN_STORES.map(([kode, nama]) => byKode[kode] || { kode, toko: nama, done: false });
    }
    if (shift === 3) list = list.filter((x) => hasS3_(x.kode));
    const late = isToday && deadlineLate_(shift, iso);
    shifts[shift] = { list, deadline: DEADLINE_LABEL[shift], late };
  }
  const res = { iso, tgl: fmtTglID_(iso), shifts };
  cache.put('status_' + iso, JSON.stringify(res), 120);
  return res;
}

/** Ranking toko acuan NETT SALES (closing S2): urut ACV% tertinggi */
export async function apiRanking(iso, mode) {
  const mtd = String(mode || '').toLowerCase() === 'mtd';
  const blocks = await getAllBlocks_(TAB.S2);
  if (!blocks.length) return { iso: null, tgl: '', rows: [] };
  let pick = blocks[blocks.length - 1];
  if (iso) {
    for (const b of blocks) if (b.iso === iso) pick = b;
  }
  const isoEnd = pick.iso;
  const ckey = 'ranking_' + isoEnd + (mtd ? '_mtd' : '');
  const hit = cache.get(ckey);
  if (hit) return JSON.parse(hit);
  const rows = mtd ? blocks.filter((b) => b.iso.slice(0, 7) === isoEnd.slice(0, 7) && b.iso <= isoEnd) : [pick];
  const acc = {};
  // Target FLAT: ambil dari tanggal terbaru yang ada targetnya (bukan selalu tgl 1)
  // Misal target diupdate tgl 4 → jadi acuan untuk tgl 4 dst
  const flatT = {};
  const s2map = new Map(); // baca blok sekali saja (hemat read)
  if (mtd && rows.length) {
    for (let ri = rows.length - 1; ri >= 0; ri--) {
      const blk = await readS2Once_(s2map, rows[ri].row);
      let found = false;
      blk.stores.forEach((s) => {
        if (!inModeStores_(s.kode)) return;
        const k = String(s.kode).toUpperCase();
        if (!(k in flatT)) {
          const t = (s.vals.nett || {}).t || 0;
          if (t > 0) { flatT[k] = t; found = true; }
        }
      });
      if (Object.keys(flatT).length > 0 && ri === 0) break;
      // Lanjut cari ke tanggal lebih lama jika belum semua ketemu
      const allHave = blk.stores.every((s) => String(s.kode).toUpperCase() in flatT);
      if (allHave) break;
    }
  }
  for (const b of rows) {
    const blk = await readS2Once_(s2map, b.row);
    const isEnd = (b.iso === isoEnd);
    blk.stores.forEach((s) => {
      if (!inModeStores_(s.kode)) return;
      const k = String(s.kode).toUpperCase();
      if (!acc[k]) acc[k] = { kode: s.kode, nama: s.toko, nettT: 0, nettA: 0, stdA: null, done: false };
      const n = s.vals.nett || {};
      acc[k].nettT = mtd ? (flatT[k] || 0) : (acc[k].nettT + (n.t || 0));
      // NETT SALES actual: input terakhir saja (tidak akumulasi MTD)
      const na = (n.a === null || n.a === undefined) ? 0 : n.a;
      acc[k].nettA = mtd ? (isEnd ? na : acc[k].nettA) : (acc[k].nettA + na);
      if (isEnd) {
        acc[k].stdA = s.vals.std ? s.vals.std.a : null;
        // DONE hanya jika report DONE DAN data valid (nett > 0)
        const hasDone = s.report.toUpperCase().indexOf('DONE') >= 0;
        const nettValid = na > 0;
        acc[k].done = hasDone && nettValid;
      }
    });
  }
  if (APP_MODE === 'atien') ATIEN_STORES.forEach(([kode, nama]) => {
    if (!acc[kode]) acc[kode] = { kode, nama, nettT: 0, nettA: 0, stdA: null, done: false };
  });
  const list = Object.keys(acc).map((k) => {
    const r = acc[k];
    const acv = r.nettT ? (r.nettA / r.nettT * 100) : null;
    return { kode: r.kode, nama: r.nama, nettT: r.nettT, nettA: r.nettA,
             acv, acvStr: acv === null ? '' : fmtPct_(acv), stdA: r.stdA, done: r.done };
  });
  list.sort((a, b) => {
    const ka = a.acv === null ? -1 : a.acv, kb = b.acv === null ? -1 : b.acv;
    if (kb !== ka) return kb - ka;
    return (b.nettA || 0) - (a.nettA || 0);
  });
  list.forEach((r, idx) => { r.rank = idx + 1; });
  const pp = parts_(isoEnd);
  const tgl = mtd ? ('1\u2013' + pp.d + ' ' + NAMA_BULAN_ABBR_[pp.m] + ' ' + pp.y) : fmtTglID_(isoEnd);
  const res = { iso: isoEnd, tgl, mode: mtd ? 'mtd' : 'harian', rows: list };
  cache.put(ckey, JSON.stringify(res), 300);
  return res;
}

/** Rekap gabungan semua toko (admin/korwil): dari blok S2 tanggal iso (atau terakhir).
 *  mode='mtd': agregat blok tgl 1 s/d iso dalam bulan yang sama (MTD berjalan).
 *  Per toko: nett/std target+actual+done. Total gabungan + total per komponen. */
export async function apiRekap(iso, mode) {
  const mtd = String(mode || '').toLowerCase() === 'mtd';
  const blocks = await getAllBlocks_(TAB.S2);
  if (!blocks.length) return { iso: null, tgl: '', stores: [], total: null, byComp: {} };
  let pick = blocks[blocks.length - 1];
  if (iso) {
    for (const b of blocks) if (b.iso === iso) pick = b;
  }
  const isoEnd = pick.iso;
  const ckey = 'rekap2_' + isoEnd + (mtd ? '_mtd' : '');
  const hit = cache.get(ckey);
  if (hit) return JSON.parse(hit);
  const compKeys = ['psm','pwp','sertis','telur','toys','hotweel','djoy','unipin','oneshoot','suegerr','ceban','jsm','rtd','onigiri'];
  const compLabels = {};
  S2_FIELDS.forEach((f) => { compLabels[f.key] = f.label; });
  const byComp = {};
  compKeys.forEach((k) => { byComp[k] = { label: compLabels[k] || k, t: 0, a: 0 }; });
  const rows = mtd ? blocks.filter((b) => b.iso.slice(0, 7) === isoEnd.slice(0, 7) && b.iso <= isoEnd) : [pick];
  const acc = {};
  // Target FLAT: dari tanggal terbaru yang ada targetnya
  const flatT = {};
  const s2map = new Map(); // baca blok sekali saja (hemat read)
  // firstBlk = blok hari pertama bulan itu (untuk target byComp dari tgl 1).
  const firstBlk = (mtd && rows.length) ? await readS2Once_(s2map, rows[0].row) : null;
  if (mtd && rows.length) {
    for (let ri = rows.length - 1; ri >= 0; ri--) {
      const blk = await readS2Once_(s2map, rows[ri].row);
      blk.stores.forEach((s) => {
        if (!inModeStores_(s.kode)) return;
        const k = String(s.kode).toUpperCase();
        if (!(k in flatT)) {
          const o = { nett: (s.vals.nett || {}).t || 0, std: (s.vals.std || {}).t || 0 };
          compKeys.forEach((ck) => { o[ck] = (s.vals[ck] || {}).t || 0; });
          if (o.nett > 0) flatT[k] = o;
        }
      });
      const allHave = blk.stores.every((s) => String(s.kode).toUpperCase() in flatT);
      if (allHave) break;
    }
  }
  if (mtd) compKeys.forEach((ck) => { byComp[ck].t = 0; });
  for (const b of rows) {
    const blk = await readS2Once_(s2map, b.row);
    const isEnd = (b.iso === isoEnd);
    blk.stores.forEach((s) => {
      if (!inModeStores_(s.kode)) return;
      const k = String(s.kode).toUpperCase();
      if (!acc[k]) acc[k] = { kode: s.kode, toko: s.toko, done: false, nettT: 0, nettA: 0, stdT: 0, stdA: 0 };
      const n = s.vals.nett || {}, std = s.vals.std || {};
      acc[k].nettT = mtd ? ((flatT[k] || {}).nett || 0) : (acc[k].nettT + (n.t || 0));
      // NETT SALES actual: input terakhir saja (tidak akumulasi MTD)
      const na = (n.a === null || n.a === undefined) ? 0 : n.a;
      acc[k].nettA = mtd ? (isEnd ? na : acc[k].nettA) : (acc[k].nettA + na);
      acc[k].stdT = mtd ? ((flatT[k] || {}).std || 0) : (acc[k].stdT + (std.t || 0));
      acc[k].stdA += (std.a === null || std.a === undefined) ? 0 : std.a;
      compKeys.forEach((ck) => {
        const v = s.vals[ck] || {};
        const val = (v.ttl !== undefined && v.ttl !== null) ? v.ttl : v.a;
        byComp[ck].a += val || 0;
        if (!mtd) byComp[ck].t += v.t || 0;
      });
      if (isEnd) {
        const hasDone = s.report.toUpperCase().indexOf('DONE') >= 0;
        acc[k].done = hasDone && na > 0;
      }
    });
  }
  if (mtd && firstBlk) {
    // byComp target = total flat dari tgl 1
    compKeys.forEach((ck) => {
      let t = 0;
      firstBlk.stores.forEach((s) => { t += ((s.vals[ck] || {}).t || 0); });
      byComp[ck].t = t;
    });
  }
  if (APP_MODE === 'atien') ATIEN_STORES.forEach(([kode, nama]) => {
    if (!acc[kode]) acc[kode] = { kode, toko: nama, done: false, nettT: 0, nettA: 0, stdT: 0, stdA: 0 };
  });
  const stores = Object.keys(acc).map((k) => acc[k]);
  const total = { nettT: 0, nettA: 0, stdT: 0, stdA: 0, nDone: 0, nStores: stores.length };
  stores.forEach((s) => {
    total.nettT += s.nettT; total.nettA += s.nettA;
    total.stdT += s.stdT; total.stdA += s.stdA;
    if (s.done) total.nDone++;
  });
  total.acv = total.nettT ? (total.nettA / total.nettT * 100) : null;
  total.gap = total.nettA - total.nettT;
  const pp = parts_(isoEnd);
  const tgl = mtd ? ('1\u2013' + pp.d + ' ' + NAMA_BULAN_ABBR_[pp.m] + ' ' + pp.y) : fmtTglID_(isoEnd);
  const res = { iso: isoEnd, tgl, mode: mtd ? 'mtd' : 'harian', stores, total, byComp };
  cache.put(ckey, JSON.stringify(res), 300);
  return res;
}

/** Laporan per shift (untuk AI bot): per shift (1/2/3) per toko, aktual semua
 *  kategori dari blok SHIFT1#/SHIFT2#/SHIFT3# tanggal iso.
 *  - S2: vals[key].a = aktual shift itu (BUKAN ttl — ttl itu total 3 shift).
 *  - S1/S3: vals keyed by nama komponen sheet -> dipetakan ke key kanonik
 *    via compNameOf_ (S2_FIELDS); komponen tak dikenal ikut dengan nama
 *    mentah ternormalisasi supaya tidak ada kategori yang hilang.
 *  - Shift tanpa blok -> ada:false (bukan error). S3 hanya 5 toko 3-shift
 *    (sama seperti apiStatus). GM% sengaja tidak ikut (bukan kategori yang
 *    bisa dijumlah). Di-cache 120 dtk per instance. */
const PERSHIFT_KEYS = ['nett', 'std', 'psm', 'pwp', 'sertis', 'ploss', 'pbr',
  'telur', 'toys', 'hotweel', 'djoy', 'unipin', 'oneshoot', 'suegerr',
  'ceban', 'jsm', 'rtd', 'onigiri', 'evoucher', 'feebase'];

function normComp_(s) {
  return String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();
}

export async function apiPershift(iso) {
  if (!iso) iso = todayID_();
  const ckey = 'pershift_' + iso;
  const hit = cache.get(ckey);
  if (hit) return JSON.parse(hit);
  const shifts = {};
  for (const shift of [1, 2, 3]) {
    const tab = tabOf_(shift);
    const row = await findBlockRow_(tab, iso);
    if (!row) {
      shifts[shift] = { ada: false, stores: [], total: {}, nDone: 0, nStores: 0 };
      continue;
    }
    const blk = (shift === 2) ? await readBlockS2_(row) : await readBlockMkt_(tab, row);
    // Peta nama komponen sheet -> key kanonik (hanya untuk S1/S3).
    const peta = {};
    if (shift !== 2) {
      S2_FIELDS.forEach((f) => {
        const cn = normComp_(f.comp || f.label || '');
        if (cn) peta[cn] = f.key;
      });
    }
    const stores = [];
    const total = {};
    PERSHIFT_KEYS.forEach((k) => { total[k] = 0; });
    let nDone = 0;
    for (const s of blk.stores) {
      if (!inModeStores_(s.kode)) continue;
      if (shift === 3 && !hasS3_(s.kode)) continue;
      const done = String(s.report || '').toUpperCase().indexOf('DONE') >= 0;
      if (done) nDone++;
      const vals = {};
      if (shift === 2) {
        PERSHIFT_KEYS.forEach((k) => {
          const v = (s.vals[k] || {}).a;
          vals[k] = (v === null || v === undefined) ? 0 : v;
          total[k] += vals[k];
        });
      } else {
        Object.keys(s.vals || {}).forEach((cn) => {
          const key = peta[normComp_(cn)] || normComp_(cn);
          const v = (s.vals[cn] || {}).a;
          vals[key] = (v === null || v === undefined) ? 0 : v;
        });
        PERSHIFT_KEYS.forEach((k) => { total[k] += vals[k] || 0; });
      }
      stores.push({ kode: s.kode, nama: s.toko, done, vals });
    }
    shifts[shift] = { ada: true, stores, total, nDone, nStores: stores.length };
  }
  const res = { iso, tgl: fmtTglID_(iso), shifts };
  cache.put(ckey, JSON.stringify(res), 120);
  return res;
}

/** Dashboard 1 toko: rekap harian (status shift), breakdown target NETT SALES, komponen.
 *  Di-cache 120 dtk per instance (hemat baca Sheets; data berubah hanya saat toko save). */
export async function apiTokoDash(kode, iso, mode) {
  kode = String(kode || '').trim().toUpperCase();
  if (!iso) iso = todayID_();
  const mtd = String(mode || '').toLowerCase() === 'mtd';
  const ckey = 'tokodash_' + kode + '_' + iso + (mtd ? '_mtd' : '');
  const hit = cache.get(ckey);
  if (hit) return JSON.parse(hit);
  let tgl = fmtTglID_(iso);
  let s2vals = null, s2done = false;
  // Kumpulkan vals per hari (harian: 1 hari, MTD: tgl 1 s/d iso)
  const days = [];
  if (mtd) {
    const blocks = await getAllBlocks_(TAB.S2);
    const m = iso.slice(0, 7);
    blocks.forEach((b) => {
      if (b.iso.slice(0, 7) === m && b.iso <= iso) days.push(b);
    });
    if (days.length) tgl = '1\u2013' + iso.slice(8, 10) + ' ' + fmtTglID_(iso).split(' ').slice(1).join(' ');
  } else {
    const b2 = await findBlockRow_(TAB.S2, iso);
    if (b2) days.push({ row: b2, iso });
  }
  // Agregat vals — target FLAT dari tgl 1 (bukan akumulasi) untuk MTD
  const agg = {};
  let gmCount = 0, gmSum = 0;
  // Ambil target flat dari tanggal terbaru yang ada targetnya
  const flatVals = {};
  const s2map = new Map(); // baca blok sekali saja (hemat read)
  if (mtd && days.length) {
    for (let di = days.length - 1; di >= 0; di--) {
      const b = await readS2Once_(s2map, days[di].row);
      let found = false;
      b.stores.forEach((s) => {
        if (s.kode.toUpperCase() !== kode) return;
        Object.keys(s.vals || {}).forEach((k) => {
          const t = (s.vals[k] || {}).t || 0;
          if (!(k in flatVals) && t > 0) { flatVals[k] = t; found = true; }
        });
      });
      if (found) break;
    }
  }
  for (const d of days) {
    const blk2 = await readS2Once_(s2map, d.row);
    if (!mtd) tgl = fmtTglID_(blk2.iso);
    blk2.stores.forEach((s) => {
      if (s.kode.toUpperCase() !== kode) return;
      const hasDone = s.report.toUpperCase().indexOf('DONE') >= 0;
      const nettA = s.vals.nett ? (s.vals.nett.a || 0) : 0;
      if (hasDone && nettA > 0) s2done = true;
      Object.keys(s.vals || {}).forEach((k) => {
        const v = s.vals[k] || {};
        if (k === 'gm') {
          // GM%: rata-rata (bukan jumlah)
          const gv = (v.a !== undefined && v.a !== null) ? v.a : 0;
          if (gv > 0 || !mtd) { gmSum += gv; gmCount++; }
          if (!agg[k]) agg[k] = { t: 0, a: 0 };
          return;
        }
        if (!agg[k]) agg[k] = { t: 0, a: 0 };
        agg[k].t = mtd ? (flatVals[k] || 0) : (agg[k].t + (v.t || 0));
        // Untuk MTD: pakai ttl kalau ada, else a
        const av = (v.ttl !== undefined && v.ttl !== null) ? v.ttl : (v.a || 0);
        // NETT SALES actual: input terakhir saja (tidak akumulasi MTD)
        if (mtd && k === 'nett') { agg[k].a = av; }
        else { agg[k].a += av; }
      });
    });
  }
  if (gmCount > 0) agg['gm'] = { t: 0, a: gmSum / gmCount };
  if (Object.keys(agg).length) s2vals = agg;
  let s1done = false, s3done = false;
  const s3exist = hasS3_(kode);
  const b1 = await findBlockRow_(TAB.S1, iso);
  if (b1) {
    (await readBlockMkt_(TAB.S1, b1)).stores.forEach((s) => {
      if (s.kode.toUpperCase() === kode && s.report.toUpperCase().indexOf('DONE') >= 0) s1done = true;
    });
  }
  if (s3exist) {
    const b3 = await findBlockRow_(TAB.S3, iso);
    if (b3) {
      (await readBlockMkt_(TAB.S3, b3)).stores.forEach((s) => {
        if (s.kode.toUpperCase() === kode && s.report.toUpperCase().indexOf('DONE') >= 0) s3done = true;
      });
    }
  }
  const comps = [];
  if (s2vals) {
    S2_FIELDS.forEach((f) => {
      if (f.key === 'nett' || f.key === 'std' || f.key === 'gm' || f.key === 'apc' || f.key === 'ploss' || f.key === 'pbr' || f.key === 'evoucher' || f.key === 'feebase') return;
      const v = s2vals[f.key] || {};
      const a = (v.ttl !== undefined && v.ttl !== null) ? v.ttl : (v.a || 0);
      comps.push({ key: f.key, label: f.label, t: v.t || 0, a });
    });
  }
  const nett = s2vals ? (s2vals.nett || {}) : {};
  const std = s2vals ? (s2vals.std || {}) : {};
  const gm = s2vals ? (s2vals.gm || {}) : {};
  const nettA = nett.a || 0, nettT = nett.t || 0;
  const res = {
    kode, iso, tgl, hasS3: s3exist,
    shifts: { s1: s1done, s2: s2done, s3: s3done },
    nett: { t: nettT, a: nettA, acv: nettT ? (nettA / nettT * 100) : null, gap: nettA - nettT },
    std: { t: std.t || 0, a: std.a || 0 },
    apc: s2vals && s2vals.apc ? (s2vals.apc.a || 0) : 0,
    gm: { t: gm.t || 0, a: gm.a || 0 },
    comps,
  };
  cache.put(ckey, JSON.stringify(res), 120);
  return res;
}

/** Tren 1 toko: n blok terakhir per shift, bentuk seragam {comps, vals{nama:{t,a}}}.
 *  Di-cache 300 dtk per instance: satu panggilan tanpa cache bisa membaca
 *  n×3 blok (s.d. 180 baca) — biang lonjakan kuota saat banyak toko buka tren. */
export async function apiTren(kode, n) {
  kode = String(kode || '').trim().toUpperCase();
  n = Math.min(Math.max(+n || 14, 1), 60);
  const ckey = 'tren_' + kode + '_' + n;
  const hit = cache.get(ckey);
  if (hit) return JSON.parse(hit);
  const res = { kode };
  for (const shift of [1, 2, 3]) {
    const tab = tabOf_(shift);
    const blocks = (await getAllBlocks_(tab)).slice(-n);
    // Prefetch: SATU baca rentang per tab untuk semua blok (bukan 1 baca/blok).
    // Tanpa ini, tren n=14 = 42 baca API sekali panggil — biang lonjakan kuota.
    let pref = null;
    if (blocks.length) {
      const sh = getDb_().getSheetByName(tab);
      const width = shift === 2 ? S2_WIDTH : MKT_WIDTH;
      const from = blocks[0].row;
      const to = blocks[blocks.length - 1].row + BLOCK_SIZE - 1;
      pref = { from, v: await sh.getValues(from, 1, to - from, width) };
    }
    const arr = [];
    for (const b of blocks) {
      let blk, blk2;
      if (pref) {
        const potong = pref.v.slice(b.row - pref.from, b.row - pref.from + BLOCK_SIZE - 1);
        if (shift === 2) blk = parseBlockS2_(potong);
        else blk2 = parseBlockMkt_(potong);
      } else if (shift === 2) {
        blk = await readBlockS2_(b.row);
      } else {
        blk2 = await readBlockMkt_(tab, b.row);
      }
      if (shift === 2) {
        blk.stores.forEach((s) => {
          if (s.kode.toUpperCase() !== kode) return;
          const vv = {}, names = [];
          S2_FIELDS.forEach((f) => {
            names.push(f.label);
            vv[f.label] = { t: s.vals[f.key].t, a: s.vals[f.key].a };
          });
          arr.push({ iso: b.iso, tgl: fmtTglID_(b.iso), comps: names, vals: vv });
        });
      } else {
        blk2.stores.forEach((s) => {
          if (s.kode.toUpperCase() !== kode) return;
          const vv2 = {};
          blk2.comps.forEach((c) => { vv2[c.name] = s.vals[c.name]; });
          arr.push({ iso: b.iso, tgl: fmtTglID_(b.iso), comps: blk2.comps.map((c) => c.name), vals: vv2 });
        });
      }
    }
    res['s' + shift] = arr;
  }
  cache.put(ckey, JSON.stringify(res), 300);
  return res;
}


/** Resume AC/admin (format Excel simulasi Area Atien).
 *  Harian: target NS = target bulan/hari-dalam-bulan, nett = kenaikan kumulatif hari itu.
 *  MTD: target NS = target bulan, nett = kumulatif terakhir, STD/komponen = jumlah tgl 1..iso.
 *  Satu baca rentang S2 sebulan (prefetch), cache 120 dtk. */
export async function apiResume(nik, iso, mode) {
  requireResumeNik_(nik);
  if (!iso) iso = todayID_();
  const mtd = String(mode || '').toLowerCase() === 'mtd';
  const p = parts_(iso);
  const dim = new Date(p.y, p.m, 0).getDate();
  const blocks = (await getAllBlocks_(TAB.S2))
    .filter((b) => b.iso.slice(0, 7) === iso.slice(0, 7) && b.iso <= iso);
  const acc = {};
  const areaPerTgl = [];
  const matriks = {};
  let prevNett = {};
  if (blocks.length) {
    const sh = getDb_().getSheetByName(TAB.S2);
    const from = blocks[0].row;
    const to = blocks[blocks.length - 1].row + BLOCK_SIZE - 1;
    const v = await sh.getValues(from, 1, to - from, S2_WIDTH);
    for (const b of blocks) {
      const blk = parseBlockS2_(v.slice(b.row - from, b.row - from + BLOCK_SIZE - 1));
      const isEnd = b.iso === iso;
      const d = parts_(b.iso).d;
      let aNett = 0, aStd = 0, aTarget = 0, aApcSum = 0, aApcN = 0;
      blk.stores.forEach((s) => {
        if (!inModeStores_(s.kode)) return;
        const k = String(s.kode).toUpperCase();
        if (!acc[k]) acc[k] = { kode: s.kode, nama: s.toko, targetBulan: 0, nettKum: 0, nettHarian: 0,
          std: 0, stdHarian: 0, gmSum: 0, gmN: 0, sueger: 0, psm: 0, pwp: 0,
          suegerH: 0, psmH: 0, pwpH: 0, done: false, apcInput: 0, apcSum: 0, apcN: 0 };
        const a = acc[k];
        const nettT = (s.vals.nett || {}).t || 0;
        if (nettT > 0) a.targetBulan = nettT;
        const nettA = (s.vals.nett || {}).a;
        const kum = (nettA === null || nettA === undefined) ? (prevNett[k] || 0) : nettA;
        const harian = Math.max(0, kum - (prevNett[k] || 0));
        prevNett[k] = kum;
        a.nettKum = kum;
        if (isEnd) {
          a.nettHarian = harian;
          a.stdHarian = (s.vals.std || {}).a || 0;
          a.suegerH = ttlOf_(s, 'suegerr'); a.psmH = ttlOf_(s, 'psm'); a.pwpH = ttlOf_(s, 'pwp');
          a.done = s.report.toUpperCase().indexOf('DONE') >= 0 && kum > 0;
          a.apcInput = (s.vals.apc || {}).a || 0;
        }
        a.std += (s.vals.std || {}).a || 0;
        const gm = (s.vals.gm || {}).a;
        if (gm) { a.gmSum += gm; a.gmN++; }
        a.sueger += ttlOf_(s, 'suegerr'); a.psm += ttlOf_(s, 'psm'); a.pwp += ttlOf_(s, 'pwp');
        const apcIn = (s.vals.apc || {}).a;
        if (apcIn) { a.apcSum += apcIn; a.apcN++; aApcSum += apcIn; aApcN++; }
        if (!matriks[k]) matriks[k] = { kode: s.kode, nama: s.toko, perTgl: {} };
        matriks[k].perTgl[d] = harian;
        aNett += harian; aStd += (s.vals.std || {}).a || 0; aTarget += a.targetBulan;
      });
      areaPerTgl.push({ tgl: d, iso: b.iso, targetNS: Math.round(aTarget / dim), nett: aNett,
        ach: aTarget ? (aNett / (aTarget / dim) * 100) : null, std: aStd,
        apc: aStd ? Math.round(aNett / aStd) : 0,
        apcInput: aApcN ? Math.round(aApcSum / aApcN) : 0 });
    }
  }
  if (APP_MODE === 'atien') ATIEN_STORES.forEach(([kode, nama]) => {
    if (!acc[kode]) acc[kode] = { kode, nama, targetBulan: 0, nettKum: 0, nettHarian: 0, std: 0, stdHarian: 0,
      gmSum: 0, gmN: 0, sueger: 0, psm: 0, pwp: 0, suegerH: 0, psmH: 0, pwpH: 0, done: false,
      apcInput: 0, apcSum: 0, apcN: 0 };
    if (!matriks[kode]) matriks[kode] = { kode, nama, perTgl: {} };
  });
  const stores = Object.values(acc).map((a) => {
    const targetNS = mtd ? a.targetBulan : Math.round(a.targetBulan / dim);
    const nett = mtd ? a.nettKum : a.nettHarian;
    const std = mtd ? a.std : a.stdHarian;
    return { kode: a.kode, nama: a.nama, targetNS, nett,
      ach: targetNS ? (nett / targetNS * 100) : null, std,
      apc: std ? Math.round(nett / std) : 0,
      apcInput: mtd ? (a.apcN ? Math.round(a.apcSum / a.apcN) : 0) : a.apcInput,
      gm: a.gmN ? (a.gmSum / a.gmN) : 0,
      sueger: mtd ? a.sueger : a.suegerH, psm: mtd ? a.psm : a.psmH, pwp: mtd ? a.pwp : a.pwpH,
      done: a.done };
  }).sort((x, y) => (y.ach || 0) - (x.ach || 0));
  const kpi = { targetNS: 0, nett: 0, std: 0, gmSum: 0, gmN: 0 };
  stores.forEach((s) => { kpi.targetNS += s.targetNS; kpi.nett += s.nett; kpi.std += s.std;
    if (s.gm) { kpi.gmSum += s.gm; kpi.gmN++; } });
  kpi.ach = kpi.targetNS ? (kpi.nett / kpi.targetNS * 100) : null;
  kpi.apc = kpi.std ? Math.round(kpi.nett / kpi.std) : 0;
  const apcIns = stores.filter((s) => s.apcInput > 0);
  kpi.apcInput = apcIns.length ? Math.round(apcIns.reduce((x, s) => x + s.apcInput, 0) / apcIns.length) : 0;
  kpi.gm = kpi.gmN ? (kpi.gmSum / kpi.gmN) : 0;
  delete kpi.gmSum; delete kpi.gmN;
  const res = { iso, tgl: fmtTglID_(iso), mode: mtd ? 'mtd' : 'harian', dim,
    kpi, stores, areaPerTgl, matriks: Object.values(matriks) };
  return res;
}
function ttlOf_(s, key) {
  const v = s.vals[key] || {};
  return (v.ttl !== undefined && v.ttl !== null) ? v.ttl : (v.a || 0);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { action, iso, mode, kode, n, nik } = req.body || {};
  try {
    switch (action) {
      case 'status':   return res.status(200).json(await apiStatus(iso));
      case 'ranking':   return res.status(200).json(await apiRanking(iso, mode));
      case 'rekap':     return res.status(200).json(await apiRekap(iso, mode));
      case 'pershift':  return res.status(200).json(await apiPershift(iso));
      case 'tokodash':  return res.status(200).json(await apiTokoDash(kode, iso, mode));
      case 'tren':      return res.status(200).json(await apiTren(kode, n));
      case 'resume':    return res.status(200).json(await apiResume(nik, iso, mode));
      default:          return res.status(400).json({ error: 'Unknown action: ' + action });
    }
  } catch (e) {
    return res.status(500).json({ error: e.message || String(e) });
  }
}
