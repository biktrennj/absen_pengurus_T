/**
 * Google Apps Script Web App untuk Aplikasi Absensi Pengurus
 * -----------------------------------------------------------
 * Optimasi Performa Jangka Panjang & Keamanan:
 * - Partisi tab bulanan (Absensi_YYYY_MM) agar jumlah baris per tab tetap kecil
 * - CacheService untuk daftar pengurus (Sheet1) selama 10 menit
 * - getValues() (jauh lebih cepat dari getDisplayValues())
 * - Autentikasi token sesi (admin, operator/absensi, reader)
 * - 1x round-trip: doPost langsung mengembalikan data terbaru tanggal terkait
 */

const MASTER_SHEET_NAME = 'Sheet1';
const LEGACY_ATTENDANCE_SHEET = 'Absensi';
const ATTENDANCE_HEADERS = [
  'ID',
  'TANGGAL',
  'WAKTU_INPUT',
  'NIUP',
  'NAMA',
  'DAERAH',
  'KAMAR',
  'KEGIATAN',
  'STATUS',
  'KETERANGAN',
  'MODE_OVERRIDE'
];

const VALID_STATUSES = ['Hadir', 'Izin', 'Sakit', 'Alfa'];
const TOKEN_TTL_SECONDS = 43200; // 12 jam
const MEMBERS_CACHE_TTL = 600; // 10 menit

// Kredensial disimpan di server-side Apps Script (tidak pernah terekspos ke GitHub Pages)
const SERVER_USERS = [
  { username: 'admin', password: 'BikTren2026', role: 'admin', label: 'Admin' },
  { username: 'absensi', password: 'absensi123', role: 'operator', label: 'Petugas Absensi' },
  { username: 'reader', password: '123', role: 'reader', label: 'Reader (Hanya Lihat)' }
];

const SERVER_ACTIVITIES = {
  'Pembacaan Munjiat': { start: '04:00', end: '05:30', liburDays: [] },
  'Pengajian Kitab Sore': { start: '15:00', end: '17:00', liburDays: [2, 5] },
  "Pembinaan Al-Qur'an": { start: '17:00', end: '20:00', liburDays: [1, 4] },
  'Pembacaan Rotibul Haddat': { start: '20:00', end: '21:00', liburDays: [] }
};

