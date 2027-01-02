/* RING SATOE SALES — config (port dari 00_config.gs) */
export const DB_ID = '1YNNIenONWOcWq11be86xYWYbPoSfPnphfOUrJAL6PTE';

const TAB_PREFIX = process.env.TAB_PREFIX || '';
export const TAB = {
  S1: TAB_PREFIX + 'SHIFT1#',
  S2: TAB_PREFIX + 'SHIFT2#',
  S3: TAB_PREFIX + 'SHIFT3#',
  DAKAR: 'DAKAR',
  TARGET_KHUSUS: TAB_PREFIX + 'TARGET_KHUSUS',
  APPROVAL: TAB_PREFIX + 'APPROVAL',
  CONFIG: TAB_PREFIX + 'CONFIG',
  HP: TAB_PREFIX + 'HP_KEPALA'
};

export const BLOCK_SIZE = 25;   // tiap blok tanggal = 25 baris
export const N_STORES = 20;     // MAKS toko per blok (blok lama 20, blok Zona Atien 18; baris kosong di-skip parser)

/* Dua project Vercel, satu repo + satu DB: APP_MODE=ring (ringsatoe) | atien (zonaatien) */
export const APP_MODE = ['atien','bantenlama'].includes((process.env.APP_MODE || 'ring').toLowerCase()) ? (process.env.APP_MODE).toLowerCase() : 'ring';
export const IS_ZONA = APP_MODE !== 'ring';
export const APP_NAME = process.env.APP_NAME || (APP_MODE === 'atien' ? 'ZONA ATIEN 2027 LAPORAN SALES' : APP_MODE === 'bantenlama' ? 'ZONA BANTEN LAMA 2027 LAPORAN SALES' : 'RING SATOE SALES');
export const AC_NAMA = process.env.AC_NAMA || (APP_MODE === 'atien' ? 'Prehatin' : 'Abud Ubaidillah');
export const ZONA_NAMA = APP_MODE === 'atien' ? 'ZONA ATIEN' : APP_MODE === 'bantenlama' ? 'ZONA BANTEN LAMA' : 'RING SATOE';
export const AM_NAMA = process.env.AM_NAMA || 'TTA';
/* NIK AC dummy test Zona Atien (keputusan user 2026-12-31) */
export const NIK_AC_ = process.env.NIK_AC || (APP_MODE === 'bantenlama' ? '04060226' : '05040382');

/* Toko yang punya SHIFT 3 — env SHIFT3 (koma) per project.
   Ring Satoe: 2G20,T043,T819,T880,TB43 · Zona Atien: T043,TB43 */
export const SHIFT3_STORES = (process.env.SHIFT3 || (APP_MODE === 'atien' ? 'T043,TB43' : APP_MODE === 'bantenlama' ? '' : '2G20,T043,T819,T880,TB43'))
  .split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);

// deadline lapor per shift (S2 lewat tengah malam)
export const DEADLINE_LABEL = { 1: '17.00', 2: '00.30', 3: '09.00' };

/* Jendela periode laporan per shift (WIB). Notif "belum lapor" hanya aktif
   bila waktu sekarang masuk jendela ini. S2 21.00-03.00 lewat tengah malam. */
export const LAPOR_WINDOW_ = {
  3: { s: 5 * 60, e: 9 * 60, label: '05.00–09.00' },
  1: { s: 13 * 60, e: 18 * 60, label: '13.00–18.00' },
  2: { s: 21 * 60, e: 3 * 60, label: '21.00–03.00' }
};

/* SHIFT1#/SHIFT3#: kolom kasir (0-based) */
export const MKT_WIDTH = 49;        // A..AW
export const MKT_KASIR_NIK = 47;    // AV
export const MKT_KASIR_NAMA = 48;   // AW

/* Layout tetap SHIFT2# — index kolom 0-based dari kolom A.
   t=TARGET, a=ACTUAL (oneshoot: SALES), p=ACV%, ttl=TTL 3 shift,
   sisa=SISA STOCK (oneshoot), fee=FEEBASE hasil qty*2000 (feebase) */
