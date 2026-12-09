import { useRef, useState } from 'react';
import { Camera, Loader2, X } from 'lucide-react';
import { ALGORITHMS, runDocumentPipeline, runSingle } from '../lib/imageProcessing';

interface StepTiming { name: string; ms: number }

export default function ImageLab({ video, onClose }: { video: HTMLVideoElement | null; onClose: () => void }) {
  const [imageSrc, setImageSrc] = useState<ImageData | null>(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [timings, setTimings] = useState<StepTiming[]>([]);
  const [pipelineMs, setPipelineMs] = useState(0);
  const [busy, setBusy] = useState(false);
  const [activeAlgo, setActiveAlgo] = useState<string>('Original');
  const resultRef = useRef<HTMLCanvasElement>(null);

  const capture = () => {
    if (!video || video.readyState < 2) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(video, 0, 0);
    const img = ctx.getImageData(0, 0, w, h);
    setImageSrc(img);
    setWidth(w);
    setHeight(h);
    drawTo(img.data, w, h);
    setActiveAlgo('Original');
    setTimings([]);
    setPipelineMs(0);
  };

  const drawTo = (data: Uint8ClampedArray, targetW = width, targetH = height) => {
    const c = resultRef.current;
    if (!c || targetW <= 0 || targetH <= 0) return;
    c.width = targetW;
    c.height = targetH;
    const ctx = c.getContext('2d')!;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(data), targetW, targetH), 0, 0);
  };

  const runAlgorithm = (name: string) => {
    if (!imageSrc) return;
    setActiveAlgo(name);
    if (name === 'Original') {
      drawTo(imageSrc.data);
      setTimings([]);
      return;
    }
    if (name === 'Full Document Pipeline') {
      setBusy(true);
      window.setTimeout(() => {
        const r = runDocumentPipeline(imageSrc.data, width, height);
        drawTo(r.data);
        setTimings(r.timings);
        setPipelineMs(r.totalMs);
        setBusy(false);
      }, 30);
      return;
    }
    setBusy(true);
    window.setTimeout(() => {
      const { result, ms } = runSingle(name, imageSrc.data, width, height);
      drawTo(result);
      setTimings([{ name, ms }]);
      setPipelineMs(ms);
      setBusy(false);
    }, 30);
  };

  return (
    <div className="fixed inset-0 z-40 bg-slate-950/95 overflow-y-auto">
      <div className="max-w-6xl mx-auto px-4 py-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-2xl font-bold">Image Processing Lab</h2>
            <p className="text-slate-400 text-sm mt-1">
              Classical computer vision algorithms, implemented from scratch and running on a live frame.
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-slate-800" aria-label="Close lab">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] gap-6">
          <div className="space-y-4 min-w-0">
            <div className="relative rounded-2xl overflow-hidden border border-slate-800 bg-slate-900 aspect-video flex items-center justify-center">
              {imageSrc ? (
                <canvas ref={resultRef} className="w-full h-full object-contain" />
              ) : (
                <div className="text-center px-6">
                  <Camera className="w-10 h-10 text-slate-600 mx-auto mb-3" />
                  <p className="text-slate-300 text-sm mb-4">Capture a frame from the camera to process it.</p>
                  <button
                    onClick={capture}
                    disabled={!video}
                    className="px-5 py-2.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-semibold transition-colors disabled:opacity-40"
                  >
                    Capture Frame
                  </button>
                </div>
              )}
              {busy && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/70">
                  <Loader2 className="w-8 h-8 text-teal-400 animate-spin" />
                </div>
              )}
            </div>
            {imageSrc && (
              <button
                onClick={capture}
                className="w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 font-medium transition-colors flex items-center justify-center gap-2"
              >
                <Camera className="w-5 h-5" /> Capture New Frame
              </button>
            )}
          </div>

          <aside className="space-y-4 min-w-0">
            <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">Algorithm</h3>
              <div className="grid grid-cols-2 gap-2">
                {['Original', 'Full Document Pipeline', ...ALGORITHMS].map((a) => (
                  <button
                    key={a}
                    onClick={() => runAlgorithm(a)}
                    disabled={!imageSrc || busy}
                    className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors disabled:opacity-40 ${
                      activeAlgo === a
                        ? 'border-teal-400 bg-teal-500/15 text-teal-300'
                        : 'border-slate-700 hover:border-slate-500 text-slate-300'
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>

            {timings.length > 0 && (
              <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
                  Timing {pipelineMs > 0 && <span className="text-teal-400 normal-case font-mono">{pipelineMs} ms total</span>}
                </h3>
                <ul className="space-y-2">
                  {timings.map((t) => (
                    <li key={t.name} className="flex items-center justify-between text-sm">
                      <span className="text-slate-300">{t.name}</span>
                      <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-slate-800">{t.ms} ms</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">About</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                The Full Document Pipeline chains grayscale, CLAHE, median filtering, adaptive thresholding, and Canny-style edge detection — the same preprocessing chain used before OCR, useful for reading documents in poor lighting.
              </p>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
