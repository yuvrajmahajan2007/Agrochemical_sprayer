import { useCallback, useEffect, useRef, useState } from 'react';
import {
  NETWORK_ERROR_HINT,
  createSpeechRecognition,
  formatMicErrorMessage,
  getStoredVoiceLang,
  isEmergencyStopCommand,
  isSpeechRecognitionSupported,
  matchesWakeWord,
  playWakeChime,
  sendKrishnaMessage,
  speakText,
  stopVoiceSpeech,
} from '../utils/krishnaAssistant.js';

export default function KrishnaOrb({ context = {}, onAction }) {
  const [orbState, setOrbState] = useState('idle'); // 'idle' | 'listening' | 'thinking' | 'speaking'
  const [alwaysOn, setAlwaysOn] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [reply, setReply] = useState('');
  const [safetyBlocked, setSafetyBlocked] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [textInput, setTextInput] = useState('');

  const supported = isSpeechRecognitionSupported();
  const recognitionRef = useRef(null);
  const alwaysOnRef = useRef(false);
  const awaitingCommandRef = useRef(false);
  const processingRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const restartLoopRef = useRef(null);
  const networkErrorsRef = useRef(0);
  const backoffTimerRef = useRef(null);
  const contextRef = useRef(context);
  const onActionRef = useRef(onAction);

  useEffect(() => {
    alwaysOnRef.current = alwaysOn;
  }, [alwaysOn]);

  useEffect(() => {
    contextRef.current = context;
  }, [context]);

  useEffect(() => {
    onActionRef.current = onAction;
  }, [onAction]);

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore stop errors
      }
      recognitionRef.current = null;
    }
  }, []);

  const handleUtterance = useCallback(async (rawText) => {
    const cleaned = String(rawText || '').trim();
    if (!cleaned || processingRef.current) return;

    const lang = getStoredVoiceLang();
    setExpanded(true);
    setTranscript(cleaned);
    setErrorMsg('');
    setSafetyBlocked(false);

    // Instant zero-latency emergency stop
    if (isEmergencyStopCommand(cleaned)) {
      stopVoiceSpeech();
      stopListening();
      if (onActionRef.current) onActionRef.current('ROVER_STOP');
      const stopMsg =
        lang === 'mr-IN'
          ? 'रोव्हर लगेच थांबवला आहे!'
          : lang === 'hi-IN'
          ? 'रोवर तुरंत रोक दिया गया है!'
          : 'Emergency stop! Rover halted.';
      setReply(stopMsg);
      setOrbState('speaking');
      isSpeakingRef.current = true;
      speakText(stopMsg, lang, {
        muted: false,
        onEnd: () => {
          isSpeakingRef.current = false;
          setOrbState('idle');
          if (alwaysOnRef.current && restartLoopRef.current) {
            setTimeout(() => restartLoopRef.current?.(), 250);
          }
        },
      });
      return;
    }

    processingRef.current = true;
    setOrbState('thinking');

    try {
      const res = await sendKrishnaMessage(cleaned, lang, contextRef.current);
      setReply(res.reply);
      setSafetyBlocked(res.safetyBlocked);
      if (res.action && res.action !== 'NONE' && onActionRef.current) {
        onActionRef.current(res.action);
      }
      // Echo Guard: pause SpeechRecognition while Krishna is speaking
      stopListening();
      setOrbState('speaking');
      isSpeakingRef.current = true;
      speakText(res.reply, lang, {
        muted: false,
        onEnd: () => {
          isSpeakingRef.current = false;
          setOrbState('idle');
          processingRef.current = false;
          if (alwaysOnRef.current && restartLoopRef.current) {
            setTimeout(() => restartLoopRef.current?.(), 250);
          }
        },
      });
    } catch {
      const fallback =
        lang === 'mr-IN'
          ? 'सध्या कृष्णा सर्व्हरशी संपर्क होऊ शकला नाही.'
          : lang === 'hi-IN'
          ? 'अभी कृष्णा सर्वर से संपर्क नहीं हो सका।'
          : 'Could not reach Krishna AI right now.';
      setErrorMsg(fallback);
      setReply(fallback);
      isSpeakingRef.current = false;
      setOrbState('idle');
      processingRef.current = false;
      if (alwaysOnRef.current && restartLoopRef.current) {
        setTimeout(() => restartLoopRef.current?.(), 250);
      }
    }
  }, [stopListening]);

  const startSingleListen = useCallback(() => {
    if (!supported) {
      setExpanded(true);
      setErrorMsg('Voice recognition is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    stopVoiceSpeech();
    stopListening();

    const lang = getStoredVoiceLang();
    const rec = createSpeechRecognition(lang, false);
    if (!rec) return;

    let finalSpoken = '';
    setExpanded(true);
    setErrorMsg('');
    setTranscript('');
    setOrbState('listening');

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          finalSpoken += ` ${piece}`;
        } else {
          interim += piece;
        }
      }
      setTranscript((finalSpoken + ' ' + interim).trim());
    };

    rec.onerror = (event) => {
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        setErrorMsg(formatMicErrorMessage(event.error));
      }
      setOrbState('idle');
    };

    rec.onend = () => {
      recognitionRef.current = null;
      const toSend = finalSpoken.trim();
      if (toSend) {
        handleUtterance(toSend);
      } else {
        setOrbState('idle');
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      setOrbState('idle');
    }
  }, [supported, stopListening, handleUtterance]);

  // Continuous Always-On Wake Word loop ("Krishna")
  useEffect(() => {
    if (!alwaysOn || !supported) {
      awaitingCommandRef.current = false;
      restartLoopRef.current = null;
      return;
    }

    let cancelled = false;
    networkErrorsRef.current = 0;

    const startLoop = () => {
      if (cancelled || !alwaysOnRef.current || isSpeakingRef.current || processingRef.current) {
        return;
      }
      stopListening();
      const lang = getStoredVoiceLang();
      const rec = createSpeechRecognition(lang, true);
      if (!rec) return;

      let hadNetworkError = false;

      rec.onresult = (event) => {
        networkErrorsRef.current = 0;
        if (isSpeakingRef.current) return;
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const text = (event.results[i][0]?.transcript || '').trim();
          const isFinal = event.results[i].isFinal;
          if (!text) continue;

          // Instant emergency stop even during wake-word standby
          if (isEmergencyStopCommand(text) && isFinal) {
            handleUtterance(text);
            awaitingCommandRef.current = false;
            return;
          }

          if (awaitingCommandRef.current) {
            setTranscript(text);
            if (isFinal) {
              awaitingCommandRef.current = false;
              handleUtterance(text);
            }
          } else {
            const wake = matchesWakeWord(text);
            if (wake.matched) {
              playWakeChime();
              setExpanded(true);
              setOrbState('listening');
              if (wake.remainder && isFinal) {
                awaitingCommandRef.current = false;
                handleUtterance(wake.remainder);
              } else {
                setTranscript(wake.remainder || 'Listening...');
                awaitingCommandRef.current = true;
              }
            }
          }
        }
      };

      rec.onerror = (event) => {
        if (event.error === 'network') {
          hadNetworkError = true;
          networkErrorsRef.current += 1;
          setErrorMsg(NETWORK_ERROR_HINT);
          if (networkErrorsRef.current >= 2) {
            setExpanded(true);
            setAlwaysOn(false);
            setOrbState('idle');
          }
        }
      };

      rec.onend = () => {
        if (cancelled || !alwaysOnRef.current || isSpeakingRef.current || processingRef.current) {
          return;
        }
        if (hadNetworkError && networkErrorsRef.current >= 2) {
          return;
        }
        const delayMs = hadNetworkError ? 3000 : 300;
        if (backoffTimerRef.current) clearTimeout(backoffTimerRef.current);
        backoffTimerRef.current = setTimeout(startLoop, delayMs);
      };

      recognitionRef.current = rec;
      try {
        rec.start();
      } catch {
        if (backoffTimerRef.current) clearTimeout(backoffTimerRef.current);
        backoffTimerRef.current = setTimeout(startLoop, 500);
      }
    };

    restartLoopRef.current = startLoop;
    startLoop();

    return () => {
      cancelled = true;
      restartLoopRef.current = null;
      if (backoffTimerRef.current) {
        clearTimeout(backoffTimerRef.current);
        backoffTimerRef.current = null;
      }
      stopListening();
    };
  }, [alwaysOn, supported, stopListening, handleUtterance]);

  useEffect(() => {
    return () => {
      stopListening();
    };
  }, [stopListening]);

  const orbClasses =
    orbState === 'listening'
      ? 'from-cyan-400 via-emerald-400 to-teal-500 shadow-[0_0_28px_rgba(34,211,238,0.65)] scale-105'
      : orbState === 'thinking'
      ? 'from-amber-400 via-cyan-400 to-emerald-500 shadow-[0_0_28px_rgba(251,191,36,0.55)] animate-pulse'
      : orbState === 'speaking'
      ? 'from-emerald-400 via-teal-400 to-cyan-400 shadow-[0_0_30px_rgba(52,211,153,0.75)]'
      : 'from-emerald-500 via-teal-500 to-cyan-500 shadow-[0_0_20px_rgba(16,185,129,0.45)] hover:shadow-[0_0_28px_rgba(34,211,238,0.6)]';

  return (
    <div className="fixed bottom-5 right-5 z-[1000] flex flex-col items-end gap-2.5">
      {/* Compact Floating Bubble */}
      {expanded && (
        <div className="w-72 sm:w-80 bg-slate-900/95 backdrop-blur-xl border border-slate-700/80 rounded-2xl p-3.5 shadow-2xl text-xs space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  orbState === 'listening'
                    ? 'bg-cyan-400 animate-ping'
                    : orbState === 'thinking'
                    ? 'bg-amber-400 animate-pulse'
                    : orbState === 'speaking'
                    ? 'bg-emerald-400 animate-pulse'
                    : 'bg-emerald-500'
                }`}
              />
              <span className="font-bold text-white tracking-wide">Krishna Voice AI</span>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="text-slate-400 hover:text-white text-sm leading-none px-1"
              title="Close bubble"
            >
              ×
            </button>
          </div>

          {/* Always-On Wake Word Toggle Pill */}
          <button
            type="button"
            onClick={() => {
              if (!supported) {
                setErrorMsg('Voice recognition is not supported in this browser.');
                return;
              }
              setAlwaysOn((prev) => !prev);
            }}
            className={`w-full px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-between transition ${
              alwaysOn
                ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            <span>Wake on &ldquo;Krishna&rdquo;</span>
            <span className={alwaysOn ? 'text-cyan-300 font-bold' : 'text-slate-500'}>
              {alwaysOn ? 'ON' : 'OFF'}
            </span>
          </button>

          {alwaysOn && orbState === 'idle' && (
            <p className="text-[11px] text-cyan-300/90 text-center">
              Say &ldquo;Krishna&rdquo; to wake
            </p>
          )}

          {!supported && (
            <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
              Speech recognition is unavailable in this browser. Please use Chrome or Edge for Krishna Voice AI.
            </p>
          )}

          {transcript && (
            <div className="bg-slate-800/90 border border-slate-700/70 rounded-xl px-2.5 py-2 text-slate-200">
              <span className="text-[10px] uppercase tracking-wider text-cyan-300 font-semibold block mb-0.5">
                You
              </span>
              {transcript}
            </div>
          )}

          {reply && (
            <div
              className={`rounded-xl px-2.5 py-2 border ${
                safetyBlocked
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-100'
                  : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-100'
              }`}
            >
              <span
                className={`text-[10px] uppercase tracking-wider font-semibold block mb-0.5 ${
                  safetyBlocked ? 'text-amber-300' : 'text-emerald-300'
                }`}
              >
                Krishna {safetyBlocked ? '· Safety Lockout' : ''}
              </span>
              {reply}
            </div>
          )}

          {errorMsg && <p className="text-[11px] text-rose-300">{errorMsg}</p>}

          {/* Quick Text Input Fallback */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const msg = textInput.trim();
              if (!msg || orbState === 'thinking') return;
              setTextInput('');
              handleUtterance(msg);
            }}
            className="flex items-center gap-1.5 pt-1 border-t border-slate-800"
          >
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder="Ask Krishna..."
              className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-800/90 border border-slate-700 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              disabled={!textInput.trim() || orbState === 'thinking'}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white transition"
            >
              Send
            </button>
          </form>
        </div>
      )}

      {/* Glowing Floating Orb Button */}
      <button
        type="button"
        onClick={() => {
          if (orbState === 'listening') {
            stopListening();
            setOrbState('idle');
          } else {
            startSingleListen();
          }
        }}
        className={`relative w-14 h-14 rounded-full bg-gradient-to-br ${orbClasses} flex items-center justify-center text-slate-950 transition-all duration-300 focus:outline-none`}
        title="Talk to Krishna Voice AI (Push-to-Talk)"
        aria-label="Talk to Krishna Voice AI"
      >
        {/* Listening Waveform Ring */}
        {orbState === 'listening' && (
          <span className="absolute inset-0 rounded-full border-2 border-cyan-300 animate-ping opacity-70" />
        )}
        {/* Thinking Spinning Ring */}
        {orbState === 'thinking' && (
          <span className="absolute -inset-1 rounded-full border-2 border-dashed border-amber-300 animate-spin" />
        )}
        {/* Speaking Audio Bars */}
        {orbState === 'speaking' ? (
          <span className="flex items-end gap-0.5 h-5">
            <span className="w-1 bg-slate-950 rounded-full h-3 animate-bounce" />
            <span className="w-1 bg-slate-950 rounded-full h-5 animate-pulse" />
            <span className="w-1 bg-slate-950 rounded-full h-2.5 animate-bounce" />
          </span>
        ) : (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="currentColor"
            className="w-6 h-6"
          >
            <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z" />
            <path d="M19 11a1 1 0 1 0-2 0 5 5 0 0 1-10 0 1 1 0 1 0-2 0 7 7 0 0 0 6 6.93V21H8a1 1 0 1 0 0 2h8a1 1 0 1 0 0-2h-3v-3.07A7 7 0 0 0 19 11Z" />
          </svg>
        )}
      </button>
    </div>
  );
}
