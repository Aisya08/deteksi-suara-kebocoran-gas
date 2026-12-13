
// ============================================================
// APLIKASI UTAMA DETEKSI SUARA KEBOCORAN
// ============================================================

// Elemen HTML
const micStatus = document.getElementById("micStatus");
const waveCanvas = document.getElementById("waveCanvas");
const wavePlaceholder = document.getElementById("wavePlaceholder");
const recordStatus = document.getElementById("recordStatus");
const recordTimer = document.getElementById("recordTimer");

const startBtn = document.getElementById("startBtn");
const stopBtn = document.getElementById("stopBtn");

const processStatus = document.getElementById("processStatus");
const resultDisplay = document.getElementById("resultDisplay");

const clearHistoryBtn = document.getElementById("clearHistoryBtn");
const historyBody = document.getElementById("historyBody");

// ============================================================
// KONFIGURASI APLIKASI
// ============================================================

const TARGET_SAMPLE_RATE = 16000;
const DURASI_SEGMENT = 1;
const JUMLAH_SAMPEL = TARGET_SAMPLE_RATE * DURASI_SEGMENT;

// ============================================================
// VARIABEL APLIKASI
// ============================================================

let audioContext = null;
let mediaStream = null;
let sumberAudio = null;
let audioProcessor = null;
let gainNode = null;

let sedangMerekam = false;
let modelSiap = false;

let bufferMasuk = [];
let jumlahBuffer = 0;

let antrianProses = Promise.resolve();

let waktuMulai = 0;
let animationId = null;

let audioTerakhir = null;
let samplingRateRekaman = null;
let profilNoiseAplikasi = null;

const noiseFileInput = document.getElementById("noiseFileInput");
const aktifkanNoiseReduction = document.getElementById("aktifkanNoiseReduction");
const noiseProfileStatus = document.getElementById("noiseProfileStatus");

// ============================================================
// FUNGSI STATUS
// ============================================================

function ubahStatusMic(teks) {
    micStatus.textContent = teks;
}

function ubahStatusRekaman(teks) {
    recordStatus.textContent = teks;
}

function ubahStatusProses(teks) {
    processStatus.textContent = teks;
}

// ============================================================
// MEMUAT KONFIGURASI DAN MODEL
// ============================================================

async function inisialisasiAplikasi() {
    try {
        ubahStatusMic("Memuat sistem...");
        ubahStatusProses("Memuat konfigurasi audio dan model...");

        await Promise.all([
            muatKonfigurasiAudio(),
            muatModelRandomForest()
        ]);

        modelSiap = true;

        ubahStatusMic("Sistem siap");
        ubahStatusProses("Model Random Forest berhasil dimuat.");

        startBtn.disabled = false;
        stopBtn.disabled = true;

        console.log("Konfigurasi audio berhasil dimuat.");
        console.log("Model Random Forest berhasil dimuat.");

    } catch (error) {
        modelSiap = false;

        ubahStatusMic("Sistem bermasalah");
        ubahStatusProses("Gagal memuat sistem: " + error.message);

        startBtn.disabled = true;

        console.error("Kesalahan inisialisasi:", error);
    }
}

// ============================================================
// RESAMPLING AUDIO KE 16000 Hz
// ============================================================

async function resamplingAudio(audio, samplingRateAsal) {

    if (samplingRateAsal === TARGET_SAMPLE_RATE) {
        return Float32Array.from(audio);
    }

    const OfflineContext =
        window.OfflineAudioContext ||
        window.webkitOfflineAudioContext;

    if (!OfflineContext) {
        throw new Error(
            "Browser tidak mendukung OfflineAudioContext."
        );
    }

    const panjangOutput = Math.round(
        audio.length * TARGET_SAMPLE_RATE / samplingRateAsal
    );

    const offlineContext = new OfflineContext(
        1,
        panjangOutput,
        TARGET_SAMPLE_RATE
    );

    const audioBuffer = offlineContext.createBuffer(
        1,
        audio.length,
        samplingRateAsal
    );

    audioBuffer.copyToChannel(audio, 0);

    const sumber = offlineContext.createBufferSource();
    sumber.buffer = audioBuffer;
    sumber.connect(offlineContext.destination);
    sumber.start(0);

    const hasilRendering = await offlineContext.startRendering();

    return Float32Array.from(
        hasilRendering.getChannelData(0)
    );
}

