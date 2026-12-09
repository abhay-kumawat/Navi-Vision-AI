<div align="center">

<img src="public/icons/icon-192.png" alt="NaviVision AI App Icon" width="84" height="84" />

# 👁️ NaviVision AI
### 🌍 Your World. Understood.

A privacy-first personal visual intelligence companion designed to help visually impaired, low-vision, and everyday users independently understand their surroundings using real-time YOLO object detection, two-stage ByteTrack tracking, OCR, event-based narration, directional vibration awareness, and voice interaction.

![React](https://img.shields.io/badge/React-18-18232D?style=flat-square&logo=react&logoColor=F29A4A)
![TypeScript](https://img.shields.io/badge/TypeScript-5.5-18232D?style=flat-square&logo=typescript&logoColor=A5B4FC)
![Vite](https://img.shields.io/badge/Vite-7.3-18232D?style=flat-square&logo=vite&logoColor=F29A4A)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-18232D?style=flat-square&logo=fastapi&logoColor=F29A4A)
![ONNX Runtime](https://img.shields.io/badge/ONNX_Runtime-YOLOv8n-18232D?style=flat-square&logo=onnx&logoColor=A5B4FC)
![OpenCV](https://img.shields.io/badge/OpenCV-4.10+-18232D?style=flat-square&logo=opencv&logoColor=F29A4A)
![SQLite](https://img.shields.io/badge/SQLite-Local_Memory-18232D?style=flat-square&logo=sqlite&logoColor=A5B4FC)
![PWA](https://img.shields.io/badge/PWA-Mobile_Ready-18232D?style=flat-square&logo=pwa&logoColor=F29A4A)

</div>

---

## 📑 Table of Contents

- [🌟 Project Overview](#-project-overview)
- [🎯 Problem Statement](#-problem-statement)
- [💡 Proposed Solution](#-proposed-solution)
- [✨ Key Features](#-key-features)
- [🛠️ Technology Stack](#-technology-stack)
- [⚙️ How It Works](#-how-it-works)
- [🏗️ System Architecture](#-system-architecture)
- [📂 Project Structure](#-project-structure)
- [🚀 Installation & Setup](#-installation--setup)
- [📱 Mobile Experience](#-mobile-experience)
- [🧪 Testing & Evaluation](#-testing--evaluation)
- [🔐 Privacy & Security](#-privacy--security)
- [⚠️ Limitations](#-limitations)
- [🔮 Future Scope](#-future-scope)
- [🤝 Contributing](#-contributing)
- [📄 License](#-license)
- [❤️ Our Vision](#-our-vision)

---

## 🌟 Project Overview

**NaviVision AI 2.0** transforms a smartphone or laptop browser into an assistive visual companion inspired by wearable smart-glasses workflows. Rather than forcing users to repeatedly tap buttons for every observation, NaviVision streams frames on demand over WebSockets to real computer vision pipelines (`YOLOv8n ONNX`, `ByteTrack`, `RapidOCR`, and `OpenCV`), translating visual surroundings into concise spoken descriptions, structured text readings, directional vibration cues, and searchable personal object memories.

> [!NOTE]
> All detections, OCR readings, marker routes, and spoken insights are generated strictly from live model/algorithm outputs — never simulated or fabricated.

---

## 🎯 Problem Statement

Visually impaired and low-vision individuals face daily independence barriers when navigating dynamic indoor and outdoor environments:

- 🚧 **Unannounced obstacles & moving surroundings**: Static descriptions fail when people or objects enter or move across the camera's field of view.
- 📄 **Inaccessible printed signage & transit info**: Bus route numbers, railway station boards, product labels, and low-light notices are difficult to read without assistance.
- 🔍 **Everyday item misplacement**: Remembering where personal belongings (bottles, keys, backpacks) were last seen requires effortless spatial recall.
- 📱 **Heavy native app friction & privacy concerns**: Many vision tools require native app installs, store continuous video on remote servers, or lack transparent accuracy boundaries.

---

## 💡 Proposed Solution

NaviVision AI combines a **mobile-first Progressive Web App (PWA)** with a **low-latency FastAPI computer vision backend**:

- 🎥 **On-demand camera streaming**: Rear-camera video is sampled only while explicitly enabled and automatically released when backgrounded or closed.
- 🧠 **Deduplicated event narration**: Compares tracked objects across consecutive frames and speaks only meaningful new entries, count changes, movement, or readable signage.
- 🌐 **Offline-capable browser fallback**: Falls back seamlessly to TensorFlow.js (`coco-ssd` + `mobilenet`) and `tesseract.js` in the browser if the FastAPI backend is offline.
- 🤝 **Human-in-the-loop assistance**: Includes an explicit-confirmation helper workflow (`confirmed=true`) when a user wants a trusted contact to review a single captured snapshot.

---

## ✨ Key Features

### 🔍 Real-Time Object Detection
*Module: `LiveObjectMonitor.tsx` (`WS /ws/live-detection`, `POST /api/detect`)*

- 📹 **CCTV-inspired monitoring panel** powered by `yolov8n.onnx` (80 COCO classes) via ONNX Runtime (`CPUExecutionProvider`, `DmlExecutionProvider`, or `CUDAExecutionProvider`), with automatic `ultralytics.YOLO` support when `.pt` weights are provided and OS policies allow PyTorch DLLs.
- 🆔 **Persistent two-stage ByteTrack tracking** assigning stable IDs (`PERSON #01`), motion trails, spatial zones (`Left`, `Center`, `Right`, `Top`, `Bottom`), and live movement vectors (`Moving Left`, `Moving Right`, `Moving Up`, `Moving Down`, `Stationary`).
- 📊 **Live telemetry & controls**: Real-time FPS, inference latency (`ms`), confidence threshold slider, resolution selector (`320px` / `480px` / `640px`), sampling rate (`3–10 FPS`), category filter, `LIVE ACTIVITY` event timeline, PNG snapshot download, and photo upload fallback.

### 🧠 AI Visual Companion
*Module: `CompanionView.tsx` (`WS /ws/live-companion`, `POST /api/companion/analyze`, `POST /api/companion/question`)*

- 🗣️ **Event-Based Narration Engine** (`CompanionSessionState`) supporting `continuous`, `important`, `new`, and `quiet` modes with configurable cooldown deduplication (`2s–10s`) to prevent repetitive speech.
- 🪧 **Proactive signboard prompt**: Periodically checks frames for readable text via RapidOCR and offers to read visible signage aloud.
- 💬 **Live Voice & Text Q&A**: Answers questions such as *"What is in front of me?"*, *"Read this signboard"*, or *"Where did I leave my bottle?"* strictly from active detections, OCR output, and saved memories.

### 📖 Smart OCR Reader
*Module: `App.tsx` (`POST /api/ocr/read` + browser `tesseract.js` fallback)*

- 🔆 **Low-light & tilted document enhancement** using OpenCV **LAB CLAHE** contrast normalization and unsharp masking (`enhance_for_ocr`), with automatic raw-frame fallback if no text is extracted.
- 📋 **Accessible reader controls**: Copy extracted text, adjust speech playback rate (`0.5x–2.0x`), pause/replay speech, and test offline using built-in interactive sample scenes (*Street crossing*, *Printed document*).

### 🌄 Scene Understanding
*Module: `App.tsx`, `context.ts`, `vision.ts`, `vision_services.py`*

- 🧩 **Context-aware grouping**: Groups objects resting on surfaces (`dining table`, `desk`, `couch`, `bed`) and prioritizes close/centered items into natural spoken sentences (`summarize_scene_from_detections`, `describeScene`).
- 🔎 **Extended visual classification**: Combines YOLO/COCO-SSD detections with MobileNet (`1,000` ImageNet classes) in Smart Reader for everyday items outside COCO's 80 classes.

### 🎯 Find My Things
*Module: `MemoryView.tsx` (`/api/memory/save`, `/api/memory/search`, `/api/memory/recent`, `DELETE /api/memory`)*

- 💾 **SQLite Personal Object Memory**: Stores user-approved object observations (`object_name`, `position`, `scene`, optional `user_label`, optional snapshot, confidence, and UTC timestamp).
- 🔎 **Natural-language recall**: Parses conversational queries (`"Where did I leave my water bottle?"`) with keyword scoring and always includes explicit *"last observed"* disclaimers.

### 🧭 Smart Awareness & Campus Indoor Guide
*Modules: `AwarenessView.tsx` (`/api/awareness/analyze`) & `CampusGuideView.tsx` (`/api/campus/*`)*

- 📳 **Directional Audio & Haptic Cues**: Maps objects into `Left`, `Center`, and `Right` zones with approximate bounding-box area proximity (`close`, `medium`, `far`) and triggers distinct `navigator.vibrate` patterns (`left_pulse`, `center_pulse`, `right_pulse`, `high_alert`), reporting hardware support transparently.
- 🗺️ **Experimental ArUco & QR Indoor Routing**: Detects OpenCV `DICT_4X4_50` ArUco markers and QR waypoints, computes shortest verified corridor paths using BFS, reads turn-by-turn steps aloud, and generates printable marker PNGs (`/api/campus/marker-image/{marker_id}`).

### 🇮🇳 Smart Travel Companion
*Module: `TravelView.tsx` (`/api/travel/read-sign`, `/api/travel/read-currency`)*

- 🚌 **Bus & Railway Sign Modes**: Extracts realistic bus route numbers and railway platform/train tokens from live or uploaded photos using RapidOCR.
- 🇮🇳 **English ↔ Hindi Signboard Phrase Lookup**: Translates common public transit terms (`Exit → निकास`, `Entrance → प्रवेश`, `Platform → प्लेटफ़ॉर्म`, `Drinking Water → पेयजल`, `Hospital → अस्पताल`, and more).
- 💵 **Indian Rupee Note Reader**: Uses RapidOCR denomination/RBI verification (`₹10`–`₹2000`) and explicitly reports uncertainty when print clarity is insufficient or no dedicated currency classifier ONNX model is installed.

### ♿ Accessibility & Support Features
*Modules: `HelperView.tsx`, `MomentsView.tsx`, `ImageLab.tsx`, `Analytics.tsx`, `Settings`*

- 🤝 **Ask My Helper (`/api/helper/*`)**: Trusted contact directory, single-frame evidence preview, optional geolocation opt-in, and a mandatory explicit confirmation gate (`confirmed=true`) before launching native Share / WhatsApp / Email.
- 🔖 **My Visual Moments (`/api/moments`)**: Save personal visual notes and summaries in SQLite.
- 🧪 **Image Intelligence Lab (`ImageLab.tsx`)**: Client-side classical CV playground implementing Grayscale, Gaussian Blur, Median Filter, CLAHE, Adaptive Thresholding, and Canny-style Edge Detection from scratch with per-step timing (`ms`).
- ⚙️ **Display & Voice Accessibility**: Toggle Large Text, High Contrast, Reduced Motion, Voice-First Mode, Personal Memory, and Speech Rate (`0.5x–2.0x`), plus optional Clerk / Supabase sign-in for private history & Analytics (`p50`/`p95` latency and class frequency).

---

## 🛠️ Technology Stack

| Layer | Technologies Used | Purpose |
| :--- | :--- | :--- |
| **Frontend UI & PWA** | React 18, TypeScript, Vite, Tailwind CSS, Lucide React, Web Manifest & Service Worker | Responsive mobile-first PWA (`320px–1440px+`), lazy-loaded modules, safe-area mobile nav |
| **Browser AI & Speech** | TensorFlow.js (`@tensorflow-models/coco-ssd`, `@tensorflow-models/mobilenet`), `tesseract.js`, Web Speech API, Vibration API | Offline object/scene/OCR fallback, voice synthesis, voice input, directional haptics |
| **Backend API & Streaming** | FastAPI, Uvicorn, WebSockets, Pydantic, Python Multipart | Real-time binary frame streaming, REST APIs, upload validation, CORS & lifespan warmup |
| **Computer Vision & OCR** | ONNX Runtime (`yolov8n.onnx`), Optional Ultralytics YOLO, OpenCV (`cv2.aruco`, `QRCodeDetector`, `NMSBoxes`), RapidOCR, SciPy, NumPy | Real-time object detection, Hungarian/IoU ByteTrack association, CLAHE OCR, ArUco/QR routing |
| **Database & Auth** | SQLite (`navivision.db`), Clerk (`@clerk/react`, optional), Supabase (`@supabase/supabase-js`, optional) | Local object memories, contacts, campus waypoints, visual moments, optional cloud history |
| **Quality & Testing** | Pytest, ESLint, TypeScript (`noUnusedLocals` / `noUnusedParameters`) | Automated backend API/CV/WebSocket verification and strict frontend builds |

---

## ⚙️ How It Works

1. **Camera Permission & Capture**: On explicit user tap, [`useCameraStream`](src/hooks/useCameraStream.ts) opens `navigator.mediaDevices.getUserMedia` (defaulting to the rear smartphone camera `facingMode: "environment"`), detects flashlight torch support, and attaches `visibilitychange`/`pagehide` track cleanup listeners.
2. **Adaptive Streaming & Inference**:
   - **Live Object Monitor & Live Companion** encode JPEG frames from an offscreen canvas and stream binary frames over `/ws/live-detection` and `/ws/live-companion` using backpressure (`inFlightRef`) so slow connections never queue stale frames.
   - **YOLOv8 + ByteTrack** runs stride-32 letterbox preprocessing, ONNX Runtime inference, `cv2.dnn.NMSBoxes`, and two-stage Hungarian IoU association (`ByteTracker.update`).
3. **Contextual Narration & Feedback**: `CompanionSessionState` evaluates detections + periodic RapidOCR results against cooldown timers and emits concise spoken/UI updates or haptic vibration cues.
4. **Offline Resilience**: In Smart Reader, `detectObjectsSmart` checks `/api/detect` and automatically falls back to TensorFlow.js COCO-SSD / MobileNet and `tesseract.js` if the backend is offline.

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    User["📱 Mobile / Desktop Browser (React 18 + PWA)"] -->|User Tap| Cam["🎥 useCameraStream (Rear Camera + Torch + Auto-Release)"]
    Cam -->|Binary JPEG Frames over WSS| WS["⚡ FastAPI WebSockets (/ws/live-detection, /ws/live-companion)"]
    Cam -->|REST Multipart Upload| REST["🔌 FastAPI REST APIs (/api/detect, /ocr, /travel, /awareness, /campus)"]
    Cam -.->|Offline Fallback| BrowserAI["🧩 TensorFlow.js (COCO-SSD / MobileNet) + Tesseract.js"]

    WS --> YOLO["🔍 YOLODetector (yolov8n.onnx / Ultralytics)"]
    REST --> YOLO
    YOLO --> Track["🎯 ByteTracker (2-Stage IoU + Velocity + Trails)"]
    Track --> Narrate["🧠 CompanionSessionState & Awareness Engine"]
    REST --> OCR["📖 RapidOCR + LAB CLAHE Enhancement"]
    REST --> Aruco["🧭 OpenCV ArUco & QR + BFS Router"]

    REST --> DB[("💾 SQLite (navivision.db)")]
    User -->|Optional Auth| Auth["🔐 Clerk / Supabase"]
    Narrate -->|Spoken Text + Haptics| User
```

---

## 📂 Project Structure

```text
Navi-Vision-AI/
├── backend/
│   ├── __init__.py
│   ├── main.py                  # FastAPI lifespan app, REST endpoints, WebSockets, 10MB upload & CORS guards
│   ├── detector.py              # Thread-safe singleton YOLODetector (ONNX Runtime + optional Ultralytics .pt)
│   ├── tracker.py               # Vectorized two-stage ByteTracker, velocity prediction, trails & relative position
│   ├── vision_services.py       # RapidOCR + CLAHE, CompanionSessionState, awareness, travel & ArUco BFS
│   ├── database.py              # Thread-safe SQLite CRUD for memories, contacts, requests, campus & moments
│   ├── requirements.txt         # Python runtime & test dependencies
│   ├── models/
│   │   └── yolov8n.onnx         # Preloaded COCO 80-class YOLOv8n model weights
│   └── tests/
│       └── test_navivision_2.py # Automated Pytest suite (REST, CV, SQLite & WebSocket tests)
├── public/
│   ├── icons/                   # PWA icons (192x192, 512x512, apple-touch-icon)
│   ├── manifest.webmanifest     # Standalone PWA manifest
│   └── sw.js                    # Static shell service worker (never caches /api/, /ws/, or frames)
├── src/
│   ├── App.tsx                  # App shell, desktop sidebar, mobile bottom nav + More sheet, Smart Reader & Settings
│   ├── main.tsx                 # React root, optional ClerkProvider & SW registration
│   ├── types.ts                 # Shared TypeScript interfaces
│   ├── index.css                # Tailwind base & dark-theme styling
│   ├── hooks/
│   │   └── useCameraStream.ts   # Shared camera lifecycle, facing flip, torch & background-release hook
│   ├── components/
│   │   ├── HomeDashboard.tsx    # Mobile-first home dashboard, global assistant input & PWA install card
│   │   ├── CompanionView.tsx    # Live AI Companion UI & Q&A
│   │   ├── LiveObjectMonitor.tsx# CCTV-style live detector, canvas overlay & activity timeline
│   │   ├── MemoryView.tsx       # Find My Things (Personal Object Memory)
│   │   ├── TravelView.tsx       # Indian Smart Travel Companion
│   │   ├── AwarenessView.tsx    # Smart Haptic & Directional Awareness
│   │   ├── CampusGuideView.tsx  # Experimental ArUco / QR indoor guide & admin waypoint editor
│   │   ├── HelperView.tsx       # Consent-gated Ask My Helper workflow
│   │   ├── MomentsView.tsx      # Saved visual moments & notes
│   │   ├── ImageLab.tsx         # Classical CV filter pipeline lab
│   │   ├── Analytics.tsx        # Session latency (p50/p95) & object count dashboard
│   │   └── Auth.tsx             # Clerk & Supabase sign-in modal & user menu
│   └── lib/
│       ├── api.ts               # Env-driven HTTP/WS URL resolution & timeout-safe fetch
│       ├── auth.ts              # Clerk/Supabase auth hooks & OAuth helpers
│       ├── camera.ts            # MediaStream open/stop, torch constraints & canvas capture helpers
│       ├── context.ts           # Spatial scene composition, OCR cleanup & pluralization helpers
│       ├── haptics.ts           # Browser Vibration API patterns & support detection
│       ├── imageProcessing.ts   # From-scratch Grayscale, Gaussian, Median, CLAHE, Threshold & Edge pipeline
│       ├── pwa.ts               # Install prompt hook, iOS Safari guidance & online status hook
│       ├── speech.ts            # Web Speech synthesis queue & speech recognition wrapper
│       ├── supabase.ts          # Null-safe optional Supabase client
│       └── vision.ts            # Hybrid YOLO REST + TensorFlow.js & Tesseract.js fallback
├── supabase/migrations/         # SQL migrations for optional Supabase assistant_sessions history
├── .env.example                 # Environment variable template (no real secrets)
├── index.html                   # PWA-configured HTML entry
├── package.json                 # Frontend scripts & dependencies
├── tailwind.config.js           # Tailwind configuration (xs: 380px breakpoint)
└── vite.config.ts               # Vite proxy (/api, /ws), basic-ssl HTTPS mode & manual chunk splitting
```

---

## 🚀 Installation & Setup

### Prerequisites
- **Python 3.11+** (tested on Python 3.11.9)
- **Node.js 18+** & **npm**

### 1. Backend Setup (`FastAPI` + `YOLOv8n ONNX` + `RapidOCR`)
```bash
python -m pip install -r backend/requirements.txt
npm run backend
# Or directly:
python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
```

> [!TIP]
> `backend/models/yolov8n.onnx` is preloaded in the repository. On systems where PyTorch DLLs are permitted and a `.pt` weights file is placed in `backend/models/`, `detector.py` uses `ultralytics.YOLO`; otherwise it runs natively on `onnxruntime`.

### 2. Frontend Setup (`Vite` + `React` + `TypeScript`)
```bash
npm install
npm run dev          # PC browser: http://localhost:5173/
npm run dev:https    # Phone camera over Wi-Fi: https://<LAN-IP>:5174/
```
Vite automatically proxies `/api` and `/ws` to `http://127.0.0.1:8000`.

### 3. Environment Configuration (Optional)
Copy `.env.example` to `.env`:
```env
# Optional cloud auth & history
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
VITE_CLERK_PUBLISHABLE_KEY=

# Optional separate backend origin (leave blank when using Vite proxy / same-origin reverse proxy)
VITE_API_BASE_URL=
VITE_WS_BASE_URL=

# Optional comma-separated FastAPI CORS origins (defaults to * for local LAN dev)
NAVIVISION_CORS_ORIGINS=
```

---

## 📱 Mobile Experience

- 🔒 **HTTPS / WSS for Mobile Cameras**: Mobile Chrome and iOS Safari block `getUserMedia()` on non-localhost HTTP origins and block mixed-content `http://` or `ws://` traffic from `https://` pages. Always run `npm run dev:https` for LAN testing and serve production mobile deployments over **HTTPS + WSS**.
- 🔥 **Windows Firewall Note**: Allow inbound TCP on port `5174` (and `8000` if connecting directly) on your Private Wi-Fi profile so phones on the same Wi-Fi can reach your dev server.
- 📲 **Installable PWA**:
  - **Android Chrome / Edge**: Use the in-app **Install App** button or browser menu → *Install app*.
  - **iPhone Safari**: Tap **Share** → **Add to Home Screen**.
- 🧭 **Mobile Ergonomics**: Fixed 5-tab bottom navigation (*Home*, *Companion*, *Find*, *Read*, *More*), safe-area inset padding, automatic nav bar hiding when the on-screen keyboard opens, swipeable quick-action cards, and hardware Flashlight/Torch toggle.

---

## 🧪 Testing & Evaluation

Run the full automated verification suite locally:

```bash
# Backend integration tests (YOLO, narration deduplication, SQLite memory, OCR, helper consent, ArUco, WebSockets)
python -m pytest backend/tests/test_navivision_2.py -v

# Frontend static checks & production bundle
npm run lint
npm run typecheck
npm run build
```

| Check | Coverage | Latest Observed Result |
| :--- | :--- | :--- |
| `pytest backend/tests/test_navivision_2.py -v` | Model status, YOLO `cat.jpg` inference, invalid payload rejection, narration deduplication, SQLite memory CRUD/search, directional awareness, Indian travel OCR/currency, low-light CLAHE OCR, helper confirmation gate, ArUco route BFS, `/ws/live-companion` Q&A | **10 passed** (`7.42s`, 0 warnings) |
| FastAPI `TestClient` WebSocket & Moments check | `/ws/live-detection` status + live `cat.jpg` detection frame & `/api/moments` CRUD | **Passed** |
| `npm run lint` | ESLint across all `.ts` / `.tsx` files | **0 errors, 0 warnings** |
| `npm run typecheck` | Strict TypeScript (`noUnusedLocals: true`, `noUnusedParameters: true`) | **Passed** |
| `npm run build` | Vite production client & chunk build (`dist/`) | **3016 modules built** (`12.55s`) |

---

## 🔐 Privacy & Security

- 📷 **No silent camera capture or recording**: Cameras open only on explicit user interaction and stop all media tracks immediately on Stop, navigation away, `visibilitychange`, or `pagehide`.
- 🚫 **No biometric/identity surveillance**: No facial recognition or personal identity tracking is implemented.
- 🛡️ **Explicit consent for human help**: `/api/helper/request` enforces `confirmed=true` on the backend before logging or sharing assistance requests; location sharing is strictly opt-in.
- 📦 **Input validation & upload bounds**: Image uploads and WebSocket frames are bounded to `10 MB`, detection parameters (`conf`, `iou`, `imgsz`) and SQL `LIMIT` values are clamped, `snapshot_b64` payloads are length-bounded, and `CORS` origins are configurable via `NAVIVISION_CORS_ORIGINS`.
- 🧹 **Clean service worker caching**: [sw.js](public/sw.js) caches only static shell assets and explicitly bypasses `/api/`, `/ws/`, and external auth/model requests.

---

## ⚠️ Limitations

> [!WARNING]
> **Assistive Technology Prototype**: NaviVision AI is **not** a medical device or a replacement for a white cane, guide dog, or trained orientation & mobility instruction.

- 📐 **Monocular RGB Depth Limits**: Standard smartphone RGB cameras cannot measure physical 3D distance. *Smart Awareness* uses image-relative bounding-box area heuristics (`close` / `medium` / `far`), not true metric depth (no monocular depth ONNX model is bundled).
- 💵 **Currency Recognition**: *Indian Currency* relies on RapidOCR printed text verification because no dedicated trained rupee note classifier ONNX model is installed; unclear angles explicitly return `uncertain: true`.
- 🧭 **Campus Wayfinding Scope**: *Campus Guide* depends on printed `DICT_4X4_50` ArUco markers or QR codes and preconfigured corridor graphs.
- 🌐 **Browser API Variance**: `navigator.vibrate` (Vibration API) and `SpeechRecognition` are unsupported in some desktop browsers and iOS Safari; NaviVision detects capabilities at runtime and falls back to visual/text alternatives.

---

## 🔮 Future Scope

- 🧠 **Open-vocabulary & custom object weights**: Plug-in support for custom-trained Ultralytics `.pt`/`.onnx` models or open-vocabulary detectors (e.g., YOLO-World) in `backend/models/` for household items beyond COCO's 80 classes.
- 📏 **Dedicated ONNX monocular depth & currency models**: Drop-in depth estimation and Indian currency note classification models for higher-precision spatial awareness and folded-note recognition.
- 🌍 **Multilingual voice synthesis & recognition**: Expanded regional Indian language packs beyond English and Hindi signboard phrase translation.

---

## 🤝 Contributing

Contributions that improve accessibility, computer vision reliability, or mobile usability are welcome:

1. Fork the repository and create a feature branch (`git checkout -b feat/your-improvement`).
2. Keep frontend camera cleanup, privacy boundaries, and honest accuracy disclaimers intact.
3. Run `python -m pytest backend/tests/test_navivision_2.py -v`, `npm run lint`, `npm run typecheck`, and `npm run build` before opening a pull request.

---

## 📄 License

No separate `LICENSE` file is currently present in this repository. Unless a license file is added by the repository owner, please contact the author before redistributing or deploying modified versions commercially.

---

## ❤️ Our Vision

Technology is at its best when it quietly expands human independence. **NaviVision AI** aims to make everyday visual context — objects ahead, readable signs, misplaced essentials, and trusted help when needed — accessible, respectful, and understandable right from the device already in your pocket.
