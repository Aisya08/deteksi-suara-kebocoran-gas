
// ============================================
// AUDIO PROCESSING
// Preprocessing dan ekstraksi 52 fitur audio
// ============================================

let parameterAudio = null;
let daftarFiturAudio = null;
let referensiEkstraksi = null;
let referensiPreprocessing = null;

// Memuat seluruh konfigurasi audio
async function muatKonfigurasiAudio() {
    const folderModel = "model/";

    const namaFile = [
        "metadata_model.json",
        "daftar_fitur.json",
        "referensi_ekstraksi_js.json",
        "referensi_preprocessing_js.json"
    ];

    const responses = await Promise.all(
        namaFile.map(nama => fetch(folderModel + nama))
    );

    for (let i = 0; i < responses.length; i++) {
        if (!responses[i].ok) {
            throw new Error(
                "Gagal memuat " + namaFile[i] +
                ": HTTP " + responses[i].status
            );
        }
    }

    const [
        metadata,
        fitur,
        ekstraksi,
        preprocessing
    ] = await Promise.all(
        responses.map(response => response.json())
    );

    // Isi variabel global
    parameterAudio = metadata;
    daftarFiturAudio = fitur;
    referensiEkstraksi = ekstraksi;
    referensiPreprocessing = preprocessing;

    // Validasi jumlah fitur
    if (!Array.isArray(daftarFiturAudio) ||
        daftarFiturAudio.length !== 52) {
        throw new Error("Jumlah fitur harus tepat 52.");
    }

    // Validasi referensi ekstraksi
    if (
        !Array.isArray(referensiEkstraksi.mel_filterbank) ||
        referensiEkstraksi.mel_filterbank.length !== 40 ||
        !Array.isArray(referensiEkstraksi.dct_matrix) ||
        referensiEkstraksi.dct_matrix.length !== 40
    ) {
        throw new Error("Struktur referensi ekstraksi tidak valid.");
    }

    if (
        !Array.isArray(referensiPreprocessing.sos_coefficients) ||
        referensiPreprocessing.sos_coefficients.length !== 4
    ) {
        throw new Error("Referensi preprocessing tidak valid.");
    }

    // Validasi parameter utama
    if (
        referensiEkstraksi.sampling_rate !== 16000 ||
        referensiEkstraksi.n_fft !== 512 ||
        referensiEkstraksi.hop_length !== 160 ||
        referensiEkstraksi.frame_length !== 400
    ) {
        throw new Error("Parameter referensi ekstraksi tidak sesuai.");
    }

    // Pastikan urutan fitur sama dengan referensi asli
    if (
        JSON.stringify(daftarFiturAudio) !==
        JSON.stringify(referensiEkstraksi.feature_names)
    ) {
        throw new Error("Urutan fitur berbeda dari referensi model.");
    }

    return {
        status: "berhasil",
        jumlahFitur: daftarFiturAudio.length,
        samplingRate: parameterAudio.sampling_rate,
        jumlahMelFilter: referensiEkstraksi.mel_filterbank.length,
        ukuranDCT: referensiEkstraksi.dct_matrix.length,
        jumlahSOS: referensiPreprocessing.sos_coefficients.length
    };
}


// Menghitung koefisien dan kondisi awal filter SOS
function hitungZi(sos, x) {
    const [b0, b1, b2, a0, a1, a2] = sos;

    return {
        b0: b0 / a0,
        b1: b1 / a0,
        b2: b2 / a0,
        a1: a1 / a0,
        a2: a2 / a0,
        x1: x,
        x2: x,
        y1: 0,
        y2: 0
    };
}


// Filter Second-Order Sections (SOS)
function sosfilt(sos, audio) {
    let hasil = Float64Array.from(audio);

    for (const bagian of sos) {
        const [b0, b1, b2, a0, a1, a2] = bagian;

        let x1 = 0;
        let x2 = 0;
        let y1 = 0;
        let y2 = 0;

        for (let i = 0; i < hasil.length; i++) {
            const x = hasil[i];

            const y = (
                (b0 * x) +
                (b1 * x1) +
                (b2 * x2) -
                (a1 * y1) -
                (a2 * y2)
            ) / a0;

            hasil[i] = y;

            x2 = x1;
            x1 = x;
            y2 = y1;
            y1 = y;
        }
    }

    return hasil;
}


