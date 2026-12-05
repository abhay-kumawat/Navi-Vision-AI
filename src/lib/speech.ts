let currentRate = 1;
const listeners = new Set<(speaking: boolean) => void>();

function notify(speaking: boolean) {
  for (const cb of listeners) cb(speaking);
}

export function subscribeSpeaking(cb: (speaking: boolean) => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export function setSpeechRate(rate: number) {
  currentRate = rate;
  if (synth?.speaking) {
    synth.cancel();
    notify(false);
  }
}

const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;

export function isSpeaking() {
  return Boolean(synth?.speaking);
}

/** Prime Web Speech on iOS Safari / Android Chrome during a user tap. */
export function unlockSpeech() {
  if (!synth || synth.speaking) return;
  try {
    const warm = new SpeechSynthesisUtterance('');
    warm.volume = 0;
    synth.speak(warm);
  } catch {
    // Ignore browsers that reject empty utterances
  }
}

export function stopSpeech() {
  synth?.cancel();
  notify(false);
}

export function speak(text: string, onEnd?: () => void) {
  if (!text.trim() || !synth) return;
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = currentRate;
  utterance.pitch = 1;
  utterance.volume = 1;
  utterance.onstart = () => notify(true);
  utterance.onend = () => {
    notify(false);
    onEnd?.();
  };
  utterance.onerror = () => notify(false);
  notify(true);
  synth.speak(utterance);
}

export function getLastSpoken(): string | null {
  return 'speechSynthesis' in window ? null : null;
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