// ============================================================
// MEMPROSES SATU SEGMENT AUDIO
// ============================================================

async function prosesSegmentAudio(audioAsal) {
    try {
        ubahStatusProses("Resampling audio ke 16 kHz...");
        const audio16k = await resamplingAudio(audioAsal, samplingRateRekaman);
        if (audio16k.length !== JUMLAH_SAMPEL) {
            throw new Error("Panjang audio tidak sesuai: " + audio16k.length + " sampel.");
        }

        // Noise Reduction dilakukan satu kali pada audio sumber,
        // lalu hasilnya diteruskan ke dua jalur model.
        let audioBersih = Float32Array.from(audio16k);
        if (aktifkanNoiseReduction && aktifkanNoiseReduction.checked) {
            if (!profilNoiseAplikasi) {
                throw new Error("Noise Reduction aktif tetapi profil noise belum dimuat.");
            }
            ubahStatusProses("Noise Reduction pada audio masukan...");
            audioBersih = terapkanNoiseReduction(audioBersih, profilNoiseAplikasi);
        }

        // Jalur A: deteksi kebocoran 2 kelas, preprocessing band-pass + normalisasi,
        // dan urutan 50 fitur yang memang dimiliki model binary.
        ubahStatusProses("Menyiapkan jalur deteksi kebocoran (50 fitur)...");
        const audioBocor = preprocessingAudioKebocoran(audioBersih);
        const fitur50 = ekstraksiSemuaFitur(audioBocor, modelKebocoran.feature_names);
        if (fitur50.length !== modelKebocoran.n_features) {
            throw new Error("Ekstraksi fitur model kebocoran tidak sesuai.");
        }

        // Jalur B: identifikasi empat sumber suara, preprocessing sesuai model 4 kelas,
        // tanpa memaksakan filter/normalisasi dari model binary.
        ubahStatusProses("Menyiapkan jalur identifikasi sumber suara (52 fitur)...");
        const audioSumber = preprocessingAudio(audioBersih);
        const fitur52 = ekstraksiSemuaFitur(audioSumber, modelSumberSuara.feature_names);
        if (fitur52.length !== modelSumberSuara.n_features) {
            throw new Error("Ekstraksi fitur model sumber suara tidak sesuai.");
        }

        ubahStatusProses("Menjalankan kedua Random Forest...");
        const [hasilBocor, hasilSumber] = await Promise.all([
            Promise.resolve(prediksiKebocoran(fitur50)),
            Promise.resolve(prediksiSumberSuara(fitur52))
        ]);

        tampilkanHasilGabungan(hasilBocor, hasilSumber);
        ubahStatusProses("Selesai: deteksi kebocoran dan identifikasi sumber suara berhasil.");
    } catch (error) {
        console.error("Kesalahan pemrosesan audio:", error);
        ubahStatusProses("Gagal memproses audio: " + error.message);
    }
}

// ============================================================
// MENAMPILKAN HASIL PREDIKSI
// ============================================================


function nilaiPersen(nilai) {
    const n = Number(nilai || 0);
    return `${Math.max(0, Math.min(100, n * 100)).toFixed(2)}%`;
}

function buatBarProbabilitas(nama, probabilitas) {
    return nama.map(kelas => {
        const nilai = Number(probabilitas[kelas] || 0);
        const lebar = Math.max(0, Math.min(100, nilai * 100));
        return `
            <div class="dual-prob-item">
                <div class="dual-prob-label">
                    <span>${kelas}</span><strong>${lebar.toFixed(2)}%</strong>
                </div>
                <div class="dual-prob-track"><div class="dual-prob-fill" style="width:${lebar}%"></div></div>
            </div>`;
    }).join("");
}

