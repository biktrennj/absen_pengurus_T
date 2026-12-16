/**
 * Layer Komunikasi Data (Google Apps Script + Fallback Demo CSV/LocalStorage)
 */

window.AttendanceAPI = (() => {
  const LS_URL_KEY = 'absensi_gas_url';
  const LS_DEMO_ATTENDANCE_KEY = 'absensi_demo_records';
  const LS_CACHED_MEMBERS_KEY = 'absensi_cached_members';
  const SS_TOKEN_KEY = 'absensi_auth_token';

  function getAuthToken() {
    return sessionStorage.getItem(SS_TOKEN_KEY) || '';
  }

  function setAuthToken(token) {
    if (token) {
      sessionStorage.setItem(SS_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(SS_TOKEN_KEY);
    }
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 25000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Koneksi timeout (lebih dari 25 detik). Periksa jaringan Anda.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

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

  async function login(username, password) {
    const scriptUrl = getScriptUrl();
    if (!scriptUrl) {
      throw new Error('URL Google Apps Script belum diatur.');
    }
    const res = await fetchWithTimeout(scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'login', username, password })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} saat login`);
    const data = await res.json();
    if (!data.ok) {
      if (data.error && data.error.includes('Data tidak lengkap')) {
        throw new Error('Google Apps Script masih versi lama. Perbarui Code.gs & buat New Version deployment.');
      }
      throw new Error(data.error || 'Username atau password salah.');
    }
    if (!data.token || !data.user) {
      throw new Error('Respons login dari server tidak lengkap.');
    }
    setAuthToken(data.token);
    return data.user;
  }

  async function logout() {
    const token = getAuthToken();
    const scriptUrl = getScriptUrl();
    setAuthToken('');
    if (scriptUrl && token) {
      try {
        await fetchWithTimeout(scriptUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'logout', token })
        }, 5000);
      } catch {
        // Abaikan error network saat logout
      }
    }
  }

  async function fetchAllData(startDate = '', endDate = '') {
    const scriptUrl = getScriptUrl();
    if (scriptUrl) {
      const token = getAuthToken();
      const params = new URLSearchParams({ action: 'getAll', token });
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      const sep = scriptUrl.includes('?') ? '&' : '?';
      const res = await fetchWithTimeout(`${scriptUrl}${sep}${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status} dari Google Apps Script`);
      const data = await res.json();
      if (!data.ok) {
        const err = new Error(data.error || 'Apps Script mengembalikan error');
        err.unauthorized = Boolean(data.unauthorized);
        throw err;
      }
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

    const res = await fetchWithTimeout(scriptUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify({ ...payload, token: getAuthToken() })
    });

    if (!res.ok) throw new Error(`HTTP ${res.status} saat menyimpan ke Google Sheet`);
    const data = await res.json();
    if (!data.ok) {
      const err = new Error(data.error || 'Gagal menyimpan data absensi');
      err.unauthorized = Boolean(data.unauthorized);
      throw err;
    }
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

    const res = await fetchWithTimeout(scriptUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify({ token: getAuthToken(), records })
    });

    if (!res.ok) throw new Error(`HTTP ${res.status} saat menyimpan batch ke Google Sheet`);
    const data = await res.json();
    if (!data.ok) {
      const err = new Error(data.error || 'Gagal menyimpan data absensi');
      err.unauthorized = Boolean(data.unauthorized);
      throw err;
    }
    return { ...data, demo: false };
  }

  return {
    getScriptUrl,
    setScriptUrl,
    getAuthToken,
    setAuthToken,
    isLiveMode,
    login,
    logout,
    fetchAllData,
    submitAttendance,
    submitAttendanceBatch
  };
})();
