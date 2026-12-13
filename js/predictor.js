
// ============================================================
// DUAL RANDOM FOREST PREDICTOR
// Model 1: BOCOR/NORMAL (50 fitur)
// Model 2: AC/Desis manusia/Kipas/Ular (52 fitur)
// Mendukung dua format pohon:
// 1. trees[].nodes (format JSON terbaru)
// 2. children_left/children_right (format array lama)
// ============================================================

let modelRandomForest = null;
let modelKebocoran = null;
let modelSumberSuara = null;

// ------------------------------------------------------------
// VALIDASI DAN PEMBACAAN MODEL
// ------------------------------------------------------------

async function ambilModelJSON(path, jumlahFitur, kelasDiharapkan) {
    const response = await fetch(path);

    if (!response.ok) {
        throw new Error(`Gagal memuat ${path}: HTTP ${response.status}`);
    }

    const model = await response.json();

    if (model.model_type !== "RandomForestClassifier") {
        throw new Error(`Jenis model tidak sesuai: ${path}`);
    }

    if (
        model.n_estimators !== 200 ||
        !Array.isArray(model.trees) ||
        model.trees.length !== 200
    ) {
        throw new Error(`Model ${path} harus memiliki 200 pohon.`);
    }

    if (
        model.n_features !== jumlahFitur ||
        !Array.isArray(model.feature_names) ||
        model.feature_names.length !== jumlahFitur
    ) {
        throw new Error(`Jumlah fitur model ${path} tidak sesuai.`);
    }

    if (
        !Array.isArray(model.classes) ||
        JSON.stringify(model.classes) !== JSON.stringify(kelasDiharapkan)
    ) {
        throw new Error(
            `Urutan kelas model ${path} tidak sesuai. ` +
            `Ditemukan: ${JSON.stringify(model.classes)}`
        );
    }

    // Validasi setiap pohon berdasarkan format sebenarnya.
    for (const [i, pohon] of model.trees.entries()) {
        if (Array.isArray(pohon.nodes)) {
            validasiPohonNodes(pohon, model, i, path);
        } else {
            validasiPohonArray(pohon, model, i, path);
        }
    }

    return model;
}

// ------------------------------------------------------------
// VALIDASI FORMAT NODES
// ------------------------------------------------------------

function validasiPohonNodes(pohon, model, nomor, path) {
    const nodes = pohon.nodes;

    if (!Array.isArray(nodes) || nodes.length === 0) {
        throw new Error(`Nodes pohon ${nomor} (${path}) kosong.`);
    }

    for (const [i, node] of nodes.entries()) {
        if (!node || typeof node !== "object") {
            throw new Error(`Node ${i} pohon ${nomor} tidak valid.`);
        }

        if (!Array.isArray(node.value) ||
            node.value.length !== model.classes.length ||
            !node.value.every(v => Number.isFinite(v) && v >= 0)) {
            throw new Error(`Value node ${i} pohon ${nomor} tidak valid.`);
        }

        if (typeof node.is_leaf !== "boolean") {
            throw new Error(`is_leaf node ${i} pohon ${nomor} tidak valid.`);
        }

        if (!node.is_leaf) {
            if (
                !Number.isInteger(node.feature) ||
                node.feature < 0 ||
                node.feature >= model.n_features ||
                !Number.isFinite(node.threshold) ||
                !Number.isInteger(node.left) ||
                !Number.isInteger(node.right) ||
                node.left < 0 ||
                node.right < 0 ||
                node.left >= nodes.length ||
                node.right >= nodes.length
            ) {
                throw new Error(
                    `Percabangan node ${i} pohon ${nomor} tidak valid.`
                );
            }
        }
    }

    if (nodes[0].is_leaf !== true && nodes[0].feature < 0) {
        throw new Error(`Root pohon ${nomor} tidak valid.`);
    }
}

// ------------------------------------------------------------
// VALIDASI FORMAT ARRAY LAMA
// ------------------------------------------------------------

