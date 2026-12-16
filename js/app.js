/**
 * Controller Utama Aplikasi Absensi Pengurus
 * - Pola input tabel seluruh pengurus (kolom H / S / I / A)
 * - Tombol Tandai Hadir & Kuas (Hadir, S, I, A)
 * - Konfirmasi Unsaved Changes (Simpan, Lanjutkan Tanpa Simpan, Batal)
 * - Mode Admin dengan Password (BikTren2026)
 * - Batch Save efisien & anti-bentrok multi-user
 */

(() => {
  const { ACTIVITIES, STATUS_OPTIONS } = window.APP_CONFIG;
  const Sched = window.ScheduleHelper;
  const API = window.AttendanceAPI;
  const AUTH_SESSION_KEY = 'absensi_auth_user';

  const state = {
    currentUser: null, // { username, role, label }
    mode: 'demo',
    members: [],
    attendance: [],
    loadedStartDate: '',
    lastClockMinute: -1,
    currentView: 'dashboard',
    adminMode: false,
    isSubmitting: false,
    draftChanges: new Map(), // Map<niup, { status, keterangan }>
    prevActivityId: '',
    prevDate: '',
    pendingAction: null,
    pendingRevert: null
  };

  // DOM Elements
  const el = {
    loginScreen: document.getElementById('login-screen'),
    loginForm: document.getElementById('login-form'),
    loginUsername: document.getElementById('login-username'),
    loginPassword: document.getElementById('login-password'),
    loginError: document.getElementById('login-error'),
    btnTogglePwd: document.getElementById('btn-toggle-pwd'),
    btnLoginSubmit: document.getElementById('btn-login-submit'),
    appShell: document.getElementById('app-shell'),
    userBadge: document.getElementById('user-badge'),
    btnLogout: document.getElementById('btn-logout'),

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

    // Absensi Tabel
    adminToggleWrap: document.getElementById('admin-toggle-wrap'),
    toggleAdminMode: document.getElementById('toggle-admin-mode'),
    absensiActivity: document.getElementById('absensi-activity'),
    absensiDate: document.getElementById('absensi-date'),
    absensiTableSearch: document.getElementById('absensi-table-search'),
    absensiScheduleBanner: document.getElementById('absensi-schedule-banner'),
    btnMarkAllHadir: document.getElementById('btn-mark-all-hadir'),
    absensiProgressBadge: document.getElementById('absensi-progress-badge'),
    absensiDirtyBadge: document.getElementById('absensi-dirty-badge'),
    btnSaveBatch: document.getElementById('btn-save-batch'),
    absensiTable: document.getElementById('absensi-table'),
    absensiTbody: document.getElementById('absensi-tbody'),

    // Rekapitulasi
    periodBtns: document.querySelectorAll('.period-btn'),
    rekapMonthGroup: document.getElementById('rekap-month-group'),
    rekapMonth: document.getElementById('rekap-month'),
    rekapStartGroup: document.getElementById('rekap-start-group'),
    rekapEndGroup: document.getElementById('rekap-end-group'),
    rekapStart: document.getElementById('rekap-start'),
    rekapEnd: document.getElementById('rekap-end'),
    rekapActivity: document.getElementById('rekap-activity'),
    rekapSearch: document.getElementById('rekap-search'),
    rekapFormulaBox: document.getElementById('rekap-formula-box'),
    rekapSummaryMeta: document.getElementById('rekap-summary-meta'),
    rekapSummaryTbody: document.getElementById('rekap-summary-tbody'),
    rekapLogCount: document.getElementById('rekap-log-count'),
    rekapLogTbody: document.getElementById('rekap-log-tbody'),
    btnExportCsv: document.getElementById('btn-export-csv'),

    // Modal Unsaved
    modalUnsaved: document.getElementById('modal-unsaved'),
    unsavedCount: document.getElementById('unsaved-count'),
    btnUnsavedClose: document.getElementById('btn-unsaved-close'),
    btnUnsavedCancel: document.getElementById('btn-unsaved-cancel'),
    btnUnsavedDiscard: document.getElementById('btn-unsaved-discard'),
    btnUnsavedSave: document.getElementById('btn-unsaved-save'),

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

    const curMin = now.getHours() * 60 + now.getMinutes();
    if (state.lastClockMinute !== -1 && curMin !== state.lastClockMinute && state.currentUser) {
      if (state.currentView === 'dashboard') renderDashboard();
      if (state.currentView === 'absensi') renderAbsensiView();
    }
    state.lastClockMinute = curMin;
  }

  function isReaderRole() {
    return Boolean(state.currentUser && state.currentUser.role === 'reader');
  }

  function switchViewDirect(viewName) {
    state.currentView = viewName;
    el.navBtns.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    Object.entries(el.views).forEach(([key, section]) => {
      section.classList.toggle('active', key === viewName);
    });

    if (viewName === 'dashboard') renderDashboard();
    if (viewName === 'absensi') renderAbsensiView();
    if (viewName === 'rekap') {
      ensureRekapRangeLoaded();
    }
  }

  // Guard untuk aksi jika ada perubahan belum disimpan
  function runWithUnsavedGuard(actionFn, revertFn = null) {
    if (state.draftChanges.size === 0) {
      actionFn();
      return;
    }
    state.pendingAction = actionFn;
    state.pendingRevert = revertFn;
    el.unsavedCount.textContent = String(state.draftChanges.size);
    el.modalUnsaved.classList.remove('hidden');
  }

  function closeUnsavedModal(executeRevert = false) {
    el.modalUnsaved.classList.add('hidden');
    if (executeRevert && typeof state.pendingRevert === 'function') {
      state.pendingRevert();
    }
    state.pendingAction = null;
    state.pendingRevert = null;
  }

  function populateSelectOptions() {
    el.absensiActivity.innerHTML = ACTIVITIES.map(
      act => `<option value="${escapeHtml(act.id)}">${escapeHtml(act.name)} (${act.startTime} - ${act.endTime})</option>`
    ).join('');

    const active = Sched.getActiveActivity(ACTIVITIES);
    if (active) {
      el.absensiActivity.value = active.id;
    }
    state.prevActivityId = el.absensiActivity.value;

    const todayStr = Sched.toDateString();
    el.absensiDate.value = todayStr;
    state.prevDate = todayStr;

    el.rekapActivity.innerHTML = [
      '<option value="ALL">Semua Kegiatan</option>',
      ...ACTIVITIES.map(act => `<option value="${escapeHtml(act.name)}">${escapeHtml(act.name)}</option>`)
    ].join('');

    el.rekapMonth.value = todayStr.slice(0, 7);
    applyRekapPeriod('month_current', false);
  }

  function updateConnectionUi() {
    const isLive = state.mode === 'live';
    el.connDot.className = `conn-dot ${isLive ? 'live' : 'demo'}`;
    el.connLabel.textContent = isLive ? 'Terhubung Sheet' : 'Mode Preview';
    el.demoBanner.classList.toggle('hidden', isLive);
  }

  function getDefaultStartDate() {
    const d = new Date();
    d.setDate(d.getDate() - 6); // 7 hari terakhir agar load awal sangat cepat
    return Sched.toDateString(d);
  }

  function applyRekapPeriod(mode, shouldFetch = true) {
    el.periodBtns.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.period === mode);
    });

    const todayStr = Sched.toDateString();
    const now = new Date();

    el.rekapMonthGroup.classList.toggle('hidden', mode !== 'month_pick');
    const showCustomDates = mode === 'custom';
    el.rekapStartGroup.classList.toggle('hidden', !showCustomDates);
    el.rekapEndGroup.classList.toggle('hidden', !showCustomDates);

    if (mode === 'today') {
      el.rekapStart.value = todayStr;
      el.rekapEnd.value = todayStr;
    } else if (mode === 'week') {
      // Senin minggu ini s/d hari ini
      const day = now.getDay();
      const diffToMonday = day === 0 ? 6 : day - 1;
      const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMonday);
      el.rekapStart.value = Sched.toDateString(monday);
      el.rekapEnd.value = todayStr;
    } else if (mode === 'month_current') {
      el.rekapStart.value = `${todayStr.slice(0, 8)}01`;
      el.rekapEnd.value = todayStr;
    } else if (mode === 'month_pick') {
      const ym = el.rekapMonth.value || todayStr.slice(0, 7);
      const [y, m] = ym.split('-').map(Number);
      const lastDay = new Date(y, m, 0).getDate();
      el.rekapStart.value = `${ym}-01`;
      el.rekapEnd.value = `${ym}-${String(lastDay).padStart(2, '0')}`;
    }

    if (shouldFetch) {
      ensureRekapRangeLoaded();
    }
  }

  function ensureRekapRangeLoaded() {
    const start = el.rekapStart.value || Sched.toDateString();
    const end = el.rekapEnd.value || Sched.toDateString();
    if (state.currentUser && API.isLiveMode() && (!state.loadedStartDate || start < state.loadedStartDate)) {
      loadData(false, start, end);
    } else {
      renderRekapView();
    }
  }

  function handleApiError(err, prefix = 'Gagal memuat data') {
    if (err && err.unauthorized) {
      API.setAuthToken('');
      applyUserSession(null);
      showToast('Sesi Anda telah berakhir. Silakan login kembali.', 'error');
      return;
    }
    showToast(`${prefix}: ${err.message}`, 'error');
  }

  async function loadData(showFeedback = false, customStart = '', customEnd = '') {
    el.connLabel.textContent = 'Menyinkronkan...';
    const startDate = customStart || getDefaultStartDate();
    const endDate = customEnd || Sched.toDateString();
    try {
      const result = await API.fetchAllData(startDate, endDate);
      state.mode = result.mode;
      state.members = result.members || [];
      state.attendance = result.attendance || [];
      state.loadedStartDate = startDate;
      updateConnectionUi();
      renderDashboard();
      renderAbsensiView();
      renderRekapView();
      if (showFeedback) {
        showToast(`Data berhasil disinkronkan (${state.members.length} pengurus).`, 'success');
      }
    } catch (err) {
      updateConnectionUi();
      handleApiError(err, 'Gagal memuat data');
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

    el.btnQuickAbsen.classList.toggle('hidden', false);
    el.btnQuickAbsen.textContent = isReaderRole() ? '👁️ Lihat Absensi' : '+ Input Absensi Sekarang';

    el.dashboardActivities.innerHTML = ACTIVITIES.map(act => {
      const st = Sched.getActivityStatus(act, todayStr, now);
      const actRecords = todayRecords.filter(r => r.kegiatan === act.name);
      const total = state.members.length;
      const pct = total > 0 ? Math.round((actRecords.length / total) * 100) : 0;
      const btnLabel = isReaderRole()
        ? 'Lihat Detail'
        : st.code === 'OPEN'
          ? 'Input Absen Sekarang'
          : 'Lihat / Input Susulan';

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
              class="btn btn-sm ${st.code === 'OPEN' && !isReaderRole() ? 'btn-primary' : 'btn-secondary'} btn-block js-goto-absen"
              data-activity-id="${escapeHtml(act.id)}"
            >
              ${btnLabel}
            </button>
          </div>
        </div>
      `;
    }).join('');

    document.querySelectorAll('.js-goto-absen').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetActId = btn.dataset.activityId;
        runWithUnsavedGuard(() => {
          el.absensiActivity.value = targetActId;
          el.absensiDate.value = Sched.toDateString();
          state.prevActivityId = targetActId;
          state.prevDate = el.absensiDate.value;
          state.draftChanges.clear();
          switchViewDirect('absensi');
        });
      });
    });
  }

  // ========================
  // VIEW 2: ABSENSI TABEL H/S/I/A & KUAS
  // ========================
  function getSelectedActivity() {
    const id = el.absensiActivity.value;
    return ACTIVITIES.find(a => a.id === id) || ACTIVITIES[0];
  }

  function getSavedRecordMap(actName, dateStr) {
    const map = new Map();
    state.attendance
      .filter(r => r.tanggal === dateStr && r.kegiatan === actName)
      .forEach(r => map.set(String(r.niup), r));
    return map;
  }

  function setDraftForMember(niup, status, keterangan, savedMap) {
    const saved = savedMap.get(String(niup));
    const savedStatus = saved ? saved.status : '';
    const savedNote = saved ? (saved.keterangan || '') : '';

    const finalStatus = status !== undefined ? status : (state.draftChanges.get(niup)?.status ?? savedStatus);
    const finalNote = keterangan !== undefined ? keterangan : (state.draftChanges.get(niup)?.keterangan ?? savedNote);

    if (!finalStatus && !finalNote) {
      state.draftChanges.delete(niup);
      return;
    }

    if (finalStatus === savedStatus && finalNote === savedNote) {
      state.draftChanges.delete(niup);
    } else {
      state.draftChanges.set(niup, {
        status: finalStatus || 'Hadir',
        keterangan: finalNote
      });
    }
  }

  function updateMarkAllHadirBtn(unlocked, filteredMembers, savedMap) {
    el.btnMarkAllHadir.disabled = !unlocked || filteredMembers.length === 0;
    const allAreHadir = filteredMembers.length > 0 && filteredMembers.every(m => {
      const niup = String(m.niup);
      const draft = state.draftChanges.get(niup);
      const saved = savedMap.get(niup);
      const currentStatus = draft ? draft.status : (saved ? saved.status : '');
      return currentStatus === 'Hadir';
    });

    el.btnMarkAllHadir.classList.toggle('is-cancel', allAreHadir);
    el.btnMarkAllHadir.textContent = allAreHadir ? '✕ Batal Hadir' : '✓ Tandai Hadir';
    el.btnMarkAllHadir.title = allAreHadir
      ? 'Batalkan tanda Hadir untuk daftar pengurus ini'
      : 'Tandai semua pengurus sebagai Hadir';
    return allAreHadir;
  }

  function updateDirtyBar(unlocked, savedCount) {
    el.absensiProgressBadge.textContent = `${savedCount}/${state.members.length} Tercatat`;
    const dirtyCount = state.draftChanges.size;

    if (dirtyCount > 0) {
      el.absensiDirtyBadge.classList.remove('hidden');
      el.absensiDirtyBadge.textContent = `${dirtyCount} belum disimpan`;
    } else {
      el.absensiDirtyBadge.classList.add('hidden');
    }

    el.btnSaveBatch.disabled = !unlocked || dirtyCount === 0 || state.isSubmitting;
    el.btnSaveBatch.textContent = state.isSubmitting
      ? 'Menyimpan...'
      : dirtyCount > 0
        ? `💾 Simpan Absensi (${dirtyCount})`
        : '💾 Simpan Absensi';
  }

  function renderAbsensiView() {
    const act = getSelectedActivity();
    const dateStr = el.absensiDate.value || Sched.toDateString();
    const st = Sched.getActivityStatus(act, dateStr, new Date());
    const readerOnly = isReaderRole();
    const unlocked = !readerOnly && (st.canInput || state.adminMode);

    el.btnMarkAllHadir.classList.toggle('hidden', readerOnly);
    el.btnSaveBatch.classList.toggle('hidden', readerOnly);

    if (readerOnly) {
      el.absensiScheduleBanner.className = 'schedule-banner is-override';
      el.absensiScheduleBanner.textContent = `👁️ Mode Hanya Lihat (Reader): Anda hanya dapat melihat data kehadiran (${st.label}).`;
    } else if (st.canInput) {
      el.absensiScheduleBanner.className = 'schedule-banner is-open';
      el.absensiScheduleBanner.textContent = `✓ ${st.detail}`;
    } else if (state.adminMode) {
      el.absensiScheduleBanner.className = 'schedule-banner is-override';
      el.absensiScheduleBanner.textContent = `⚠ Mode Admin Aktif (Override): ${st.detail}`;
    } else {
      el.absensiScheduleBanner.className = 'schedule-banner is-locked';
      el.absensiScheduleBanner.textContent = `🔒 Tabel Terkunci (${st.label}): ${st.detail}`;
    }

    const savedMap = getSavedRecordMap(act.name, dateStr);
    updateDirtyBar(unlocked, savedMap.size);

    const search = (el.absensiTableSearch.value || '').trim().toLowerCase();
    const filteredMembers = state.members.filter(m => {
      if (!search) return true;
      return (
        m.nama.toLowerCase().includes(search) ||
        String(m.niup).toLowerCase().includes(search) ||
        String(m.kamar || '').toLowerCase().includes(search)
      );
    });

    updateMarkAllHadirBtn(unlocked, filteredMembers, savedMap);

    if (filteredMembers.length === 0) {
      el.absensiTbody.innerHTML = '<tr><td colspan="9" class="text-center muted">Tidak ada pengurus yang cocok.</td></tr>';
      return;
    }

    el.absensiTbody.innerHTML = filteredMembers.map((m, idx) => {
      const niup = String(m.niup);
      const saved = savedMap.get(niup);
      const draft = state.draftChanges.get(niup);
      const isDirty = Boolean(draft);

      const currentStatus = draft ? draft.status : (saved ? saved.status : '');
      const currentNote = draft ? draft.keterangan : (saved ? (saved.keterangan || '') : '');

      const dbBadge = saved
        ? `<span class="badge ${statusBadgeClass(saved.status)}">${escapeHtml(saved.status)}</span>`
        : '<span class="badge badge-neutral">Belum</span>';

      const makeBtn = (statusVal, shortLabel) => `
        <button
          type="button"
          class="hsia-btn ${currentStatus === statusVal ? 'selected' : ''}"
          data-niup="${escapeHtml(niup)}"
          data-status="${statusVal}"
          ${!unlocked ? 'disabled' : ''}
          title="${statusVal}"
        >${shortLabel}</button>
      `;

      return `
        <tr class="${isDirty ? 'is-dirty' : ''}" data-row-niup="${escapeHtml(niup)}">
          <td>${escapeHtml(m.no || idx + 1)}</td>
          <td>
            <div style="font-weight:700">${escapeHtml(m.nama)}</div>
            <div class="text-sm muted">${escapeHtml(niup)}</div>
          </td>
          <td>${escapeHtml(m.kamar || '-')}</td>
          <td class="text-center">${makeBtn('Hadir', 'H')}</td>
          <td class="text-center">${makeBtn('Sakit', 'S')}</td>
          <td class="text-center">${makeBtn('Izin', 'I')}</td>
          <td class="text-center">${makeBtn('Alfa', 'A')}</td>
          <td>
            <input
              type="text"
              class="input-control note-input js-row-note"
              data-niup="${escapeHtml(niup)}"
              value="${escapeHtml(currentNote)}"
              placeholder="Catatan..."
              ${!unlocked ? 'disabled' : ''}
            />
          </td>
          <td>${dbBadge}</td>
        </tr>
      `;
    }).join('');

    // Bind button events
    el.absensiTbody.querySelectorAll('.hsia-btn').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        if (!unlocked) return;
        const niup = btn.dataset.niup;
        const status = btn.dataset.status;
        setDraftForMember(niup, status, undefined, savedMap);
        renderAbsensiView();
      });
    });

    el.absensiTbody.querySelectorAll('.js-row-note').forEach(input => {
      input.addEventListener('input', () => {
        if (!unlocked) return;
        const niup = input.dataset.niup;
        setDraftForMember(niup, undefined, input.value, savedMap);
        // Update row dirty highlight & save button without full re-render so input keeps focus
        const row = input.closest('tr');
        if (row) row.classList.toggle('is-dirty', state.draftChanges.has(niup));
        updateDirtyBar(unlocked, savedMap.size);
      });
    });
  }

  function handleMarkAllHadir() {
    if (isReaderRole()) return;
    const act = getSelectedActivity();
    const dateStr = el.absensiDate.value || Sched.toDateString();
    const st = Sched.getActivityStatus(act, dateStr, new Date());
    if (!st.canInput && !state.adminMode) return;

    const savedMap = getSavedRecordMap(act.name, dateStr);
    const search = (el.absensiTableSearch.value || '').trim().toLowerCase();
    const targetMembers = state.members.filter(m => {
      if (!search) return true;
      return (
        m.nama.toLowerCase().includes(search) ||
        String(m.niup).toLowerCase().includes(search) ||
        String(m.kamar || '').toLowerCase().includes(search)
      );
    });

    const isCancelMode = el.btnMarkAllHadir.classList.contains('is-cancel');
    if (isCancelMode) {
      targetMembers.forEach(m => {
        const niup = String(m.niup);
        const draft = state.draftChanges.get(niup);
        if (draft && draft.status === 'Hadir') {
          state.draftChanges.delete(niup);
        }
      });
      renderAbsensiView();
      showToast('Tanda Hadir yang belum disimpan dibatalkan.', 'info');
    } else {
      targetMembers.forEach(m => {
        setDraftForMember(String(m.niup), 'Hadir', undefined, savedMap);
      });
      renderAbsensiView();
      showToast(`${targetMembers.length} pengurus ditandai Hadir (klik Simpan Absensi untuk menyimpan).`, 'info');
    }
  }

  async function saveBatchChanges() {
    if (isReaderRole() || state.isSubmitting || state.draftChanges.size === 0) return false;

    const act = getSelectedActivity();
    const dateStr = el.absensiDate.value || Sched.toDateString();
    const st = Sched.getActivityStatus(act, dateStr, new Date());
    if (!st.canInput && !state.adminMode) {
      showToast('Input terkunci di luar jam absen atau hari libur.', 'error');
      return false;
    }

    const records = [];
    state.draftChanges.forEach((draft, niup) => {
      const member = state.members.find(m => String(m.niup) === String(niup));
      if (!member) return;
      records.push({
        tanggal: dateStr,
        niup: member.niup,
        nama: member.nama,
        daerah: member.daerah,
        kamar: member.kamar,
        kegiatan: act.name,
        status: draft.status,
        keterangan: draft.keterangan || '',
        modeOverride: !st.canInput && state.adminMode
      });
    });

    if (records.length === 0) return false;

    state.isSubmitting = true;
    renderAbsensiView();

    try {
      const res = await API.submitAttendanceBatch(records);
      const mergeList = Array.isArray(res.latestDateRecords) && res.latestDateRecords.length > 0
        ? res.latestDateRecords
        : (res.records || []);

      mergeList.forEach(saved => {
        const idx = state.attendance.findIndex(r => r.id === saved.id);
        if (idx !== -1) {
          state.attendance[idx] = saved;
        } else {
          state.attendance.push(saved);
        }
      });

      state.draftChanges.clear();
      showToast(
        `${res.savedCount || records.length} absensi berhasil disimpan${res.demo ? ' [Lokal]' : ' ke Google Sheet'}.`,
        'success'
      );

      renderAbsensiView();
      renderDashboard();
      renderRekapView();
      return true;
    } catch (err) {
      handleApiError(err, 'Gagal menyimpan');
      return false;
    } finally {
      state.isSubmitting = false;
      renderAbsensiView();
    }
  }

  // ========================
  // VIEW 3: REKAPITULASI
  // ========================
  function getRekapFilteredData() {
    let startDate = el.rekapStart.value || Sched.toDateString();
    let endDate = el.rekapEnd.value || Sched.toDateString();
    if (startDate > endDate) {
      const tmp = startDate;
      startDate = endDate;
      endDate = tmp;
    }
    const activityFilter = el.rekapActivity.value || 'ALL';
    const search = (el.rekapSearch.value || '').trim().toLowerCase();

    const todayStr = Sched.toDateString();
    const effectiveEnd = endDate > todayStr ? todayStr : endDate;
    const dates = startDate <= effectiveEnd ? Sched.enumerateDates(startDate, effectiveEnd) : [];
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

    const avgPct = summaryRows.length > 0
      ? Math.round(summaryRows.reduce((sum, r) => sum + r.pct, 0) / summaryRows.length)
      : 0;

    el.rekapFormulaBox.innerHTML = `
      <div>
        <strong>Rumus:</strong> <code>% Hadir = (Jumlah Hadir ÷ Sesi Wajib) × 100%</code>
        <span class="muted"> — Hanya menghitung sesi wajib (non-libur) s/d hari ini.</span>
      </div>
      <div>
        Rata-rata Kehadiran: <span class="badge badge-hadir">${avgPct}%</span>
      </div>
    `;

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

  function sanitizeCsvCell(val) {
    let s = String(val ?? '');
    if (/^[=+\-@\t\r]/.test(s)) {
      s = "'" + s;
    }
    return `"${s.replace(/"/g, '""')}"`;
  }

  function exportRekapCsv() {
    const { startDate, endDate, summaryRows } = getRekapFilteredData();
    const headers = ['NO', 'NIUP', 'NAMA', 'DAERAH', 'KAMAR', 'HADIR', 'IZIN', 'SAKIT', 'ALFA', 'SESI_WAJIB', 'PERSENTASE_HADIR'];
    const csvLines = [
      headers.join(','),
      ...summaryRows.map(r => [
        r.no,
        sanitizeCsvCell(r.niup),
        sanitizeCsvCell(r.nama),
        sanitizeCsvCell(r.daerah),
        sanitizeCsvCell(r.kamar),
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
  // MODALS (ADMIN PASSWORD & SETTINGS)
  // ========================
  function applyUserSession(user) {
    state.currentUser = user;
    if (!user) {
      sessionStorage.removeItem(AUTH_SESSION_KEY);
      state.adminMode = false;
      el.toggleAdminMode.checked = false;
      el.appShell.classList.add('hidden');
      el.loginScreen.classList.remove('hidden');
      el.loginUsername.value = '';
      el.loginPassword.value = '';
      el.loginError.classList.add('hidden');
      setTimeout(() => el.loginUsername.focus(), 50);
      return;
    }

    sessionStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(user));
    el.loginScreen.classList.add('hidden');
    el.appShell.classList.remove('hidden');
    el.userBadge.textContent = `👤 ${user.username} (${user.label})`;

    const isAdmin = user.role === 'admin';
    el.adminToggleWrap.classList.toggle('hidden', !isAdmin);
    state.adminMode = isAdmin;
    el.toggleAdminMode.checked = isAdmin;

    loadData(false);
  }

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
    // Navigasi dengan Unsaved Guard
    el.navBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const targetView = btn.dataset.view;
        if (targetView === state.currentView) return;
        runWithUnsavedGuard(() => {
          state.draftChanges.clear();
          switchViewDirect(targetView);
        });
      });
    });

    el.btnRefresh.addEventListener('click', () => {
      runWithUnsavedGuard(() => {
        state.draftChanges.clear();
        loadData(true);
      });
    });

    el.btnQuickAbsen.addEventListener('click', () => {
      runWithUnsavedGuard(() => {
        const active = Sched.getActiveActivity(ACTIVITIES);
        if (active) el.absensiActivity.value = active.id;
        el.absensiDate.value = Sched.toDateString();
        state.prevActivityId = el.absensiActivity.value;
        state.prevDate = el.absensiDate.value;
        state.draftChanges.clear();
        switchViewDirect('absensi');
      });
    });

    // Login & Logout
    el.btnTogglePwd.addEventListener('click', () => {
      const isHidden = el.loginPassword.type === 'password';
      el.loginPassword.type = isHidden ? 'text' : 'password';
      const eyeOpen = el.btnTogglePwd.querySelector('.eye-open');
      const eyeClosed = el.btnTogglePwd.querySelector('.eye-closed');
      if (eyeOpen && eyeClosed) {
        eyeOpen.classList.toggle('hidden', isHidden);
        eyeClosed.classList.toggle('hidden', !isHidden);
      }
    });

    el.loginForm.addEventListener('submit', async e => {
      e.preventDefault();
      const uname = el.loginUsername.value.trim();
      const pwd = el.loginPassword.value;
      el.loginError.classList.add('hidden');
      el.btnLoginSubmit.disabled = true;
      el.btnLoginSubmit.textContent = 'Memverifikasi...';

      try {
        const user = await API.login(uname, pwd);
        applyUserSession(user);
        showToast(`Selamat datang, ${user.label}!`, 'success');
      } catch (err) {
        const msg = err.message || 'Username atau password salah.';
        el.loginError.textContent = msg;
        el.loginError.classList.remove('hidden');
        showToast(msg, 'error');
      } finally {
        el.btnLoginSubmit.disabled = false;
        el.btnLoginSubmit.textContent = 'Masuk ke Aplikasi';
      }
    });

    el.btnLogout.addEventListener('click', () => {
      runWithUnsavedGuard(async () => {
        state.draftChanges.clear();
        await API.logout();
        applyUserSession(null);
        showToast('Anda telah keluar.', 'info');
      });
    });

    // Mode Admin (khusus user role admin)
    el.toggleAdminMode.addEventListener('change', () => {
      if (!state.currentUser || state.currentUser.role !== 'admin') {
        el.toggleAdminMode.checked = false;
        state.adminMode = false;
        return;
      }
      state.adminMode = el.toggleAdminMode.checked;
      renderAbsensiView();
      showToast(state.adminMode ? 'Mode Admin aktif.' : 'Mode Admin dimatikan (mengikuti jadwal).', 'info');
    });

    // Ganti kegiatan & tanggal dengan Unsaved Guard
    el.absensiActivity.addEventListener('change', () => {
      const nextAct = el.absensiActivity.value;
      const prevAct = state.prevActivityId;
      runWithUnsavedGuard(
        () => {
          state.prevActivityId = nextAct;
          state.draftChanges.clear();
          renderAbsensiView();
        },
        () => {
          el.absensiActivity.value = prevAct;
        }
      );
    });

    el.absensiDate.addEventListener('change', () => {
      if (!el.absensiDate.value) {
        el.absensiDate.value = state.prevDate || Sched.toDateString();
        return;
      }
      const nextDate = el.absensiDate.value;
      const prevDate = state.prevDate;
      runWithUnsavedGuard(
        () => {
          state.prevDate = nextDate;
          state.draftChanges.clear();
          renderAbsensiView();
        },
        () => {
          el.absensiDate.value = prevDate;
        }
      );
    });

    el.absensiTableSearch.addEventListener('input', renderAbsensiView);

    // Toolbar Aksi Cepat
    el.btnMarkAllHadir.addEventListener('click', handleMarkAllHadir);

    el.btnSaveBatch.addEventListener('click', saveBatchChanges);

    // Modal Unsaved Changes Actions
    [el.btnUnsavedClose, el.btnUnsavedCancel].forEach(btn => {
      btn.addEventListener('click', () => closeUnsavedModal(true));
    });

    el.btnUnsavedDiscard.addEventListener('click', () => {
      const action = state.pendingAction;
      state.draftChanges.clear();
      closeUnsavedModal(false);
      if (typeof action === 'function') action();
    });

    el.btnUnsavedSave.addEventListener('click', async () => {
      const action = state.pendingAction;
      const ok = await saveBatchChanges();
      if (ok) {
        closeUnsavedModal(false);
        if (typeof action === 'function') action();
      }
    });

    // Peringatan tutup tab jika ada perubahan belum disimpan
    window.addEventListener('beforeunload', e => {
      if (state.draftChanges.size > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    // Rekapitulasi Periode & Filter
    el.periodBtns.forEach(btn => {
      btn.addEventListener('click', () => applyRekapPeriod(btn.dataset.period, true));
    });

    el.rekapMonth.addEventListener('change', () => {
      applyRekapPeriod('month_pick', true);
    });

    [el.rekapStart, el.rekapEnd, el.rekapActivity].forEach(input => {
      input.addEventListener('change', () => {
        if (!el.rekapStart.value) el.rekapStart.value = Sched.toDateString();
        if (!el.rekapEnd.value) el.rekapEnd.value = Sched.toDateString();
        if (el.rekapStart.value > el.rekapEnd.value) {
          showToast('Tanggal awal lebih besar dari tanggal akhir, rentang disesuaikan otomatis.', 'info');
          const tmp = el.rekapStart.value;
          el.rekapStart.value = el.rekapEnd.value;
          el.rekapEnd.value = tmp;
        }
        ensureRekapRangeLoaded();
      });
    });
    el.rekapSearch.addEventListener('input', renderRekapView);
    el.btnExportCsv.addEventListener('click', exportRekapCsv);

    // Settings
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

    let savedUser = null;
    try {
      const raw = sessionStorage.getItem(AUTH_SESSION_KEY);
      if (raw && API.getAuthToken()) savedUser = JSON.parse(raw);
    } catch {
      savedUser = null;
    }
    applyUserSession(savedUser);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
