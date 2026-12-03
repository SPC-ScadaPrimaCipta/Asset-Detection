# Offline-Tagflow

Aplikasi web *on-premise* untuk ekstraksi aset **P&ID (*Piping & Instrumentation Diagram*)**, pemindaian **Legend Sheet**, peninjauan visual interaktif berbasis *bounding box*, dan penyusunan **MDO (*Master Data Object*) Asset Register** berbasis AI Vision dan parser CAD.

---

## Arsitektur & Teknologi yang Digunakan

| Lapisan | Teknologi / Modul | Peran Utama |
| --- | --- | --- |
| **Framework & UI** | Next.js `16.3.5` (App Router), React `19.2.8`, TypeScript `^5`, Tailwind CSS `^4` | Antarmuka proyek, peninjauan deteksi interaktif, manajemen legend, dan REST API Routes (`app/api/*`) |
| **AI Vision & Reasoning** | Antigravity CLI Headless (`agy`) via `child_process.spawn` (`lib/antigravity-headless-client.ts`) | Ekstraksi simbol legend, pembuatan *visual fingerprint*, dan deteksi aset P&ID per region crop |
| **PDF & Image Pipeline** | `mupdf` (`^1.28.1`), `pdfjs-dist` (`4.10.38`), `pdf-lib` (`^1.17.1`), `sharp` (`^0.35.4`) | Rendering PDF high-DPI in-process, PDF viewer klien, cropping region tumpang-tindih, resampling `lanczos3`, dan *sharpening* garis CAD |
| **CAD `.dxf` & Graf Pipa** | `dxf-parser` (`^1.1.2`), `dxf-render` (`^1.7.1`), `dxf-viewer` (`^1.0.49`), `three` (`^0.186.1`) | Ekstraksi entitas `INSERT`, `TEXT`/`MTEXT`, `LINE`, `LWPOLYLINE`, dan pelacakan arah aliran graf P&ID (`lib/pid-graph.ts`) |
| **OCR & Task Queue** | `tesseract.js` (`^7.0.0`), `p-queue` (`^8.0.1`) | Dukungan OCR lokal (`OCR_ENGINE`) serta antrean job deteksi asinkron in-process (`concurrency: 1`) |
| **Database & Validasi** | PostgreSQL (`pg` `^8.23.0`), `zod` (`^4.6.5`) | Penyimpanan relasional proyek, dokumen, `legend_symbols`, `detections`, `detection_mdo_records`, `settings.tuning`, dan validasi environment |
| **Export Register** | `exceljs` (`^4.4.0`) | Ekspor **Asset Register MDO** 9 kolom ke format `.xlsx` terformat (`app/api/documents/[id]/mdo/export/route.ts`) |

---

## Metode Deteksi

### 1. Pemindaian Legend & *Visual Fingerprinting* (`lib/legend-extract.ts`)
- Halaman PDF legend dipotong menjadi grid **`2×2` tumpang-tindih** (`overlap = 0.12`) agar simbol kecil terbaca utuh tanpa terkompresi oleh resolusi *full-page*.
- Setiap simbol diekstrak nama simbol (`symbol_name`), kategori (`asset_type`), pola tag (`tag_pattern`), alias, serta *bounding box* referensi.
- Endpoint `app/api/legends/[id]/describe-visuals` menghasilkan **Visual Fingerprint** terstruktur (`base_shape`, `center_mark`, `actuator`, `modifiers`, `visual_summary`) dan menyimpannya pada kolom JSONB `legend_symbols.computed_features.visual_fingerprint` (`lib/legend-visual-fingerprint.ts`).

