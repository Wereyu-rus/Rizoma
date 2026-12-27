import { traverseGraph } from "../domain/graph";
import type { Graph } from "../domain/types";
import { countWords } from "../ui/dom";

export interface TextStats {
  nodes: number;
  words: number;
  chars: number;
  charsNoSpaces: number;
  minutes: number;
}

/** Подсчёт статистики по всем узлам графа, включая вложенные `↳`. */
export function collectStats(g: Graph): TextStats {
  let nodes = 0;
  let words = 0;
  let chars = 0;
  let charsNoSpaces = 0;
  traverseGraph(g, (node) => {
    nodes++;
    const text = node.text || "";
    chars += text.length;
    charsNoSpaces += text.replace(/\s+/g, "").length;
    words += countWords(text);
  });
  const minutes = words ? Math.max(1, Math.ceil(words / 200)) : 0;
  return { nodes, words, chars, charsNoSpaces, minutes };
}

/** Приблизительное число для бесплатного режима: 12 345 → "≈12 000". */
export function previewNumber(n: number): string {
  const value = Math.max(0, Math.floor(n));
  if (value < 1000) return String(value);
  const rounded = Math.floor(value / 1000) * 1000;
  const formatted = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return "≈" + formatted;
}