// SOS zero-phase filtering setara scipy.signal.sosfiltfilt:
// odd reflection padding + steady-state initial conditions.
function hitungSosZi(sos) {
    let gainSebelumnya = 1;
    return sos.map(bagian => {
        const [b0r, b1r, b2r, a0r, a1r, a2r] = bagian;
        const b0 = b0r / a0r, b1 = b1r / a0r, b2 = b2r / a0r;
        const a1 = a1r / a0r, a2 = a2r / a0r;
        const penyebut = 1 + a1 + a2;
        const z0 = (b1 + b2 - (a1 + a2) * b0) / penyebut;
        const z1 = b2 - a2 * b0 - a2 * z0;
        const hasil = [z0 * gainSebelumnya, z1 * gainSebelumnya];
        gainSebelumnya *= (b0 + b1 + b2) / penyebut;
        return hasil;
    });
}

function sosFiltDenganKondisi(sos, audio, zi, skalaAwal) {
    let hasil = Float64Array.from(audio);
    for (let s = 0; s < sos.length; s++) {
        const [b0r, b1r, b2r, a0r, a1r, a2r] = sos[s];
        const b0 = b0r / a0r, b1 = b1r / a0r, b2 = b2r / a0r;
        const a1 = a1r / a0r, a2 = a2r / a0r;
        let z0 = zi[s][0] * skalaAwal;
        let z1 = zi[s][1] * skalaAwal;
        const keluaran = new Float64Array(hasil.length);
        for (let i = 0; i < hasil.length; i++) {
            const x = hasil[i];
            const y = b0 * x + z0;
            z0 = b1 * x - a1 * y + z1;
            z1 = b2 * x - a2 * y;
            keluaran[i] = y;
        }
        hasil = keluaran;
    }
    return hasil;
}

function sosfiltfilt(sos, audio) {
    if (!Array.isArray(sos) || !sos.length || !audio || audio.length < 64) {
        throw new Error("Input SOS atau audio tidak valid untuk filtfilt.");
    }
    const edge = 3 * (2 * sos.length + 1);
    if (audio.length <= edge) {
        throw new Error("Audio terlalu pendek untuk preprocessing zero-phase.");
    }

    const x = Float64Array.from(audio);
    const extended = new Float64Array(x.length + 2 * edge);

    // Odd extension pada kedua ujung sinyal.
    for (let i = 0; i < edge; i++) {
        extended[i] = 2 * x[0] - x[edge - i];
    }
    extended.set(x, edge);
    for (let i = 0; i < edge; i++) {
        extended[edge + x.length + i] =
            2 * x[x.length - 1] - x[x.length - 2 - i];
    }

    const zi = hitungSosZi(sos);
    let maju = sosFiltDenganKondisi(sos, extended, zi, extended[0]);
    maju.reverse();
    let mundur = sosFiltDenganKondisi(sos, maju, zi, maju[0]);
    mundur.reverse();

    return Float64Array.from(mundur.slice(edge, edge + x.length));
}


// Preprocessing dan normalisasi audio
function preprocessingAudio(audio) {
    if (!parameterAudio) {
        throw new Error("Konfigurasi preprocessing belum dimuat.");
    }

    if (!audio || audio.length === 0) {
        throw new Error("Audio kosong.");
    }

    // Konfigurasi pelatihan model 4 kelas (Cell 317):
    // bandpass_filter = false
    // normalisasi_amplitudo_tambahan = false
    // Noise Reduction akan menjadi tahap terpisah dan dapat diuji
    // tanpa mengubah preprocessing dasar model.
    return Float32Array.from(audio);
}

/*
 * Jalur preprocessing khusus model kebocoran 2 kelas.
 * Menggunakan SOS band-pass 300–7500 Hz dari referensi proyek,
 * zero-phase filtering, lalu normalisasi puncak dengan epsilon.
 * Model 4 kelas tetap menggunakan preprocessingAudio() tanpa
 * filter/normalisasi tambahan sesuai konfigurasi modelnya.
 */
