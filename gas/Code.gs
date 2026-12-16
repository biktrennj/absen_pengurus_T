/**
 * Google Apps Script Web App untuk Aplikasi Absensi Pengurus
 * -----------------------------------------------------------
 * Fitur Keamanan & Efisiensi:
 * - Autentikasi & Token Sesi di sisi server (CacheService 12 jam)
 * - Validasi role, status whitelist, jadwal & hari libur di sisi server
 * - Batch Upsert efisien (1x baca ID Map + 1x batch insert + dedupe)
 * - Filter rentang tanggal pada doGet agar query tetap ringan
 * - Sanitasi Formula Injection pada input keterangan
 */

const MASTER_SHEET_NAME = 'Sheet1';
const ATTENDANCE_SHEET_NAME = 'Absensi';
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

// Kredensial disimpan di server-side Apps Script (tidak pernah terekspos ke GitHub Pages)
const SERVER_USERS = [
  { username: 'admin', password: 'BikTren2026', role: 'admin', label: 'Admin' },
  { username: 'absensi', password: 'absensi123', role: 'operator', label: 'Petugas Absensi' }
];

// Jadwal kegiatan resmi untuk validasi server-side bagi user non-admin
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
    const members = readMembers_(ss);
    const attendance = readAttendance_(ss, params.startDate || '', params.endDate || '');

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

    // 1. Endpoint Login (tidak memerlukan lock sheet)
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

    // 2. Endpoint Logout
    if (action === 'logout') {
      if (payload.token) {
        CacheService.getScriptCache().remove('sess_' + String(payload.token));
      }
      return jsonResponse({ ok: true });
    }

    // 3. Verifikasi Token Sesi untuk aksi simpan absensi
    const session = verifyToken_(payload.token);
    if (!session) {
      return jsonResponse({ ok: false, unauthorized: true, error: 'Sesi telah berakhir. Silakan login ulang.' });
    }

    const items = Array.isArray(payload.records) ? payload.records : [payload];
    if (items.length === 0) {
      return jsonResponse({ ok: false, error: 'Tidak ada data absensi untuk disimpan.' });
    }

    lock.waitLock(15000);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ensureAttendanceSheet_(ss);
    const tz = Session.getScriptTimeZone() || 'Asia/Jakarta';
    const now = new Date();
    const waktuInput = Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm:ss');
    const todayStr = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
    const nowDay = Number(Utilities.formatDate(now, tz, 'u')) % 7; // 0=Minggu..6=Sabtu
    const nowMinutes = Number(Utilities.formatDate(now, tz, 'H')) * 60 + Number(Utilities.formatDate(now, tz, 'm'));

    // Baca seluruh ID yang sudah ada dalam 1x query
    const lastRow = sheet.getLastRow();
    const idToRowMap = new Map();
    if (lastRow > 1) {
      const idValues = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < idValues.length; i++) {
        const existingId = String(idValues[i][0]).trim();
        if (existingId) {
          idToRowMap.set(existingId, i + 2);
        }
      }
    }

    const newRows = [];
    const newRowIdIndex = new Map();
    const savedRecords = [];
    let updatedCount = 0;
    let insertedCount = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || !item.tanggal || !item.niup || !item.kegiatan || !item.status) {
        continue;
      }

      const tanggal = String(item.tanggal).trim();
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

      // Validasi ketat untuk role non-admin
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

      const id = `${tanggal}_${kegiatan}_${niup}`;
      const safeNote = sanitizeCell_(String(item.keterangan || '').trim().slice(0, 200));

      const rowValues = [
        id,
        tanggal,
        waktuInput,
        niup,
        sanitizeCell_(String(item.nama || '').trim()),
        sanitizeCell_(String(item.daerah || '').trim()),
        sanitizeCell_(String(item.kamar || '').trim()),
        kegiatan,
        status,
        safeNote,
        (session.role === 'admin' && isOverride) ? 'YA' : 'TIDAK'
      ];

      if (idToRowMap.has(id)) {
        const rowNum = idToRowMap.get(id);
        sheet.getRange(rowNum, 1, 1, ATTENDANCE_HEADERS.length).setValues([rowValues]);
        updatedCount++;
      } else if (newRowIdIndex.has(id)) {
        // Dedupe jika ada ID kembar dalam batch yang sama
        newRows[newRowIdIndex.get(id)] = rowValues;
      } else {
        newRowIdIndex.set(id, newRows.length);
        newRows.push(rowValues);
        insertedCount++;
      }

      savedRecords.push({
        id: rowValues[0],
        tanggal: rowValues[1],
        waktuInput: rowValues[2],
        niup: rowValues[3],
        nama: rowValues[4],
        daerah: rowValues[5],
        kamar: rowValues[6],
        kegiatan: rowValues[7],
        status: rowValues[8],
        keterangan: rowValues[9],
        modeOverride: rowValues[10] === 'YA'
      });
    }

    if (newRows.length > 0) {
      const insertStartRow = lastRow < 1 ? 2 : lastRow + 1;
      sheet.getRange(insertStartRow, 1, newRows.length, ATTENDANCE_HEADERS.length).setValues(newRows);
    }

    return jsonResponse({
      ok: true,
      savedCount: savedRecords.length,
      updatedCount: updatedCount,
      insertedCount: insertedCount,
      records: savedRecords,
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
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

function readMembers_(ss) {
  const sheet = ss.getSheetByName(MASTER_SHEET_NAME) || ss.getSheets()[0];
  if (!sheet) return [];

  const values = sheet.getDataRange().getDisplayValues();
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
  return members;
}

function ensureAttendanceSheet_(ss) {
  let sheet = ss.getSheetByName(ATTENDANCE_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(ATTENDANCE_SHEET_NAME);
    sheet.getRange(1, 1, 1, ATTENDANCE_HEADERS.length).setValues([ATTENDANCE_HEADERS]);
    sheet.getRange(1, 1, 1, ATTENDANCE_HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function readAttendance_(ss, startDate, endDate) {
  const sheet = ensureAttendanceSheet_(ss);
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return [];

  const hasStart = /^\d{4}-\d{2}-\d{2}$/.test(startDate);
  const hasEnd = /^\d{4}-\d{2}-\d{2}$/.test(endDate);

  const records = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (!r[0] && !r[3]) continue;
    const tanggal = String(r[1]).trim();
    if (hasStart && tanggal < startDate) continue;
    if (hasEnd && tanggal > endDate) continue;

    records.push({
      id: String(r[0]).trim(),
      tanggal: tanggal,
      waktuInput: String(r[2]).trim(),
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
  return records;
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