function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const action = params.action || 'getAll';

    if (action === 'ping') {
      return jsonResponse({ ok: true, message: 'Apps Script aktif', serverTime: new Date().toISOString() });
    }

    const session = verifyToken_(params.token);
    if (!session) {
      return jsonResponse({ ok: false, unauthorized: true, error: 'Sesi tidak valid atau telah berakhir. Silakan login ulang.' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const members = readMembersCached_(ss);
    const attendance = readAttendanceRange_(ss, params.startDate || '', params.endDate || '');

    return jsonResponse({
      ok: true,
      members: members,
      attendance: attendance,
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const payload = JSON.parse(raw);
    const action = payload.action || 'save';

    if (action === 'login') {
      const username = String(payload.username || '').trim();
      const password = String(payload.password || '');
      const user = SERVER_USERS.find(u => u.username === username && u.password === password);
      if (!user) {
        return jsonResponse({ ok: false, error: 'Username atau password salah.' });
      }
      const token = Utilities.getUuid();
      const sessionData = { username: user.username, role: user.role, label: user.label };
      CacheService.getScriptCache().put('sess_' + token, JSON.stringify(sessionData), TOKEN_TTL_SECONDS);
      return jsonResponse({ ok: true, token: token, user: sessionData });
    }

    if (action === 'logout') {
      if (payload.token) {
        CacheService.getScriptCache().remove('sess_' + String(payload.token));
      }
      return jsonResponse({ ok: true });
    }

    const session = verifyToken_(payload.token);
    if (!session) {
      return jsonResponse({ ok: false, unauthorized: true, error: 'Sesi telah berakhir. Silakan login ulang.' });
    }

    if (session.role === 'reader') {
      return jsonResponse({ ok: false, error: 'Akses ditolak: akun Reader hanya memiliki izin lihat data.' });
    }

    const items = Array.isArray(payload.records) ? payload.records : [payload];
    if (items.length === 0) {
      return jsonResponse({ ok: false, error: 'Tidak ada data absensi untuk disimpan.' });
    }

    lock.waitLock(15000);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const tz = Session.getScriptTimeZone() || 'Asia/Jakarta';
    const now = new Date();
    const waktuInput = Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm:ss');
    const todayStr = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
    const nowDay = Number(Utilities.formatDate(now, tz, 'u')) % 7;
    const nowMinutes = Number(Utilities.formatDate(now, tz, 'H')) * 60 + Number(Utilities.formatDate(now, tz, 'm'));

    // Kelompokkan item berdasarkan bulan (Absensi_YYYY_MM)
    const groupedBySheet = new Map();
    const touchedDates = new Set();

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || !item.tanggal || !item.niup || !item.kegiatan || !item.status) {
        continue;
      }

      const tanggal = String(item.tanggal).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
        return jsonResponse({ ok: false, error: `Format tanggal tidak valid: ${tanggal}` });
      }
      const niup = String(item.niup).trim();
      const kegiatan = String(item.kegiatan).trim();
      const status = String(item.status).trim();

      if (VALID_STATUSES.indexOf(status) === -1) {
        return jsonResponse({ ok: false, error: `Status tidak valid: ${status}` });
      }

      const actRule = SERVER_ACTIVITIES[kegiatan];
      if (!actRule) {
        return jsonResponse({ ok: false, error: `Kegiatan tidak dikenali: ${kegiatan}` });
      }

      const isOverride = Boolean(item.modeOverride);
      if (session.role !== 'admin') {
        if (isOverride) {
          return jsonResponse({ ok: false, error: 'Akses ditolak: hanya Admin yang dapat menggunakan Mode Override.' });
        }
        if (tanggal !== todayStr) {
          return jsonResponse({ ok: false, error: 'Petugas hanya dapat menginput absensi untuk tanggal hari ini.' });
        }
        if (actRule.liburDays.indexOf(nowDay) !== -1) {
          return jsonResponse({ ok: false, error: `${kegiatan} sedang libur hari ini.` });
        }
        const startMin = hhmmToMin_(actRule.start);
        const endMin = hhmmToMin_(actRule.end);
        if (nowMinutes < startMin || nowMinutes > endMin) {
          return jsonResponse({ ok: false, error: `Di luar jam absen ${kegiatan} (${actRule.start} - ${actRule.end}).` });
        }
      }

      const sheetName = getMonthSheetName_(tanggal);
      if (!groupedBySheet.has(sheetName)) {
        groupedBySheet.set(sheetName, []);
      }
      groupedBySheet.get(sheetName).push({
        tanggal,
        niup,
        kegiatan,
        status,
        nama: sanitizeCell_(String(item.nama || '').trim()),
        daerah: sanitizeCell_(String(item.daerah || '').trim()),
        kamar: sanitizeCell_(String(item.kamar || '').trim()),
        keterangan: sanitizeCell_(String(item.keterangan || '').trim().slice(0, 200)),
        modeOverride: (session.role === 'admin' && isOverride) ? 'YA' : 'TIDAK'
      });
      touchedDates.add(tanggal);
    }

    const savedRecords = [];
    let updatedCount = 0;
    let insertedCount = 0;

    groupedBySheet.forEach((groupItems, sheetName) => {
      const sheet = ensureSheetWithHeaders_(ss, sheetName);
      const lastRow = sheet.getLastRow();
      const idToRowMap = new Map();

      if (lastRow > 1) {
        const idValues = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
        for (let r = 0; r < idValues.length; r++) {
          const existingId = String(idValues[r][0]).trim();
          if (existingId) {
            idToRowMap.set(existingId, r + 2);
          }
        }
      }

      const newRows = [];
      const newRowIdIndex = new Map();

      for (let i = 0; i < groupItems.length; i++) {
        const g = groupItems[i];
        const id = `${g.tanggal}_${g.kegiatan}_${g.niup}`;
        const rowValues = [
          id,
          "'" + g.tanggal, // Simpan sebagai teks agar Google Sheet tidak mengubah jadi Date object
          "'" + waktuInput,
          "'" + g.niup,
          g.nama,
          g.daerah,
          g.kamar,
          g.kegiatan,
          g.status,
          g.keterangan,
          g.modeOverride
        ];

        if (idToRowMap.has(id)) {
          const rowNum = idToRowMap.get(id);
          sheet.getRange(rowNum, 1, 1, ATTENDANCE_HEADERS.length).setValues([rowValues]);
          updatedCount++;
        } else if (newRowIdIndex.has(id)) {
          newRows[newRowIdIndex.get(id)] = rowValues;
        } else {
          newRowIdIndex.set(id, newRows.length);
          newRows.push(rowValues);
          insertedCount++;
        }

        savedRecords.push({
          id: id,
          tanggal: g.tanggal,
          waktuInput: waktuInput,
          niup: g.niup,
          nama: g.nama,
          daerah: g.daerah,
          kamar: g.kamar,
          kegiatan: g.kegiatan,
          status: g.status,
          keterangan: g.keterangan,
          modeOverride: g.modeOverride === 'YA'
        });
      }

      if (newRows.length > 0) {
        const insertStartRow = lastRow < 1 ? 2 : lastRow + 1;
        sheet.getRange(insertStartRow, 1, newRows.length, ATTENDANCE_HEADERS.length).setValues(newRows);
      }
    });

    // Kembalikan juga data terbaru untuk tanggal yang disentuh (1x round-trip, anti-bentrok)
    const dateList = Array.from(touchedDates).sort();
    const latestDateRecords = dateList.length > 0
      ? readAttendanceRange_(ss, dateList[0], dateList[dateList.length - 1])
      : [];

    return jsonResponse({
      ok: true,
      savedCount: savedRecords.length,
      updatedCount: updatedCount,
      insertedCount: insertedCount,
      records: savedRecords,
      latestDateRecords: latestDateRecords,
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

function getMonthSheetName_(dateStr) {
  return `Absensi_${dateStr.slice(0, 4)}_${dateStr.slice(5, 7)}`;
}

function enumerateMonthSheetNames_(ss, startDate, endDate) {
  const hasStart = /^\d{4}-\d{2}-\d{2}$/.test(startDate);
  const hasEnd = /^\d{4}-\d{2}-\d{2}$/.test(endDate);

  if (!hasStart || !hasEnd) {
    return ss.getSheets()
      .map(s => s.getName())
      .filter(name => name === LEGACY_ATTENDANCE_SHEET || /^Absensi_\d{4}_\d{2}$/.test(name));
  }

  const names = [];
  let y = Number(startDate.slice(0, 4));
  let m = Number(startDate.slice(5, 7));
  const endY = Number(endDate.slice(0, 4));
  const endM = Number(endDate.slice(5, 7));
  let guard = 0;

  while ((y < endY || (y === endY && m <= endM)) && guard < 120) {
    names.push(`Absensi_${y}_${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
    guard++;
  }

  if (ss.getSheetByName(LEGACY_ATTENDANCE_SHEET)) {
    names.push(LEGACY_ATTENDANCE_SHEET);
  }
  return names;
}

function verifyToken_(token) {
  if (!token) return null;
  const cached = CacheService.getScriptCache().get('sess_' + String(token).trim());
  if (!cached) return null;
  try {
    return JSON.parse(cached);
  } catch (e) {
    return null;
  }
}

function hhmmToMin_(hhmm) {
  const parts = hhmm.split(':');
  return Number(parts[0]) * 60 + Number(parts[1]);
}

function sanitizeCell_(str) {
  if (!str) return '';
  const first = str.charAt(0);
  if (first === '=' || first === '+' || first === '-' || first === '@' || first === '\t' || first === '\r') {
    return "'" + str;
  }
  return str;
}

function readMembersCached_(ss) {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('master_members_v1');
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (e) {}
  }

  const sheet = ss.getSheetByName(MASTER_SHEET_NAME) || ss.getSheets()[0];
  if (!sheet) return [];

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];

  const headers = values[0].map(h => String(h).trim().toUpperCase());
  const idxNo = headers.indexOf('NO');
  const idxNiup = headers.indexOf('NIUP');
  const idxNama = headers.indexOf('NAMA');
  const idxWilayah = headers.indexOf('WILAYAH');
  const idxDaerah = headers.indexOf('DAERAH') !== -1 ? headers.indexOf('DAERAH') : headers.indexOf('DAEAH');
  const idxKamar = headers.indexOf('KAMAR');

  const members = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const niup = idxNiup !== -1 ? String(row[idxNiup]).trim() : '';
    const nama = idxNama !== -1 ? String(row[idxNama]).trim() : '';
    if (!niup && !nama) continue;

    members.push({
      no: idxNo !== -1 ? String(row[idxNo]).trim() : String(i),
      niup: niup,
      nama: nama,
      wilayah: idxWilayah !== -1 ? String(row[idxWilayah]).trim() : '',
      daerah: idxDaerah !== -1 ? String(row[idxDaerah]).trim() : '',
      kamar: idxKamar !== -1 ? String(row[idxKamar]).trim() : ''
    });
  }

  try {
    cache.put('master_members_v1', JSON.stringify(members), MEMBERS_CACHE_TTL);
  } catch (e) {}
  return members;
}

function ensureSheetWithHeaders_(ss, sheetName) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.getRange(1, 1, 1, ATTENDANCE_HEADERS.length).setValues([ATTENDANCE_HEADERS]);
    sheet.getRange(1, 1, 1, ATTENDANCE_HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function formatSheetDateVal_(val, tz) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, tz, 'yyyy-MM-dd');
  }
  return String(val || '').trim();
}

function formatSheetDateTimeVal_(val, tz) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, tz, 'yyyy-MM-dd HH:mm:ss');
  }
  return String(val || '').trim();
}

function readAttendanceRange_(ss, startDate, endDate) {
  const hasStart = /^\d{4}-\d{2}-\d{2}$/.test(startDate);
  const hasEnd = /^\d{4}-\d{2}-\d{2}$/.test(endDate);
  const tz = Session.getScriptTimeZone() || 'Asia/Jakarta';

  const sheetNames = enumerateMonthSheetNames_(ss, startDate, endDate);
  const records = [];

  for (let s = 0; s < sheetNames.length; s++) {
    const sheet = ss.getSheetByName(sheetNames[s]);
    if (!sheet || sheet.getLastRow() < 2) continue;

    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      const r = values[i];
      if (!r[0] && !r[3]) continue;
      const tanggal = formatSheetDateVal_(r[1], tz);
      if (hasStart && tanggal < startDate) continue;
      if (hasEnd && tanggal > endDate) continue;

      records.push({
        id: String(r[0]).trim(),
        tanggal: tanggal,
        waktuInput: formatSheetDateTimeVal_(r[2], tz),
        niup: String(r[3]).trim(),
        nama: String(r[4]).trim(),
        daerah: String(r[5]).trim(),
        kamar: String(r[6]).trim(),
        kegiatan: String(r[7]).trim(),
        status: String(r[8]).trim(),
        keterangan: String(r[9]).trim(),
        modeOverride: String(r[10]).trim() === 'YA'
      });
    }
  }

  return records;
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
