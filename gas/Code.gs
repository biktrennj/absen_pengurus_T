/**
 * Google Apps Script Web App untuk Aplikasi Absensi Pengurus
 * -----------------------------------------------------------
 * Cara Pasang:
 * 1. Buka Google Sheet Anda -> Extensions -> Apps Script.
 * 2. Hapus kode bawaan, lalu tempel seluruh kode ini.
 * 3. Klik Deploy -> New deployment -> pilih tipe "Web app".
 * 4. Execute as: "Me" | Who has access: "Anyone".
 * 5. Klik Deploy, izinkan akses, lalu salin URL Web App ke js/config.js.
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

function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'getAll';

    if (action === 'ping') {
      return jsonResponse({ ok: true, message: 'Apps Script aktif', serverTime: new Date().toISOString() });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const members = readMembers_(ss);
    const attendance = readAttendance_(ss);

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
    lock.waitLock(15000);

    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const payload = JSON.parse(raw);

    if (!payload.tanggal || !payload.niup || !payload.kegiatan || !payload.status) {
      return jsonResponse({ ok: false, error: 'Data tidak lengkap (tanggal, niup, kegiatan, status wajib diisi).' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ensureAttendanceSheet_(ss);

    const tanggal = String(payload.tanggal).trim();
    const niup = String(payload.niup).trim();
    const kegiatan = String(payload.kegiatan).trim();
    const waktuInput = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss');
    const id = `${tanggal}_${kegiatan}_${niup}`;

    const rowValues = [
      id,
      tanggal,
      waktuInput,
      niup,
      String(payload.nama || '').trim(),
      String(payload.daerah || '').trim(),
      String(payload.kamar || '').trim(),
      kegiatan,
      String(payload.status).trim(),
      String(payload.keterangan || '').trim(),
      payload.modeOverride ? 'YA' : 'TIDAK'
    ];

    const lastRow = sheet.getLastRow();
    let updated = false;

    if (lastRow > 1) {
      const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < ids.length; i++) {
        if (String(ids[i][0]).trim() === id) {
          sheet.getRange(i + 2, 1, 1, ATTENDANCE_HEADERS.length).setValues([rowValues]);
          updated = true;
          break;
        }
      }
    }

    if (!updated) {
      sheet.appendRow(rowValues);
    }

    return jsonResponse({
      ok: true,
      updated: updated,
      record: {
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
      }
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  } finally {
    lock.releaseLock();
  }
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

function readAttendance_(ss) {
  const sheet = ensureAttendanceSheet_(ss);
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return [];

  const records = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (!r[0] && !r[3]) continue;
    records.push({
      id: String(r[0]).trim(),
      tanggal: String(r[1]).trim(),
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