function validasiPohonArray(pohon, model, nomor, path) {
    const n = pohon.node_count;

    if (!Number.isInteger(n) || n <= 0) {
        throw new Error(`node_count pohon ${nomor} tidak valid.`);
    }

    for (const key of [
        "children_left",
        "children_right",
        "feature",
        "threshold",
        "value"
    ]) {
        if (!Array.isArray(pohon[key]) || pohon[key].length !== n) {
            throw new Error(
                `Struktur ${key} pohon ${nomor} (${path}) tidak valid.`
            );
        }
    }

    for (let i = 0; i < n; i++) {
        const leaf = pohon.feature[i] === -2;

        if (!leaf) {
            if (
                !Number.isInteger(pohon.feature[i]) ||
                pohon.feature[i] < 0 ||
                pohon.feature[i] >= model.n_features ||
                !Number.isFinite(pohon.threshold[i]) ||
                !Number.isInteger(pohon.children_left[i]) ||
                !Number.isInteger(pohon.children_right[i]) ||
                pohon.children_left[i] < 0 ||
                pohon.children_right[i] < 0 ||
                pohon.children_left[i] >= n ||
                pohon.children_right[i] >= n
            ) {
                throw new Error(`Percabangan pohon ${nomor} tidak valid.`);
            }
        }
    }
}

// ------------------------------------------------------------
// MEMUAT KEDUA MODEL
// ------------------------------------------------------------

async function muatModelRandomForest() {
    const [bocor, sumber] = await Promise.all([
        ambilModelJSON(
            "./model/random_forest_model.json",
            50,
            ["bocor", "normal"]
        ),
        ambilModelJSON(
            "./model/random_forest_model_baru.json",
            52,
            ["AC", "Desis manusia", "Kipas", "Ular"]
        )
    ]);

    modelKebocoran = bocor;
    modelSumberSuara = sumber;
    modelRandomForest = sumber;

    console.log(
        "Model BOCOR/NORMAL siap:",
        bocor.n_estimators,
        "pohon,",
        bocor.n_features,
        "fitur."
    );

    console.log(
        "Model empat kelas siap:",
        sumber.n_estimators,
        "pohon,",
        sumber.n_features,
        "fitur."
    );

    return true;
}

// ------------------------------------------------------------
// MEMBACA VALUE LEAF
// ------------------------------------------------------------

function ambilNilaiLeaf(nilai) {
    // Format nodes: [kelas1, kelas2, ...]
    // Format array lama: [[kelas1, kelas2, ...]]
    if (
        Array.isArray(nilai) &&
        nilai.length === 1 &&
        Array.isArray(nilai[0])
    ) {
        return nilai[0];
    }

    return nilai;
}

function normalisasiProbabilitas(nilai) {
    const values = ambilNilaiLeaf(nilai);

    if (
        !Array.isArray(values) ||
        values.length === 0 ||
        !values.every(v => Number.isFinite(v) && v >= 0)
    ) {
        throw new Error("Nilai probabilitas leaf tidak valid.");
    }

    const total = values.reduce((a, b) => a + b, 0);

    if (total <= 0) {
        throw new Error("Total nilai leaf tidak valid.");
    }

    return values.map(v => v / total);
}

// ------------------------------------------------------------
// PREDIKSI FORMAT NODES
// ------------------------------------------------------------

function prediksiPohonNodes(pohon, fitur) {
    const nodes = pohon.nodes;
    let indeks = 0;

    while (true) {
        if (
            !Number.isInteger(indeks) ||
            indeks < 0 ||
            indeks >= nodes.length
        ) {
            throw new Error("Indeks node pohon tidak valid.");
        }

        const node = nodes[indeks];

        if (node.is_leaf) {
            return normalisasiProbabilitas(node.value);
        }

        const nilaiFitur = Number(fitur[node.feature]);

        indeks = nilaiFitur <= node.threshold
            ? node.left
            : node.right;
    }
}

// ------------------------------------------------------------
// PREDIKSI FORMAT ARRAY LAMA
// ------------------------------------------------------------