export const S2_WIDTH = 88;         // A..CJ (GM% M,N,O; APC input idx87 sesudah kasir)
export const S2_NIK_KASIR = 85;     // CG (setelah feebase.p=84)
export const S2_KASIR = 86;         // CH
export const S2_APC = 87;           // CI — APC input toko
export const S2_COLS = {
  nett:    { t: 5,  a: 6,  p: 7,  gap: 8 },
  std:     { t: 9,  a: 10, p: 11 },
  gm:      { t: 12, a: 13, p: 14 },
  psm:     { t: 15, a: 16, ttl: 17, p: 18 },
  pwp:     { t: 19, a: 20, ttl: 21, p: 22 },
  sertis:  { t: 23, a: 24, ttl: 25, p: 26 },
  ploss:   { t: 27, a: 28, p: 29 },
  pbr:     { t: 30, a: 31, p: 32 },
  telur:   { t: 33, a: 34, ttl: 35, p: 36 },
  toys:    { t: 37, a: 38, ttl: 39, p: 40 },
  hotweel: { t: 41, a: 42, ttl: 43, p: 44 },
  djoy:    { t: 45, a: 46, ttl: 47, p: 48 },
  unipin:  { t: 49, a: 50, ttl: 51, p: 52 },
  oneshoot:{ t: 53, a: 54, sisa: 55, ttl: 56, p: 57 },
  suegerr: { t: 58, a: 59, ttl: 60, p: 61 },
  ceban:   { t: 62, a: 63, ttl: 64, p: 65 },
  jsm:     { t: 66, a: 67, ttl: 68, p: 69 },
  rtd:     { t: 70, a: 71, ttl: 72, p: 73 },
  onigiri: { t: 74, a: 75, ttl: 76, p: 77 },
  evoucher:{ t: 78, a: 79, p: 80 },
  feebase: { t: 81, a: 82, fee: 83, p: 84 },
  apc:     { a: 87 }   // tanpa target/persen
};

/* Field form SHIFT2 (closing). comp = nama komponen di SHIFT1#/SHIFT3# (utk TTL). */
export const S2_FIELDS = [
  { key: 'nett',    label: 'NETT SALES',           section: 'REVENUE',      kind: 'rp' },
  { key: 'std',     label: 'STD',                  section: 'REVENUE' },
  { key: 'gm',      label: 'GM%',                  section: 'REVENUE', kind: 'pct' },
  { key: 'apc',     label: 'APC',                  section: 'REVENUE', kind: 'apc' },
  { key: 'psm',     label: 'PSM',                  section: 'MARKETING',    ttl: true },
  { key: 'pwp',     label: 'PWP',                  section: 'MARKETING',    ttl: true },
  { key: 'sertis',  label: 'SERTIS',               section: 'MARKETING',    ttl: true },
  { key: 'ploss',   label: 'PRODUCT LOSS',         section: 'INVENTORY' },
  { key: 'pbr',     label: 'PRODUCT BR',           section: 'INVENTORY' },
  { key: 'telur',   label: 'TELUR (PACK)',         section: 'FOKUS CABANG', ttl: true, comp: 'TELUR (PACK)' },
  { key: 'toys',    label: 'TOYS (QTY)',           section: 'FOKUS CABANG', ttl: true, comp: 'TOYS' },
  { key: 'hotweel', label: 'HOTWEEL BASIC (QTY)',  section: 'FOKUS CABANG', ttl: true, comp: 'HOTWEEL' },
  { key: 'djoy',    label: 'DJOY',                 section: 'FOKUS CABANG', ttl: true },
  { key: 'unipin',  label: 'UNIPIN',               section: 'FOKUS CABANG', ttl: true },
  { key: 'oneshoot',label: 'ONESHOOT (SHAPED BOTTLE)', section: 'FOKUS CABANG', ttl: true, kind: 'oneshoot', comp: 'ONESHOOT ( BOTTOL)' },
  { key: 'suegerr', label: 'SUEGERR',              section: 'FOKUS CABANG', ttl: true, comp: 'SUEGER' },
  { key: 'ceban',   label: 'CEBAN',                section: 'FOKUS CABANG', ttl: true },
  { key: 'jsm',     label: 'FOKUS JSM (MINYAK)',   section: 'FOKUS CABANG', ttl: true, comp: 'JSM (MINYAK)' },
  { key: 'rtd',     label: 'RTD',                  section: 'BEANSPOT',     ttl: true },
  { key: 'onigiri', label: 'ONIGIRI',              section: 'BEANSPOT',     ttl: true },
  { key: 'evoucher',label: 'EVOUCHER',             section: 'E-COMMERCE' },
  { key: 'feebase', label: 'FEE BASE (QTY X 2000)',  section: 'E-COMMERCE',   kind: 'feebase' }
];

/* nama komponen S1/S3 untuk field S2 (TTL) */
export function compNameOf_(f) { return (f.comp || f.label).toUpperCase().trim(); }
export function hasS3_(kode) { return SHIFT3_STORES.indexOf(String(kode).toUpperCase()) >= 0; }

