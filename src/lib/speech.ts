let currentRate = 1;
const listeners = new Set<(speaking: boolean) => void>();

const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
let cachedVoices: SpeechSynthesisVoice[] = [];
let activeUtterance: SpeechSynthesisUtterance | null = null;
let speakTimer: number | null = null;
let speechUnlocked = false;

function refreshVoices() {
  if (!synth) return;
  try {
    const list = synth.getVoices();
    if (list.length > 0) cachedVoices = list;
  } catch {
    // ignore browser voice enumeration errors
  }
}

if (synth) {
  refreshVoices();
  if (typeof synth.addEventListener === 'function') {
    synth.addEventListener('voiceschanged', refreshVoices);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', unlockSpeech, { once: true, passive: true });
  }
}

function pickEnglishVoice(): SpeechSynthesisVoice | null {
  if (cachedVoices.length === 0) refreshVoices();
  return (
    cachedVoices.find((v) => v.lang.toLowerCase() === 'en-in') ??
    cachedVoices.find((v) => v.lang.toLowerCase() === 'en-us') ??
    cachedVoices.find((v) => v.lang.toLowerCase().startsWith('en') && v.localService) ??
    cachedVoices.find((v) => v.lang.toLowerCase().startsWith('en')) ??
    cachedVoices.find((v) => v.default) ??
    null
  );
}

function notify(speaking: boolean) {
  for (const cb of listeners) cb(speaking);
}

export function subscribeSpeaking(cb: (speaking: boolean) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function setSpeechRate(rate: number) {
  currentRate = rate;
  if (synth && (synth.speaking || synth.pending)) {
    synth.cancel();
    notify(false);
  }
}

/**
 * Synchronously prime Web Speech on mobile Chrome / iOS Safari inside a user gesture.
 * Uses a minimal non-empty utterance once per session without calling cancel().
 */
export function unlockSpeech() {
  if (!synth || speechUnlocked || synth.speaking || synth.pending) return;
  speechUnlocked = true;
  try {
    refreshVoices();
    if (synth.paused) synth.resume();
    const warm = new SpeechSynthesisUtterance(' ');
    warm.volume = 0.01;
    warm.rate = 2;
    warm.lang = pickEnglishVoice()?.lang || 'en-US';
    activeUtterance = warm;
    warm.onend = () => {
      if (activeUtterance === warm) activeUtterance = null;
    };
    warm.onerror = () => {
      if (activeUtterance === warm) activeUtterance = null;
    };
    synth.speak(warm);
  } catch {
    // Ignore browsers that block silent warm-up
  }
}

export function stopSpeech() {
  if (speakTimer !== null) {
    window.clearTimeout(speakTimer);
    speakTimer = null;
  }
  activeUtterance = null;
  if (synth && (synth.speaking || synth.pending)) {
    synth.cancel();
  }
  notify(false);
}

export function speak(text: string, onEnd?: () => void) {
  const clean = text.trim();
  if (!clean || !synth) return;

  if (speakTimer !== null) {
    window.clearTimeout(speakTimer);
    speakTimer = null;
  }

  const startUtterance = () => {
    try {
      refreshVoices();
      if (synth.paused) synth.resume();
      const utterance = new SpeechSynthesisUtterance(clean);
      const voice = pickEnglishVoice();
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang || 'en-US';
      utterance.rate = currentRate;
      utterance.pitch = 1;
      utterance.volume = 1;

      activeUtterance = utterance;
      utterance.onstart = () => notify(true);
      utterance.onend = () => {
        if (activeUtterance === utterance) activeUtterance = null;
        notify(false);
        onEnd?.();
      };
      utterance.onerror = () => {
        if (activeUtterance === utterance) activeUtterance = null;
        notify(false);
      };

      notify(true);
      synth.speak(utterance);
    } catch {
      activeUtterance = null;
      notify(false);
    }
  };

  // Android Chrome drops utterances if speak() runs immediately after cancel()
  if (synth.speaking || synth.pending) {
    synth.cancel();
    speakTimer = window.setTimeout(() => {
      speakTimer = null;
      startUtterance();
    }, 60);
  } else {
    startUtterance();
  }
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getRecognitionCtor() !== null;
}

export function listenOnce(
  onTranscript: (text: string) => void,
  onError?: (reason: string) => void,
  onEnd?: () => void
): () => void {
  const Ctor = getRecognitionCtor();
  if (!Ctor) {
    onError?.('Speech recognition is not supported in this browser. Type your question instead.');
    onEnd?.();
    return () => {};
  }
  const rec = new Ctor();
  rec.lang = 'en-IN';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  rec.onresult = (ev) => {
    const transcript = ev.results?.[0]?.[0]?.transcript ?? '';
    if (transcript.trim()) onTranscript(transcript.trim());
  };
  rec.onerror = (ev) => {
    onError?.(ev.error === 'not-allowed' ? 'Microphone permission denied.' : `Voice input error: ${ev.error}`);
  };
  rec.onend = () => {
    onEnd?.();
  };
  try {
    rec.start();
  } catch {
    onError?.('Could not start microphone listening.');
    onEnd?.();
  }
  return () => {
    try {
      rec.stop();
    } catch {
      // ignore
    }
  };
}
