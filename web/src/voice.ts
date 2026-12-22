import { useEffect, useRef, useState } from "react";

// Not in TypeScript's DOM library yet, and Chrome still uses the prefixed name.
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
}
const Recognizer = ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) as (new () => Recognition) | undefined;

/** Speech goes into the text box, not straight to Genie, so the user can fix a misheard word first. */
export function useVoice(onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const current = useRef<Recognition | null>(null);

  const stop = () => {
    // Late results must not refill a box that was just sent.
    if (current.current) current.current.onresult = () => {};
    current.current?.stop();
  };
  useEffect(() => stop, []);

  const toggle = () => {
    if (listening) return current.current?.stop();
    if (!Recognizer) return;
    const recognition = new Recognizer();
    recognition.lang = navigator.language.startsWith("hi") ? "hi-IN" : "en-IN";
    recognition.interimResults = true;
    recognition.onresult = (e) => onText(Array.from(e.results, (r) => r[0]!.transcript).join(""));
    recognition.onerror = (e) => {
      if (e.error === "not-allowed") setError("Allow the microphone in your browser to speak to Genie.");
      else if (e.error !== "aborted" && e.error !== "no-speech") setError("Could not hear that. Please type instead.");
    };
    recognition.onend = () => setListening(false);
    current.current = recognition;
    setError("");
    setListening(true);
    recognition.start();
  };

  return { supported: Recognizer !== undefined, listening, error, toggle, stop };
}
