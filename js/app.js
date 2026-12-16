/**
 * Controller Utama Aplikasi Absensi Pengurus
 * - Pola input tabel seluruh pengurus (kolom H / S / I / A)
 * - Tombol Tandai Hadir & Kuas (Hadir, S, I, A)
 * - Konfirmasi Unsaved Changes (Simpan, Lanjutkan Tanpa Simpan, Batal)
 * - Mode Admin dengan Password (BikTren2026)
 * - Batch Save efisien & anti-bentrok multi-user
 */

(() => {
  const { ACTIVITIES, STATUS_OPTIONS, ADMIN_PASSWORD } = window.APP_CONFIG;
  const Sched = window.ScheduleHelper;
  const API = window.AttendanceAPI;
  const ADMIN_SESSION_KEY = 'absensi_admin_unlocked';

  const state = {
    mode: 'demo',
    members: [],
    attendance: [],
    currentView: 'dashboard',
    adminMode: false,
    isSubmitting: false,
    activeBrush: null, // null | 'Hadir' | 'Sakit' | 'Izin' | 'Alfa'
    draftChanges: new Map(), // Map<niup, { status, keterangan }>
    prevActivityId: '',
    prevDate: '',
    pendingAction: null,
    pendingRevert: null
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

    // Absensi Tabel
    toggleAdminMode: document.getElementById('toggle-admin-mode'),
    absensiActivity: document.getElementById('absensi-activity'),
    absensiDate: document.getElementById('absensi-date'),
    absensiTableSearch: document.getElementById('absensi-table-search'),
    absensiScheduleBanner: document.getElementById('absensi-schedule-banner'),
    btnMarkAllHadir: document.getElementById('btn-mark-all-hadir'),
    brushBtns: document.querySelectorAll('.btn-brush'),
    brushHint: document.getElementById('brush-hint'),
    brushHintLabel: document.getElementById('brush-hint-label'),
    absensiProgressBadge: document.getElementById('absensi-progress-badge'),
    absensiDirtyBadge: document.getElementById('absensi-dirty-badge'),
    btnSaveBatch: document.getElementById('btn-save-batch'),
    absensiTable: document.getElementById('absensi-table'),
    absensiTbody: document.getElementById('absensi-tbody'),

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

    // Modal Unsaved
    modalUnsaved: document.getElementById('modal-unsaved'),
    unsavedCount: document.getElementById('unsaved-count'),
    btnUnsavedClose: document.getElementById('btn-unsaved-close'),
    btnUnsavedCancel: document.getElementById('btn-unsaved-cancel'),
    btnUnsavedDiscard: document.getElementById('btn-unsaved-discard'),
    btnUnsavedSave: document.getElementById('btn-unsaved-save'),

    // Modal Admin Password
    modalAdminPass: document.getElementById('modal-admin-pass'),
    formAdminPass: document.getElementById('form-admin-pass'),
    inputAdminPassword: document.getElementById('input-admin-password'),
    adminPassError: document.getElementById('admin-pass-error'),
    btnAdminClose: document.getElementById('btn-admin-close'),
    btnAdminCancel: document.getElementById('btn-admin-cancel'),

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
    if (viewName === 'rekap') renderRekapView();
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

    const firstDayOfMonth = `${todayStr.slice(0, 8)}01`;
    el.rekapStart.value = firstDayOfMonth;
    el.rekapEnd.value = todayStr;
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
      renderDashboard();
      renderAbsensiView();
      renderRekapView();
      if (showFeedback) {
        showToast(`Data berhasil disinkronkan (${state.members.length} pengurus).`, 'success');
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

  function updateBrushUi(unlocked) {
    if (!unlocked && state.activeBrush) {
      state.activeBrush = null;
    }
    el.brushBtns.forEach(btn => {
      btn.disabled = !unlocked;
      btn.classList.toggle('active', btn.dataset.brush === state.activeBrush);
    });
    el.btnMarkAllHadir.disabled = !unlocked || state.members.length === 0;

    if (state.activeBrush && unlocked) {
      el.brushHint.classList.remove('hidden');
      el.brushHintLabel.textContent = state.activeBrush;
      el.absensiTable.classList.add('brush-active');
    } else {
      el.brushHint.classList.add('hidden');
      el.absensiTable.classList.remove('brush-active');
    }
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
    const unlocked = st.canInput || state.adminMode;

    if (st.canInput) {
      el.absensiScheduleBanner.className = 'schedule-banner is-open';
      el.absensiScheduleBanner.textContent = `✓ ${st.detail}`;
    } else if (state.adminMode) {
      el.absensiScheduleBanner.className = 'schedule-banner is-override';
      el.absensiScheduleBanner.textContent = `⚠ Mode Admin Aktif (Override): ${st.detail}`;
    } else {
      el.absensiScheduleBanner.className = 'schedule-banner is-locked';
      el.absensiScheduleBanner.textContent = `🔒 Tabel Terkunci (${st.label}): ${st.detail}`;
    }

    updateBrushUi(unlocked);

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

    // Bind row & button events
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

    el.absensiTbody.querySelectorAll('tr[data-row-niup]').forEach(tr => {
      tr.addEventListener('click', e => {
        if (!unlocked || !state.activeBrush) return;
        if (e.target.closest('input')) return;
        const niup = tr.dataset.rowNiup;
        setDraftForMember(niup, state.activeBrush, undefined, savedMap);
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

    targetMembers.forEach(m => {
      setDraftForMember(String(m.niup), 'Hadir', undefined, savedMap);
    });
    renderAbsensiView();
    showToast(`${targetMembers.length} pengurus ditandai Hadir (klik Simpan Absensi untuk menyimpan).`, 'info');
  }

  async function saveBatchChanges() {
    if (state.isSubmitting || state.draftChanges.size === 0) return false;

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
      (res.records || []).forEach(saved => {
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

      // Sinkronkan ulang data terbaru dari server agar input user lain ikut terbaca (anti-bentrok)
      if (!res.demo) {
        try {
          const fresh = await API.fetchAllData();
          state.attendance = fresh.attendance || state.attendance;
        } catch {
          // Abaikan jika refresh ringan gagal; data lokal sudah terupdate
        }
      }

      renderAbsensiView();
      renderDashboard();
      renderRekapView();
      return true;
    } catch (err) {
      showToast(`Gagal menyimpan: ${err.message}`, 'error');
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
  // MODALS (ADMIN PASSWORD & SETTINGS)
  // ========================
  function openAdminModal() {
    el.inputAdminPassword.value = '';
    el.adminPassError.classList.add('hidden');
    el.modalAdminPass.classList.remove('hidden');
    setTimeout(() => el.inputAdminPassword.focus(), 50);
  }

  function closeAdminModal() {
    el.modalAdminPass.classList.add('hidden');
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
          state.activeBrush = null;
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

    // Mode Admin dengan Password BikTren2026
    el.toggleAdminMode.addEventListener('change', () => {
      if (!el.toggleAdminMode.checked) {
        state.adminMode = false;
        renderAbsensiView();
        showToast('Mode Admin dinonaktifkan.', 'info');
        return;
      }

      if (sessionStorage.getItem(ADMIN_SESSION_KEY) === '1') {
        state.adminMode = true;
        renderAbsensiView();
        showToast('Mode Admin aktif.', 'info');
        return;
      }

      // Belum terverifikasi -> tahan toggle tetap OFF dan buka modal password
      el.toggleAdminMode.checked = false;
      openAdminModal();
    });

    el.formAdminPass.addEventListener('submit', e => {
      e.preventDefault();
      const entered = el.inputAdminPassword.value;
      if (entered === ADMIN_PASSWORD) {
        sessionStorage.setItem(ADMIN_SESSION_KEY, '1');
        state.adminMode = true;
        el.toggleAdminMode.checked = true;
        closeAdminModal();
        renderAbsensiView();
        showToast('Mode Admin berhasil diaktifkan.', 'success');
      } else {
        el.adminPassError.textContent = 'Password salah. Silakan coba lagi.';
        el.adminPassError.classList.remove('hidden');
        el.inputAdminPassword.select();
      }
    });

    [el.btnAdminClose, el.btnAdminCancel].forEach(btn => {
      btn.addEventListener('click', closeAdminModal);
    });

    // Ganti kegiatan & tanggal dengan Unsaved Guard
    el.absensiActivity.addEventListener('change', () => {
      const nextAct = el.absensiActivity.value;
      const prevAct = state.prevActivityId;
      runWithUnsavedGuard(
        () => {
          state.prevActivityId = nextAct;
          state.draftChanges.clear();
          state.activeBrush = null;
          renderAbsensiView();
        },
        () => {
          el.absensiActivity.value = prevAct;
        }
      );
    });

    el.absensiDate.addEventListener('change', () => {
      const nextDate = el.absensiDate.value;
      const prevDate = state.prevDate;
      runWithUnsavedGuard(
        () => {
          state.prevDate = nextDate;
          state.draftChanges.clear();
          state.activeBrush = null;
          renderAbsensiView();
        },
        () => {
          el.absensiDate.value = prevDate;
        }
      );
    });

    el.absensiTableSearch.addEventListener('input', renderAbsensiView);

    // Toolbar Aksi Cepat & Kuas
    el.btnMarkAllHadir.addEventListener('click', handleMarkAllHadir);

    el.brushBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const brush = btn.dataset.brush;
        state.activeBrush = state.activeBrush === brush ? null : brush;
        renderAbsensiView();
      });
    });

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

    // Rekapitulasi
    [el.rekapStart, el.rekapEnd, el.rekapActivity].forEach(input => {
      input.addEventListener('change', renderRekapView);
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
    loadData(false);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
