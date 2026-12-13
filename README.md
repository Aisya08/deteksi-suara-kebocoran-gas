# LeakSound — Sistem Deteksi Suara Kebocoran Gas atau Pipa

Aplikasi web statis untuk mendeteksi indikasi suara kebocoran gas/pipa dan mengidentifikasi sumber suara lingkungan secara langsung di browser menggunakan algoritma **Random Forest** (tanpa backend).

> **Peringatan Prototipe Penelitian**
> Aplikasi ini merupakan prototipe untuk keperluan penelitian deteksi suara menggunakan algoritma Random Forest. Hasil prediksi hanya bersifat informatif dan dapat memiliki kesalahan. Aplikasi ini **bukan alat keselamatan**, **bukan detektor gas profesional**, dan **tidak boleh digunakan sebagai dasar keputusan keselamatan atau keadaan darurat**.

---

## Fitur Utama

- **Monitoring Mikrofon Real-Time**: Merekam audio dari mikrofon, melakukan resampling ke `16.000 Hz`, dan memproses setiap segmen berdurasi `1 detik` (`16.000` sampel) lengkap dengan visualisasi gelombang (*waveform*).
- **Unggah File Audio**: Mendukung pemrosesan file audio (`audio/*`). Audio multi-channel dikonversi ke mono, di-resample ke `16.000 Hz`, lalu dianalisis per segmen `1 detik` (sisa durasi kurang dari 1 detik diabaikan).
- **Noise Reduction Opsional**: Menggunakan metode *spectral subtraction* berbasis profil noise dari file audio referensi lingkungan (minimal 1 detik). Fitur ini nonaktif secara default dan hanya aktif setelah profil noise dimuat.
- **Klasifikasi Ganda (*Dual Random Forest*)**:
  1. **Deteksi Kebocoran (2 kelas)**: `bocor`, `normal`.
  2. **Identifikasi Sumber Suara (4 kelas)**: `AC`, `Desis manusia`, `Kipas`, `Ular`.
- **Riwayat Deteksi**: Menyimpan log hasil prediksi dan distribusi probabilitas tiap segmen selama sesi berjalan, dilengkapi tombol hapus riwayat.

---

## Arsitektur & Pipeline Pemrosesan

Seluruh pemrosesan sinyal dan inferensi dijalankan di sisi klien (browser) dengan alur sebagai berikut:

1. **Akuisisi & Resampling (`js/app.js`)**
   - Audio dari mikrofon atau file unggahan dikonversi ke mono dan di-resample ke `16.000 Hz` menggunakan `OfflineAudioContext`.
   - Pemrosesan dilakukan per segmen `1 detik` (`16.000` sampel).

2. **Noise Reduction Opsional (`js/audio-processing.js`)**
   - Profil noise dihitung dari rata-rata magnitudo spektrum STFT sampel suara lingkungan (`>= 1 detik`).
   - Pengurangan noise dilakukan dengan *spectral subtraction* dan rekonstruksi *overlap-add* sebelum sinyal diteruskan ke kedua jalur model.

3. **Preprocessing Dual-Jalur (`js/audio-processing.js`)**
   - **Jalur Model Kebocoran (50 fitur)**: Menggunakan filter *band-pass* SOS (`300–7500 Hz`) zero-phase (`sosfiltfilt`) dan normalisasi amplitudo puncak (`epsilon`) berdasarkan `model/referensi_preprocessing_js.json`.
   - **Jalur Model Sumber Suara (52 fitur)**: Menggunakan audio tanpa filter *band-pass* tambahan dan tanpa normalisasi amplitudo tambahan, sesuai konfigurasi pelatihan model 4 kelas.

4. **Ekstraksi Fitur Audio (`js/audio-processing.js`)**
   - Parameter STFT: `sampling_rate = 16000`, `n_fft = 512`, `hop_length = 160`, `frame_length = 400`, *window* `hann` (menghasilkan `97` frame per segmen 1 detik menggunakan FFT radix-2).
   - **52 Fitur (`model/daftar_fitur.json`)**:
     - `mfcc_1_mean` s.d. `mfcc_20_std` (40 fitur dari 40 *Mel filterbank* dan matriks DCT referensi).
     - `centroid_mean`, `centroid_std`
     - `bandwidth_mean`, `bandwidth_std`
     - `rolloff_mean`, `rolloff_std`
     - `zcr_mean`, `zcr_std`
     - `rms_mean`, `rms_std`
     - `flatness_mean`, `flatness_std`
   - **50 Fitur (Model Kebocoran)**: Menggunakan 50 fitur yang sama tanpa `bandwidth_mean` dan `bandwidth_std`.

5. **Inferensi Random Forest (`js/predictor.js`)**
   - Memuat kedua model JSON (`200` pohon keputusan per model) dan menghitung rata-rata probabilitas leaf dari seluruh pohon.

---

## Ringkasan Model