/* ================= LAPORAN CABANG (format WhatsApp) ================= */
/* Target flat harian per toko (fallback bila blok S1 tgl tsb belum ada) */
export const LAPOR_FLAT_ = {
  'TELUR (PACK)': 5, 'TOYS': 2, 'HOTWEEL': 2, 'DJOY': 2, 'UNIPIN': 2,
  'ONESHOOT ( BOTTOL)': 2, 'SUEGER': 25, 'JSM (MINYAK)': 6
};
export const LAPOR_EVOUCHER_T_ = 500000;   /* target E-VOUCHER per toko per hari (fixed) */
export const LAPOR_FEEBASE_T_  = 1000000;  /* target FEE BASE per toko per hari (fixed) */
export const LAPOR_CFG_KEY_ = 'LAPOR_CFG'; /* setting laporan: di Vercel via env LAPOR_CFG (JSON) */
export function laporCfgDefault_() {
  return { cabang: ZONA_NAMA,
           ac: AC_NAMA, am: AM_NAMA, jml: APP_MODE === 'atien' ? 18 : APP_MODE === 'bantenlama' ? 19 : 20, reg: APP_MODE === 'atien' ? 18 : APP_MODE === 'bantenlama' ? 19 : 20, fr: 0,
           psmW: [0, 0, 0, 0], pwpP: [0, 0], sgP: [0, 0],
           bjR: 17, bjO: 7, /* JTA Beanspot: RTD 17 toko, ONIGIRI 7 toko */
           /* Data valid marketing PPS: [{komp:'psm'|'pwp'|'sertis', iso:'YYYY-MM-DD', nilai}] */
           ppsValid: [] };
}

/* NIK khusus: admin (Rais, bisa lapor utk 2GAH Kepandean) & korwil (Abud Ubaidillah) */
export const NIK_ADMIN_ = '17114447';
export const NIK_KORWIL_ = '04060226';

/* Zona Atien: 18 toko tampil mulai sekarang (testing 31 Des), blok lama tidak diubah. */
export const ATIEN_STORES = [
  ['2GY9','RANCA PALUPUH'],['T491','RAYA TATAKAN'],['2G07','TAKTAKAN 4'],['2G12','DIPONEGORO SERANG'],
  ['2G20','TAKTAKAN SINGANDARU'],['2G97','LEGOK DRANGONG'],['2GAH','KEPANDEAN'],['2GCA','KALORAN LONTAR'],
  ['2GT7','PERUM SARIWANGI SRG'],['2GU7','PEKARUNGAN'],['T016','PASAR ROYAL'],['T043','MAYOR SYAFEI SRG'],
  ['T045','KLP 2 SERANG'],['T492','RAYA TATAKAN 2'],['T938','TAKTAKAN 3'],['TB43','RAYA CILEGON KM 3.5'],
  ['KG31','ROYAL BAROE'],['2GAE','SUKALILA KAGUNGAN'],
];
export const BANTENLAMA_STORES = [
  ['2G88','KESAWON'],['2GA7','TAMAN MUTIARA INDAH (F)'],['2GD8','TMN BANTEN LESTARI 2 (F)'],['2GT6','PERUM BIP (F)'],
  ['T897','TAMAN BANTEN LESTARI (F)'],['2GBB','RAYA WARUNG JAUD'],['2GG2','BANTEN LAMA'],['2GM5','KEGANTERAN KASEMEN'],
  ['2GN4','KILASAH'],['2GX2','SIMPANG BANTEN LAMA'],['T006','WARUNG JAUD'],['T007','WARUNG JAUD 2'],
  ['T011','KARANG ANTU'],['T014','PERTIGAAN KASEMEN'],['T769','SAWAH LUHUR'],['T922','KARANG SERANG'],
  ['T937','SAPTAMARGA'],['TB01','RAYA BANTEN KELANGGA'],['TB16','BUMI SARI PERMAI'],
];
export const ZONA_STORES = APP_MODE === 'atien' ? ATIEN_STORES : APP_MODE === 'bantenlama' ? BANTENLAMA_STORES : [];
const ZONA_KODE = new Set(ZONA_STORES.map((x) => x[0]));
export function inModeStores_(kode) {
  return !IS_ZONA || ZONA_KODE.has(String(kode || '').trim().toUpperCase());
}

/* Target APC per toko (BE Des 2026 kolom APC, dipakai target Jan 2027 dua zona) */
export const APC_TARGET = {"2G07":61425,"2G12":43861,"2G20":46912,"2G97":45621,"2GAH":40238,"2GCA":41617,"2GT7":52095,"2GU7":45769,"T016":35671,"T043":56589,"T045":49979,"T492":50198,"T938":50023,"TB43":37927,"2GY9":45426,"T491":54453,"2GAE":53828,"KG31":34744,"2G88":45686,"2GA7":56865,"2GD8":55145,"2GT6":55369,"T897":53036,"2GBB":45831,"2GG2":48974,"2GM5":52679,"2GN4":61259,"2GX2":59233,"T006":54741,"T007":48311,"T011":44419,"T014":58481,"T769":51566,"T922":45063,"T937":52964,"TB01":63936,"TB16":55403};