function tampilkanHasilGabungan(hasilBocor, hasilSumber) {
    const bocorProb = hasilBocor.probabilitasPerKelas;
    const sumberProb = hasilSumber.probabilitasPerKelas;
    const prediksiBocor = hasilBocor.prediksi;
    const prediksiSumber = hasilSumber.prediksi;

    resultDisplay.innerHTML = `
        <div class="result-symbol">${prediksiBocor === "bocor" ? "!" : "✓"}</div>
        <h2>${prediksiBocor.toUpperCase()}</h2>
        <p>Hasil utama dari model deteksi kebocoran gas/pipa</p>
    `;

    let container = document.getElementById("hasil-prediksi-gabungan");
    if (!container) {
        container = document.createElement("section");
        container.id = "hasil-prediksi-gabungan";
        document.querySelector(".result-card").appendChild(container);
    }

    container.innerHTML = `
        <section class="dual-model-panel">
            <h3>1. Deteksi Kebocoran Gas/Pipa</h3>
            <p class="dual-model-meta">Random Forest · 200 pohon · 50 fitur</p>
            <div class="dual-model-result">${prediksiBocor.toUpperCase()}</div>
            <h4>Probabilitas</h4>
            ${buatBarProbabilitas(["bocor", "normal"], bocorProb)}
        </section>
        <section class="dual-model-panel">
            <h3>2. Identifikasi Sumber Suara</h3>
            <p class="dual-model-meta">Random Forest · 200 pohon · 52 fitur</p>
            <div class="dual-model-result">${prediksiSumber}</div>
            <h4>Probabilitas</h4>
            ${buatBarProbabilitas(["AC", "Desis manusia", "Kipas", "Ular"], sumberProb)}
        </section>
        <p class="dual-model-note">
            Kedua model menganalisis segmen audio yang sama melalui jalur fitur masing-masing.
            Model 2 kelas menentukan prediksi bocor/normal; model 4 kelas memberi konteks
            sumber suara lingkungan. Prediksi sumber suara tidak menggantikan hasil deteksi kebocoran.
        </p>
    `;

    window.hasilGabunganTerakhir = {
        prediksiKebocoran: prediksiBocor,
        probabilitasKebocoran: { ...bocorProb },
        prediksiSumber: prediksiSumber,
        probabilitasSumber: { ...sumberProb },
        waktu: new Date().toISOString()
    };
    tambahRiwayat(window.hasilGabunganTerakhir);
    return window.hasilGabunganTerakhir;
}

function tambahRiwayat(hasil) {
    if (!historyBody || !hasil) return;
    const placeholder = historyBody.querySelector(".empty-history");
    if (placeholder) placeholder.closest("tr").remove();

    const waktu = new Date(hasil.waktu || Date.now()).toLocaleTimeString("id-ID");
    const pb = hasil.probabilitasKebocoran || {};
    const ps = hasil.probabilitasSumber || {};
    const nilai = [
        historyBody.querySelectorAll("tr").length + 1,
        waktu,
        String(hasil.prediksiKebocoran || "-").toUpperCase(),
        nilaiPersen(pb.bocor),
        nilaiPersen(pb.normal),
        hasil.prediksiSumber || "-",
        nilaiPersen(ps.AC),
        nilaiPersen(ps["Desis manusia"]),
        nilaiPersen(ps.Kipas),
        nilaiPersen(ps.Ular)
    ];
    const tr = document.createElement("tr");
    nilai.forEach(item => {
        const td = document.createElement("td");
        td.textContent = item;
        tr.appendChild(td);
    });
    historyBody.prepend(tr);
    historyBody.querySelectorAll("tr").forEach((baris, i) => {
        if (baris.cells.length === 10) baris.cells[0].textContent = i + 1;
    });
}

// ============================================================
// MENGAMBIL BUFFER AUDIO PER SATU DETIK
// ============================================================

function masukkanBufferAudio(data) {

    bufferMasuk.push(Float32Array.from(data));
    jumlahBuffer += data.length;

    while (
        jumlahBuffer >=
        Math.round(audioContext.sampleRate * DURASI_SEGMENT)
    ) {
        const ukuranSegment = Math.round(
            audioContext.sampleRate * DURASI_SEGMENT
        );

        const segment = new Float32Array(ukuranSegment);

        let posisi = 0;

        while (posisi < ukuranSegment) {

            const bagianPertama = bufferMasuk[0];

            const sisa = ukuranSegment - posisi;

            if (bagianPertama.length <= sisa) {

                segment.set(bagianPertama, posisi);

                posisi += bagianPertama.length;

                bufferMasuk.shift();

            } else {

                segment.set(
                    bagianPertama.subarray(0, sisa),
                    posisi
                );

                bufferMasuk[0] =
                    bagianPertama.subarray(sisa);

                posisi += sisa;
            }
        }

        jumlahBuffer -= ukuranSegment;

        antrianProses = antrianProses.then(
            () => prosesSegmentAudio(segment)
        );
    }
}

