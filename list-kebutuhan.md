# Rencana Arsitektur & Daftar Kebutuhan: Offline-Tagflow (Standalone Windows)

Dokumen ini memetakan seluruh fitur, dependensi, dan arsitektur dari `Asset-Detection` untuk ditransformasikan menjadi **Offline-Tagflow**: aplikasi internal lokal di Windows yang berjalan **tanpa Docker, tanpa Redis server, dan tanpa cloud AI SDK**, digerakkan oleh **Antigravity CLI (agy) Headless**.

---

## 1. Analisis Kritis: Paradigma "Riil Offline Tanpa Docker"

Aplikasi `Asset-Detection` saat ini didesain sebagai sistem **Distributed Web App / SaaS** yang bergantung pada 4 komponen terpisah:
1. **Next.js Web Server** (Port 3000)
2. **PostgreSQL Server + pgvector** (Port 5433/5432)
3. **Redis Server** (Port 6379)
4. **BullMQ Background Worker Process** (Node.js terpisah)

Jika targetnya adalah **riil internal offline tanpa Docker di Windows**, mempertahankan arsitektur multi-servis di atas adalah kesalahan fatal. Pengguna tidak boleh dibebani kewajiban menginstal service PostgreSQL dan Redis manual di Windows Services.

Arsitektur baru **Offline-Tagflow** harus mengadopsi model **Single-Process Local-First Application**:
* Satu proses aplikasi (Next.js Standalone / Node.js)
* Database embedded berbasis file (tanpa database server terpisah)
* Antrean pekerjaan internal (in-process asynchronous worker)
* Eksekutor AI lokal menggunakan CLI bridge (`agy.exe`)

---

## 2. Tabel Komparasi: Fitur Dibuang vs Alternatif Pengganti

Format evaluasi: **[Komponen Saat Ini] (Fungsi Asli) → [Alternatif Pengganti] (Metode & Alasan Teknis)**.

### A. Infrastruktur & Antrean (Queue)
* **BullMQ & Redis Server**
  * **Fungsi Saat Ini**: Mengatur antrean asynchronous multi-halaman P&ID, mencegah request HTTP Next.js timeout, menangani concurrency worker, dan me-retry tugas jika terkena rate limit AI.
  * **Alternatif Pengganti**: **In-Process Task Queue (`p-queue`) + SQLite Job State Table**.
  * **Metode Teknis**:
    1. Hapus dependensi `bullmq` dan `ioredis`.
    2. Saat pengguna mengunggah dokumen, API route Next.js langsung menulis baris status job ke tabel database lokal (`status = 'PENDING'`).
    3. Eksekusi dijalankan oleh instance singleton `PQueue` di dalam proses Node.js yang sama dengan `concurrency: 1` (atau 2).
    4. Worker loop mengambil job, memproses halaman demi halaman, dan mengupdate status langsung ke file database lokal.
    5. **Keuntungan**: Zero Docker, zero port binding TCP untuk antrean, tidak ada memori overhead dari Redis, 100% native di Windows.

### B. Database & Penyimpanan Data
* **PostgreSQL (`pg`) & Ekstensi `pgvector`**
  * **Fungsi Saat Ini**: Menyimpan dokumen, simbol legend, hasil bounding box, audit log, relasi proyek, dan vector embeddings untuk pencarian semantik simbol.
  * **Alternatif Pengganti**: **SQLite Embedded (`better-sqlite3`)**.
  * **Metode Teknis**:
    1. Ganti driver koneksi `pg` dengan library C-native `better-sqlite3` yang menyimpan seluruh basis data dalam satu berkas file (misal: `./data/tagflow.db`).
    2. Konversi 36 skrip migrasi DDL PostgreSQL ke sintaks SQLite:
       - Tipe data `UUID` diganti `TEXT`.
       - Tipe data `JSONB` diganti `TEXT` (SQLite memiliki fungsi JSON bawaan seperti `json_extract()`).
       - Tipe `TIMESTAMP WITH TIME ZONE` diganti `TEXT` (ISO-8601 string) atau `INTEGER` (Unix epoch).
    3. Hapus ketergantungan `pgvector`. Pencocokan legend dialihkan menggunakan pencocokan kode ISA-5.1 deterministik, tag prefix matching, dan evaluasi semantik langsung oleh `agy headless`.
    4. **Keuntungan**: Tidak butuh instalasi installer PostgreSQL di Windows, zero configuration, backup cukup salin satu berkas file `.db`.

