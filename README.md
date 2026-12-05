# 👁️ NaviVision AI 2.0 — *Your World. Understood.*

> 🧠 **Privacy-first, mobile-ready AI visual intelligence companion** built to help visually impaired, low-vision, and everyday users understand their surroundings through real-time YOLOv8 object detection, ByteTrack tracking, RapidOCR, proactive voice narration, directional vibration cues, and personal visual memory.

---

## 💡 Key Engineering & Product Insights

- ⚡ **Hybrid Real-Time Vision Pipeline**: Streams frames over WebSockets (`/ws/live-detection`, `/ws/live-companion`) to a FastAPI + ONNX Runtime (`yolov8n.onnx`) backend with automatic CPU / DirectML / CUDA provider selection, Ultralytics `.pt` auto-support, and a client-side TensorFlow.js (`coco-ssd` + `mobilenet`) & `tesseract.js` fallback when offline.
- 🎯 **Persistent Two-Stage ByteTrack Tracking**: Associates high-confidence detections first and recovers occluded objects with low-confidence passes (`ByteTracker` in `backend/tracker.py`), outputting persistent IDs (`PERSON #01`), motion direction trails, and spatial positions (`Left`, `Center`, `Right`).
- 🗣️ **Event-Based Voice Narration (Zero Spam)**: `CompanionSessionState` deduplicates repeated announcements via configurable cooldown windows, priority gating (`person` alerts, signboard text prompts, count changes, movement shifts), and supports live voice/text Q&A grounded strictly in observed detections, OCR text, and saved memory.
- 📱 **Mobile-First PWA & Hardware-Aware UX**: Designed for smartphones (`320px+` through desktop `1440px+`) with a 5-tab mobile bottom bar + *More* sheet, rear camera preference (`facingMode: "environment"`), Torch/Flashlight toggle (`capabilities.torch`), `navigator.vibrate` haptic cues, and automatic camera track teardown on `visibilitychange` / `pagehide`.
- 🔒 **Strict Privacy & Honesty Boundaries**: Camera access begins only on explicit user action and never records continuous video. Approximate bounding-box proximity (`Smart Awareness`) and OCR-assisted rupee denomination checks (`Smart Travel`) explicitly surface hardware and confidence limitations rather than fabricating 3D distance or certainty.

---

## 🏗️ Architecture & Project Structure

```text
├── backend/
│   ├── main.py              # FastAPI lifespan app, REST APIs, WebSockets, upload & CORS guards
│   ├── detector.py          # Singleton YOLOv8 ONNX Runtime / Ultralytics detector + stride-32 letterbox
│   ├── tracker.py           # Vectorized two-stage ByteTracker + velocity prediction & trails
│   ├── vision_services.py   # RapidOCR + CLAHE, Event Narration, Haptics Analysis, Travel, ArUco/QR BFS
│   ├── database.py          # Thread-safe SQLite store (memories, contacts, helper requests, campus, moments)
│   ├── models/yolov8n.onnx  # Preloaded COCO 80-class YOLOv8n weights
│   └── tests/               # Pytest integration & WebSocket test suite
├── src/
│   ├── App.tsx              # Responsive app shell, mobile bottom nav, Smart Reader & Settings
│   ├── hooks/
│   │   └── useCameraStream.ts # Shared privacy-first camera lifecycle, torch & cleanup hook
│   ├── components/          # Modular feature views (Companion, Live Monitor, Memory, Travel, Campus, etc.)
│   └── lib/                 # API/WS config, auth (Clerk/Supabase), speech, haptics, CLAHE/Canny CV lab
└── public/
    ├── manifest.webmanifest # Installable PWA metadata
    └── sw.js                # Network-first app shell cache (never caches /api/, /ws/, or frames)
```

---

## ✨ Core Modules & Capabilities

