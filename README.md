# SignBridge AI — Hệ thống Hỗ trợ Giao tiếp Y tế Hai Chiều (VSL)

> **Định vị sản phẩm:** Công cụ hỗ trợ tiếp nhận y tế ban đầu và giao tiếp **hai chiều, không âm thanh** cho người Điếc/khiếm thính sử dụng Ngôn ngữ ký hiệu Việt Nam (VSL). Không tự động chẩn đoán bệnh hay thay thế nhân viên y tế.

---

## 1. Kiến trúc Tổng thể

```mermaid
flowchart LR
    P["Kiosk Bệnh nhân<br/>(Webcam + Body Map 34 vùng)"] -->|Video WebM/MP4| BE["FastAPI Backend"]
    BE --> AI["VSLInferenceEngine<br/>(MediaPipe + SLTModel + OOD Gate)"]
    AI --> NLP["Semantic Parser & Triage KB<br/>(9 Intents + SOS Red Flags)"]
    NLP --> R["Bàn Tiếp nhận Y tế<br/>(Hàng đợi SOS + Copy HIS)"]
    R -->|Phản hồi tiếng Việt| SYN["VSL Synthesizer (5 tầng)<br/>(368 Glosses + Gemini RAG)"]
    SYN -->|Khung xương T×411| P
    R -->|Gọi vào phòng| QR["Thẻ chờ QR Di động<br/>(Rung + Nháy sáng + Wake Lock)"]
```

---

## 2. Bộ dữ liệu (VSL-GH)

- **Chủ đề:** Khám sức khỏe tổng quát (phương ngữ TP.HCM), `300` câu mẫu (`SENT001`–`SENT300`).
- **Quy mô hiện tại (`AI/data/dataset.json`):** `4.200` mẫu góc thẳng (`_F`), `6` người ký hiệu (`S01`–`S06`), `6.032` file keypoint `.npy` (`_F` và `_S`) trong `AI/data/keypoints/`.
- **Từ vựng:** `374` gloss tokens (`AI/data/gloss_vocab.txt`) · `442` tokens tiếng Việt (`AI/data/trans_vocab.txt`).
- **Chia tập Độc lập người ký hiệu (Signer-Independent):**
  - `train`: `3.600` mẫu (`S01`–`S04`)
  - `val`: `300` mẫu (`S05` — unseen signer)
  - `test`: `300` mẫu (`S06` — unseen signer)
  - *(Hỗ trợ thêm cấu hình đánh giá chéo Leave-One-Signer-Out: `dataset_loso_s01..s06.json`)*

---

## 3. Pipeline AI Cốt lõi (4 Bước)

### Bước 1 — Trích xuất Keypoints (`AI/source/extract_keypoints.py`)
- **Công cụ:** OpenCV + **MediaPipe Holistic** (`model_complexity=1`, `smooth_landmarks=True`), chạy song song `multiprocessing` (`8` workers).
- **Đặc trưng trích xuất:** **`137` landmarks × `3` tọa độ `(x, y, z)` = `411` chiều/frame** → lưu `.npy` `(T, 411)`:
  - **Pose (`25` điểm):** Thân trên, vai, khuỷu tay, cổ tay, hông, gối, cổ chân (`75` chiều).
  - **Face (`70` điểm):** Môi (`20`), mắt (`12`), chân mày (`10`), mũi (`9`), viền mặt (`19`) phục vụ Non-Manual Markers (`210` chiều).
  - **Hands (`21 × 2` điểm):** Đầy đủ `21` khớp tay trái (`63` chiều) + `21` khớp tay phải (`63` chiều).
- **Ưu điểm:** Giảm mạnh dung lượng, loại nhiễu nền/ánh sáng/trang phục và **ẩn danh khuôn mặt bệnh nhân**.

### Bước 2 — Chuẩn hóa, Augmentation & Vận tốc (`AI/source/data/dataset.py`)
- **Chuẩn hóa bất biến người ký (`_normalize_skeleton`, `norm_version=2`):**
  - Dời gốc `(0, 0)` về **trung điểm 2 vai**, chia cho **khoảng cách 2 vai (`scale`)** → bất biến vị trí đứng và chiều cao.
