/**
 * Layer Komunikasi Data (Google Apps Script + Fallback Demo CSV/LocalStorage)
 */

window.AttendanceAPI = (() => {
  const LS_URL_KEY = 'absensi_gas_url';
  const LS_DEMO_ATTENDANCE_KEY = 'absensi_demo_records';
  const LS_CACHED_MEMBERS_KEY = 'absensi_cached_members';

  function getScriptUrl() {
    const saved = localStorage.getItem(LS_URL_KEY);
    if (saved && saved.trim()) return saved.trim();
    return (window.APP_CONFIG.APPS_SCRIPT_URL || '').trim();
  }

  function setScriptUrl(url) {
    const clean = (url || '').trim();
    if (clean) {
      localStorage.setItem(LS_URL_KEY, clean);
    } else {
      localStorage.removeItem(LS_URL_KEY);
    }
  }

  function isLiveMode() {
    return Boolean(getScriptUrl());
  }

  function parseCsvLine(line) {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  }

  function parseMembersCsv(csvText) {
    const lines = csvText.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length < 2) return [];

    const headers = parseCsvLine(lines[0]).map(h => h.trim().toUpperCase());
    const idxNo = headers.indexOf('NO');
    const idxNiup = headers.indexOf('NIUP');
    const idxNama = headers.indexOf('NAMA');
    const idxWilayah = headers.indexOf('WILAYAH');
    const idxDaerah = headers.indexOf('DAERAH') !== -1 ? headers.indexOf('DAERAH') : headers.indexOf('DAEAH');
    const idxKamar = headers.indexOf('KAMAR');

    const members = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i]);
      const niup = idxNiup !== -1 ? (cols[idxNiup] || '').trim() : '';
      const nama = idxNama !== -1 ? (cols[idxNama] || '').trim() : '';
      if (!niup && !nama) continue;
      members.push({
        no: idxNo !== -1 ? (cols[idxNo] || '').trim() : String(i),
        niup,
        nama,
        wilayah: idxWilayah !== -1 ? (cols[idxWilayah] || '').trim() : '',
        daerah: idxDaerah !== -1 ? (cols[idxDaerah] || '').trim() : '',
        kamar: idxKamar !== -1 ? (cols[idxKamar] || '').trim() : ''
      });
    }
    return members;
  }

  async function fetchMembersFromPublicCsv() {
    const sheetId = window.APP_CONFIG.SPREADSHEET_ID;
    const url = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Gagal membaca CSV publik Google Sheet');
    const text = await res.text();
    const members = parseMembersCsv(text);
    if (members.length > 0) {
      localStorage.setItem(LS_CACHED_MEMBERS_KEY, JSON.stringify(members));
    }
    return members;
  }

  function getDemoAttendance() {
    try {
      const raw = localStorage.getItem(LS_DEMO_ATTENDANCE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveDemoAttendance(record) {
    const list = getDemoAttendance();
    const id = `${record.tanggal}_${record.kegiatan}_${record.niup}`;
    const now = new Date();
    const waktuInput = `${window.ScheduleHelper.toDateString(now)} ${window.ScheduleHelper.formatTimeNow(now)}`;
    const fullRecord = {
      id,
      tanggal: record.tanggal,
      waktuInput,
      niup: record.niup,
      nama: record.nama,
      daerah: record.daerah,
      kamar: record.kamar,
      kegiatan: record.kegiatan,
      status: record.status,
      keterangan: record.keterangan || '',
      modeOverride: Boolean(record.modeOverride)
    };

    const idx = list.findIndex(r => r.id === id);
    const updated = idx !== -1;
    if (updated) {
      list[idx] = fullRecord;
    } else {
      list.push(fullRecord);
    }
    localStorage.setItem(LS_DEMO_ATTENDANCE_KEY, JSON.stringify(list));
    return { ok: true, updated, record: fullRecord, demo: true };
  }

  async function fetchAllData() {
    const scriptUrl = getScriptUrl();
    if (scriptUrl) {
      const sep = scriptUrl.includes('?') ? '&' : '?';
      const res = await fetch(`${scriptUrl}${sep}action=getAll`);
      if (!res.ok) throw new Error(`HTTP ${res.status} dari Google Apps Script`);
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Apps Script mengembalikan error');
      if (Array.isArray(data.members) && data.members.length > 0) {
        localStorage.setItem(LS_CACHED_MEMBERS_KEY, JSON.stringify(data.members));
      }
      return {
        mode: 'live',
        members: data.members || [],
        attendance: data.attendance || []
      };
    }

    // Fallback: baca daftar pengurus dari CSV publik Google Sheet + absensi dari localStorage
    let members = [];
    try {
      members = await fetchMembersFromPublicCsv();
    } catch {
      try {
        members = JSON.parse(localStorage.getItem(LS_CACHED_MEMBERS_KEY) || '[]');
      } catch {
        members = [];
      }
    }

    return {
      mode: 'demo',
      members,
      attendance: getDemoAttendance()
    };
  }

  async function submitAttendance(payload) {
    const scriptUrl = getScriptUrl();
    if (!scriptUrl) {
      return saveDemoAttendance(payload);
    }

    const res = await fetch(scriptUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) throw new Error(`HTTP ${res.status} saat menyimpan ke Google Sheet`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Gagal menyimpan data absensi');
    return { ...data, demo: false };
  }

  async function submitAttendanceBatch(records) {
    if (!Array.isArray(records) || records.length === 0) {
      return { ok: true, savedCount: 0, records: [], demo: !getScriptUrl() };
    }

    const scriptUrl = getScriptUrl();
    if (!scriptUrl) {
      const savedRecords = records.map(r => saveDemoAttendance(r).record);
      return {
        ok: true,
        savedCount: savedRecords.length,
        records: savedRecords,
        demo: true
      };
    }

    const res = await fetch(scriptUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify({ records })
    });

    if (!res.ok) throw new Error(`HTTP ${res.status} saat menyimpan batch ke Google Sheet`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Gagal menyimpan data absensi');
    return { ...data, demo: false };
  }

  return {
    getScriptUrl,
    setScriptUrl,
    isLiveMode,
    fetchAllData,
    submitAttendance,
    submitAttendanceBatch
  };
})();