### C. Mesin AI & Model Inference
* **Cloud AI SDKs (`@google/generative-ai`, `@anthropic-ai/sdk`, `openai`)**
  * **Fungsi Saat Ini**: Mengirim gambar halaman P&ID atau potongan legend ke API Gemini/OpenAI/Claude untuk deteksi simbol, ekstraksi teks tag, dan pembacaan legend table.
  * **Alternatif Pengganti**: **Antigravity CLI Headless Bridge (`agy headless`)**.
  * **Metode Teknis**:
    1. Buat abstraction class `AgyHeadlessAdapter` yang mengadopsi fungsi `runAntigravityHeadless` di `lib/antigravity-headless-client.ts`.
    2. Alur kerja: Render halaman PDF menjadi file gambar sementara PNG di direktori `./storage/tmp/` -> Buat prompt terstruktur yang meminta output format JSON skema P&ID -> Panggil proses CLI Windows:
       ```bash
       agy.exe --dangerously-skip-permissions --output-format json --effort=high --print="[PROMPT + INSTRUKSI]"
       ```
    3. Tangkap output dari `stdout`, validasi parsing JSON menggunakan library `zod` yang sudah ada, lalu petakan ke format `ParsedSymbol` dan `TagDetection`.
    4. Hapus token limiter, gate breaker, dan retry handler cloud yang rumit (`gemini-request-gate.ts`, `ai-circuit-breaker.ts`).

* **YOLO ONNX Runtime (`onnxruntime-node`) & Model Binaries (`model/yolo-pid-v8n-203.onnx`)**
  * **Fungsi Saat Ini**: Deteksi bounding box simbol peralatan berbasis computer vision deep learning lokal.
  * **Alternatif Pengganti**: **Dibuang Sepenuhnya / Diserahkan ke Visual Reasoning Headless Agent**.
  * **Metode Teknis**:
    1. Hapus package `onnxruntime-node` dan seluruh folder `lib/detection/yolo/`.
    2. Hapus file binary model berukuran besar di folder `model/`.
    3. Seluruh deteksi simbol, bounding box, dan identifikasi tag dikerjakan dalam satu kesatuan penalaran oleh prompt multimodal visual agent di `agy headless`.

* **Python CV Service (`services/cv/` - FastAPI, OpenCV, Uvicorn)**
  * **Fungsi Saat Ini**: Service terpisah berbasis Python untuk deteksi garis pipa, panah aliran, dan kontur OpenCV.
  * **Alternatif Pengganti**: **DXF Vector Math Murni + Algoritma Geometri Sharp/MuPDF**.
  * **Metode Teknis**:
    1. Hapus total direktori `services/cv/` dan script startup `.bat` Python.
    2. Untuk file CAD/DXF, gunakan layer parser bawaan TypeScript yang sudah ada (`lib/dxf-parser.ts`, `lib/dxf-arrow-detector.ts`).
    3. Untuk file PDF/Raster, serahkan ekstraksi teks dan orientasi tag ke parsing koordinat teks MuPDF (`mupdf`) atau prompt visual reasoning.

---

## 3. Fitur Esensial yang WAJIB DISIMPAN (Core Retained Features)

Modul-modul berikut adalah inti logika bisnis dan antarmuka yang **100% mandiri, bebas dependensi Docker, dan berjalan lokal di Node.js/Browser**:

