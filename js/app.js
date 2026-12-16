/**
 * Controller Utama Aplikasi Absensi Pengurus
 */

(() => {
  const { ACTIVITIES, STATUS_OPTIONS } = window.APP_CONFIG;
  const Sched = window.ScheduleHelper;
  const API = window.AttendanceAPI;

  const state = {
    mode: 'demo',
    members: [],
    attendance: [],
    currentView: 'dashboard',
    adminMode: false,
    isSubmitting: false
  };

  // DOM Elements
  const el = {
    liveDate: document.getElementById('live-date'),
    liveClock: document.getElementById('live-clock'),
    connDot: document.getElementById('conn-dot'),
    connLabel: document.getElementById('conn-label'),
    demoBanner: document.getElementById('demo-banner'),
    btnRefresh: document.getElementById('btn-refresh'),
    btnOpenSettings: document.getElementById('btn-open-settings'),
    btnBannerSetup: document.getElementById('btn-banner-setup'),
    btnQuickAbsen: document.getElementById('btn-quick-absen'),

    navBtns: document.querySelectorAll('.nav-btn'),
    views: {
      dashboard: document.getElementById('view-dashboard'),
      absensi: document.getElementById('view-absensi'),
      rekap: document.getElementById('view-rekap')
    },

    // Dashboard
    dashboardDateLabel: document.getElementById('dashboard-date-label'),
    dashboardKpis: document.getElementById('dashboard-kpis'),
    dashboardActivities: document.getElementById('dashboard-activities'),

    // Absensi
    toggleAdminMode: document.getElementById('toggle-admin-mode'),
    absensiActivity: document.getElementById('absensi-activity'),
    absensiDate: document.getElementById('absensi-date'),
    absensiScheduleBanner: document.getElementById('absensi-schedule-banner'),
    formLockBadge: document.getElementById('form-lock-badge'),
    absensiForm: document.getElementById('absensi-form'),
    memberSearch: document.getElementById('member-search'),
    memberDropdown: document.getElementById('member-dropdown'),
    memberSelect: document.getElementById('member-select'),
    selectedMemberInfo: document.getElementById('selected-member-info'),
    absensiNote: document.getElementById('absensi-note'),
    btnSubmitAbsen: document.getElementById('btn-submit-absen'),
    monitoringSubtitle: document.getElementById('monitoring-subtitle'),
    monitoringCount: document.getElementById('monitoring-count'),
    monitoringTbody: document.getElementById('monitoring-tbody'),

    // Rekapitulasi
    rekapStart: document.getElementById('rekap-start'),
    rekapEnd: document.getElementById('rekap-end'),
    rekapActivity: document.getElementById('rekap-activity'),
    rekapSearch: document.getElementById('rekap-search'),
    rekapSummaryMeta: document.getElementById('rekap-summary-meta'),
    rekapSummaryTbody: document.getElementById('rekap-summary-tbody'),
    rekapLogCount: document.getElementById('rekap-log-count'),
    rekapLogTbody: document.getElementById('rekap-log-tbody'),
    btnExportCsv: document.getElementById('btn-export-csv'),

    // Modal Settings
    modalSettings: document.getElementById('modal-settings'),
    btnCloseSettings: document.getElementById('btn-close-settings'),
    inputGasUrl: document.getElementById('input-gas-url'),
    btnSaveGasUrl: document.getElementById('btn-save-gas-url'),
    btnResetGasUrl: document.getElementById('btn-reset-gas-url'),

    toastContainer: document.getElementById('toast-container')
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    el.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3500);
  }

  function statusBadgeClass(status) {
    const found = STATUS_OPTIONS.find(s => s.value.toLowerCase() === String(status).toLowerCase());
    return found ? found.colorClass : 'badge-neutral';
  }

  function activityBadgeClass(code) {
    if (code === 'OPEN') return 'badge-open';
    if (code === 'UPCOMING') return 'badge-upcoming';
    if (code === 'HOLIDAY') return 'badge-holiday';
    return 'badge-closed';
  }

  function updateClock() {
    const now = new Date();
    const todayStr = Sched.toDateString(now);
    el.liveDate.textContent = Sched.formatDateIndo(todayStr);
    el.liveClock.textContent = Sched.formatTimeNow(now);
  }

  function switchView(viewName) {
    state.currentView = viewName;
    el.navBtns.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    Object.entries(el.views).forEach(([key, section]) => {
      section.classList.toggle('active', key === viewName);
    });

    if (viewName === 'dashboard') renderDashboard();
    if (viewName === 'absensi') renderAbsensiView();
    if (viewName === 'rekap') renderRekapView();
  }

  function populateSelectOptions() {
    el.absensiActivity.innerHTML = ACTIVITIES.map(
      act => `<option value="${escapeHtml(act.id)}">${escapeHtml(act.name)} (${act.startTime} - ${act.endTime})</option>`
    ).join('');

    const active = Sched.getActiveActivity(ACTIVITIES);
    if (active) {
      el.absensiActivity.value = active.id;
    }

    const todayStr = Sched.toDateString();
    el.absensiDate.value = todayStr;

    el.rekapActivity.innerHTML = [
      '<option value="ALL">Semua Kegiatan</option>',
      ...ACTIVITIES.map(act => `<option value="${escapeHtml(act.name)}">${escapeHtml(act.name)}</option>`)
    ].join('');

    const firstDayOfMonth = `${todayStr.slice(0, 8)}01`;
    el.rekapStart.value = firstDayOfMonth;
    el.rekapEnd.value = todayStr;
  }

  function populateMemberSelect() {
    const options = ['<option value="">-- Pilih Pengurus --</option>'];
    state.members.forEach(m => {
      options.push(`<option value="${escapeHtml(m.niup)}">${escapeHtml(m.nama)} (${escapeHtml(m.niup)})</option>`);
    });
    el.memberSelect.innerHTML = options.join('');
  }

  function updateConnectionUi() {
    const isLive = state.mode === 'live';
    el.connDot.className = `conn-dot ${isLive ? 'live' : 'demo'}`;
    el.connLabel.textContent = isLive ? 'Terhubung Sheet' : 'Mode Preview';
    el.demoBanner.classList.toggle('hidden', isLive);
  }

  async function loadData(showFeedback = false) {
    el.connLabel.textContent = 'Menyinkronkan...';
    try {
      const result = await API.fetchAllData();
      state.mode = result.mode;
      state.members = result.members || [];
      state.attendance = result.attendance || [];
      updateConnectionUi();
      populateMemberSelect();
      renderDashboard();
      renderAbsensiView();
      renderRekapView();
      if (showFeedback) {
        showToast(`Data berhasil dimuat (${state.members.length} pengurus).`, 'success');
      }
    } catch (err) {
      updateConnectionUi();
      showToast(`Gagal memuat data: ${err.message}`, 'error');
    }
  }

  // ========================
  // VIEW 1: DASHBOARD
  // ========================
  function renderDashboard() {
    const now = new Date();
    const todayStr = Sched.toDateString(now);
    el.dashboardDateLabel.textContent = `Ringkasan kegiatan & kehadiran — ${Sched.formatDateIndo(todayStr)}`;

    const todayRecords = state.attendance.filter(r => r.tanggal === todayStr);
    const countHadir = todayRecords.filter(r => r.status === 'Hadir').length;
    const countIzinSakit = todayRecords.filter(r => r.status === 'Izin' || r.status === 'Sakit').length;
    const countAlfa = todayRecords.filter(r => r.status === 'Alfa').length;

    const scheduledToday = ACTIVITIES.filter(a => Sched.isActivityScheduledOnDate(a, todayStr));
    const totalTargetToday = scheduledToday.length * state.members.length;

    el.dashboardKpis.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Total Pengurus</div>
        <div class="kpi-value">${state.members.length}</div>
        <div class="kpi-sub">${scheduledToday.length} kegiatan aktif hari ini</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Hadir Hari Ini</div>
        <div class="kpi-value" style="color: var(--success)">${countHadir}</div>
        <div class="kpi-sub">Dari ${totalTargetToday} target sesi hari ini</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Izin / Sakit</div>
        <div class="kpi-value" style="color: var(--info)">${countIzinSakit}</div>
        <div class="kpi-sub">Tercatat hari ini</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Alfa Tercatat</div>
        <div class="kpi-value" style="color: var(--danger)">${countAlfa}</div>
        <div class="kpi-sub">Tanpa keterangan hari ini</div>
      </div>
    `;

    el.dashboardActivities.innerHTML = ACTIVITIES.map(act => {
      const st = Sched.getActivityStatus(act, todayStr, now);
      const actRecords = todayRecords.filter(r => r.kegiatan === act.name);
      const total = state.members.length;
      const pct = total > 0 ? Math.round((actRecords.length / total) * 100) : 0;

      return `
        <div class="activity-card ${st.code === 'OPEN' ? 'is-open' : ''}">
          <div>
            <div class="activity-top">
              <div>
                <div class="activity-name">${escapeHtml(act.name)}</div>
                <div class="activity-time">${act.startTime} - ${act.endTime}</div>
              </div>
              <span class="badge ${activityBadgeClass(st.code)}">${escapeHtml(st.label)}</span>
            </div>
            <div class="activity-schedule mt-2">${escapeHtml(act.scheduleLabel)}</div>
          </div>

          <div>
            <div class="progress-track">
              <div class="progress-fill" style="width: ${pct}%"></div>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.8rem; margin-bottom:0.65rem;">
              <span class="muted">Sudah absen: <strong>${actRecords.length}/${total}</strong></span>
              <span><strong>${pct}%</strong></span>
            </div>
            <button
              type="button"
              class="btn btn-sm ${st.code === 'OPEN' ? 'btn-primary' : 'btn-secondary'} btn-block js-goto-absen"
              data-activity-id="${escapeHtml(act.id)}"
            >
              ${st.code === 'OPEN' ? 'Input Absen Sekarang' : 'Lihat / Input Susulan'}
            </button>
          </div>
        </div>
      `;
    }).join('');

    document.querySelectorAll('.js-goto-absen').forEach(btn => {
      btn.addEventListener('click', () => {
        el.absensiActivity.value = btn.dataset.activityId;
        el.absensiDate.value = Sched.toDateString();
        switchView('absensi');
      });
    });
  }

  // ========================
  // VIEW 2: ABSENSI
  // ========================
  function getSelectedActivity() {
    const id = el.absensiActivity.value;
    return ACTIVITIES.find(a => a.id === id) || ACTIVITIES[0];
  }

  function renderAbsensiView() {
    const act = getSelectedActivity();
    const dateStr = el.absensiDate.value || Sched.toDateString();
    const st = Sched.getActivityStatus(act, dateStr, new Date());
    const unlocked = st.canInput || state.adminMode;

    // Schedule banner
    if (st.canInput) {
      el.absensiScheduleBanner.className = 'schedule-banner is-open';
      el.absensiScheduleBanner.textContent = `✓ ${st.detail}`;
      el.formLockBadge.className = 'badge badge-open';
      el.formLockBadge.textContent = 'Terbuka';
    } else if (state.adminMode) {
      el.absensiScheduleBanner.className = 'schedule-banner is-override';
      el.absensiScheduleBanner.textContent = `⚠ Mode Admin Aktif (Override): ${st.detail}`;
      el.formLockBadge.className = 'badge badge-upcoming';
      el.formLockBadge.textContent = 'Mode Admin';
    } else {
      el.absensiScheduleBanner.className = 'schedule-banner is-locked';
      el.absensiScheduleBanner.textContent = `🔒 Form Terkunci (${st.label}): ${st.detail}`;
      el.formLockBadge.className = 'badge badge-closed';
      el.formLockBadge.textContent = 'Terkunci';
    }

    // Lock / unlock form controls
    el.memberSearch.disabled = !unlocked;
    el.memberSelect.disabled = !unlocked;
    el.absensiNote.disabled = !unlocked;
    el.btnSubmitAbsen.disabled = !unlocked || state.isSubmitting;
    el.absensiForm.querySelectorAll('input[name="status"]').forEach(r => {
      r.disabled = !unlocked;
    });

    // Monitoring table
    el.monitoringSubtitle.textContent = `${act.name} — ${Sched.formatDateIndo(dateStr)}`;
    const recordsMap = new Map();
    state.attendance
      .filter(r => r.tanggal === dateStr && r.kegiatan === act.name)
      .forEach(r => recordsMap.set(String(r.niup), r));

    el.monitoringCount.textContent = `${recordsMap.size}/${state.members.length} Tercatat`;

    if (state.members.length === 0) {
      el.monitoringTbody.innerHTML = '<tr><td colspan="4" class="text-center muted">Belum ada data pengurus.</td></tr>';
      return;
    }

    el.monitoringTbody.innerHTML = state.members.map(m => {
      const rec = recordsMap.get(String(m.niup));
      const badge = rec
        ? `<span class="badge ${statusBadgeClass(rec.status)}">${escapeHtml(rec.status)}</span>`
        : '<span class="badge badge-neutral">Belum Absen</span>';

      return `
        <tr>
          <td>
            <div style="font-weight:600">${escapeHtml(m.nama)}</div>
            <div class="text-sm muted">${escapeHtml(m.niup)}</div>
          </td>
          <td>${escapeHtml(m.kamar || '-')}</td>
          <td>${badge}</td>
          <td>
            <button
              type="button"
              class="btn btn-sm btn-secondary js-pick-member"
              data-niup="${escapeHtml(m.niup)}"
              ${!unlocked ? 'disabled' : ''}
            >
              ${rec ? 'Ubah' : 'Isi'}
            </button>
          </td>
        </tr>
      `;
    }).join('');

    el.monitoringTbody.querySelectorAll('.js-pick-member').forEach(btn => {
      btn.addEventListener('click', () => {
        selectMemberByNiup(btn.dataset.niup);
        el.absensiForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });

    updateSelectedMemberInfo();
  }

  function selectMemberByNiup(niup) {
    const member = state.members.find(m => String(m.niup) === String(niup));
    if (!member) return;

    el.memberSelect.value = member.niup;
    el.memberSearch.value = member.nama;
    el.memberDropdown.classList.add('hidden');
    updateSelectedMemberInfo();

    // Prefill jika sudah ada absen hari ini untuk kegiatan ini
    const act = getSelectedActivity();
    const dateStr = el.absensiDate.value || Sched.toDateString();
    const existing = state.attendance.find(
      r => r.tanggal === dateStr && r.kegiatan === act.name && String(r.niup) === String(member.niup)
    );

    if (existing) {
      const radio = el.absensiForm.querySelector(`input[name="status"][value="${existing.status}"]`);
      if (radio) radio.checked = true;
      el.absensiNote.value = existing.keterangan || '';
    } else {
      const radioHadir = el.absensiForm.querySelector('input[name="status"][value="Hadir"]');
      if (radioHadir) radioHadir.checked = true;
      el.absensiNote.value = '';
    }
  }

  function updateSelectedMemberInfo() {
    const niup = el.memberSelect.value;
    const member = state.members.find(m => String(m.niup) === String(niup));
    if (!member) {
      el.selectedMemberInfo.classList.add('hidden');
      el.selectedMemberInfo.innerHTML = '';
      return;
    }

    el.selectedMemberInfo.classList.remove('hidden');
    el.selectedMemberInfo.innerHTML = `
      <strong>${escapeHtml(member.nama)}</strong> (NIUP: ${escapeHtml(member.niup)})<br />
      <span class="muted">${escapeHtml(member.daerah || '-')} • Kamar ${escapeHtml(member.kamar || '-')}</span>
    `;
  }

  function renderMemberDropdown(query) {
    const q = query.trim().toLowerCase();
    const filtered = state.members.filter(
      m => m.nama.toLowerCase().includes(q) || String(m.niup).toLowerCase().includes(q)
    );

    if (filtered.length === 0) {
      el.memberDropdown.innerHTML = '<div class="search-item muted">Pengurus tidak ditemukan</div>';
      el.memberDropdown.classList.remove('hidden');
      return;
    }

    el.memberDropdown.innerHTML = filtered.map(m => `
      <div class="search-item" data-niup="${escapeHtml(m.niup)}">
        <div><strong>${escapeHtml(m.nama)}</strong></div>
        <div class="search-item-sub">NIUP: ${escapeHtml(m.niup)} • Kamar ${escapeHtml(m.kamar || '-')}</div>
      </div>
    `).join('');

    el.memberDropdown.querySelectorAll('.search-item[data-niup]').forEach(item => {
      item.addEventListener('click', () => {
        selectMemberByNiup(item.dataset.niup);
      });
    });

    el.memberDropdown.classList.remove('hidden');
  }

  async function handleSubmitAbsensi(e) {
    e.preventDefault();
    if (state.isSubmitting) return;

    const act = getSelectedActivity();
    const dateStr = el.absensiDate.value || Sched.toDateString();
    const st = Sched.getActivityStatus(act, dateStr, new Date());

    if (!st.canInput && !state.adminMode) {
      showToast('Input terkunci di luar jam absen atau hari libur.', 'error');
      return;
    }

    const niup = el.memberSelect.value;
    const member = state.members.find(m => String(m.niup) === String(niup));
    if (!member) {
      showToast('Silakan pilih pengurus terlebih dahulu.', 'error');
      return;
    }

    const statusRadio = el.absensiForm.querySelector('input[name="status"]:checked');
    const status = statusRadio ? statusRadio.value : 'Hadir';
    const keterangan = el.absensiNote.value.trim();

    const payload = {
      tanggal: dateStr,
      niup: member.niup,
      nama: member.nama,
      daerah: member.daerah,
      kamar: member.kamar,
      kegiatan: act.name,
      status,
      keterangan,
      modeOverride: !st.canInput && state.adminMode
    };

    state.isSubmitting = true;
    el.btnSubmitAbsen.disabled = true;
    el.btnSubmitAbsen.textContent = 'Menyimpan...';

    try {
      const res = await API.submitAttendance(payload);
      const saved = res.record;
      const idx = state.attendance.findIndex(r => r.id === saved.id);
      if (idx !== -1) {
        state.attendance[idx] = saved;
      } else {
        state.attendance.push(saved);
      }

      showToast(
        `${res.updated ? 'Diperbarui' : 'Tersimpan'}: ${member.nama} (${status})${res.demo ? ' [Lokal]' : ''}`,
        'success'
      );

      el.memberSelect.value = '';
      el.memberSearch.value = '';
      el.absensiNote.value = '';
      updateSelectedMemberInfo();
      renderAbsensiView();
      renderDashboard();
    } catch (err) {
      showToast(`Gagal menyimpan: ${err.message}`, 'error');
    } finally {
      state.isSubmitting = false;
      el.btnSubmitAbsen.textContent = 'Simpan Absensi';
      renderAbsensiView();
    }
  }

  // ========================
  // VIEW 3: REKAPITULASI
  // ========================
  function getRekapFilteredData() {
    const startDate = el.rekapStart.value || Sched.toDateString();
    const endDate = el.rekapEnd.value || Sched.toDateString();
    const activityFilter = el.rekapActivity.value || 'ALL';
    const search = (el.rekapSearch.value || '').trim().toLowerCase();

    const dates = Sched.enumerateDates(startDate, endDate);
    const targetActivities = activityFilter === 'ALL'
      ? ACTIVITIES
      : ACTIVITIES.filter(a => a.name === activityFilter);

    let totalScheduledSessions = 0;
    dates.forEach(d => {
      targetActivities.forEach(act => {
        if (Sched.isActivityScheduledOnDate(act, d)) {
          totalScheduledSessions++;
        }
      });
    });

    const filteredLogs = state.attendance.filter(r => {
      if (r.tanggal < startDate || r.tanggal > endDate) return false;
      if (activityFilter !== 'ALL' && r.kegiatan !== activityFilter) return false;
      if (search) {
        const match = r.nama.toLowerCase().includes(search) || String(r.niup).toLowerCase().includes(search);
        if (!match) return false;
      }
      return true;
    });

    const filteredMembers = state.members.filter(m => {
      if (!search) return true;
      return m.nama.toLowerCase().includes(search) || String(m.niup).toLowerCase().includes(search);
    });

    const summaryRows = filteredMembers.map((m, idx) => {
      const mLogs = filteredLogs.filter(r => String(r.niup) === String(m.niup));
      const hadir = mLogs.filter(r => r.status === 'Hadir').length;
      const izin = mLogs.filter(r => r.status === 'Izin').length;
      const sakit = mLogs.filter(r => r.status === 'Sakit').length;
      const alfa = mLogs.filter(r => r.status === 'Alfa').length;
      const pct = totalScheduledSessions > 0 ? Math.round((hadir / totalScheduledSessions) * 100) : 0;

      return {
        no: m.no || idx + 1,
        niup: m.niup,
        nama: m.nama,
        daerah: m.daerah,
        kamar: m.kamar,
        hadir,
        izin,
        sakit,
        alfa,
        totalScheduledSessions,
        pct
      };
    });

    return { startDate, endDate, totalScheduledSessions, summaryRows, filteredLogs };
  }

  function renderRekapView() {
    const { startDate, endDate, totalScheduledSessions, summaryRows, filteredLogs } = getRekapFilteredData();

    el.rekapSummaryMeta.textContent = `Periode ${startDate} s/d ${endDate} • ${totalScheduledSessions} sesi wajib`;

    if (summaryRows.length === 0) {
      el.rekapSummaryTbody.innerHTML = '<tr><td colspan="10" class="text-center muted">Tidak ada data yang cocok.</td></tr>';
    } else {
      el.rekapSummaryTbody.innerHTML = summaryRows.map(row => `
        <tr>
          <td>${escapeHtml(row.no)}</td>
          <td>${escapeHtml(row.niup)}</td>
          <td><strong>${escapeHtml(row.nama)}</strong></td>
          <td>${escapeHtml(row.daerah || '-')} / ${escapeHtml(row.kamar || '-')}</td>
          <td class="text-center"><span class="badge badge-hadir">${row.hadir}</span></td>
          <td class="text-center"><span class="badge badge-izin">${row.izin}</span></td>
          <td class="text-center"><span class="badge badge-sakit">${row.sakit}</span></td>
          <td class="text-center"><span class="badge badge-alfa">${row.alfa}</span></td>
          <td class="text-center">${row.totalScheduledSessions}</td>
          <td class="text-center"><strong>${row.pct}%</strong></td>
        </tr>
      `).join('');
    }

    const sortedLogs = [...filteredLogs].sort((a, b) => (b.waktuInput || b.tanggal).localeCompare(a.waktuInput || a.tanggal));
    el.rekapLogCount.textContent = `${sortedLogs.length} catatan`;

    if (sortedLogs.length === 0) {
      el.rekapLogTbody.innerHTML = '<tr><td colspan="7" class="text-center muted">Belum ada riwayat absensi pada filter ini.</td></tr>';
    } else {
      el.rekapLogTbody.innerHTML = sortedLogs.map(log => `
        <tr>
          <td>${escapeHtml(log.tanggal)}</td>
          <td class="text-sm muted">${escapeHtml(log.waktuInput || '-')}</td>
          <td><strong>${escapeHtml(log.nama)}</strong></td>
          <td>${escapeHtml(log.kegiatan)}</td>
          <td><span class="badge ${statusBadgeClass(log.status)}">${escapeHtml(log.status)}</span></td>
          <td>${escapeHtml(log.keterangan || '-')}</td>
          <td>${log.modeOverride ? '<span class="badge badge-sakit">Override</span>' : '<span class="badge badge-neutral">Normal</span>'}</td>
        </tr>
      `).join('');
    }
  }

  function exportRekapCsv() {
    const { startDate, endDate, summaryRows } = getRekapFilteredData();
    const headers = ['NO', 'NIUP', 'NAMA', 'DAERAH', 'KAMAR', 'HADIR', 'IZIN', 'SAKIT', 'ALFA', 'SESI_WAJIB', 'PERSENTASE_HADIR'];
    const csvLines = [
      headers.join(','),
      ...summaryRows.map(r => [
        r.no,
        `"${String(r.niup).replace(/"/g, '""')}"`,
        `"${String(r.nama).replace(/"/g, '""')}"`,
        `"${String(r.daerah).replace(/"/g, '""')}"`,
        `"${String(r.kamar).replace(/"/g, '""')}"`,
        r.hadir,
        r.izin,
        r.sakit,
        r.alfa,
        r.totalScheduledSessions,
        `${r.pct}%`
      ].join(','))
    ];

    const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rekap_absensi_${startDate}_sd_${endDate}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('File CSV rekapitulasi berhasil diunduh.', 'success');
  }

  // ========================
  // MODAL SETTINGS
  // ========================
  function openSettingsModal() {
    el.inputGasUrl.value = API.getScriptUrl();
    el.modalSettings.classList.remove('hidden');
  }

  function closeSettingsModal() {
    el.modalSettings.classList.add('hidden');
  }

  // ========================
  // EVENT LISTENERS & INIT
  // ========================
  function bindEvents() {
    el.navBtns.forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    el.btnRefresh.addEventListener('click', () => loadData(true));
    el.btnQuickAbsen.addEventListener('click', () => {
      const active = Sched.getActiveActivity(ACTIVITIES);
      if (active) el.absensiActivity.value = active.id;
      el.absensiDate.value = Sched.toDateString();
      switchView('absensi');
    });

    el.toggleAdminMode.addEventListener('change', () => {
      state.adminMode = el.toggleAdminMode.checked;
      renderAbsensiView();
    });

    el.absensiActivity.addEventListener('change', renderAbsensiView);
    el.absensiDate.addEventListener('change', renderAbsensiView);

    el.memberSearch.addEventListener('focus', () => renderMemberDropdown(el.memberSearch.value));
    el.memberSearch.addEventListener('input', () => renderMemberDropdown(el.memberSearch.value));
    document.addEventListener('click', e => {
      if (!e.target.closest('.searchable-select')) {
        el.memberDropdown.classList.add('hidden');
      }
    });

    el.memberSelect.addEventListener('change', () => {
      if (el.memberSelect.value) {
        selectMemberByNiup(el.memberSelect.value);
      } else {
        el.memberSearch.value = '';
        updateSelectedMemberInfo();
      }
    });

    el.absensiForm.addEventListener('submit', handleSubmitAbsensi);

    [el.rekapStart, el.rekapEnd, el.rekapActivity].forEach(input => {
      input.addEventListener('change', renderRekapView);
    });
    el.rekapSearch.addEventListener('input', renderRekapView);
    el.btnExportCsv.addEventListener('click', exportRekapCsv);

    el.btnOpenSettings.addEventListener('click', openSettingsModal);
    el.btnBannerSetup.addEventListener('click', openSettingsModal);
    el.btnCloseSettings.addEventListener('click', closeSettingsModal);
    el.modalSettings.addEventListener('click', e => {
      if (e.target === el.modalSettings) closeSettingsModal();
    });

    el.btnSaveGasUrl.addEventListener('click', () => {
      API.setScriptUrl(el.inputGasUrl.value);
      closeSettingsModal();
      loadData(true);
    });

    el.btnResetGasUrl.addEventListener('click', () => {
      API.setScriptUrl('');
      el.inputGasUrl.value = window.APP_CONFIG.APPS_SCRIPT_URL || '';
      closeSettingsModal();
      loadData(true);
    });
  }

  function init() {
    populateSelectOptions();
    bindEvents();
    updateClock();
    setInterval(updateClock, 1000);
    loadData(false);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