### 2. Deteksi P&ID Format PDF (`lib/agy-detection-runner.ts`)
1. **High-DPI Rendering**: Setiap halaman PDF dirender memakai `mupdf` pada skala konfigurabel (`DETECTION_RENDER_SCALE` default `4.0` ≈ 288 DPI) agar simbol katup kecil (~6–8 pt CAD) memiliki detail piksel yang cukup.
2. **Adaptive Overlapping Tiling (`lib/detection/region/region-plan.ts`)**: Fungsi `gridForAspect` memilih pembagian grid sesuai rasio aspek halaman (`4×3` untuk *landscape* `aspect >= 1.3`, `3×3` untuk *squarish*, dan `3×4` untuk *portrait*) dengan `DETECTION_REGION_OVERLAP` default `0.08` agar komponen pada batas potongan tetap utuh minimal di satu tile.
3. **Ekstraksi Per Region & Remapping Global**: Agen membaca gambar crop PNG lokal (`read_file`), mengekstrak aset bertag, katup/fitting tanpa tag, peralatan proses utama (*Compressor, Vessel, Scrubber, Tank, Pump, Heat Exchanger*), serta garis pipa (`Piping Line`) dalam koordinat lokal `0–1000`, lalu dipetakan kembali ke koordinat halaman penuh lewat `mapRegionBboxToPage`.

### 3. Ekstraksi P&ID Format CAD `.dxf` (`lib/dxf-parser.ts`, `lib/mdo-dxf-analyzer.ts`)
- Mengurai blok simbol (`INSERT` beserta `ATTRIB`), teks label (`TEXT`/`MTEXT`), dan segmen pipa (`LINE`/`LWPOLYLINE`) dalam unit koordinat asli CAD sebelum dinormalisasi ke `0–1000`.
- Membangun graf topologi pipa (`lib/pid-graph.ts`) untuk membantu pelacakan relasi `FROM`, `TO`, dan `OF`.

---

## Metode Peningkatan Kualitas Deteksi & Pengayaan Data

### 1. *Lanczos3 Resampling* & Penajaman Garis CAD (`lib/detection/region/region-crop.ts`)
- `cropRegionToBuffer` menjaga lebar crop pada rentang `cropMinWidth`–`cropMaxWidth` (`800–2400 px`) menggunakan kernel **`lanczos3`** disertai **`.sharpen({ sigma: 0.4–0.5 })`** agar stroke garis vektor tipis tetap kontras (misalnya membedakan lingkaran kecil tengah *bowtie* pada `Ball Valve` vs *bowtie* polos `Gate Valve` vs garis diagonal panah `Check Valve`).

### 2. *Visual Contrast Guide* & Konfigurasi *Effort* (`lib/agy-detection-runner.ts`)
- `buildVisualContrastGuide` merangkum perbedaan morfologi antarsimbol kembar (terutama katup *bowtie* berdasarkan `center_mark` dan `actuator`) secara dinamis langsung dari `legend_symbols.computed_features` dan menyuntikkannya ke bagian atas prompt.
- `cleanSummaryForPrompt` (`lib/legend-visual-fingerprint.ts`) membersihkan referensi indeks batch sementara (`contrasting with #6`, `unlike #11`) sebelum deskripsi dikirim ke model deteksi.
- Tingkat penalaran CLI diatur melalui `AGY_DETECTION_EFFORT` (default `medium`, `timeoutMs: 240_000`) untuk meningkatkan ketelitian pembacaan simbol mikro dan tag instrumen.

### 3. *Deterministic Legend Binding* & *Canonical Naming* (`lib/legend-binding.ts`)
- **Normalisasi Tag (`normalizeAssetTag`)**: Menolak nilai kosong/placeholder (`-`, `N/A`, `NaN`, `TBD`, `NC`, `NO`, `LO`, `LC`) dan ukuran pipa telanjang (`4"`, `1/2"`, `100mm`) agar tidak mencemari kolom tag maupun memicu penggabungan palsu.
- **Pengikatan Bertingkat (`bindDetectionToLegend`)**: Mencocokkan deteksi ke `legend_symbols` proyek melalui urutan:
  1. Direct ID (`legend_symbol_id`, disertai *guard* untuk mencegah pengikatan paksa tipe `Vessel` ke aksesori/subtipe yang bertentangan).
  2. Kecocokan nama eksak yang ternormalisasi (`exact_name`).
  3. Pencocokan `aliases` simbol.
  4. Prefix `tag_pattern` (mis. `CHV-###` → `CHV`, `GTV-###` → `GTV`) dengan penyaringan `GENERIC_CLASS_TOKENS` agar tag umum seperti `V-###` tidak salah mengikat ke aksesori (`INSULATION OF VESSEL`).
  5. Kemiripan token nama spesifik (`token_overlap`).
