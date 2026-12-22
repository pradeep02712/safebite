import { useEffect, useRef, useState } from "react";
import { languageOf, speakable } from "./speakable.ts";

const KEY = "read-aloud";
const supported = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

/** Storage can be blocked, for example in private windows. The choice then lasts until the page is closed. */
const remembered = (): boolean => {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
};

/** Reads Genie's replies aloud, once the user has turned it on. */
export function useSpeech() {
  const [on, setOn] = useState(() => supported && remembered());
  // A reply can finish long after it was asked for, so the choice is read at that moment.
  const now = useRef(on);

  const stop = () => {
    if (supported) speechSynthesis.cancel();
  };
  useEffect(() => stop, []);

  const say = (text: string) => {
    if (!now.current) return;
    stop();
    const voices = speechSynthesis.getVoices();
    for (const sentence of speakable(text)) {
      const part = new SpeechSynthesisUtterance(sentence);
      part.lang = languageOf(sentence);
      const voice = voices.find((v) => v.lang.replace("_", "-") === part.lang);
      if (voice) part.voice = voice;
      speechSynthesis.speak(part);
    }
  };

  const toggle = () => {
    now.current = !now.current;
    setOn(now.current);
    try {
      localStorage.setItem(KEY, now.current ? "on" : "off");
    } catch {
      // See `remembered`.
    }
    // Phones allow speech only after it has started once from a tap, and it shows how loud it will be.
    if (now.current) say("I will read my replies aloud.");
    else stop();
  };

  return { supported, on, say, stop, toggle };
}