| No | Modul / Fitur | Lokasi Asli | Peran & Alasan Dipertahankan |
|---|---|---|---|
| 1 | **CAD & DXF Parser** | `lib/dxf-parser.ts`, `lib/dxf-svg-renderer.ts`, `lib/dxf-detection.ts` | Mengurai entitas DXF (LINE, TEXT, LWPOLYLINE, INSERT) menjadi struktur data native tanpa dependensi server. Sangat cepat dan deterministik. |
| 2 | **3D/2D DXF Viewer** | `components/DxfViewer.tsx`, `lib/dxf-clusters.ts` | Viewer interaktif berbasis Three.js di sisi client untuk menampilkan gambar teknik CAD. |
| 3 | **PDF High-Res Renderer** | `lib/pdf-render.ts` (MuPDF + Sharp) | Mengonversi halaman PDF P&ID vektor menjadi citra PNG 300 DPI dengan koordinat absolut yang presisi. |
| 4 | **Spatial Engine & NMS** | `lib/spatial.ts`, `lib/spatial-piping.ts` | Algoritma Non-Maximum Suppression (IoU) dan asosiasi jarak Euclidean antara tag balon instrumen dengan simbol katup/pompa. Murni matematika TypeScript. |
| 5 | **ISA-5.1 Rule Validator** | `lib/rule-validator.ts`, `lib/rule-engine.ts` | Pengecekan aturan standar instrumentasi (misal: tag "PT" = Pressure Transmitter, "FCV" = Flow Control Valve). |
| 6 | **Tag Generator & Line Parser** | `lib/tag-generator.ts`, `lib/piping-parser.ts` | Regex parser untuk mengekstrak Line Number, Nominal Pipe Size (NPS), dan kode fluida dari teks pipa. |
| 7 | **Excel Export Engine** | `lib/excel-export.ts` (`exceljs`) | Menghasilkan berkas Excel `.xlsx` Asset Register resmi dari tabel hasil review. |
| 8 | **Interactive Review UI** | `app/detection/`, `components/detection/` | Antarmuka visual untuk me-review hasil deteksi: tombol konfirmasi, reject, edit tag, visual pan/zoom canvas, dan manual bounding box add. |
| 9 | **Crop & Asset Storage** | `lib/image-crop.ts`, `lib/storage.ts` | Pemotongan thumbnail simbol peralatan untuk bukti visual audit berbasis Sharp. |

---

## 4. Daftar Fitur yang WAJIB DIBUANG (Eliminated Features)

1. **Folder `services/cv/`**: Seluruh service Python FastAPI, uvicorn, dan library OpenCV Python.
2. **Folder `model/`**: Binary model YOLO (`yolo-pid-v8n-203.onnx`).
3. **Folder `lib/ai-providers/`**: SDK client OpenAI, Anthropic, DeepSeek, dan Gemini.
4. **Folder `lib/ai-prompts/`**: Prompt cloud lama (diganti satu set master prompt khusus untuk CLI `agy`).
5. **Folder `lib/detection/yolo/`**: Seluruh tiling, preprocessing tensor, dan decoding anchor box YOLO.
6. **File Infrastruktur Docker & Bat**:
   - `docker-compose.yml`, `Dockerfile`, `.dockerignore`
   - `setup-redis-autostart.ps1`, `start-python-service.bat`, `restart-python-service.bat`
7. **Modul Rate Limit Cloud**:
   - `lib/gemini-request-gate.ts`, `lib/ai-circuit-breaker.ts` (karena `agy` menangani pemanggilan secara lokal/independen).

---

## 5. Rencana Tahapan Migrasi ke `Offline-Tagflow`

```mermaid
flowchart TD
    A["Asset-Detection (SaaS Architecture)"] -->|Filter & Extract| B["Scaffolding Bersih Offline-Tagflow"]
    
    subgraph S1["Fase 1: Pembersihan Dependensi"]
        B --> C["package.json Baru: Buang pg, bullmq, ioredis, ai-sdks, onnxruntime"]
        B --> D["Tambah better-sqlite3 & p-queue"]
    end

    subgraph S2["Fase 2: Adapter Database & Queue"]
        C & D --> E["Migrasi Schema Postgres ke SQLite (tagflow.db)"]
        E --> F["Implementasi In-Memory Task Queue (PQueue)"]
    end

    subgraph S3["Fase 3: Jembatan AGY Headless"]
        F --> G["Adapter runAntigravityHeadless (lib/agy-headless.ts)"]
        G --> H["Wiring Worker Internal ke Engine Headless"]
    end

    subgraph S4["Fase 4: Verifikasi & Build"]
        H --> I["Tes Kompilasi Next.js Standalone di Windows"]
        I --> J["Uji Deteksi P&ID End-to-End Tanpa Service Eksternal"]
    end
```

### Langkah Konkret Berikutnya:
1. Menyiapkan berkas `package.json` ramping di `Offline-Tagflow`.
2. Menyalin berkas frontend (`app/`, `components/`) dan utility esensial (`lib/dxf-*`, `lib/spatial*`, `lib/pdf-render.ts`).
3. Membuat database layer SQLite `lib/db.ts` dan antrean in-process `lib/queue.ts`.
4. Mengonfigurasi `lib/antigravity-headless-client.ts` sebagai motor penggerak deteksi utama.
