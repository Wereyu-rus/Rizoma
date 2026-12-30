import type { Edge, EdgeStyle, NodeColor } from "../domain/types";

export type AppEvent =
  | { type: "nodeCreated"; nodeId: string }
  | { type: "nodesDeleted"; nodeIds: string[] }
  | { type: "nodeEdited"; nodeId: string; field: "text" | "pageTitle"; length: number }
  | { type: "nodeColored"; nodeId: string; color: NodeColor | null }
  | { type: "nodeIconChanged"; nodeIds: string[]; icon: string | null }
  | { type: "searchCompleted"; text: string; emoji: string | null; nodeIds: string[] }
  | { type: "pathChanged"; from: string[]; to: string[] }
  | { type: "edgeCreated"; edge: Edge }
  | { type: "edgeStyled"; edge: Edge; patch: Partial<EdgeStyle> }
  | { type: "templateSaved"; templateId: string }
  | { type: "templateInserted" }
  | { type: "archived"; count: number }
  | { type: "termMarked"; nodeId: string; term: string }
  | { type: "nodeTypeChanged"; nodeId: string; isPage: boolean }
  | { type: "nodeSelectionChanged"; nodeId: string | null }
  | { type: "historyRestored" }
  // события UI
  | { type: "viewChanged" }
  | { type: "selectModeChanged"; on: boolean }
  | { type: "selectionChanged"; count: number }
  | { type: "edgeSelectionChanged"; open: boolean }
  | { type: "pageVisibilityChanged"; open: boolean }
  | { type: "termSelectionChanged"; text: string }
  | { type: "modalVisibilityChanged"; open: boolean };

export class Emitter<E> {
  private readonly listeners = new Set<(event: E) => void>();

  subscribe(listener: (event: E) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: E): void {
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(event);
      } catch (err) {
        console.error("[events]", err);
      }
    }
  }
}
