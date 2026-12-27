import { getLocale } from "../i18n";
import type { Locale } from "../i18n";

export type TtsRate = 0.8 | 1 | 1.25 | 1.5;
export type TtsState = "idle" | "playing" | "paused";

type SpeechSynth = Pick<SpeechSynthesis, "speak" | "cancel" | "pause" | "resume">;
type UtteranceCtor = new (text: string) => SpeechSynthesisUtterance;

function getSynth(): SpeechSynth | null {
  const g = globalThis as unknown as { speechSynthesis?: SpeechSynth };
  if (g.speechSynthesis) return g.speechSynthesis;
  if (typeof window !== "undefined") {
    const w = window as unknown as { speechSynthesis?: SpeechSynth };
    if (w.speechSynthesis) return w.speechSynthesis;
  }
  return null;
}

function getUtteranceCtor(): UtteranceCtor | null {
  const g = globalThis as unknown as { SpeechSynthesisUtterance?: UtteranceCtor };
  if (typeof g.SpeechSynthesisUtterance === "function") return g.SpeechSynthesisUtterance;
  if (typeof window !== "undefined") {
    const w = window as unknown as { SpeechSynthesisUtterance?: UtteranceCtor };
    if (typeof w.SpeechSynthesisUtterance === "function") return w.SpeechSynthesisUtterance;
  }
  return null;
}

/** Доступен ли Web Speech API в текущем окружении. */
export function isTtsAvailable(): boolean {
  return getSynth() !== null && getUtteranceCtor() !== null;
}

/** Определить язык озвучки по преобладанию кириллицы/латиницы; цифры → fallback. */
export function detectSpeechLang(text: string, fallback: Locale): "ru-RU" | "en-US" {
  const cyr = (text.match(/[А-Яа-яЁё]/g) || []).length;
  const lat = (text.match(/[A-Za-z]/g) || []).length;
  if (cyr > lat) return "ru-RU";
  if (lat > cyr) return "en-US";
  return fallback === "en" ? "en-US" : "ru-RU";
}

/** Убрать служебные символы разметки (°, ↳, #) и лишние пробелы, сохранив абзацы. */
export function cleanForSpeech(text: string): string {
  return String(text || "")
    .replace(/\u00a0/g, " ")
    .replace(/[↳°#]/g, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .trim();
}

/** Разбить текст на абзацы до разбиения на фрагменты (splitForSpeech склеивает переносы). */
export function speechParagraphs(text: string): string[] {
  return cleanForSpeech(text)
    .split("\n")
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
}

/** Разбить текст на фрагменты не длиннее `max`, не теряя слова. */
export function splitForSpeech(text: string, max = 200): string[] {
  const limit = Math.max(1, Math.floor(max));
  const clean = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return [];
  const chunks: string[] = [];
  let current = "";
  const flush = (): void => {
    if (current) {
      chunks.push(current);
      current = "";
    }
  };
  for (const word of clean.split(" ")) {
    if (word.length > limit) {
      flush();
      for (let i = 0; i < word.length; i += limit) chunks.push(word.slice(i, i + limit));
      continue;
    }
    if (!current) current = word;
    else if (current.length + 1 + word.length <= limit) current += " " + word;
    else {
      flush();
      current = word;
    }
  }
  flush();
  return chunks;
}

export interface TtsController {
  play(text: string): void;
  pause(): void;
  resume(): void;
  stop(): void;
  setRate(r: TtsRate): void;
}

export function createTts(
  onState: (s: TtsState) => void,
  onParagraph?: (index: number | null) => void,
): TtsController {
  let rate: TtsRate = 1;
  let state: TtsState = "idle";
  let generation = 0;
  let paragraphs: string[] = [];
  let chunks: string[] = [];
  /** Индекс абзаца для каждого фрагмента очереди. */
  let chunkParagraph: number[] = [];
  let index = 0;
  let current: SpeechSynthesisUtterance | null = null;
  let activeParagraph: number | null = null;

  const setState = (next: TtsState): void => {
    if (state === next) return;
    state = next;
    onState(next);
  };

  const setActiveParagraph = (next: number | null): void => {
    if (activeParagraph === next) return;
    activeParagraph = next;
    onParagraph?.(next);
  };

  const cancelSpeech = (): void => {
    const synth = getSynth();
    if (synth) {
      try {
        synth.cancel();
      } catch {
        // ignore
      }
    }
    current = null;
  };

  const finish = (): void => {
    paragraphs = [];
    chunks = [];
    chunkParagraph = [];
    index = 0;
    current = null;
    setActiveParagraph(null);
    setState("idle");
  };

  const speakAt = (): void => {
    const synth = getSynth();
    const Ctor = getUtteranceCtor();
    if (!synth || !Ctor || index >= chunks.length) {
      finish();
      return;
    }
    const gen = generation;
    const chunk = chunks[index];
    const paragraphIndex = chunkParagraph[index] ?? 0;
    setActiveParagraph(paragraphIndex);
    let utterance: SpeechSynthesisUtterance;
    try {
      utterance = new Ctor(chunk);
    } catch {
      finish();
      return;
    }
    const paragraphText = paragraphs[paragraphIndex] ?? chunk;
    utterance.lang = detectSpeechLang(paragraphText, getLocale());
    utterance.rate = rate;
    let settled = false;
    const advance = (): void => {
      if (settled) return;
      settled = true;
      if (gen !== generation) return;
      if (current === utterance) current = null;
      if (index + 1 >= chunks.length) {
        finish();
        return;
      }
      index++;
      speakAt();
    };
    utterance.onend = advance;
    utterance.onerror = advance;
    current = utterance;
    try {
      synth.speak(utterance);
    } catch {
      finish();
    }
  };

  const play = (text: string): void => {
    if (!getSynth() || !getUtteranceCtor()) return;
    const parts = speechParagraphs(text);
    generation++;
    cancelSpeech();
    paragraphs = parts;
    chunks = [];
    chunkParagraph = [];
    parts.forEach((paragraph, paragraphIndex) => {
      for (const chunk of splitForSpeech(paragraph)) {
        chunks.push(chunk);
        chunkParagraph.push(paragraphIndex);
      }
    });
    index = 0;
    const previousActive = activeParagraph;
    activeParagraph = null;
    if (!chunks.length) {
      if (previousActive !== null) onParagraph?.(null);
      setState("idle");
      return;
    }
    setState("playing");
    speakAt();
  };

  const pause = (): void => {
    if (state !== "playing") return;
    const synth = getSynth();
    if (synth) {
      try {
        synth.pause();
      } catch {
        // ignore
      }
    }
    setState("paused");
  };

  const resume = (): void => {
    if (state !== "paused") return;
    const synth = getSynth();
    if (synth) {
      try {
        synth.resume();
      } catch {
        // ignore
      }
    }
    setState("playing");
  };

  const stop = (): void => {
    generation++;
    cancelSpeech();
    paragraphs = [];
    chunks = [];
    chunkParagraph = [];
    index = 0;
    setActiveParagraph(null);
    setState("idle");
  };

  const setRate = (next: TtsRate): void => {
    rate = next;
    if (!chunks.length || (state !== "playing" && state !== "paused")) return;
    generation++;
    cancelSpeech();
    setState("playing");
    speakAt();
  };

  return { play, pause, resume, stop, setRate };
}