- **Augmentation (chỉ tập `train`, đồng bộ với nhãn frame):**
  - Lật ngang (đổi dấu `x` + tráo cặp Pose trái/phải + hoán đổi Tay trái ↔ Tay phải).
  - Co giãn tốc độ (`0.8x–1.2x`), xoay quanh tâm vai (`±12°`), co giãn tỷ lệ cơ thể X/Y (`0.85–1.15`), nhiễu Gaussian (`std=0.01`).
- **Đặc trưng động (`Velocity`):** Ghép `Vị trí (411) + Vận tốc (411)` → tensor đầu vào **`822` chiều/frame** (`max_seq_len = 300`).

### Bước 3 — Kiến trúc Mô hình (`AI/source/models/slt_model.py`)
- **Kiến trúc `SLTModel` (PyTorch Transformer Encoder–Decoder, bản `checkpoint_best.pt`):**
  - `Input Projection`: `Linear(822 → 256) + LayerNorm` + `PositionalEncoding` (sin/cos).
  - `Encoder`: `4` tầng Transformer (`8` heads, `FFN=1024`, `Pre-LN`, `dropout=0.3`).
  - `ctc_head` *(nhánh phụ)*: `Linear(256 → 374)` dự đoán chuỗi Gloss để ép Encoder học đúng từng ký hiệu.
  - `Decoder`: `3` tầng Transformer (causal mask) + `trans_head: Linear(256 → 442)` sinh câu tiếng Việt.
- **Giải mã suy luận:** **Beam Search** (`beam_size=4`, `length_penalty=0.6`) kèm xuất xác suất Softmax từng token.
- *(Thử nghiệm đối sánh khác trong `AI/source/models/`: `SOTAModel (ST-GCN)`, `Conformer`, `ST-Transformer`, `TCN`, `Mamba`, `GRU`, `BiLSTM`.)*

### Bước 4 — Huấn luyện (`AI/source/train.py`, `AI/train_colab.ipynb`)
- **Hàm mất mát đa nhiệm (Multi-task Loss):**
  - `50%` **CE Loss** (dịch tiếng Việt, `label_smoothing=0.1`)
  - `25%` **CTC Loss** (thứ tự chuỗi Gloss)
  - `25%` **Frame-level CE Loss** (giám sát nhãn ký hiệu tại từng frame theo `gloss_frame_boundaries`)
- **Tối ưu hóa:** `AdamW (lr=3e-4, weight_decay=1e-3)` + Warmup (`600` steps) & Cosine Decay + AMP (`GradScaler`) + `clip_grad_norm=1.0`.
- **Early Stopping:** Đánh giá trên `val (S05)` theo **BLEU-4**, `patience=20` → lưu `model/checkpoint_best.pt` ở **epoch `72`**.

---

## 4. Kết quả Ghi nhận

| Giai đoạn / Checkpoint | Tập đánh giá | Chỉ số ghi nhận |
|---|---|---|
| **Baseline thử nghiệm** (`AI/scripts/final_metrics.txt`) | `test` | `BiLSTM/GRU`: BLEU-4 `0.00` · `ST-GCN+Trans`: `2.69` · `Transformer` (`gloss_free` → `multi-view FS`): BLEU-4 `69.44` → `71.52` |
| **Checkpoint chính** (`model/checkpoint_best.pt`, epoch 72) | `val (S05)` | **BLEU-4:** `88.96` · **Sentence Acc:** `86.67%` · `val_loss`: `1.6975` |
| **Báo cáo tổng kết** (`docs/slides/SignBridge_AI_AI4Life_Deck.html`) | `test (S06)` | **BLEU-4:** `89.64` · **Sentence Acc:** `85.67%` · **WER:** `10.70%` |
| **Thử nghiệm CSLR** (`model/gloss_checkpoint_best.pt`, epoch 14) | `val (S05)` / Novel combos (`S06`) | `val_wer`: `32.05%` (`val_exact`: `41.67%`) · `novel_exact`: `6.67%` *(hiện chưa tích hợp vào backend)* |

---

## 5. Xử lý Thực tế & An toàn Y khoa (`backend/` & `frontend/`)

- **Chống đoán mò (OOD Guardrails — `backend/ai_engine.py`):**
  - Kiểm tra video hợp lệ (`≥ 8` frames, tỷ lệ có tay `≥ 22%`, có chuyển động), sửa timestamp WebM & resample `30 FPS`, tách đa mệnh đề qua khoảng nghỉ + cửa sổ trượt (`90, 125` frames).
  - Ngưỡng xác suất Softmax (`avg_prob ≥ 0.38`) + đối chiếu **OOD Feature Bank `3.072` chiều** (`model/ood_reference_bank.pt`, Cosine Similarity `≥ 0.69`). Nếu không đạt → từ chối đoán bừa, gợi ý ứng viên hoặc chuyển **Fallback Không gõ chữ / Bản đồ cơ thể 34 vùng**.