- **Penamaan Kanonik (`resolveCanonicalNaming`)**: Menetapkan `shortType` dari `tag_pattern` legend atau prefix ISA aktual di gambar, serta menjaga nama fungsi spesifik instrumen (seperti `Pressure Indicator`, `Level Controller`) agar tidak tertimpa label generik seperti `INSTRUMENT - LOCALLY MOUNTED` ketika simbol berasal dari kategori placeholder `INST-###`.

### 4. Penyusunan & Ekspor MDO (`lib/mdo-enrichment.ts`, `lib/mdo-description.ts`)
- Menyusun deskripsi standar dengan format:
  `[Prefix-]EquipmentType [Size] [OF ...] [FROM ...] [TO ...] [AT ...]`
  menggunakan prinsip *clean omission* (komponen kosong tidak dipaksa masuk).
- Aturan domain instrumen (`isInstrumentAsset`): Instrumen pengukur/pemancar (`PT`, `PI`, `TT`, `LT`, `FT`, dll.) tidak mengalirkan fluida proses sehingga atribut `FROM` dan `TO` otomatis dikosongkan.
- Mengekspor 9 kolom standar register ke Excel (`Equipment Tag / Assets Tag`, `Short for Equipment Type`, `Equipment Name`, `Size / Specifications Assets`, `From`, `To`, `Of`, `At`, `Description`).

---

## Optimisasi Sistem

1. **Agentic Disk-File Tool Writing (Anti-Truncation Token Limit)**:
   - Untuk mencegah output JSON ratusan deteksi terpotong batas token `stdout` CLI, setiap agen region diarahkan menulis langsung hasil JSON terstruktur ke disk (`storage/jobs/<jobId>/detections-page-<page>-region-<idx>.json`), dengan fallback otomatis ke parsing `stdout` / regex apabila file belum tertulis.
2. **Deduplikasi Multi-Lapis Lintas-Tile (`lib/detection/duplicate-detection.ts`)**:
   - **Normalisasi Kunci Alfanumerik & Ukuran (`canonicalTagKey`)**: Menyatukan variasi pemisah (`LC-V-010` ≡ `LC V-010`) maupun pertukaran posisi ukuran pipa pada *line tag* (`8"-PG-0047-B` ≡ `PG-0047-B-8"`).
   - **Tag Terpotong & Drift OCR Terkendali**: `isTruncatedPrefixTagPair` menggabungkan tag yang terpotong di tepi crop (`PG-0051-B-` → `PG-0051-B-8"`), sementara `hasDifferentTrailingTrainSuffix` melindungi instrumen/unit paralel (`PI K-001A` vs `PI K-001B`) dari penggabungan keliru saat toleransi OCR 1 karakter aktif (`PSV K-003` vs `PSV V-003`).
   - **Kompensasi Kuantisasi Koordinat Cross-Tile**: Membedakan pasangan simbol untagged berukuran kompak (`maxSymDim <= 35`) yang muncul di dua **region berbeda** (`regionIndex` berbeda, `dist <= 11`) dari dua katup berdekatan pada tile yang sama—sehingga duplikat overlap dibuang tanpa menghilangkan jajaran katup pada manifold padat.
   - **Containment Guard**: Menggabungkan potongan simbol besar di perbatasan tile (`iou >= 0.25 && areaRatio >= 0.25 && containment >= 0.78`) tanpa menggabungkan instrumen kecil yang berada di dalam area gambar *vessel*.
   - **Pemilihan Pemenang (`rankScore`)**: Memprioritaskan kandidat berstatus `APPROVED` > tag lengkap > terikat legend (`legendBound`) > tipe spesifik > nilai *confidence*.
