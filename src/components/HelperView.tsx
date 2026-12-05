import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  MapPin,
  Send,
  Share2,
  ShieldCheck,
  Square,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type { HelperRequestRecord, TrustedContact } from '../types';
import { apiFetch } from '../lib/api';
import { attachCameraBackgroundRelease, captureVideoDataUrl, openCameraStream, stopCameraStream } from '../lib/camera';
import { speak, unlockSpeech } from '../lib/speech';

export default function HelperView() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(document.createElement('canvas'));
  const streamRef = useRef<MediaStream | null>(null);

  const [contacts, setContacts] = useState<TrustedContact[]>([]);
  const [requests, setRequests] = useState<HelperRequestRecord[]>([]);
  const [selectedContactId, setSelectedContactId] = useState<string>('');

  // New contact form
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newChannel, setNewChannel] = useState('whatsapp');

  // Evidence capture & consent
  const [cameraOn, setCameraOn] = useState(false);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [message, setMessage] = useState('I need help checking what is in front of me.');
  const [shareLocation, setShareLocation] = useState(false);
  const [locationText, setLocationText] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [showConfirmPrompt, setShowConfirmPrompt] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [cRes, rRes] = await Promise.all([
        apiFetch('/api/helper/contacts'),
        apiFetch('/api/helper/requests'),
      ]);
      if (cRes.ok) {
        const cData = (await cRes.json()) as { contacts: TrustedContact[] };
        setContacts(cData.contacts ?? []);
        if (!selectedContactId && cData.contacts.length > 0) {
          setSelectedContactId(cData.contacts[0].id);
        }
      }
      if (rRes.ok) {
        const rData = (await rRes.json()) as { requests: HelperRequestRecord[] };
        setRequests(rData.requests ?? []);
      }
    } catch {
      // ignore if backend offline
    }
  }, [selectedContactId]);

  useEffect(() => {
    void loadData();
    const detach = attachCameraBackgroundRelease(() => {
      stopCameraStream(streamRef.current, videoRef.current);
      streamRef.current = null;
      setCameraOn(false);
    });
    return () => {
      detach();
      stopCameraStream(streamRef.current, videoRef.current);
    };
  }, [loadData]);

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/helper/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName.trim(),
          phone: newPhone.trim(),
          email: newEmail.trim(),
          channel: newChannel,
        }),
      });
      if (!res.ok) throw new Error('Could not save contact');
      const created = (await res.json()) as TrustedContact;
      setContacts((prev) => [created, ...prev]);
      setSelectedContactId(created.id);
      setNewName('');
      setNewPhone('');
      setNewEmail('');
    } catch {
      setErrorMsg('Failed to add trusted contact.');
    }
  };

  const handleDeleteContact = async (id: string) => {
    try {
      const res = await apiFetch(`/api/helper/contacts/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setContacts((prev) => prev.filter((c) => c.id !== id));
      }
    } catch {
      // ignore
    }
  };

  const startCam = async () => {
    setErrorMsg(null);
    try {
      stopCameraStream(streamRef.current, videoRef.current);
      const stream = await openCameraStream('environment', () => {
        stopCameraStream(streamRef.current, videoRef.current);
        streamRef.current = null;
        setCameraOn(false);
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraOn(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Camera error');
    }
  };

  const captureEvidence = () => {
    if (!videoRef.current || !cameraOn) return;
    const url = captureVideoDataUrl(videoRef.current, canvasRef.current, 640, 0.78);
    if (url) {
      setSnapshotUrl(url);
      stopCameraStream(streamRef.current, videoRef.current);
      streamRef.current = null;
      setCameraOn(false);
    }
  };

  const requestLocationOptIn = (checked: boolean) => {
    setShareLocation(checked);
    if (!checked) {
      setLocationText('');
      return;
    }
    if (!navigator.geolocation) {
      setLocationText('Geolocation unavailable in this browser');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocationText(`${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`);
      },
      () => {
        setLocationText('Location permission declined');
      },
      { timeout: 8000 }
    );
  };

  const selectedContact = contacts.find((c) => c.id === selectedContactId) ?? null;

  const beginConfirmation = () => {
    unlockSpeech();
    if (!selectedContact) {
      setErrorMsg('Add and select a trusted contact first.');
      return;
    }
    setErrorMsg(null);
    setConfirmed(false);
    setShowConfirmPrompt(true);
    speak(`Would you like to share the current request with ${selectedContact.name}? Please confirm.`);
  };

  const confirmAndShare = async () => {
    if (!selectedContact || !confirmed) return;
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/helper/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: selectedContact.id,
          contact_name: selectedContact.name,
          message: message.trim(),
          location_text: shareLocation ? locationText : '',
          has_snapshot: Boolean(snapshotUrl),
          confirmed: true,
        }),
      });
      if (!res.ok) throw new Error('Request failed');
      const data = (await res.json()) as { request: HelperRequestRecord };
      setRequests((prev) => [data.request, ...prev]);
      setShowConfirmPrompt(false);

      const fullText = [
        `NaviVision Helper Request for ${selectedContact.name}:`,
        message.trim(),
        shareLocation && locationText ? `Location: https://maps.google.com/?q=${encodeURIComponent(locationText)}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      // Use supported sharing method
      if (navigator.share) {
        await navigator.share({ title: 'NaviVision Assistance Request', text: fullText }).catch(() => {});
      } else if (selectedContact.channel === 'email' && selectedContact.email) {
        window.open(`mailto:${encodeURIComponent(selectedContact.email)}?subject=${encodeURIComponent('NaviVision Assistance Request')}&body=${encodeURIComponent(fullText)}`, '_blank');
      } else if (selectedContact.phone) {
        const digits = selectedContact.phone.replace(/[^\d+]/g, '');
        window.open(`https://wa.me/${digits.replace(/^\+/, '')}?text=${encodeURIComponent(fullText)}`, '_blank');
      }

      const okMsg = `Assistance request prepared for ${selectedContact.name}.`;
      setStatusMsg(okMsg);
      speak(okMsg);
    } catch {
      setErrorMsg('Failed to prepare helper request.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/10 bg-[#111622] px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-orange-400">
            Human Assistance Module
          </p>
          <h3 className="text-xl font-bold text-white mt-0.5">Ask My Helper</h3>
          <p className="text-xs sm:text-sm text-slate-400">
            Capture an image, preview it, and share with a trusted contact only after your explicit confirmation.
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-[#161c28] border border-white/10 text-emerald-300">
          <ShieldCheck className="w-3.5 h-3.5" /> Explicit confirmation required · No silent uploads
        </span>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      <div className="grid lg:grid-cols-[1fr_380px] gap-4 items-start">
        {/* Left: Evidence Capture & Share */}
        <section className="rounded-2xl border border-white/10 bg-[#111622] p-4 space-y-4">
          <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">
            1. Capture &amp; Preview Evidence
          </h4>

          <div className="relative rounded-xl overflow-hidden border border-white/10 bg-[#080b10] aspect-video">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-contain ${cameraOn ? 'block' : 'hidden'}`}
            />
            {!cameraOn && snapshotUrl && (
              <img src={snapshotUrl} alt="Captured evidence preview" className="w-full h-full object-contain" />
            )}
            {!cameraOn && !snapshotUrl && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-4">
                <p className="text-xs text-slate-400 mb-3">Optional: capture a single photo to preview before sharing.</p>
                <button
                  type="button"
                  onClick={() => void startCam()}
                  className="px-4 py-2 rounded-xl bg-orange-500 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4" /> Open Camera
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {cameraOn && (
              <>
                <button
                  type="button"
                  onClick={captureEvidence}
                  className="px-4 py-2 rounded-xl bg-orange-500 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4" /> Capture Photo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopCameraStream(streamRef.current, videoRef.current);
                    streamRef.current = null;
                    setCameraOn(false);
                  }}
                  className="px-3 py-2 rounded-xl bg-[#161c28] border border-white/10 text-xs inline-flex items-center gap-1"
                >
                  <Square className="w-3.5 h-3.5" /> Cancel
                </button>
              </>
            )}
            {snapshotUrl && (
              <button
                type="button"
                onClick={() => setSnapshotUrl(null)}
                className="px-3 py-2 rounded-xl bg-[#161c28] border border-white/10 text-xs text-rose-300"
              >
                Remove Snapshot
              </button>
            )}
          </div>

          <div className="space-y-3 pt-2 border-t border-white/[0.07]">
            <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">
              2. Compose Assistance Request
            </h4>

            <select
              value={selectedContactId}
              onChange={(e) => setSelectedContactId(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl bg-[#0b0e14] border border-white/10 text-sm"
            >
              {contacts.length === 0 ? (
                <option value="">No trusted contacts added yet</option>
              ) : (
                contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.channel}{c.phone ? ` · ${c.phone}` : c.email ? ` · ${c.email}` : ''})
                  </option>
                ))
              )}
            </select>

            <textarea
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Describe what you need help with..."
              className="w-full px-3 py-2.5 rounded-xl bg-[#0b0e14] border border-white/10 text-sm"
            />

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={shareLocation}
                onChange={(e) => requestLocationOptIn(e.target.checked)}
                className="accent-orange-500"
              />
              <MapPin className="w-3.5 h-3.5 text-orange-400" />
              Optionally include my current location {locationText ? `(${locationText})` : ''}
            </label>

            <button
              type="button"
              onClick={beginConfirmation}
              className="w-full py-3 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-2"
            >
              <Share2 className="w-4 h-4" /> Ask My Helper
            </button>
          </div>

          {showConfirmPrompt && selectedContact && (
            <div className="rounded-xl border border-orange-500/50 bg-orange-500/10 p-4 space-y-3">
              <p className="text-sm font-semibold text-white">
                Confirm sharing with {selectedContact.name}?
              </p>
              <p className="text-xs text-slate-300">
                Includes message{snapshotUrl ? ', captured snapshot preview' : ''}{shareLocation && locationText ? `, and location (${locationText})` : ''}.
              </p>
              <label className="flex items-center gap-2 text-xs text-orange-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="accent-orange-500"
                />
                Yes, I approve sharing this request with {selectedContact.name}.
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!confirmed}
                  onClick={() => void confirmAndShare()}
                  className="px-4 py-2 rounded-lg bg-orange-500 disabled:opacity-40 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" /> Confirm &amp; Share
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfirmPrompt(false)}
                  className="px-4 py-2 rounded-lg bg-[#161c28] border border-white/10 text-xs"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Right: Trusted Contacts & History */}
        <aside className="space-y-4">
          <form onSubmit={handleAddContact} className="rounded-2xl border border-white/10 bg-[#111622] p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">
              Trusted Contacts
            </h4>
            <input
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Contact name"
              className="w-full px-3 py-2 rounded-xl bg-[#0b0e14] border border-white/10 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="Phone (+91...)"
                className="px-3 py-2 rounded-xl bg-[#0b0e14] border border-white/10 text-xs"
              />
              <input
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="Email (optional)"
                className="px-3 py-2 rounded-xl bg-[#0b0e14] border border-white/10 text-xs"
              />
            </div>
            <div className="flex gap-2">
              <select
                value={newChannel}
                onChange={(e) => setNewChannel(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#0b0e14] border border-white/10 text-xs"
              >
                <option value="whatsapp">WhatsApp</option>
                <option value="email">Email</option>
                <option value="share">System Share</option>
              </select>
              <button
                type="submit"
                className="flex-1 py-2 rounded-xl bg-orange-500 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5" /> Add Contact
              </button>
            </div>

            {contacts.length > 0 && (
              <ul className="space-y-1.5 pt-2 border-t border-white/[0.07]">
                {contacts.map((c) => (
                  <li key={c.id} className="flex items-center justify-between text-xs bg-[#161c28] rounded-lg px-3 py-2">
                    <span className="truncate">
                      <strong className="text-white">{c.name}</strong>{' '}
                      <span className="text-slate-400">({c.phone || c.email || c.channel})</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDeleteContact(c.id)}
                      className="text-slate-400 hover:text-rose-400 p-1"
                      aria-label={`Remove ${c.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </form>

          <div className="rounded-2xl border border-white/10 bg-[#111622] p-4 space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">
              Request Status Log
            </h4>
            {requests.length === 0 ? (
              <p className="text-xs text-slate-500">No assistance requests sent yet.</p>
            ) : (
              <ul className="space-y-2 max-h-56 overflow-y-auto">
                {requests.map((r) => (
                  <li key={r.id} className="rounded-lg bg-[#0b0e14] border border-white/[0.06] p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <strong className="text-white">{r.contact_name}</strong>
                      <span className="text-[10px] uppercase px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                        {r.status}
                      </span>
                    </div>
                    <p className="text-slate-300">{r.message}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