// ============================================================
// MENAMPILKAN GELOMBANG AUDIO
// ============================================================

function gambarGelombang(audio) {

    const canvas = waveCanvas;
    const ctx = canvas.getContext("2d");

    const lebar = canvas.clientWidth;
    const tinggi = canvas.clientHeight;

    if (!lebar || !tinggi) {
        return;
    }

    const rasio = window.devicePixelRatio || 1;

    if (
        canvas.width !== Math.round(lebar * rasio) ||
        canvas.height !== Math.round(tinggi * rasio)
    ) {
        canvas.width = Math.round(lebar * rasio);
        canvas.height = Math.round(tinggi * rasio);
    }

    ctx.setTransform(rasio, 0, 0, rasio, 0, 0);
    ctx.clearRect(0, 0, lebar, tinggi);

    ctx.beginPath();

    const tengah = tinggi / 2;
    const langkah = Math.max(
        1,
        Math.floor(audio.length / lebar)
    );

    for (let x = 0; x < lebar; x++) {

        const indeks = Math.min(
            x * langkah,
            audio.length - 1
        );

        const y = tengah - audio[indeks] * tengah * 0.85;

        if (x === 0) {
            ctx.moveTo(x, y);
        } else {
            ctx.lineTo(x, y);
        }
    }

    ctx.strokeStyle = "#22c55e";
    ctx.lineWidth = 2;
    ctx.stroke();
}

// ============================================================
// TIMER REKAMAN
// ============================================================

function perbaruiTimer() {

    if (!sedangMerekam) {
        return;
    }

    const detik = Math.floor(
        (performance.now() - waktuMulai) / 1000
    );

    const menit = Math.floor(detik / 60);
    const sisaDetik = detik % 60;

    recordTimer.textContent =
        String(menit).padStart(2, "0") +
        ":" +
        String(sisaDetik).padStart(2, "0");

    animationId = requestAnimationFrame(perbaruiTimer);
}

// ============================================================
// MEMULAI REKAMAN MIKROFON
// ============================================================

async function mulaiRekaman() {

    if (!modelSiap) {
        ubahStatusProses("Model belum siap.");
        return;
    }

    if (sedangMerekam) {
        return;
    }

    try {

        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error(
                "Akses mikrofon tidak tersedia. Gunakan localhost atau HTTPS."
            );
        }

        ubahStatusMic("Meminta izin mikrofon...");
        ubahStatusProses("Menghubungkan mikrofon...");

        mediaStream = await navigator.mediaDevices.getUserMedia({
            audio: {
                channelCount: 1,
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false
            }
        });

        const AudioContextClass =
            window.AudioContext ||
            window.webkitAudioContext;

        audioContext = new AudioContextClass();

        samplingRateRekaman = audioContext.sampleRate;

        await audioContext.resume();

        sumberAudio = audioContext.createMediaStreamSource(
            mediaStream
        );

        audioProcessor = audioContext.createScriptProcessor(
            4096,
            1,
            1
        );

        gainNode = audioContext.createGain();
        gainNode.gain.value = 0;

        bufferMasuk = [];
        jumlahBuffer = 0;

        antrianProses = Promise.resolve();

        audioProcessor.onaudioprocess = function(event) {

            if (!sedangMerekam) {
                return;
            }

            const data = event.inputBuffer.getChannelData(0);

            const salinan = Float32Array.from(data);

            audioTerakhir = salinan;

            if (wavePlaceholder) {
                wavePlaceholder.style.display = "none";
            }

            masukkanBufferAudio(salinan);
        };

        sumberAudio.connect(audioProcessor);
        audioProcessor.connect(gainNode);
        gainNode.connect(audioContext.destination);

        sedangMerekam = true;
        waktuMulai = performance.now();

        ubahStatusMic("Mikrofon aktif");
        ubahStatusRekaman("Sedang merekam");
        ubahStatusProses(
            "Audio sedang dikumpulkan untuk proses deteksi."
        );

        startBtn.disabled = true;
        stopBtn.disabled = false;

        perbaruiTimer();

        console.log(
            "Sampling rate mikrofon:",
            samplingRateRekaman
        );

    } catch (error) {

        console.error("Kesalahan mikrofon:", error);

        ubahStatusMic("Mikrofon tidak tersedia");
        ubahStatusProses(error.message);

        await hentikanPerangkatAudio();

        sedangMerekam = false;

        startBtn.disabled = false;
        stopBtn.disabled = true;
    }
}


