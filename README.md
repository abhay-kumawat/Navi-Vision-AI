# NaviVision AI 2.0 — Your World. Understood.

A privacy-first personal visual intelligence companion designed to help visually impaired and low-vision users independently understand their surroundings using real-time YOLO object detection, ByteTrack tracking, OCR, contextual narration, directional haptic awareness, and voice interaction.

---

## Architecture Overview

- **Frontend (`src/`)**: React 18, TypeScript, Vite, Tailwind CSS, Lucide React, Web Speech API (`SpeechSynthesis` & optional `SpeechRecognition`), Browser Vibration API (`navigator.vibrate`), TensorFlow.js (`coco-ssd`, `mobilenet`), and `tesseract.js`.
- **Backend (`backend/`)**: FastAPI, WebSockets (`/ws/live-detection`, `/ws/live-companion`), `onnxruntime` (`yolov8n.onnx`, 80 COCO classes), OpenCV (`cv2.aruco`, `QRCodeDetector`, `NMSBoxes`), RapidOCR (`rapidocr-onnxruntime`), two-stage `ByteTracker`, and SQLite (`backend/navivision.db`).
- **Auth & Cloud History (Optional)**: Clerk (`@clerk/react`) and/or Supabase (`assistant_sessions`).

## Features Implemented

1. **Home & Global Assistant (`HomeDashboard.tsx`)**: Quick launch hub and `"Ask NaviVision about anything you see..."` bar with voice & text input.
2. **Live AI Companion (`CompanionView.tsx`)**: Continuous event-based narration engine (`/ws/live-companion`) with cooldown deduplication, quiet/important/new modes, signboard prompts, and live Q&A.
3. **Live Object Monitor (`LiveObjectMonitor.tsx`)**: CCTV-inspired monitoring panel (`/ws/live-detection`) with YOLOv8 + ByteTrack persistent IDs (`PERSON #01`), movement trails, live FPS/latency metrics, category filter, and `LIVE ACTIVITY` timeline.
4. **Find My Things (`MemoryView.tsx`)**: SQLite-backed Personal Object Memory (`/api/memory/*`) storing user-approved observations with explicit *"last observed"* disclaimers, individual deletion, and Clear All.
5. **Smart Reader (`App.tsx`)**: Preserved live Camera, Text Reader (OCR), Scene Understanding, Visual Search, and interactive sample scenes (`Street crossing`, `Printed document`).
6. **Smart Travel (`TravelView.tsx`)**: Indian Bus Number Reader, Hindi/English Signboard Reader + phrase translation, Railway Sign Reader, Indian Currency Reader (with explicit uncertainty reporting), and Product Label Reader (`/api/travel/*`).
7. **Smart Awareness (`AwarenessView.tsx`)**: Left / Center / Right directional audio & Vibration API alerts (`/api/awareness/analyze`) with explicit limitations notice.
8. **Campus Guide (`CampusGuideView.tsx`)**: Experimental OpenCV ArUco (`DICT_4X4_50`) & QR marker scanner with BFS corridor routing (`/api/campus/*`) and printable marker PNGs.
9. **Ask My Helper (`HelperView.tsx`)**: Trusted contacts, single-frame evidence preview, optional opt-in location, and explicit user confirmation gate (`confirmed=true`) before sharing (`/api/helper/*`).
10. **My Visual Moments (`MomentsView.tsx`)**: Saved visual summaries and notes (`/api/moments`).
11. **Image Intelligence Lab (`ImageLab.tsx`) & Analytics (`Analytics.tsx`)**: Classical CV pipeline (Grayscale, Gaussian Blur, Median Filter, CLAHE, Adaptive Thresholding, Canny Edge Detection) and session performance charts.

---

## Setup & Running Locally

### 1. Backend (FastAPI + YOLOv8 + RapidOCR)
```bash
python -m pip install -r backend/requirements.txt
python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
```
- Model weights: `backend/models/yolov8n.onnx` (preloaded).
- Note on PyTorch/Ultralytics: If your OS allows `torch_python.dll` and you place `.pt` weights in `backend/models/`, `detector.py` uses `ultralytics.YOLO`; otherwise it runs natively on `onnxruntime` (`CPUExecutionProvider` / `CUDAExecutionProvider` / `DmlExecutionProvider`).

### 2. Frontend & PWA (Vite + React)
```bash
npm install
npm run dev          # PC: http://localhost:5173/
npm run dev:https    # Phone camera over Wi-Fi: https://<LAN-IP>:5174/
```
Vite proxies `/api` and `/ws` automatically to `http://127.0.0.1:8000`.

### 3. Mobile Networking, HTTPS/WSS & Firewall Notes
- **Configurable API/WS URLs**: Copy `.env.example` to `.env` and optionally set `VITE_API_BASE_URL` and `VITE_WS_BASE_URL` when hosting backend and frontend on separate origins. Leave them unset for same-origin reverse-proxy deployments (recommended).
- **HTTPS / WSS on Mobile**: Mobile Chrome and iOS Safari block `getUserMedia()` on non-localhost HTTP URLs and block mixed-content `http://` or `ws://` requests from `https://` pages. Always serve mobile camera deployments over **HTTPS** (`https://` + `wss://`).
- **Windows Firewall for Local LAN Testing**: Allow inbound TCP on ports `5174` (and `8000` if connecting directly) on your Private Wi-Fi profile so phones on the same Wi-Fi can reach your dev server.
- **PWA Installation**:
  - **Android Chrome / Edge**: Use the in-app **Install App** button (or browser menu → *Install app*).
  - **iPhone Safari**: Tap **Share** → **Add to Home Screen**.
  - **Offline Shell**: The service worker (`public/sw.js`) caches static app shell assets only; it never caches `/api/`, `/ws/`, or private camera frames. Live YOLO detection, OCR, and backend APIs require a network connection.

---

## Privacy & Hardware Limitations

- **Privacy-first**: Camera streams start only after explicit user action, stop immediately on exit/stop, and never record or upload continuous video. Helper sharing requires explicit confirmation. No facial recognition or identity tracking is performed.
- **RGB Camera Limits**: Single-camera bounding-box proximity estimates are approximate and are **not** physical 3D distance measurements.
- **Browser Support**: `navigator.vibrate` (Vibration API) and `SpeechRecognition` are unsupported on some desktop browsers and iOS Safari; the app detects support at runtime and reports unsupported hardware gracefully.
- **Accessibility Prototype**: Not a replacement for a white cane, guide dog, or trained orientation & mobility assistance.

---

## Running Automated Tests

```bash
# Backend pytest suite (YOLO, narration deduplication, SQLite memory, OCR, helper consent, ArUco, WebSockets)
python -m pytest backend/tests/test_navivision_2.py -v

# Frontend TypeScript & Vite production build
npm run typecheck
npm run build
```
