/**
 * Konfigurasi Aplikasi Absensi Pengurus
 * -------------------------------------
 * Tempel URL Google Apps Script Web App Anda pada APPS_SCRIPT_URL
 * sebelum melakukan deploy ke GitHub Pages agar semua pengguna langsung terhubung.
 */

window.APP_CONFIG = {
  APP_TITLE: 'Absensi Pengurus',
  APP_SUBTITLE: 'Wilayah Syekh Jumadil Kubro (01)',
  SPREADSHEET_ID: '1yyeLUf-j72R0chww2HY8FqXTrqNMg0mp8RDfM_8ukzM',

  // Isi dengan URL Web App dari Google Apps Script (contoh: https://script.google.com/macros/s/XXXX/exec)
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbwtvdePP4_eKegOiNtCV_CLbqCHVKOKkNESJEJ1P0PamCgAayfyz0q3WO0dFawBFVTyKA/exec',

  // Daftar akun login aplikasi
  USERS: [
    { username: 'admin', password: 'BikTren2026', role: 'admin', label: 'Admin' },
    { username: 'absensi', password: 'absensi123', role: 'operator', label: 'Petugas Absensi' }
  ],

  // Daftar kegiatan harian & jadwalnya
  // Hari JS getDay(): 0=Minggu, 1=Senin, 2=Selasa, 3=Rabu, 4=Kamis, 5=Jumat, 6=Sabtu
  ACTIVITIES: [
    {
      id: 'munjiat',
      name: 'Pembacaan Munjiat',
      startTime: '04:00',
      endTime: '05:30',
      liburDays: [],
      scheduleLabel: 'Setiap hari (tanpa libur)'
    },
    {
      id: 'kitab_sore',
      name: 'Pengajian Kitab Sore',
      startTime: '15:00',
      endTime: '17:00',
      liburDays: [2, 5],
      scheduleLabel: 'Libur Selasa & Jumat'
    },
    {
      id: 'alquran',
      name: "Pembinaan Al-Qur'an",
      startTime: '17:00',
      endTime: '20:00',
      liburDays: [1, 4],
      scheduleLabel: 'Libur Senin & Kamis'
    },
    {
      id: 'rotib',
      name: 'Pembacaan Rotibul Haddat',
      startTime: '20:00',
      endTime: '21:00',
      liburDays: [],
      scheduleLabel: 'Setiap hari (tanpa libur)'
    }
  ],

  STATUS_OPTIONS: [
    { value: 'Hadir', label: 'Hadir', colorClass: 'badge-hadir' },
    { value: 'Izin', label: 'Izin', colorClass: 'badge-izin' },
    { value: 'Sakit', label: 'Sakit', colorClass: 'badge-sakit' },
    { value: 'Alfa', label: 'Alfa', colorClass: 'badge-alfa' }
  ]
};