// ============================================================
// MEMPROSES FILE AUDIO YANG DIUNGGAH
// ============================================================

async function prosesFileAudio(file) {
    if (!modelSiap) {
        ubahStatusProses("Model belum siap.");
        return;
    }
    if (!file) return;

    let decodeContext = null;
    try {
        ubahStatusProses("Membaca file audio...");
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        decodeContext = new AudioContextClass();

        const buffer = await decodeContext.decodeAudioData(
            await file.arrayBuffer()
        );

        const channels = [];
        for (let c = 0; c < buffer.numberOfChannels; c++) {
            channels.push(buffer.getChannelData(c));
        }

        const mono = new Float32Array(buffer.length);
        for (let i = 0; i < buffer.length; i++) {
            let total = 0;
            for (let c = 0; c < channels.length; c++) total += channels[c][i];
            mono[i] = total / channels.length;
        }

        samplingRateRekaman = buffer.sampleRate;
        const panjangSegmenAsal = Math.round(
            samplingRateRekaman * DURASI_SEGMENT
        );
        const jumlahSegmen = Math.floor(mono.length / panjangSegmenAsal);

        if (jumlahSegmen < 1) {
            throw new Error("Durasi audio minimal 1 detik.");
        }

        ubahStatusProses(
            `Memproses ${jumlahSegmen} segmen audio dari file unggahan...`
        );

        for (let i = 0; i < jumlahSegmen; i++) {
            const awal = i * panjangSegmenAsal;
            const segmen = mono.slice(awal, awal + panjangSegmenAsal);
            await prosesSegmentAudio(segmen);
        }

        const sisa = mono.length % panjangSegmenAsal;
        ubahStatusProses(
            `Selesai. ${jumlahSegmen} segmen diproses` +
            (sisa ? `. Sisa ${ (sisa / samplingRateRekaman).toFixed(2) } detik diabaikan karena kurang dari 1 detik.` : ".")
        );
    } catch (error) {
        console.error("Gagal memproses file audio:", error);
        ubahStatusProses("Gagal memproses file: " + error.message);
    } finally {
        samplingRateRekaman = null;
        if (decodeContext && decodeContext.state !== "closed") {
            await decodeContext.close();
        }
    }
}

// ============================================================
// MENGHENTIKAN PERANGKAT AUDIO
// ============================================================

async function hentikanPerangkatAudio() {

    if (audioProcessor) {
        audioProcessor.onaudioprocess = null;
        audioProcessor.disconnect();
        audioProcessor = null;
    }

    if (sumberAudio) {
        sumberAudio.disconnect();
        sumberAudio = null;
    }

    if (gainNode) {
        gainNode.disconnect();
        gainNode = null;
    }

    if (mediaStream) {
        mediaStream.getTracks().forEach(track => track.stop());
        mediaStream = null;
    }

    if (audioContext) {
        await audioContext.close();
        audioContext = null;
    }
}

// ============================================================
// MENGHENTIKAN REKAMAN
// ============================================================

async function hentikanRekaman() {

    if (!sedangMerekam) {
        return;
    }

    sedangMerekam = false;

    if (animationId !== null) {
        cancelAnimationFrame(animationId);
        animationId = null;
    }

    ubahStatusMic("Mikrofon tidak aktif");
    ubahStatusRekaman("Rekaman dihentikan");

    startBtn.disabled = false;
    stopBtn.disabled = true;

    await hentikanPerangkatAudio();

    // Tunggu seluruh segment yang sudah masuk antrean selesai.
    await antrianProses;

    bufferMasuk = [];
    jumlahBuffer = 0;

    ubahStatusProses(
        "Rekaman selesai. Segment audio yang lengkap telah diproses."
    );

    console.log("Rekaman dihentikan.");
}