function prediksiPohonArray(pohon, fitur) {
    let indeks = 0;

    while (true) {
        if (
            !Number.isInteger(indeks) ||
            indeks < 0 ||
            indeks >= pohon.node_count
        ) {
            throw new Error("Indeks node pohon tidak valid.");
        }

        const fiturNode = pohon.feature[indeks];

        if (fiturNode === -2) {
            return normalisasiProbabilitas(pohon.value[indeks]);
        }

        if (
            !Number.isInteger(fiturNode) ||
            fiturNode < 0 ||
            fiturNode >= fitur.length
        ) {
            throw new Error("Indeks fitur pada pohon tidak valid.");
        }

        indeks = Number(fitur[fiturNode]) <= pohon.threshold[indeks]
            ? pohon.children_left[indeks]
            : pohon.children_right[indeks];
    }
}

// ------------------------------------------------------------
// PREDIKSI SATU POHON
// ------------------------------------------------------------

function prediksiPohon(pohon, fitur) {
    if (Array.isArray(pohon.nodes)) {
        return prediksiPohonNodes(pohon, fitur);
    }

    return prediksiPohonArray(pohon, fitur);
}

// ------------------------------------------------------------
// PREDIKSI RANDOM FOREST
// ------------------------------------------------------------

function prediksiDenganModel(model, fitur) {
    if (!model) {
        throw new Error("Model belum dimuat.");
    }

    if (
        (!Array.isArray(fitur) && !ArrayBuffer.isView(fitur)) ||
        fitur.length !== model.n_features
    ) {
        throw new Error(
            `Model ${model.classes.join("/")} membutuhkan ` +
            `${model.n_features} fitur.`
        );
    }

    for (let i = 0; i < fitur.length; i++) {
        if (!Number.isFinite(Number(fitur[i]))) {
            throw new Error(`Fitur ke-${i} tidak valid.`);
        }
    }

    const total = new Array(model.classes.length).fill(0);

    for (const pohon of model.trees) {
        const p = prediksiPohon(pohon, fitur);

        if (p.length !== model.classes.length) {
            throw new Error(
                "Dimensi probabilitas leaf tidak sesuai kelas model."
            );
        }

        for (let i = 0; i < p.length; i++) {
            total[i] += p[i];
        }
    }

    const probabilitas = total.map(
        nilai => nilai / model.trees.length
    );

    let terbaik = 0;

    for (let i = 1; i < probabilitas.length; i++) {
        if (probabilitas[i] > probabilitas[terbaik]) {
            terbaik = i;
        }
    }

    return {
        prediksi: model.classes[terbaik],
        probabilitas,
        probabilitasPerKelas: Object.fromEntries(
            model.classes.map((kelas, i) => [
                kelas,
                probabilitas[i]
            ])
        ),
        jumlahPohon: model.trees.length,
        jumlahFitur: model.n_features
    };
}

// ------------------------------------------------------------
// FUNGSI PUBLIK
// ------------------------------------------------------------

function prediksiKebocoran(fitur50) {
    return prediksiDenganModel(modelKebocoran, fitur50);
}

function prediksiSumberSuara(fitur52) {
    return prediksiDenganModel(modelSumberSuara, fitur52);
}

// Alias kompatibilitas aplikasi lama.
function prediksiRandomForest(fitur52) {
    return prediksiSumberSuara(fitur52);
}

// ------------------------------------------------------------
// INFORMASI MODEL
// ------------------------------------------------------------

function getInformasiModel() {
    if (!modelKebocoran || !modelSumberSuara) {
        throw new Error("Kedua model belum dimuat.");
    }

    return {
        deteksiKebocoran: {
            algoritma: modelKebocoran.model_type,
            jumlahPohon: modelKebocoran.n_estimators,
            jumlahFitur: modelKebocoran.n_features,
            kelas: [...modelKebocoran.classes],
            featureNames: [...modelKebocoran.feature_names]
        },

        identifikasiSumber: {
            algoritma: modelSumberSuara.model_type,
            jumlahPohon: modelSumberSuara.n_estimators,
            jumlahFitur: modelSumberSuara.n_features,
            kelas: [...modelSumberSuara.classes],
            featureNames: [...modelSumberSuara.feature_names]
        }
    };
}