3. **Prioritisasi Urutan Simbol di Prompt (`legendPriorityRank`)**:
   - Menyortir simbol fisik utama (`Valve`, `Piping Component`, `Vessel`) di bagian teratas `REFERENCE LEGEND SYMBOLS` dan menempatkan entri boilerplate logika/sinyal DCS/FGS/ESS di akhir daftar untuk menjaga fokus atensi model.
4. **Konfigurasi Tuning Berlapis & Cache In-Memory (`lib/tuning.ts`, `lib/env.ts`)**:
   - Resolusi konfigurasi mengikuti prioritas `settings.tuning` (PostgreSQL) > `.env.local` / `.env` > fallback skema `zod`, disertai cache 30 detik (`TTL_MS = 30_000`) sehingga parameter seperti `renderScale`, `overlap`, `cropMinWidth`, `cropMaxWidth`, dan `dedupeIou` dapat disesuaikan tanpa mengubah kode atau me-restart aplikasi.
5. **Antrean Asinkron In-Process (`lib/queue.ts`)**:
   - Menggunakan `PQueue({ concurrency: 1 })` di dalam proses Node.js agar eksekusi job deteksi berurutan tanpa memerlukan broker Redis atau layanan worker terpisah untuk jalur AGY Headless.

---

## Struktur Direktori Utama

```text
Offline-Tagflow/
├── app/
│   ├── api/                  # REST API (documents, legends, detections, mdo, settings, export)
│   ├── detection/            # Halaman antarmuka review deteksi P&ID
│   ├── documents/            # Manajemen dokumen & viewer PDF/DXF
│   ├── legends/              # Pemindaian, visual fingerprint, & review legend
│   ├── mdo/                  # Review & ekspor MDO Asset Register
│   └── settings/             # Konfigurasi runtime tuning & status AGY
├── lib/
│   ├── agy-detection-runner.ts        # Orkestrator deteksi P&ID tiled AGY + binding + persistensi
│   ├── antigravity-headless-client.ts # Wrapper eksekusi Antigravity CLI (`agy`)
│   ├── legend-extract.ts              # Ekstraktor simbol legend & crop batching
│   ├── legend-visual-fingerprint.ts   # Skema & formatter Visual Fingerprint JSONB
│   ├── legend-binding.ts              # Deterministic Legend Binding & Canonical Naming engine
│   ├── mdo-enrichment.ts              # Builder MDO (DXF/PDF) & penentuan tipe instrumen
│   ├── mdo-description.ts             # Assembler deskripsi MDO & aturan instrumen ISA
│   ├── tuning.ts                      # Single read-path konfigurasi runtime (DB > env > default)
│   ├── env.ts                         # Skema validasi environment Zod
│   └── detection/
│       ├── duplicate-detection.ts     # Mesin deduplikasi geometri, tag, & cross-tile
│       └── region/                    # Perencanaan grid adaptif (`region-plan.ts`) & crop (`region-crop.ts`)
├── sql/                      # Skema awal (`init.sql`) & skrip migrasi PostgreSQL
├── .env.example              # Template variabel environment
└── start.bat                 # Launcher otomatis Windows (cek Node, agy, OAuth, npm install, dev server)
```

---

## Menjalankan Proyek Secara Lokal

### Prasyarat
1. **Node.js v20+**
2. **PostgreSQL** (default konfigurasi lokal pada `.env.example`: port `5433`, database `asset_detection`)
3. **Antigravity CLI (`agy`)** terpasang dan terotentikasi via OAuth (`agy models`)

### Langkah Setup
1. Salin `.env.example` menjadi `.env.local` dan sesuaikan `DATABASE_URL` serta `AUTH_SECRET` (minimal 32 karakter).
2. Jalankan skema database dari `sql/init.sql` beserta skrip migrasi di folder `sql/` pada database PostgreSQL Anda.
3. Instal dependensi dan jalankan server:
   ```bash
   npm install
   npm run dev
   ```
   Atau pada Windows, jalankan langsung **`start.bat`** untuk pemeriksaan otomatis `node`, `agy`, status OAuth, instalasi dependensi, dan membuka `http://localhost:3000`.