| Module | What It Does | Key Endpoint / Engine |
| :--- | :--- | :--- |
| 🏠 **Home & Global Assistant** | Personalized hub, suggested prompts, and natural-language voice/text routing (`HomeDashboard.tsx`). | Routes to Companion / Memory / Travel / Campus / Reader |
| 🎙️ **Live AI Companion** | Hands-free continuous narration (`continuous`, `important`, `new`, `quiet`), signboard detection prompts, and Q&A (`CompanionView.tsx`). | `WS /ws/live-companion`, `POST /api/companion/*` |
| 📹 **Live Object Monitor** | CCTV-style surveillance layout with YOLOv8 boxes, ByteTrack trails, FPS/latency telemetry, category filter, and `LIVE ACTIVITY` log (`LiveObjectMonitor.tsx`). | `WS /ws/live-detection`, `POST /api/detect` |
| 🔖 **Find My Things** | SQLite Personal Object Memory with keyword-scored natural-language recall (`"Where did I leave my bottle?"`) & *"last observed"* notices (`MemoryView.tsx`). | `/api/memory/save`, `/search`, `/recent` |
| 📖 **Smart Reader** | Live object detection, LAB CLAHE document OCR, scene narration, visual search, and interactive offline sample scenes (`App.tsx`). | `POST /api/ocr/read` + TF.js / Tesseract fallback |
| 🚌 **Smart Travel (India)** | Bus route/number extraction, EN ↔ HI signboard phrase lookup, railway sign reader, currency note OCR with uncertainty checks (`TravelView.tsx`). | `POST /api/travel/read-sign`, `/read-currency` |
| 📳 **Smart Awareness** | Left / Center / Right directional audio & Vibration API haptic patterns (`AwarenessView.tsx`). | `POST /api/awareness/analyze` |
| 🧭 **Campus Indoor Guide** | OpenCV `DICT_4X4_50` ArUco + QR scanner with BFS shortest corridor routing and printable marker PNGs (`CampusGuideView.tsx`). | `/api/campus/locations`, `/identify-marker`, `/marker-image/{id}` |
| 🤝 **Ask My Helper** | Trusted contacts, single-frame evidence preview, opt-in geolocation, and mandatory `confirmed=true` consent gate (`HelperView.tsx`). | `/api/helper/contacts`, `/api/helper/request` |
| 🖼️ **Visual Moments & Lab** | Saved accessibility notes (`MomentsView.tsx`), classical CV filter pipeline (`ImageLab.tsx`), and latency analytics (`Analytics.tsx`). | `/api/moments`, `src/lib/imageProcessing.ts` |

---

## 🚀 Setup & Running Locally

### 1. Backend (`FastAPI` + `YOLOv8 ONNX` + `RapidOCR`)
```bash
python -m pip install -r backend/requirements.txt
npm run backend
# or: python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
```
- Model weights: `backend/models/yolov8n.onnx` (preloaded for 80 COCO classes).
- PyTorch/Ultralytics support: If `.pt` weights are placed in `backend/models/` and PyTorch DLLs are permitted on the host OS, `detector.py` automatically uses `ultralytics.YOLO`; otherwise it runs natively on `onnxruntime`.

### 2. Frontend & PWA (`React 18` + `Vite` + `TypeScript`)
```bash
npm install
npm run dev          # Desktop: http://localhost:5173/
npm run dev:https    # Mobile camera over Wi-Fi: https://<LAN-IP>:5174/
```
Vite automatically proxies `/api` and `/ws` requests to `http://127.0.0.1:8000`.

### 3. Environment Variables (Optional)
Copy `.env.example` to `.env`:
- `VITE_CLERK_PUBLISHABLE_KEY` / `VITE_SUPABASE_URL` & `VITE_SUPABASE_ANON_KEY`: Optional Google / Email authentication & session history.
- `VITE_API_BASE_URL` & `VITE_WS_BASE_URL`: Leave empty for same-origin reverse proxies, or set `https://` + `wss://` URLs when hosting frontend and backend on separate origins.
- `NAVIVISION_CORS_ORIGINS`: Comma-separated allowed CORS origins for production (defaults to `*` for local LAN dev).

---

## 📱 Mobile Networking & Privacy Notes

- 🔐 **HTTPS Required on Phones**: Mobile Chrome and iOS Safari block `getUserMedia()` on non-localhost HTTP origins and block mixed-content `ws://` / `http://` calls from HTTPS pages — always use `npm run dev:https` (or HTTPS + WSS in production) for phone cameras.
- 📲 **Installable PWA**: Android Chrome/Edge supports the in-app **Install App** prompt; iPhone Safari supports **Share → Add to Home Screen**.
- ⚠️ **Safety Notice**: Single-camera bounding-box proximity estimates are relative visual heuristics, not physical 3D distance measurements. NaviVision AI is an assistive technology prototype and not a replacement for a white cane, guide dog, or mobility training.

---

## 🧪 Verification & Quality Checks

```bash
# Backend integration, YOLO, OCR, SQLite, ArUco & WebSocket tests
python -m pytest backend/tests/test_navivision_2.py -v

# Frontend ESLint, strict TypeScript (noUnusedLocals/Parameters) & Vite production build
npm run lint
npm run typecheck
npm run build
```
