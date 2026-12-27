import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanForSpeech,
  createTts,
  detectSpeechLang,
  isTtsAvailable,
  speechParagraphs,
  splitForSpeech,
} from "../src/pro/tts";
import type { TtsRate, TtsState } from "../src/pro/tts";

class FakeUtterance {
  text: string;
  lang = "";
  rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

function installFakeTts(): {
  synth: {
    speak: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
    resume: ReturnType<typeof vi.fn>;
  };
  spoken: FakeUtterance[];
} {
  const spoken: FakeUtterance[] = [];
  const synth = {
    speak: vi.fn((u: FakeUtterance) => {
      spoken.push(u);
    }),
    cancel: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
  };
  vi.stubGlobal("speechSynthesis", synth);
  vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
  return { synth, spoken };
}

function longText(): string {
  return "a".repeat(150) + " " + "b".repeat(100);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("TTS: доступность и языки", () => {
  it("без Web Speech API возвращает false и не бросает исключений", () => {
    vi.stubGlobal("speechSynthesis", undefined);
    vi.stubGlobal("SpeechSynthesisUtterance", undefined);
    expect(isTtsAvailable()).toBe(false);
    const states: TtsState[] = [];
    const tts = createTts((s) => states.push(s));
    expect(() => {
      tts.setRate(1.5);
      tts.play("Привет");
      tts.pause();
      tts.resume();
      tts.stop();
    }).not.toThrow();
    expect(states).toEqual([]);
  });

  it("isTtsAvailable истинно при наличии обоих API", () => {
    installFakeTts();
    expect(isTtsAvailable()).toBe(true);
  });

  it("определяет язык по буквам, цифры — по fallback", () => {
    expect(detectSpeechLang("Привет, мир", "en")).toBe("ru-RU");
    expect(detectSpeechLang("Hello world", "ru")).toBe("en-US");
    expect(detectSpeechLang("Привет hello", "en")).toBe("ru-RU");
    expect(detectSpeechLang("12345 67890", "ru")).toBe("ru-RU");
    expect(detectSpeechLang("12345 67890", "en")).toBe("en-US");
    expect(detectSpeechLang("", "ru")).toBe("ru-RU");
    expect(detectSpeechLang("", "en")).toBe("en-US");
  });
});

describe("TTS: очистка и абзацы", () => {
  it("убирает служебные символы ↳ ° # и лишние пробелы", () => {
    expect(cleanForSpeech("↳ Идея° #42")).toBe("Идея 42");
    expect(cleanForSpeech("  первый\t абзац  \n\n второй° ")).toBe("первый абзац\n\nвторой");
    expect(cleanForSpeech("   \n\t  ")).toBe("");
  });

  it("делит на абзацы до splitForSpeech и чистит каждый абзац", () => {
    expect(speechParagraphs("Первый абзац.\n\nВторой° абзац.\n  \nТретий #3")).toEqual([
      "Первый абзац.",
      "Второй абзац.",
      "Третий 3",
    ]);
    expect(speechParagraphs("   ")).toEqual([]);
  });
});

describe("TTS: разбиение текста", () => {
  it("делит длинный текст на фрагменты не длиннее 200 без потери текста", () => {
    const text = Array.from({ length: 100 }, () => "слово").join(" ");
    const chunks = splitForSpeech(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(200);
    expect(chunks.join(" ")).toBe(text);
  });

  it("режет слово длиннее 200 символов и сохраняет остальные слова", () => {
    const long = "x".repeat(450);
    const text = long + " конец";
    const chunks = splitForSpeech(text);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(200);
    expect(chunks[0].length).toBe(200);
    expect(chunks[1].length).toBe(200);
    expect(chunks[2].length).toBe(50);
    expect(chunks.join("").replace(/\s+/g, "")).toBe(long + "конец");
  });

  it("учитывает пользовательский лимит и пустой текст", () => {
    expect(splitForSpeech("one two three", 7)).toEqual(["one two", "three"]);
    expect(splitForSpeech("   \n\t  ")).toEqual([]);
  });
});

describe("TTS: очередь и управление", () => {
  it("проигрывает фрагменты по очереди и возвращается в idle", () => {
    const { synth, spoken } = installFakeTts();
    const states: TtsState[] = [];
    const tts = createTts((s) => states.push(s));
    tts.play(longText());
    expect(spoken.length).toBe(1);
    expect(spoken[0].text).toBe("a".repeat(150));
    expect(spoken[0].lang).toBe("en-US");

    spoken[0].onend?.();
    expect(spoken.length).toBe(2);
    expect(spoken[1].text).toBe("b".repeat(100));
    expect(synth.speak).toHaveBeenCalledTimes(2);

    spoken[1].onend?.();
    expect(states).toEqual(["playing", "idle"]);
    expect(synth.speak).toHaveBeenCalledTimes(2);
  });

  it("пауза и продолжение управляют speechSynthesis", () => {
    const { synth, spoken } = installFakeTts();
    const states: TtsState[] = [];
    const tts = createTts((s) => states.push(s));
    tts.play("Привет мир");
    expect(spoken.length).toBe(1);

    tts.pause();
    expect(synth.pause).toHaveBeenCalledTimes(1);
    tts.pause();
    expect(synth.pause).toHaveBeenCalledTimes(1);

    tts.resume();
    expect(synth.resume).toHaveBeenCalledTimes(1);
    tts.resume();
    expect(synth.resume).toHaveBeenCalledTimes(1);
    expect(states).toEqual(["playing", "paused", "playing"]);
  });

  it("stop отменяет речь и игнорирует поздний onend", () => {
    const { synth, spoken } = installFakeTts();
    const states: TtsState[] = [];
    const tts = createTts((s) => states.push(s));
    tts.play(longText());
    tts.stop();
    expect(synth.cancel).toHaveBeenCalled();
    expect(states).toEqual(["playing", "idle"]);

    spoken[0].onend?.();
    expect(spoken.length).toBe(1);
    expect(states).toEqual(["playing", "idle"]);
  });

  it("поздний onend старого запуска не мешает новому", () => {
    const { spoken } = installFakeTts();
    const states: TtsState[] = [];
    const tts = createTts((s) => states.push(s));
    tts.play(longText());
    const first = spoken[0];
    tts.play("Hello world");
    expect(spoken.length).toBe(2);
    first.onend?.();
    expect(spoken.length).toBe(2);
    expect(spoken[1].text).toBe("Hello world");
    expect(states).toEqual(["playing"]);
  });

  it("setRate перезапускает текущий фрагмент с новой скоростью", () => {
    const { synth, spoken } = installFakeTts();
    const tts = createTts(() => {});
    tts.play(longText());
    spoken[0].onend?.();
    expect(spoken.length).toBe(2);
    expect(spoken[1].text).toBe("b".repeat(100));

    tts.setRate(1.5 as TtsRate);
    expect(synth.cancel).toHaveBeenCalled();
    expect(spoken.length).toBe(3);
    expect(spoken[2].text).toBe("b".repeat(100));
    expect(spoken[2].rate).toBe(1.5);

    spoken[2].onend?.();
    tts.setRate(0.8 as TtsRate);
    expect(spoken.length).toBe(3);
  });

  it("скорость применяется к следующему запуску", () => {
    const { spoken } = installFakeTts();
    const tts = createTts(() => {});
    tts.setRate(1.25);
    tts.play("Привет");
    expect(spoken[0].rate).toBe(1.25);
    expect(spoken[0].lang).toBe("ru-RU");
  });

  it("язык определяется по абзацу, индексы абзацев идут по очереди", () => {
    const { spoken } = installFakeTts();
    const indices: Array<number | null> = [];
    const tts = createTts(
      () => {},
      (i) => indices.push(i),
    );
    tts.play("Привет мир.\nHello world.\nЕщё абзац.");
    expect(spoken).toHaveLength(1);
    expect(spoken[0].lang).toBe("ru-RU");
    expect(indices).toEqual([0]);

    spoken[0].onend?.();
    expect(spoken).toHaveLength(2);
    expect(spoken[1].lang).toBe("en-US");
    expect(indices).toEqual([0, 1]);

    spoken[1].onend?.();
    expect(spoken).toHaveLength(3);
    expect(spoken[2].lang).toBe("ru-RU");
    expect(indices).toEqual([0, 1, 2]);

    spoken[2].onend?.();
    expect(indices).toEqual([0, 1, 2, null]);
  });

  it("фрагменты одного абзаца не повторяют индекс; stop даёт null", () => {
    const { spoken } = installFakeTts();
    const indices: Array<number | null> = [];
    const tts = createTts(
      () => {},
      (i) => indices.push(i),
    );
    tts.play(longText());
    expect(indices).toEqual([0]);
    spoken[0].onend?.();
    expect(spoken[1]?.text).toBe("b".repeat(100));
    expect(indices).toEqual([0]);

    tts.stop();
    expect(indices).toEqual([0, null]);
  });

  it("setRate сохраняет индекс абзаца и не эмитит его повторно", () => {
    const { spoken } = installFakeTts();
    const indices: Array<number | null> = [];
    const tts = createTts(
      () => {},
      (i) => indices.push(i),
    );
    tts.play("Первый.\nSecond paragraph.");
    spoken[0].onend?.();
    expect(indices).toEqual([0, 1]);
    tts.setRate(1.5);
    expect(spoken[2].text).toBe("Second paragraph.");
    expect(spoken[2].rate).toBe(1.5);
    expect(indices).toEqual([0, 1]);
    spoken[2].onend?.();
    expect(indices).toEqual([0, 1, null]);
  });
});