function preprocessingAudioKebocoran(audio) {
    if (!referensiPreprocessing ||
        !Array.isArray(referensiPreprocessing.sos_coefficients)) {
        throw new Error("Koefisien preprocessing model kebocoran tidak tersedia.");
    }
    if (!audio || audio.length !== 16000) {
        throw new Error("Audio model kebocoran harus tepat 16000 sampel.");
    }

    const tersaring = sosfiltfilt(
        referensiPreprocessing.sos_coefficients,
        audio
    );
    let puncak = 0;
    for (let i = 0; i < tersaring.length; i++) {
        puncak = Math.max(puncak, Math.abs(tersaring[i]));
    }
    const epsilon = Number(referensiPreprocessing.epsilon || 1e-8);
    const penyebut = puncak + epsilon;
    return Float32Array.from(tersaring, nilai => nilai / penyebut);
}




// ============================================
// FFT RADIX-2 DAN STFT (512 / 400 / 160)
// ============================================

function fftRadix2(real, imag, inverse = false) {
    const n = real.length;
    if (n !== imag.length || (n & (n - 1)) !== 0) {
        throw new Error("FFT membutuhkan panjang pangkat dua.");
    }

    let j = 0;
    for (let i = 1; i < n; i++) {
        let bit = n >> 1;
        while (j & bit) {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;

        if (i < j) {
            [real[i], real[j]] = [real[j], real[i]];
            [imag[i], imag[j]] = [imag[j], imag[i]];
        }
    }

    for (let ukuran = 2; ukuran <= n; ukuran <<= 1) {
        const sudut = (inverse ? 2 : -2) * Math.PI / ukuran;
        const wPr = Math.cos(sudut);
        const wPi = Math.sin(sudut);
        const setengah = ukuran >> 1;

        for (let awal = 0; awal < n; awal += ukuran) {
            let wr = 1;
            let wi = 0;

            for (let k = 0; k < setengah; k++) {
                const genap = awal + k;
                const ganjil = genap + setengah;

                const tr = wr * real[ganjil] - wi * imag[ganjil];
                const ti = wr * imag[ganjil] + wi * real[ganjil];

                const er = real[genap];
                const ei = imag[genap];

                real[genap] = er + tr;
                imag[genap] = ei + ti;
                real[ganjil] = er - tr;
                imag[ganjil] = ei - ti;

                const nextWr = wr * wPr - wi * wPi;
                wi = wr * wPi + wi * wPr;
                wr = nextWr;
            }
        }
    }

    if (inverse) {
        for (let i = 0; i < n; i++) {
            real[i] /= n;
            imag[i] /= n;
        }
    }
}

// Window referensi adalah Hann periodik sepanjang 400 sampel,
// ditempatkan di tengah buffer FFT 512 sampel.
function hitungSTFT(audio) {
    if (!referensiEkstraksi) {
        throw new Error("Referensi ekstraksi belum dimuat.");
    }

    const nFFT = referensiEkstraksi.n_fft;
    const hop = referensiEkstraksi.hop_length;
    const panjangFrame = referensiEkstraksi.frame_length;
    const window = referensiEkstraksi.window;

    if (audio.length < panjangFrame || !Array.isArray(window) ||
        window.length !== nFFT) {
        throw new Error("Audio atau window STFT tidak valid.");
    }

    // STFT memakai frame penuh n_fft=512; window Hann 400 sampel
    // sudah dipusatkan dan di-zero-pad dalam array window 512.
    const jumlahFrame = Math.floor((audio.length - nFFT) / hop) + 1;
    const hasil = [];

    for (let f = 0; f < jumlahFrame; f++) {
        const real = new Float64Array(nFFT);
        const imag = new Float64Array(nFFT);
        const awal = f * hop;

        for (let i = 0; i < nFFT; i++) {
            real[i] = audio[awal + i] * window[i];
        }

        fftRadix2(real, imag, false);
        hasil.push({
            real: real.slice(0, nFFT / 2 + 1),
            imag: imag.slice(0, nFFT / 2 + 1)
        });
    }

    return hasil;
}

// ============================================
// NOISE REDUCTION DENGAN REFERENSI NOISE
// ============================================

// Profil noise dibuat dari audio lingkungan tanpa suara target.
// Profil menyimpan rata-rata magnitudo tiap bin frekuensi.
function buatProfilNoise(audio) {
    const stft = hitungSTFT(audio);
    const bins = referensiEkstraksi.n_fft / 2 + 1;
    const profil = new Float64Array(bins);

    for (const frame of stft) {
        for (let k = 0; k < bins; k++) {
            profil[k] += Math.hypot(frame.real[k], frame.imag[k]);
        }
    }

    for (let k = 0; k < bins; k++) {
        profil[k] /= stft.length;
    }

    return profil;
}

// Spectral subtraction: mengurangi spektrum referensi noise,
// mempertahankan fase audio, lalu merekonstruksi sinyal dengan overlap-add.
function terapkanNoiseReduction(audio, profilNoise, kekuatan = 1.0, batasLantai = 0.15) {
    if (!profilNoise || profilNoise.length !== 257) {
        throw new Error("Profil noise belum tersedia atau tidak valid.");
    }

    const nFFT = referensiEkstraksi.n_fft;
    const hop = referensiEkstraksi.hop_length;
    const panjangFrame = referensiEkstraksi.frame_length;
    const window = referensiEkstraksi.window;
    const jumlahFrame = Math.floor((audio.length - nFFT) / hop) + 1;

    const hasil = new Float64Array(audio.length);
    const bobot = new Float64Array(audio.length);

    for (let f = 0; f < jumlahFrame; f++) {
        const awal = f * hop;
        const real = new Float64Array(nFFT);
        const imag = new Float64Array(nFFT);

        for (let i = 0; i < nFFT; i++) {
            real[i] = audio[awal + i] * window[i];
        }

        fftRadix2(real, imag, false);

        for (let k = 0; k <= nFFT / 2; k++) {
            const magnitudo = Math.hypot(real[k], imag[k]);
            const magnitudoBersih = Math.max(
                magnitudo - kekuatan * profilNoise[k],
                magnitudo * batasLantai
            );
            const skala = magnitudo > 1e-12 ? magnitudoBersih / magnitudo : 0;
            real[k] *= skala;
            imag[k] *= skala;

            // Pulihkan simetri spektrum untuk sinyal real.
            if (k > 0 && k < nFFT / 2) {
                real[nFFT - k] = real[k];
                imag[nFFT - k] = -imag[k];
            }
        }

        fftRadix2(real, imag, true);

        for (let i = 0; i < nFFT; i++) {
            const indeks = awal + i;
            const w = window[i];

            hasil[indeks] += real[i] * w;
            bobot[indeks] += w * w;
        }
    }

    const keluaran = new Float32Array(audio.length);
    for (let i = 0; i < audio.length; i++) {
        // Bagian yang tidak tercakup penuh oleh window dipertahankan.
        keluaran[i] = bobot[i] > 1e-8
            ? hasil[i] / bobot[i]
            : audio[i];
    }

    return keluaran;
}


// ============================================
// EKSTRAKSI MEL SPECTROGRAM DAN MFCC
// ============================================

// Menghitung power spectrum dari STFT
function hitungSpektrumDaya(stft) {
    return stft.map(frame => {
        const hasil = new Float64Array(257);

        for (let i = 0; i < 257; i++) {
            hasil[i] =
                frame.real[i] * frame.real[i] +
                frame.imag[i] * frame.imag[i];
        }

        return hasil;
    });
}

// Menghitung Mel Spectrogram
function hitungMelSpektrogram(spektrumDaya) {
    if (!referensiEkstraksi) {
        throw new Error("Referensi ekstraksi belum dimuat.");
    }

    const filterbank = referensiEkstraksi.mel_filterbank;
    const jumlahMel = 40;

    return spektrumDaya.map(frame => {
        const hasil = new Float64Array(jumlahMel);

        for (let m = 0; m < jumlahMel; m++) {
            let total = 0;

            for (let k = 0; k < 257; k++) {
                total += filterbank[m][k] * frame[k];
            }

            hasil[m] = total;
        }

        return hasil;
    });
}

// Konversi power spectrogram ke decibel
function konversiPowerKeDb(melSpektrogram) {
    const amin = 1e-10;
    const topDb = 80;

    let nilaiMaksimum = -Infinity;

    const hasil = melSpektrogram.map(frame =>
        Float64Array.from(frame, nilai => {
            const db = 10 * Math.log10(Math.max(amin, nilai));
            nilaiMaksimum = Math.max(nilaiMaksimum, db);
            return db;
        })
    );

    const batasBawah = nilaiMaksimum - topDb;

    for (const frame of hasil) {
        for (let i = 0; i < frame.length; i++) {
            frame[i] = Math.max(frame[i], batasBawah);
        }
    }

    return hasil;
}

// Menghitung MFCC menggunakan DCT-II
function hitungMFCC(melDb) {
    if (!referensiEkstraksi) {
        throw new Error("Referensi ekstraksi belum dimuat.");
    }

    const matriksDCT = referensiEkstraksi.dct_matrix;
    const jumlahMFCC = 20;

    return melDb.map(frame => {
        const hasil = new Float64Array(jumlahMFCC);

        for (let k = 0; k < jumlahMFCC; k++) {
            let total = 0;

            for (let m = 0; m < 40; m++) {
                total += matriksDCT[k][m] * frame[m];
            }

            hasil[k] = total;
        }

        return hasil;
    });
}

// Menghitung mean dan standar deviasi MFCC
function ekstraksiStatistikMFCC(mfcc) {
    if (mfcc.length === 0) {
        throw new Error("Data MFCC kosong.");
    }

    const hasil = {};

    for (let k = 0; k < 20; k++) {
        let total = 0;

        for (const frame of mfcc) {
            total += frame[k];
        }

        const mean = total / mfcc.length;

        let jumlahKuadrat = 0;

        for (const frame of mfcc) {
            jumlahKuadrat += Math.pow(frame[k] - mean, 2);
        }

        const std = Math.sqrt(jumlahKuadrat / mfcc.length);

        hasil[`mfcc_${k + 1}_mean`] = mean;
        hasil[`mfcc_${k + 1}_std`] = std;
    }

    return hasil;
}

// Fungsi utama ekstraksi 40 fitur MFCC
function ekstraksiFiturMFCC(audio) {
    const stft = hitungSTFT(audio);
    const power = hitungSpektrumDaya(stft);
    const mel = hitungMelSpektrogram(power);
    const melDb = konversiPowerKeDb(mel);
    const mfcc = hitungMFCC(melDb);

    return {
        jumlahFrame: mfcc.length,
        jumlahMFCC: 20,
        fitur: ekstraksiStatistikMFCC(mfcc)
    };
}


// ============================================
// EKSTRAKSI 10 FITUR AUDIO TAMBAHAN
// ============================================

function hitungStatistik(values) {
    const mean = values.reduce((a, b) => a + b, 0) / values.length;

    const variance = values.reduce(
        (a, b) => a + Math.pow(b - mean, 2), 0
    ) / values.length;

    return {
        mean: mean,
        std: Math.sqrt(variance)
    };
}


function ekstraksiFiturTambahan(audio) {

    if (!parameterAudio) {
        throw new Error("Konfigurasi audio belum dimuat.");
    }

    const nFFT = parameterAudio.n_fft;
    const hopLength = parameterAudio.hop_length;
    const frameLength = parameterAudio.frame_length;
    const samplingRate = parameterAudio.sampling_rate;

    const stft = hitungSTFT(audio);

    const spectra = stft.map(frame => {
        const magnitude = new Float64Array(nFFT / 2 + 1);

        for (let k = 0; k < magnitude.length; k++) {
            magnitude[k] = Math.hypot(
                frame.real[k],
                frame.imag[k]
            );
        }

        return magnitude;
    });

    const hasil = {};

    // ======================================
    // CENTROID
    // ======================================
    const centroid = [];

    for (const spectrum of spectra) {
        let total = 0;
        let weighted = 0;

        for (let k = 0; k < spectrum.length; k++) {
            const freq = k * samplingRate / nFFT;

            total += spectrum[k];
            weighted += freq * spectrum[k];
        }

        centroid.push(
            total === 0 ? 0 : weighted / total
        );
    }

    const statistikCentroid = hitungStatistik(centroid);

    hasil.centroid_mean = statistikCentroid.mean;
    hasil.centroid_std = statistikCentroid.std;

    // ======================================
    // BANDWIDTH (P=2)
    // ======================================
    const bandwidth = [];

    for (let f = 0; f < spectra.length; f++) {
        const spectrum = spectra[f];
        const center = centroid[f];

        let total = 0;
        let jumlah = 0;

        for (let k = 0; k < spectrum.length; k++) {
            const freq = k * samplingRate / nFFT;
            const selisih = freq - center;

            jumlah += Math.pow(selisih, 2) * spectrum[k];
            total += spectrum[k];
        }

        bandwidth.push(
            total === 0 ? 0 : Math.sqrt(jumlah / total)
        );
    }

    const statistikBandwidth = hitungStatistik(bandwidth);

    hasil.bandwidth_mean = statistikBandwidth.mean;
    hasil.bandwidth_std = statistikBandwidth.std;

    // ======================================
    // ROLLOFF 85%
    // ======================================
    const rolloff = [];

    for (const spectrum of spectra) {
        let total = 0;

        for (const nilai of spectrum) {
            total += nilai;
        }

        const batas = 0.85 * total;
        let akumulasi = 0;
        let indeks = 0;

        for (let k = 0; k < spectrum.length; k++) {
            akumulasi += spectrum[k];

            if (akumulasi >= batas) {
                indeks = k;
                break;
            }
        }

        rolloff.push(indeks * samplingRate / nFFT);
    }

    const statistikRolloff = hitungStatistik(rolloff);

    hasil.rolloff_mean = statistikRolloff.mean;
    hasil.rolloff_std = statistikRolloff.std;

    // ======================================
    // ZERO CROSSING RATE
    // ======================================
    const zcr = [];

    const jumlahFrameWaktu = Math.floor(
        (audio.length - frameLength) / hopLength
    ) + 1;

    if (jumlahFrameWaktu <= 0) {
        throw new Error("Audio terlalu pendek.");
    }

    for (let f = 0; f < jumlahFrameWaktu; f++) {
        const awal = f * hopLength;
        let crossings = 0;

        for (let i = 1; i < frameLength; i++) {
            const sebelumnya = audio[awal + i - 1];
            const sekarang = audio[awal + i];

            if (
                (sebelumnya < 0 && sekarang >= 0) ||
                (sebelumnya >= 0 && sekarang < 0)
            ) {
                crossings++;
            }
        }

        zcr.push(crossings / frameLength);
    }

    const statistikZCR = hitungStatistik(zcr);

    hasil.zcr_mean = statistikZCR.mean;
    hasil.zcr_std = statistikZCR.std;

    // ======================================
    // RMS
    // ======================================
    const rms = [];

    for (let f = 0; f < jumlahFrameWaktu; f++) {
        const awal = f * hopLength;
        let total = 0;

        for (let i = 0; i < frameLength; i++) {
            const nilai = audio[awal + i];
            total += nilai * nilai;
        }

        rms.push(Math.sqrt(total / frameLength));
    }

    const statistikRMS = hitungStatistik(rms);

    hasil.rms_mean = statistikRMS.mean;
    hasil.rms_std = statistikRMS.std;

    // ======================================
    // SPECTRAL FLATNESS
    // ======================================
    const flatness = [];

    for (const spectrum of spectra) {
        let totalLog = 0;
        let totalPower = 0;

        for (const nilai of spectrum) {
            const power = Math.max(1e-10, nilai * nilai);

            totalLog += Math.log(power);
            totalPower += power;
        }

        flatness.push(
            Math.exp(totalLog / spectrum.length) /
            (totalPower / spectrum.length)
        );
    }

    const statistikFlatness = hitungStatistik(flatness);

    hasil.flatness_mean = statistikFlatness.mean;
    hasil.flatness_std = statistikFlatness.std;

    return hasil;
}



// ============================================
// EKSTRAKSI SELURUH 52 FITUR AUDIO
// ============================================


function ekstraksiSemuaFitur(audio, daftarFiturTarget = daftarFiturAudio) {
    if (!parameterAudio) {
        throw new Error("Konfigurasi audio belum dimuat.");
    }
    if (!Array.isArray(daftarFiturTarget) ||
        ![50, 52].includes(daftarFiturTarget.length)) {
        throw new Error("Daftar fitur target harus berisi 50 atau 52 fitur.");
    }

    const hasilMFCC = ekstraksiFiturMFCC(audio);
    const hasilTambahan = ekstraksiFiturTambahan(audio);
    const seluruhFitur = { ...hasilMFCC.fitur, ...hasilTambahan };

    const hasil = daftarFiturTarget.map(nama => {
        if (!(nama in seluruhFitur)) {
            throw new Error("Fitur tidak ditemukan: " + nama);
        }
        const nilai = Number(seluruhFitur[nama]);
        if (!Number.isFinite(nilai)) {
            throw new Error("Nilai fitur tidak valid: " + nama);
        }
        return nilai;
    });

    if (hasil.length !== daftarFiturTarget.length) {
        throw new Error("Jumlah fitur hasil ekstraksi tidak sesuai model.");
    }
    return hasil;
}
