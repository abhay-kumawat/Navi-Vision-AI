import { useEffect, useRef, useState } from 'react';
import {
  Banknote,
  Bus,
  Camera,
  CameraOff,
  FileText,
  IndianRupee,
  Languages,
  Loader2,
  Package,
  Square,
  Train,
  Upload,
  Volume2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { attachCameraBackgroundRelease, captureVideoJpegBlob, openCameraStream, stopCameraStream } from '../lib/camera';
import { speak, unlockSpeech } from '../lib/speech';

type TravelTab = 'bus' | 'signboard' | 'railway' | 'currency' | 'product';

export default function TravelView() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(document.createElement('canvas'));
  const streamRef = useRef<MediaStream | null>(null);

  const [tab, setTab] = useState<TravelTab>('bus');
  const [cameraOn, setCameraOn] = useState(false);
  const [translate, setTranslate] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [spokenResult, setSpokenResult] = useState('');
  const [extractedText, setExtractedText] = useState('');
  const [tokens, setTokens] = useState<string[]>([]);
  const [translations, setTranslations] = useState<Array<{ source: string; hindi: string }>>([]);
  const [currencyNote, setCurrencyNote] = useState<{
    denomination: string | null;
    uncertain: boolean;
    confidence_level: string;
  } | null>(null);

  useEffect(() => {
    const detach = attachCameraBackgroundRelease(() => {
      stopCameraStream(streamRef.current, videoRef.current);
      streamRef.current = null;
      setCameraOn(false);
    });
    return () => {
      detach();
      stopCameraStream(streamRef.current, videoRef.current);
    };
  }, []);

  const startCam = async () => {
    unlockSpeech();
    setErrorMsg(null);
    try {
      stopCameraStream(streamRef.current, videoRef.current);
      const stream = await openCameraStream('environment', stopCam);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraOn(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Camera failed');
    }
  };

  const stopCam = () => {
    stopCameraStream(streamRef.current, videoRef.current);
    streamRef.current = null;
    setCameraOn(false);
  };

  const analyzeBlob = async (blob: Blob) => {
    unlockSpeech();
    setBusy(true);
    setErrorMsg(null);
    setCurrencyNote(null);
    setTokens([]);
    setTranslations([]);

    try {
      const form = new FormData();
      form.append('file', blob, 'travel.jpg');

      if (tab === 'currency') {
        const res = await apiFetch('/api/travel/read-currency', { method: 'POST', body: form });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          denomination: string | null;
          confidence_level: string;
          ocr_text: string;
          uncertain: boolean;
          spoken: string;
        };
        setCurrencyNote({
          denomination: data.denomination,
          uncertain: data.uncertain,
          confidence_level: data.confidence_level,
        });
        setExtractedText(data.ocr_text);
        setSpokenResult(data.spoken);
        speak(data.spoken);
      } else {
        form.append('mode', tab);
        form.append('translate', String(translate));
        const res = await apiFetch('/api/travel/read-sign', { method: 'POST', body: form });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          text: string;
          bus_numbers: string[];
          railway_tokens: string[];
          translations: Array<{ source: string; hindi: string }>;
          spoken: string;
        };
        setExtractedText(data.text);
        setTokens([...(data.bus_numbers ?? []), ...(data.railway_tokens ?? [])]);
        setTranslations(data.translations ?? []);
        setSpokenResult(data.spoken);
        speak(data.spoken);
      }
    } catch {
      setErrorMsg('Travel analysis failed. Check FastAPI backend connection.');
    } finally {
      setBusy(false);
    }
  };

  const handleCapture = async () => {
    if (!videoRef.current || !cameraOn) return;
    const blob = await captureVideoJpegBlob(videoRef.current, canvasRef.current, 1024, 0.85);
    if (blob) await analyzeBlob(blob);
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) await analyzeBlob(file);
  };

  const tabs: Array<[TravelTab, string, typeof Bus]> = [
    ['bus', 'Bus Number', Bus],
    ['signboard', 'Signboard (EN/HI)', FileText],
    ['railway', 'Railway Signs', Train],
    ['currency', 'Indian Currency', IndianRupee],
    ['product', 'Product Label', Package],
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/10 bg-[#111622] px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-orange-400">
            Indian Smart Travel Companion
          </p>
          <h3 className="text-xl font-bold text-white mt-0.5">Smart Travel</h3>
          <p className="text-xs sm:text-sm text-slate-400">
            Read bus numbers, Hindi/English signboards, railway platform boards, rupee notes, and product labels using real OCR.
          </p>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-300 px-3 py-2 rounded-xl bg-[#161c28] border border-white/10 cursor-pointer">
          <input
            type="checkbox"
            checked={translate}
            onChange={(e) => setTranslate(e.target.checked)}
            className="accent-orange-500"
          />
          <Languages className="w-3.5 h-3.5 text-orange-400" />
          Translate common signboard terms
        </label>
      </div>

      {/* Mode Tabs */}
      <div className="flex flex-wrap gap-2">
        {tabs.map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition-colors ${
              tab === id
                ? 'bg-orange-500 text-slate-950 font-semibold'
                : 'bg-[#111622] border border-white/10 text-slate-300 hover:border-white/25'
            }`}
          >
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>

      <div className="grid lg:grid-cols-[1fr_380px] gap-4 items-start">
        <section className="space-y-3">
          <div className="relative rounded-2xl overflow-hidden border border-white/10 bg-[#080b10] aspect-[4/3] sm:aspect-video min-h-[260px]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-contain ${cameraOn ? 'block' : 'hidden'}`}
            />
            {!cameraOn && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6">
                <CameraOff className="w-10 h-10 text-orange-400 mb-3" />
                <p className="text-sm text-slate-300 max-w-md">
                  {errorMsg || 'Start camera or upload an image to read Indian buses, station boards, currency notes, or product labels.'}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void startCam()}
                    className="px-4 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-1.5"
                  >
                    <Camera className="w-4 h-4" /> Start Camera
                  </button>
                  <label className="px-4 py-2.5 rounded-xl bg-[#161c28] border border-white/15 hover:border-orange-500/50 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-4 h-4 text-orange-400" /> Upload Photo
                    <input type="file" accept="image/*" capture="environment" onChange={handleUpload} className="hidden" />
                  </label>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {cameraOn && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCapture()}
                  className="px-5 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-slate-950 font-semibold text-sm inline-flex items-center gap-2"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
                  Capture &amp; Read
                </button>
                <button
                  type="button"
                  onClick={stopCam}
                  className="px-4 py-2.5 rounded-xl bg-[#161c28] border border-white/10 text-sm inline-flex items-center gap-1.5"
                >
                  <Square className="w-4 h-4" /> Stop Camera
                </button>
              </>
            )}
            <label className="px-4 py-2.5 rounded-xl bg-[#111622] border border-white/10 hover:border-orange-500/50 text-sm inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-4 h-4 text-orange-400" /> Test Image File
              <input type="file" accept="image/*" onChange={handleUpload} className="hidden" />
            </label>
          </div>
        </section>

        <aside className="rounded-2xl border border-white/10 bg-[#111622] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">
              Extracted Output
            </h4>
            {spokenResult && (
              <button
                type="button"
                onClick={() => speak(spokenResult)}
                className="p-1.5 rounded-lg bg-[#161c28] border border-white/10 text-orange-300"
                aria-label="Repeat reading"
              >
                <Volume2 className="w-4 h-4" />
              </button>
            )}
          </div>

          {currencyNote && (
            <div className={`rounded-xl border p-3.5 ${
              currencyNote.uncertain ? 'border-amber-400/40 bg-amber-500/10' : 'border-emerald-500/40 bg-emerald-500/10'
            }`}>
              <p className="text-xs font-semibold flex items-center gap-1.5">
                <Banknote className="w-4 h-4" />
                {currencyNote.denomination ? `Detected: ${currencyNote.denomination}` : 'Denomination Uncertain'}
              </p>
              <p className="text-[11px] text-slate-300 mt-1">
                Confidence: {currencyNote.confidence_level}
              </p>
            </div>
          )}

          {tokens.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {tokens.map((t, i) => (
                <span key={i} className="px-2.5 py-1 rounded-lg bg-orange-500/15 border border-orange-500/35 text-xs font-mono text-orange-200">
                  {t}
                </span>
              ))}
            </div>
          )}

          <div className="rounded-xl bg-[#0b0e14] border border-white/10 p-3.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
              Spoken Summary
            </p>
            <p className="text-sm text-slate-100 leading-relaxed">
              {spokenResult || 'Capture or upload an image to extract verified text without fabricated routes.'}
            </p>
          </div>

          {extractedText && (
            <div className="rounded-xl bg-[#161c28] border border-white/10 p-3.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300 mb-1">
                Raw OCR Text
              </p>
              <p className="text-xs text-slate-200 leading-relaxed">{extractedText}</p>
            </div>
          )}

          {translations.length > 0 && (
            <div className="rounded-xl bg-[#161c28] border border-white/10 p-3.5 space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-orange-300">
                Signboard Translations
              </p>
              {translations.map((t, idx) => (
                <p key={idx} className="text-xs text-slate-200">
                  <strong className="capitalize">{t.source}</strong> → {t.hindi}
                </p>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
