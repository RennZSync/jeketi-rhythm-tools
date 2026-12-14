# JEKETI RHYTHM — Autoplay, Tools & Security Notes

Kumpulan skrip, panduan, dan catatan untuk game web
[jeketi-rhythm.web.id](https://jeketi-rhythm.web.id), dibuat oleh
[@bnuratmaja](https://github.com/bayunuratmaja13).

Semua skrip di folder `scripts/` bersifat **client-side**: hanya mengubah
data di browser sendiri (localStorage). Tidak ada yang mengirim skor ke
server. game-nya sendiri yang mengirim skor saat kamu main normal.

---

## Isi

| Folder | Isi |
|---|---|
| `scripts/` | Userscript all-in-one: autoplay PC+HP + panel tools |
| `docs/` | Panduan pakai (PC, HP, all-in-one) |
| `reference/` | Audit, daftar song ID, perintah console, dll |

---

## Install otomatis dalam 2 langkah

### Lewat Tampermonkey (PC / Android)

Klik link ini → Tampermonkey akan menawarkan **Install**:

```
https://raw.githubusercontent.com/RennZSync/jeketi-rhythm-tools/main/scripts/jeketi-autoplay.user.js
```

Konfirmasi **Install** → buka [game](https://jeketi-rhythm.web.id/game).
Skrip langsung aktif, panel MENU muncul sendiri.

### Lewat browser tanpa ekstensi

Buka console game (`F12` → Console), lalu paste satu baris ini:

```js
fetch('https://raw.githubusercontent.com/RennZSync/jeketi-rhythm-tools/main/scripts/jeketi-autoplay.user.js').then(r=>r.text()).then(t=>eval(t))
```

Panel MENU langsung muncul. Cara ini sekali pakai — hilang saat reload.

**Alternatif link:** kalau `raw.githubusercontent.com` sedang lambat
(cache), pakai CDN jsDelivr — isinya sama persis:

```
https://cdn.jsdelivr.net/gh/RennZSync/jeketi-rhythm-tools@main/scripts/jeketi-autoplay.user.js
```

**Catatan:** repo ini **publik** supaya kedua link di atas bisa dipakai
siapa pun tanpa login.

---

## scripts/

**`jeketi-autoplay.user.js`** — v4.2 ALL IN ONE

Satu file untuk PC dan HP:

- **PC** → auto-mencet keyboard `D F J K`
- Versi `4.2.0`, dengan `@updateURL` — Tampermonkey cek update otomatis
- **HP** → auto-mengetuk layar (sentuhan asli di posisi lane yang benar)
- Deteksi otomatis; bisa dipaksa lewat `__JK_AUTO.cfg.inputMode`
- Panel UI gaya RennZSync: MENU penuh + HUD navy/biru, tombol kecilkan
  jadi ikon logo, tombol TOOLS di header
- Tombol tools: point, kartu SS, SS semua lagu, treasure, cooldown, pity

**`jeketi-ALLINONE-SALIN.txt`** — salinan identik untuk copy-paste manual
ke console (PC) atau Eruda (HP).

### Hotkey

| Tombol | Fungsi |
|---|---|
| `F8` | autoplay ON/OFF |
| `` ` `` | pause bot |
| `F9` | buka/tutup menu |

### API console

```js
__JK_AUTO.diag()                      // status lengkap
__JK_TOOLS.T.addPoint(100000)         // tambah point
__JK_TOOLS.T.allCards('SS')           // 40 kartu SS
__JK_TOOLS.T.allSS()                  // SS di semua lagu
__JK_TOOLS.minimize()                 // kecilkan panel
```

### Hasil tes

| Skenario | Hasil |
|---|---|
| HP 390x844 (touch), lagu penuh | 724 tekan, 724 PERFECT, akurasi 100% |
| PC 1440x900 (keyboard) | chart ketemu 724 not, PERFECT |

---

## Catatan keamanan

Catatan keamanan leaderboard (laporan untuk developer + SQL hardening
`submit_score`) **tidak disimpan di repo publik ini**. Isinya menerangkan
cara kerja `submit_score` yang belum divalidasi, jadi lebih tepat
dikirim langsung ke pembuat game — bukan dipublikasikan.

Untuk developer: hubungi [@bnuratmaja](https://github.com/bayunuratmaja13).

---

## reference/

| File | Isi |
|---|---|
| `AUDIT-WEB.txt` | Audit permukaan client-side: apa yang bisa diubah |
| `DAFTAR-SONG-ID.txt` | 91 song ID + pola nama aset |
| `KARTU-SS.txt` | Cara dapat kartu SS lewat console |
| `POINT.txt` | Cara tambah point |
| `POINT-BUAT-APA.txt` | Kegunaan point di game |
| `SS-SEMUA-LAGU.txt` | Rekor SS di semua lagu |
| `PERINTAH-1-BARIS.txt` | Semua perintah versi 1 baris |
| `CEK-POINT-HILANG.txt` | Debug point hilang setelah reload |
| `PESAN-KONTAK.txt` | Template menghubungi pembuat game |

---

## Visibilitas repo

Repo ini **publik** supaya link install otomatis di atas bisa dipakai
siapa pun tanpa login. Catatan keamanan sengaja dikeluarkan dari repo
ini — lihat bagian "Catatan keamanan".

---

## Catatan

- Skrip di `scripts/` tidak pernah mengirim skor ke mana pun.
- Semua perubahan hanya berlaku di browser yang dipakai.

---

Repo ini dikelola oleh RennZSync.