// ============================================================
// MEMBERSIHKAN RIWAYAT
// ============================================================


function bersihkanRiwayat() {
    if (historyBody) {
        historyBody.innerHTML = `
            <tr><td colspan="10" class="empty-history">Belum ada riwayat deteksi.</td></tr>
        `;
    }
    if (resultDisplay) {
        resultDisplay.innerHTML = `
            <div class="result-symbol">?</div>
            <h2>Belum Ada Hasil</h2>
            <p>Silakan lakukan perekaman atau unggah audio.</p>
        `;
    }
    const container = document.getElementById("hasil-prediksi-gabungan");
    if (container) container.innerHTML = "";
    window.hasilGabunganTerakhir = null;
    console.log("Riwayat deteksi berhasil dibersihkan.");
}

// ============================================================
// MEMUAT REFERENSI NOISE DARI FILE AUDIO
// ============================================================

async function muatReferensiNoise(file) {
    if (!file) return;

    let context = null;
    try {
        ubahStatusProses("Membaca sampel noise...");
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        context = new AudioContextClass();

        const decoded = await context.decodeAudioData(await file.arrayBuffer());
        const mono = new Float32Array(decoded.length);

        for (let i = 0; i < decoded.length; i++) {
            let jumlah = 0;
            for (let c = 0; c < decoded.numberOfChannels; c++) {
                jumlah += decoded.getChannelData(c)[i];
            }
            mono[i] = jumlah / decoded.numberOfChannels;
        }

        const audio16k = await resamplingAudio(mono, decoded.sampleRate);
        if (audio16k.length < JUMLAH_SAMPEL) {
            throw new Error("Sampel noise harus berdurasi minimal 1 detik.");
        }

        profilNoiseAplikasi = buatProfilNoise(
            audio16k.slice(0, JUMLAH_SAMPEL)
        );

        if (noiseProfileStatus) {
            noiseProfileStatus.textContent = "Profil noise siap (1 detik, 16 kHz).";
        }
        if (aktifkanNoiseReduction) aktifkanNoiseReduction.disabled = false;

        ubahStatusProses(
            "Profil noise berhasil dibuat. Noise Reduction dapat diaktifkan."
        );
    } catch (error) {
        profilNoiseAplikasi = null;
        if (aktifkanNoiseReduction) {
            aktifkanNoiseReduction.checked = false;
            aktifkanNoiseReduction.disabled = true;
        }
        if (noiseProfileStatus) {
            noiseProfileStatus.textContent = "Gagal memuat profil noise: " + error.message;
        }
        ubahStatusProses("Gagal membuat profil noise: " + error.message);
        console.error("Kesalahan profil noise:", error);
    } finally {
        if (context && context.state !== "closed") await context.close();
    }
}

// ============================================================
// EVENT LISTENER
// ============================================================

startBtn.addEventListener("click", mulaiRekaman);

stopBtn.addEventListener("click", hentikanRekaman);

clearHistoryBtn.addEventListener(
    "click",
    bersihkanRiwayat
);

const audioFileInput = document.getElementById("audioFileInput");
if (audioFileInput) {
    audioFileInput.addEventListener("change", async event => {
        const file = event.target.files && event.target.files[0];
        if (file) await prosesFileAudio(file);
        event.target.value = "";
    });
}

if (noiseFileInput) {
    noiseFileInput.addEventListener("change", async event => {
        const file = event.target.files && event.target.files[0];
        if (file) await muatReferensiNoise(file);
        event.target.value = "";
    });
}

if (aktifkanNoiseReduction) {
    aktifkanNoiseReduction.disabled = true;
    aktifkanNoiseReduction.addEventListener("change", () => {
        if (aktifkanNoiseReduction.checked && !profilNoiseAplikasi) {
            aktifkanNoiseReduction.checked = false;
            ubahStatusProses("Unggah sampel noise terlebih dahulu.");
            return;
        }
        ubahStatusProses(
            aktifkanNoiseReduction.checked
                ? "Noise Reduction aktif untuk audio berikutnya."
                : "Noise Reduction nonaktif; preprocessing dasar digunakan."
        );
    });
}


// ============================================================
// INISIALISASI
// ============================================================

startBtn.disabled = true;
stopBtn.disabled = true;

inisialisasiAplikasi();
