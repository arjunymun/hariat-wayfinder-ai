import { useCallback, useEffect, useRef, useState } from "react";

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

/**
 * Web Speech STT + TTS Voice Agent Hook (Capability C).
 * Includes barge-in interruption (cancels active TTS the moment the user taps mic),
 * noisy/empty input handling, and safe fallback notice for unsupported browsers.
 */
export function useVoiceAgent(onTranscript: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    setSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
  }, []);

  const stopSpeaking = useCallback(() => {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
    }
  }, []);

  const speak = useCallback(
    (text: string) => {
      if (!("speechSynthesis" in window)) return;
      stopSpeaking();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.02;
      utter.pitch = 1.0;
      utter.onstart = () => setSpeaking(true);
      utter.onend = () => setSpeaking(false);
      utter.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(utter);
    },
    [stopSpeaking],
  );

  const toggleListening = useCallback(() => {
    setVoiceError(null);
    // Barge-in: immediately interrupt active TTS playback
    stopSpeaking();

    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) {
      setVoiceError("Voice input is unavailable in this browser. Use text entry below.");
      return;
    }

    try {
      const rec = new Ctor();
      rec.lang = "en-CA";
      rec.interimResults = false;
      rec.continuous = false;
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript?.trim() ?? "";
        if (transcript.length < 2) {
          setVoiceError("Could not hear clearly. Please repeat or type your request.");
          return;
        }
        onTranscript(transcript);
      };
      rec.onerror = (ev) => {
        setVoiceError(
          ev.error === "not-allowed"
            ? "Microphone permission denied. Use touch/text entry instead."
            : `Voice recognition stopped (${ev.error}).`,
        );
        setListening(false);
      };
      rec.onend = () => setListening(false);
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setVoiceError("Unable to start microphone. Use text entry below.");
      setListening(false);
    }
  }, [listening, onTranscript, stopSpeaking]);

  return { supported, listening, speaking, voiceError, toggleListening, speak, stopSpeaking };
}