| Komponen | Model Deteksi Kebocoran | Model Identifikasi Sumber Suara |
| :--- | :--- | :--- |
| **File Model** | `model/random_forest_model.json` | `model/random_forest_model_baru.json` |
| **Algoritma** | Random Forest (`RandomForestClassifier`) | Random Forest (`RandomForestClassifier`) |
| **Jumlah Pohon** | 200 | 200 |
| **Jumlah Fitur** | 50 | 52 |
| **Kelas Target** | `bocor`, `normal` | `AC`, `Desis manusia`, `Kipas`, `Ular` |
| **Preprocessing** | SOS band-pass + normalisasi puncak | Tanpa band-pass & normalisasi tambahan |

Metadata pelatihan model 4 kelas tersimpan di `model/metadata_model.json` (pembagian dataset `GroupShuffleSplit`, rasio training `0.6964`, rasio testing `0.3036`, `random_state_model = 42`, `seed_pembagian_dataset = 20`).

---

## Struktur Repositori

```text
deteksi-suara-kebocoran-gas/
├── index.html                                          # Antarmuka utama aplikasi web
├── css/
│   └── style.css                                       # Gaya tampilan dashboard
├── js/
│   ├── app.js                                          # Kontrol UI, mikrofon, unggah audio, & alur prediksi
│   ├── audio-processing.js                             # STFT/FFT radix-2, Noise Reduction, & ekstraksi 50/52 fitur
│   ├── audio-processing_backup.js                      # Cadangan kode pemrosesan audio versi sebelumnya
│   ├── predictor.js                                    # Loader, validator, & mesin inferensi Dual Random Forest
│   └── predictor_backup_sebelum_model_4_kelas.js       # Cadangan predictor sebelum integrasi model 4 kelas
├── model/
│   ├── random_forest_model.json                        # Model Random Forest 2 kelas (50 fitur, 200 pohon)
│   ├── random_forest_model_baru.json                   # Model Random Forest 4 kelas (52 fitur, 200 pohon)
│   ├── metadata_model.json                             # Metadata parameter audio & pelatihan model 4 kelas
│   ├── daftar_fitur.json                               # Daftar urutan 52 fitur aktif
│   ├── daftar_fitur_backup_sebelum_perbaikan.json      # Cadangan daftar fitur sebelumnya
│   ├── referensi_ekstraksi_js.json                     # Window Hann, Mel filterbank, matriks DCT, & referensi fitur
│   └── referensi_preprocessing_js.json                 # Koefisien SOS band-pass & referensi preprocessing
├── CATATAN_REVISI_01.txt                               # Catatan perubahan revisi 01
├── CATATAN_REVISI_02.txt                               # Catatan perubahan & validasi teknis revisi 02
├── Dockerfile                                          # Image nginx:alpine pada port 8055
├── docker-compose.yml                                  # Orkestrasi container pada port 8055
├── nginx.conf                                          # Konfigurasi server web statis nginx (port 8055)
├── .dockerignore                                       # Pengecualian file saat build Docker
└── README.md                                           # Dokumentasi repositori
```

---

## Cara Menjalankan Secara Lokal

Karena aplikasi memuat file konfigurasi dan model JSON menggunakan `fetch()`, buka aplikasi melalui server HTTP lokal (bukan langsung membuka `index.html` dengan protokol `file://`).

1. Masuk ke direktori proyek:
   ```bash
   cd deteksi-suara-kebocoran-gas
   ```
2. Jalankan server HTTP statis, misalnya menggunakan Python:
   ```bash
   python -m http.server 8000
   ```
   *(Atau gunakan ekstensi **Live Server** di VS Code, maupun hosting statis seperti GitHub Pages.)*
3. Buka `http://localhost:8000` di browser modern (Chrome, Edge, atau Firefox).
4. Tunggu hingga status berubah menjadi **Sistem siap** dan **Model Random Forest berhasil dimuat**.
5. Gunakan **Mulai Merekam** (berikan izin mikrofon) atau **Atau unggah audio** untuk menguji klasifikasi.

---

## Menjalankan dengan Docker (Port 8055)

Aplikasi dapat dijalankan di dalam container `nginx:alpine` pada port `8055`:

### Menggunakan Docker Compose
```bash
docker compose up -d --build
```
Lalu buka `http://localhost:8055` di browser. Untuk menghentikan container:
```bash
docker compose down
```

### Menggunakan Docker CLI
```bash
docker build -t leaksound-web .
docker run -d --name leaksound_deteksi_suara -p 8055:8055 leaksound-web
```

---

## Catatan Penggunaan & Batasan

- **Sampel Noise Reduction**: Gunakan file audio referensi yang **hanya berisi suara bising lingkungan** (tanpa suara desis/target), berdurasi minimal 1 detik. Mengaktifkan Noise Reduction dengan sampel yang mengandung suara target dapat mengurangi sinyal target dan memengaruhi akurasi prediksi.
- **Validasi Lingkungan Nyata**: Berdasarkan `CATATAN_REVISI_02.txt`, ekstraksi 52 fitur telah diuji kesesuaiannya terhadap referensi numerik, namun dampak Noise Reduction terhadap akurasi klasifikasi serta pengujian lintas perangkat/browser tetap perlu divalidasi dengan skenario audio nyata.
- **Izin Mikrofon**: Browser umumnya hanya mengizinkan akses mikrofon pada konteks aman (`https://` atau `http://localhost`).
