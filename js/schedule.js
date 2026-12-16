/**
 * Utilitas Jadwal Kegiatan & Validasi Waktu Absensi
 */

window.ScheduleHelper = (() => {
  const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const MONTH_NAMES = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  function toDateString(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function isValidDateStr(dateStr) {
    return typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
  }

  function parseLocalDate(dateStr) {
    if (!isValidDateStr(dateStr)) {
      const now = new Date();
      return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function formatDateIndo(dateStr) {
    const dt = parseLocalDate(dateStr);
    return `${DAY_NAMES[dt.getDay()]}, ${dt.getDate()} ${MONTH_NAMES[dt.getMonth()]} ${dt.getFullYear()}`;
  }

  function formatTimeNow(date = new Date()) {
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    const ss = String(date.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  function timeToMinutes(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  }

  /**
   * Mengecek status kegiatan pada tanggal tertentu dan waktu sekarang.
   * @returns {{ code: 'OPEN'|'UPCOMING'|'CLOSED'|'HOLIDAY'|'OTHER_DATE', canInput: boolean, label: string, detail: string }}
   */
  function getActivityStatus(activity, dateStr, now = new Date()) {
    const targetDate = parseLocalDate(dateStr);
    const dayOfWeek = targetDate.getDay();

    if (activity.liburDays.includes(dayOfWeek)) {
      return {
        code: 'HOLIDAY',
        canInput: false,
        label: 'Libur',
        detail: `${activity.name} libur pada hari ${DAY_NAMES[dayOfWeek]} (${activity.scheduleLabel}).`
      };
    }

    const todayStr = toDateString(now);
    if (dateStr !== todayStr) {
      const isPast = dateStr < todayStr;
      return {
        code: 'OTHER_DATE',
        canInput: false,
        label: isPast ? 'Tanggal Lampau' : 'Tanggal Mendatang',
        detail: isPast
          ? `Tanggal ${formatDateIndo(dateStr)} sudah berlalu. Aktifkan Mode Admin untuk input susulan.`
          : `Tanggal ${formatDateIndo(dateStr)} belum tiba. Aktifkan Mode Admin jika ingin input manual.`
      };
    }

    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const startMinutes = timeToMinutes(activity.startTime);
    const endMinutes = timeToMinutes(activity.endTime);

    if (nowMinutes < startMinutes) {
      return {
        code: 'UPCOMING',
        canInput: false,
        label: 'Belum Mulai',
        detail: `Waktu absen dibuka pukul ${activity.startTime} - ${activity.endTime}.`
      };
    }

    if (nowMinutes > endMinutes) {
      return {
        code: 'CLOSED',
        canInput: false,
        label: 'Sudah Tutup',
        detail: `Waktu absen (${activity.startTime} - ${activity.endTime}) telah berakhir. Aktifkan Mode Admin untuk input susulan.`
      };
    }

    return {
      code: 'OPEN',
      canInput: true,
      label: 'Buka Sekarang',
      detail: `Absensi sedang berlangsung (${activity.startTime} - ${activity.endTime}).`
    };
  }

  function isActivityScheduledOnDate(activity, dateStr) {
    const dt = parseLocalDate(dateStr);
    return !activity.liburDays.includes(dt.getDay());
  }

  function getActiveActivity(activities, now = new Date()) {
    const todayStr = toDateString(now);
    return activities.find(act => getActivityStatus(act, todayStr, now).code === 'OPEN') || null;
  }

  function enumerateDates(startStr, endStr) {
    const dates = [];
    const cur = parseLocalDate(startStr);
    const end = parseLocalDate(endStr);
    let guard = 0;
    while (cur <= end && guard < 366) {
      dates.push(toDateString(cur));
      cur.setDate(cur.getDate() + 1);
      guard++;
    }
    return dates;
  }

  return {
    toDateString,
    parseLocalDate,
    formatDateIndo,
    formatTimeNow,
    getActivityStatus,
    isActivityScheduledOnDate,
    getActiveActivity,
    enumerateDates
  };
})();
