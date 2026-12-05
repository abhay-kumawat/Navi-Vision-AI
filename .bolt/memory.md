# Project memory

## Product intent & audience

- NaviVision AI Assistive System: web app providing real-time voice feedback for visually impaired users.
- Core capabilities: computer vision, object detection, OCR, scene understanding.
- Full feature table now implemented: Object Detection (YOLO-based), Smart OCR, Scene Understanding, Context Awareness (object position/relationship), Visual Search, Image Processing, Voice Assistant, Dashboard, Analytics, Testing.
- Camera, detection, voice, and assistant features are gated behind Google sign-in.

## Brand personality & voice

- Assistive, supportive, clear, and accessible.
- Emphasis on privacy and personalization (per-user history).

## Visual design & UX direction

- Sign-in screen: centered card with "Continue with Google" button.
- Signed-in state: profile picture and name in top-right corner with Sign out option.
- Header navigation uses Lucide icons as entry points: Image Lab (sliders icon), Analytics (chart icon), plus existing feature views.
- Image Processing Lab: captures a camera frame, displays classical algorithm outputs side-by-side for comparison.
- Analytics dashboard: counters (total responses, detections, OCR reads), latency stats (p50/p95), "Most Detected Objects" bar chart.
- Tailwind CSS, Lucide React icons, React hooks per project conventions.

## Decisions, constraints & rationale

- Framework: vite-react with `@/` path alias to `src/`.
- Backend/auth: Supabase (database + Google OAuth provider).
- Classical image algorithms (Grayscale, Gaussian Blur, Median Filter, CLAHE, Adaptive Thresholding, Canny-style Edge Detection) implemented from scratch — no external image-processing library.
- Full Document Pipeline chains all enhancement steps for OCR preprocessing on poorly-lit documents; shows per-step millisecond timing.
- Every assistant response records processing time to the database, powering real-usage analytics over time.
- Response history is private per signed-in user; privacy enforced at the database row level.
- Google sign-in requires HTTPS origin; Google provider must be manually enabled in Supabase with OAuth credentials from Google Cloud Console.

## Open questions & assumptions

- Assumes Supabase project is provisioned and configured for Google OAuth (pending manual provider enablement and credential entry).
- Testing module (accuracy, latency, OCR evaluation) referenced in feature table — implementation status unclear; may be covered by analytics latency tracking or may need separate evaluation UI.
- No explicit fallback or offline access path documented yet.
- Accessibility specifics for sign-in flow (screen reader labels, focus management) not yet confirmed.