import { useState } from 'react';
import {
  Bookmark,
  Bus,
  Camera,
  Cctv,
  Compass,
  Download,
  Eye,
  FlaskConical,
  HandHelping,
  Mic,
  MicOff,
  Radio,
  ScanText,
  Search,
  Send,
  Settings,
  Share,
  ShieldCheck,
  Sparkles,
  Vibrate,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { NavSection } from '../types';
import { isSpeechRecognitionSupported, listenOnce, unlockSpeech } from '../lib/speech';
import { usePwaInstall } from '../lib/pwa';

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

const SUGGESTED_QUESTIONS = [
  'What is in front of me?',
  'Where did I leave my bottle?',
  'Read this signboard',
  'Find my keys',
];

export default function HomeDashboard({
  onNavigate,
  onOpenReaderMode,
  onAskAssistant,
  backendStatus,
  userName,
  voiceEnabled,
  onToggleVoice,
}: {
  onNavigate: (section: NavSection) => void;
  onOpenReaderMode: (mode: 'objects' | 'text' | 'scene' | 'search') => void;
  onAskAssistant: (question: string) => void;
  backendStatus: string;
  userName?: string | null;
  voiceEnabled: boolean;
  onToggleVoice: () => void;
}) {
  const [query, setQuery] = useState('');
  const [listening, setListening] = useState(false);
  const { canPromptInstall, showIosInstructions, promptInstall } = usePwaInstall();

  const quickActions = [
    {
      label: 'Open Camera',
      sub: 'Live rear-camera vision',
      icon: Camera,
      action: () => onOpenReaderMode('objects'),
    },
    {
      label: 'Find Anything',
      sub: 'Just Ask. NaviVision Finds.',
      icon: Search,
      action: () => onNavigate('find'),
    },
    {
      label: 'Read Text',
      sub: 'Smart document OCR',
      icon: ScanText,
      action: () => onOpenReaderMode('text'),
    },
    {
      label: 'Understand Scene',
      sub: 'Proactive narration',
      icon: Eye,
      action: () => onNavigate('companion'),
    },
    {
      label: 'Find My Things',
      sub: 'Last-seen memory',
      icon: Bookmark,
      action: () => onNavigate('memory'),
    },
  ];

  const moduleCards: Array<{
    section: NavSection;
    title: string;
    subtitle: string;
    badge: string;
    icon: typeof Radio;
  }> = [
    {
      section: 'companion',
      title: 'Live Companion',
      subtitle: 'Hands-free event-based voice narration & Q&A.',
      badge: 'Proactive AI',
      icon: Radio,
    },
    {
      section: 'find',
      title: 'Find Anything',
      subtitle: 'Voice-controlled live camera & memory object search.',
      badge: 'Voice Search',
      icon: Search,
    },
    {
      section: 'monitor',
      title: 'Live Object Monitor',
      subtitle: 'Mobile CCTV-style YOLO + ByteTrack IDs & trails.',
      badge: 'YOLO + ByteTrack',
      icon: Cctv,
    },
    {
      section: 'travel',
      title: 'Smart Travel',
      subtitle: 'Bus numbers, EN/HI signboards, railway & rupee notes.',
      badge: 'India Travel',
      icon: Bus,
    },
    {
      section: 'awareness',
      title: 'Smart Awareness',
      subtitle: 'Left / Center / Right directional audio & haptics.',
      badge: 'Vibration',
      icon: Vibrate,
    },
    {
      section: 'campus',
      title: 'Campus Guide',
      subtitle: 'Experimental ArUco & QR indoor waypoint routes.',
      badge: 'Experimental',
      icon: Compass,
    },
    {
      section: 'helper',
      title: 'Ask My Helper',
      subtitle: 'Consent-gated snapshot & location help sharing.',
      badge: 'Human Help',
      icon: HandHelping,
    },
    {
      section: 'lab',
      title: 'Image Intelligence Lab',
      subtitle: 'CLAHE, Median, Adaptive Threshold & Canny lab.',
      badge: 'CV Pipeline',
      icon: FlaskConical,
    },
  ];

  const submitQuery = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    unlockSpeech();
    setQuery('');
    onAskAssistant(clean);
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Top Personalized Strip */}
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#18232D] border border-white/[0.08] px-4 py-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-[#AAB6BF]">
            {getGreeting()}{userName ? `, ${userName.split(' ')[0]}` : ''}
          </p>
          <p className="text-sm font-semibold text-[#F4F5F6] truncate">
            NaviVision AI · <span className="text-[#F29A4A]">Ready</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleVoice}
            aria-label={voiceEnabled ? 'Voice feedback enabled' : 'Voice feedback muted'}
            className={`min-h-[40px] px-3 py-2 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              voiceEnabled
                ? 'border-[#F29A4A]/40 bg-[#F29A4A]/15 text-[#F29A4A]'
                : 'border-white/10 bg-[#101820] text-[#AAB6BF]'
            }`}
          >
            {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            <span className="hidden xs:inline">{voiceEnabled ? 'Voice On' : 'Muted'}</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('settings')}
            aria-label="Open Settings"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-[#101820] border border-white/10 text-[#F4F5F6] hover:border-[#F29A4A]/50"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Mobile-First Hero & Assistant Input */}
      <section className="rounded-3xl border border-white/[0.08] bg-[#18232D] p-5 sm:p-7 space-y-4 shadow-xl">
        <div className="space-y-2">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#F29A4A]">
            <Sparkles className="w-3.5 h-3.5" /> Personal Visual Companion
          </p>
          <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#F4F5F6]">
            Your world, understood.
          </h2>
          <p className="text-sm sm:text-base text-[#AAB6BF] leading-relaxed">
            See something interesting? Let NaviVision help you understand it.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitQuery(query);
          }}
          className="flex items-center gap-2"
        >
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Ask NaviVision about anything you see"
            placeholder="Ask NaviVision about anything you see..."
            className="flex-1 min-w-0 px-4 py-3.5 rounded-2xl bg-[#101820] border border-white/10 focus:border-[#F29A4A] outline-none text-sm text-[#F4F5F6] placeholder:text-[#AAB6BF]/70"
          />
          {isSpeechRecognitionSupported() && (
            <button
              type="button"
              aria-label="Voice input"
              onClick={() => {
                unlockSpeech();
                setListening(true);
                listenOnce(
                  (t) => submitQuery(t),
                  () => {},
                  () => setListening(false)
                );
              }}
              className={`min-w-[46px] min-h-[46px] flex items-center justify-center rounded-2xl border transition-colors ${
                listening
                  ? 'bg-rose-600 border-rose-500 text-white'
                  : 'bg-[#101820] border-white/10 text-[#F29A4A] hover:border-[#F29A4A]/50'
              }`}
            >
              {listening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>
          )}
          <button
            type="submit"
            aria-label="Send question"
            className="min-w-[46px] min-h-[46px] px-4 rounded-2xl bg-[#F29A4A] hover:bg-[#f5ad69] text-[#101820] font-semibold text-sm inline-flex items-center justify-center gap-1.5"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Ask</span>
          </button>
        </form>

        {/* Suggested Questions */}
        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
          {SUGGESTED_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => submitQuery(q)}
              className="shrink-0 px-3.5 py-2 rounded-full bg-[#101820] border border-white/10 hover:border-[#A5B4FC]/60 text-xs text-[#A5B4FC] transition-colors"
            >
              {q}
            </button>
          ))}
        </div>
      </section>

      {/* Quick Action Cards (Horizontal swipe on phone, grid on tablet/desktop) */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-bold uppercase tracking-[0.16em] text-[#AAB6BF]">
            Quick Actions
          </h3>
          <span className="text-[11px] text-[#AAB6BF]">
            Backend: <strong className="text-[#F29A4A]">{backendStatus}</strong>
          </span>
        </div>

        <div className="flex sm:grid sm:grid-cols-3 lg:grid-cols-5 gap-3 overflow-x-auto no-scrollbar snap-x snap-mandatory pb-1">
          {quickActions.map((qa) => {
            const Icon = qa.icon;
            return (
              <button
                key={qa.label}
                type="button"
                onClick={qa.action}
                className="snap-start shrink-0 w-[164px] sm:w-auto text-left rounded-2xl border border-white/[0.08] bg-[#18232D] hover:border-[#F29A4A]/60 p-4 space-y-3 transition-colors"
              >
                <div className="w-11 h-11 rounded-xl bg-[#F29A4A]/15 border border-[#F29A4A]/30 text-[#F29A4A] flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </div>
                <div>
                  <p className="font-semibold text-sm text-[#F4F5F6]">{qa.label}</p>
                  <p className="text-xs text-[#AAB6BF] mt-0.5">{qa.sub}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* PWA Install Card (Android / iOS Safari) */}
      {(canPromptInstall || showIosInstructions) && (
        <section className="rounded-2xl border border-[#A5B4FC]/30 bg-[#18232D] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#F4F5F6] flex items-center gap-2">
              <Download className="w-4 h-4 text-[#A5B4FC]" />
              Install NaviVision AI on your phone
            </p>
            <p className="text-xs text-[#AAB6BF]">
              {canPromptInstall
                ? 'Add NaviVision AI to your Home Screen for full-screen app launch and offline shell support.'
                : 'On iPhone Safari: tap Share (□↑) at the bottom of Safari, then select "Add to Home Screen".'}
            </p>
          </div>
          {canPromptInstall ? (
            <button
              type="button"
              onClick={() => void promptInstall()}
              className="px-4 py-2.5 rounded-xl bg-[#A5B4FC] text-[#101820] font-semibold text-xs sm:text-sm shrink-0"
            >
              Install App
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#A5B4FC] font-medium shrink-0">
              <Share className="w-4 h-4" /> Safari Share → Add to Home Screen
            </span>
          )}
        </section>
      )}

      {/* Specialized Companion Modules */}
      <section className="space-y-2.5">
        <h3 className="text-xs font-bold uppercase tracking-[0.16em] text-[#AAB6BF] px-1">
          All Visual Intelligence Modules
        </h3>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {moduleCards.map((c) => {
            const Icon = c.icon;
            return (
              <button
                key={c.section}
                type="button"
                onClick={() => onNavigate(c.section)}
                className="text-left rounded-2xl border border-white/[0.08] bg-[#18232D] hover:border-[#F29A4A]/50 p-4 flex items-start gap-3.5 transition-colors"
              >
                <div className="w-10 h-10 rounded-xl bg-[#101820] border border-white/10 text-[#F29A4A] flex items-center justify-center shrink-0">
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-semibold text-sm text-[#F4F5F6] truncate">{c.title}</h4>
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#101820] text-[#A5B4FC] shrink-0">
                      {c.badge}
                    </span>
                  </div>
                  <p className="text-xs text-[#AAB6BF] mt-1 leading-relaxed">{c.subtitle}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-4 flex items-start gap-3 text-xs text-[#AAB6BF]">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <span>
          Privacy-first mobile architecture: your camera opens only on your tap, releases tracks automatically when backgrounded, and never records continuous video.
        </span>
      </div>
    </div>
  );
}