- **Nghiệp vụ Triage Y khoa (`backend/semantic_parser.py`, `backend/triage_kb.py`):**
  - Phân loại `9` nhóm ý định, xử lý phủ định cuối câu theo ngữ pháp VSL, điền slot đa lượt (`onset`, `severity`, `body_location`, `allergy_status`, `medication_status`), tự động gắn cờ đỏ **`SOS`** (`E###`) với ca khó thở/đau ngực.
- **Dịch ngược Tiếng Việt → VSL (`backend/vsl_synthesizer.py`, `backend/gemini_client.py`):**
  - Pipeline `5` tầng: Khớp câu dataset → Luật lâm sàng → TF-IDF → Gemini Few-shot RAG (JSON mode) → Từ điển offline `368` gloss; ghép clip kèm `5` frame nội suy chuyển tiếp, hiển thị bằng **Avatar 2.5D** có biểu cảm NMM (`frontend/src/components/kiosk/vsl-skeleton-player.tsx`).
- **3 Giao diện Web (`frontend/` — React 19, TypeScript, Vite 8, Tailwind v4, TanStack Query):**
  1. **Kiosk Bệnh nhân (`/kiosk`):** Webcam + MediaPipe canvas overlay, xác nhận song ngữ (Tiếng Việt / Ngữ pháp VSL), đối thoại 2 chiều, Bản đồ cơ thể 34 vùng chạm.
  2. **Bàn Tiếp nhận (`/reception`):** Hàng đợi SOS (polling `2s`), copy tóm tắt sang HIS 1 chạm, soạn/preview VSL phản hồi, gọi số im lặng kèm cảnh báo quá `45s`.
  3. **Thẻ chờ QR Di động (`/?ticket=CODE`):** Polling `1.5s`, **Vibration API** (rung) + **Screen Wake Lock** + nháy màn hình tương phản cao khi được gọi vào phòng.

---

## 6. Cấu trúc Thư mục & Chạy Demo Cục bộ

```text
AI4Life/
├── AI/
│   ├── data/                  # dataset.json (4.200 mẫu), keypoints/ (.npy), annotations/, vocab
│   ├── source/                # extract_keypoints.py, data/dataset.py, models/slt_model.py, train.py, fix_dataset.py
│   └── train_colab.ipynb      # Notebook huấn luyện trên Colab GPU
├── model/                     # checkpoint_best.pt, ood_reference_bank.pt, gloss_checkpoint_best.pt
├── backend/                   # FastAPI (main.py, ai_engine.py, semantic_parser.py, vsl_synthesizer.py, triage_kb.py)
├── frontend/                  # React 19 + Vite + Tailwind v4 + local @mediapipe/holistic
├── scripts/                   # Xuất danh sách 300 câu, phân nhóm y tế, sinh 12 video demo
├── keypoint_viewer.py(.html)  # Công cụ xem trực quan file .npy (137 landmarks)
└── docs/                      # PRD, danh sách 300 câu, slides báo cáo
```

**Chạy Backend & Frontend (2 terminal):**
```bash
# Terminal 1 — Backend (http://127.0.0.1:8000)
cd backend && ./run.sh

# Terminal 2 — Frontend (http://localhost:5173)
cd frontend && npm run dev
```

---

## 7. Giới hạn Hiện tại (MVP) & Hướng Phát triển
- **Lưu trữ:** Hàng đợi (`CLINIC_QUEUE`) hiện lưu **in-memory**; cần kết nối CSDL (PostgreSQL/SQLite) và chuẩn API HIS (HL7/FHIR).
- **Tổng quát hóa:** Tổ hợp ký hiệu mới ngoài 300 câu (`novel_exact = 6.67%`) còn hạn chế → cần mở rộng dữ liệu ký hiệu rời, bổ sung phương ngữ Bắc/Trung và thử nghiệm thực địa tại bệnh viện.
- **Kiểm thử:** Chưa có bộ test tự động (`pytest` / `vitest`), hiện kiểm thử qua các kịch bản mẫu và demo thực tế.
