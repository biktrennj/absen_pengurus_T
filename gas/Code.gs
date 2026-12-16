/**
 * Google Apps Script Web App untuk Aplikasi Absensi Pengurus
 * -----------------------------------------------------------
 * Fitur:
 * - Batch Upsert efisien (1x baca ID Map + 1x batch insert untuk baris baru)
 * - LockService untuk mencegah race condition saat 2+ user input bersamaan
 * - Kompatibel dengan single record maupun batch { records: [...] }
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

    // Mendukung batch { records: [...] } atau single object
    const items = Array.isArray(payload.records) ? payload.records : [payload];
    if (items.length === 0) {
      return jsonResponse({ ok: false, error: 'Tidak ada data absensi untuk disimpan.' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ensureAttendanceSheet_(ss);
    const waktuInput = Utilities.formatDate(
      new Date(),
      Session.getScriptTimeZone() || 'Asia/Jakarta',
      'yyyy-MM-dd HH:mm:ss'
    );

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
      const id = `${tanggal}_${kegiatan}_${niup}`;

      const rowValues = [
        id,
        tanggal,
        waktuInput,
        niup,
        String(item.nama || '').trim(),
        String(item.daerah || '').trim(),
        String(item.kamar || '').trim(),
        kegiatan,
        String(item.status).trim(),
        String(item.keterangan || '').trim(),
        item.modeOverride ? 'YA' : 'TIDAK'
      ];

      if (idToRowMap.has(id)) {
        const rowNum = idToRowMap.get(id);
        sheet.getRange(rowNum, 1, 1, ATTENDANCE_HEADERS.length).setValues([rowValues]);
        updatedCount++;
      } else {
        newRows.push(rowValues);
        // Catat row mendatang agar duplikat di dalam batch yang sama tidak double insert
        idToRowMap.set(id, lastRow + newRows.length);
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

    // Batch insert 1x tulis untuk semua baris baru (sangat cepat)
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
