import { apiFetch } from '../api.js';
import { getStoredVoiceLang, speakText, stopVoiceSpeech } from './voiceAssistant.js';

const WAKE_WORD_PATTERNS = [
  'krishna',
  'krushna',
  'krish',
  'कृष्णा',
  'कृष्ण',
];

const EMERGENCY_STOP_PATTERNS = [
  'emergency stop',
  'stop',
  'ruk ja',
  'ruk',
  'band kar',
  'थांब',
  'रुको',
  'बंद कर',
];

export const NETWORK_ERROR_HINT =
  'Speech service unreachable (use Chrome/Edge with internet, or type below).';

export function formatMicErrorMessage(errorCode) {
  if (errorCode === 'network') return NETWORK_ERROR_HINT;
  return `Mic error: ${errorCode}`;
}

export function isSpeechRecognitionSupported() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function createSpeechRecognition(lang = getStoredVoiceLang(), continuous = false) {
  if (!isSpeechRecognitionSupported()) return null;
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const rec = new SpeechRec();
  rec.lang = lang || 'mr-IN';
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.continuous = continuous;
  return rec;
}

export function matchesWakeWord(transcript) {
  const lower = String(transcript || '').toLowerCase().trim();
  if (!lower) return { matched: false, remainder: '' };
  for (const phrase of WAKE_WORD_PATTERNS) {
    const idx = lower.indexOf(phrase);
    if (idx !== -1) {
      const remainder = transcript
        .slice(idx + phrase.length)
        .replace(/^[,.\s!?-]+/, '')
        .trim();
      return { matched: true, remainder };
    }
  }
  return { matched: false, remainder: '' };
}

export function isEmergencyStopCommand(transcript) {
  const lower = String(transcript || '').toLowerCase().trim();
  if (!lower) return false;
  return EMERGENCY_STOP_PATTERNS.some((kw) => lower.includes(kw));
}

export function playWakeChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(990, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 350);
  } catch {
    // ignore audio context errors on restricted devices
  }
}

export async function sendKrishnaMessage(message, lang = getStoredVoiceLang(), context = {}) {
  const data = await apiFetch('/api/krishna/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, lang, context }),
  });
  return {
    reply: data?.reply || 'Command received.',
    action: data?.action || 'NONE',
    safetyBlocked: Boolean(data?.safety_blocked),
  };
}

export { speakText, stopVoiceSpeech, getStoredVoiceLang };
