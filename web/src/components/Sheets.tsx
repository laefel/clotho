import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../api';
import { useApp } from '../context';
import { Mic } from './Icons';

function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={label} className="sheet">
        {children}
      </div>
    </div>
  );
}

// Minimal typing for the Web Speech API, which TypeScript's DOM lib doesn't ship.
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
}

function speechRecognition(): (new () => Recognition) | undefined {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const Ctor = speechRecognition();
  const toggle = () => {
    if (!Ctor) return;
    if (listening) {
      rec.current?.stop();
      return;
    }
    const r = new Ctor();
    r.lang = navigator.language || 'en-US';
    r.interimResults = false;
    r.onresult = (e) => {
      const text = Array.from(e.results)
        .map((res) => res[0]?.transcript ?? '')
        .join(' ')
        .trim();
      if (text) onText(text);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
    setListening(true);
    r.start();
  };
  return { supported: !!Ctor, listening, toggle };
}

const NOTE_CHIPS = ['More like this one', 'Too polished', 'Older recordings', 'More guitar', 'Less vocals'];

export function NoteSheet({
  target,
  onClose,
  onSaved,
}: {
  target: { threadId: number; threadName: string; trackId?: string | null; trackName?: string };
  onClose: () => void;
  onSaved: () => void;
}) {
  const { fail } = useApp();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const append = (s: string) => setText((cur) => (cur ? `${cur}, ${s.charAt(0).toLowerCase()}${s.slice(1)}` : s));
  const dictation = useDictation((spoken) => setText((cur) => (cur ? `${cur} ${spoken}` : spoken)));

  const save = async () => {
    if (!text.trim()) return onClose();
    setSaving(true);
    try {
      await api.addNote(target.threadId, text, target.trackId ?? null);
      onSaved();
    } catch (err) {
      fail(err);
      setSaving(false);
    }
  };

  return (
    <Sheet label="Add a note" onClose={onClose}>
      <span className="display" style={{ fontSize: 28, lineHeight: 1.1 }}>
        Note for {target.threadName}
      </span>
      <span style={{ fontSize: 14, color: 'var(--muted)' }}>
        Steers this thread and every branch under it.{target.trackName ? ` Now playing: ${target.trackName}.` : ''}
      </span>
      <div className="chips">
        {NOTE_CHIPS.map((c) => (
          <button key={c} className="chip" onClick={() => append(c)}>
            {c}
          </button>
        ))}
      </div>
      <label htmlFor="note-box" style={{ fontSize: 13, fontWeight: 700 }}>
        Your note
      </label>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <textarea id="note-box" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. more organ, less polished production" />
        {dictation.supported && (
          <button
            className="icon-btn"
            style={{ width: 48, height: 48, border: '2px solid var(--ink)', background: dictation.listening ? 'var(--yellow)' : 'var(--paper)' }}
            aria-label={dictation.listening ? 'Stop dictating' : 'Dictate note'}
            aria-pressed={dictation.listening}
            onClick={dictation.toggle}
          >
            <Mic />
          </button>
        )}
      </div>
      <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-pink" disabled={saving} onClick={save}>
          Save note
        </button>
      </div>
    </Sheet>
  );
}

const SEED_EXAMPLES = ['make me a cumbia playlist', 'Ethio-jazz', '80s Japanese city pop', 'Brazilian tropicália', 'early Detroit techno'];

export function SeedSheet({ onClose, onStarted }: { onClose: () => void; onStarted: (threadId: number) => void }) {
  const { fail } = useApp();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const dictation = useDictation((spoken) => setText(spoken));

  const start = async () => {
    if (!text.trim()) return;
    setSaving(true);
    try {
      const { threadId } = await api.startSeed(text);
      onStarted(threadId);
    } catch (err) {
      fail(err);
      setSaving(false);
    }
  };

  return (
    <Sheet label="Start a seed" onClose={onClose}>
      <span className="display" style={{ fontSize: 28, lineHeight: 1.1 }}>
        What do you want to explore?
      </span>
      <span style={{ fontSize: 14, color: 'var(--muted)' }}>Clotho makes a first round that maps the territory. Rate it, and threads grow from your likes.</span>
      <div className="chips">
        {SEED_EXAMPLES.map((c) => (
          <button key={c} className="chip" onClick={() => setText(c)}>
            {c}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <textarea
          aria-label="Seed request"
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void start();
            }
          }}
          placeholder="e.g. make me a cumbia playlist"
          autoFocus
        />
        {dictation.supported && (
          <button
            className="icon-btn"
            style={{ width: 48, height: 48, border: '2px solid var(--ink)', background: dictation.listening ? 'var(--yellow)' : 'var(--paper)' }}
            aria-label={dictation.listening ? 'Stop dictating' : 'Dictate request'}
            aria-pressed={dictation.listening}
            onClick={dictation.toggle}
          >
            <Mic />
          </button>
        )}
      </div>
      <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={saving || !text.trim()} onClick={start}>
          Start
        </button>
      </div>
    </Sheet>
  );
}
