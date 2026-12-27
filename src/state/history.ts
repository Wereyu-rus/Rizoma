import type { ArchiveItem, Book } from "../domain/types";

export const HISTORY_LIMIT = 40;
export const TEXT_COALESCE_MS = 600;

export interface HistorySnapshot {
  books: Record<string, Book>;
  archive: ArchiveItem[];
}

/**
 * Стек снапшотов библиотеки для Undo/Redo.
 * Хранит только сериализованные снимки `{ books, archive }` (без навигации и камеры).
 */
export class HistoryStack {
  private readonly takeSnapshot: () => string;
  private readonly onChange?: () => void;
  private snapshots: string[] = [];
  private cursor = -1;
  private coalesceKey: string | null = null;
  private coalesceTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(takeSnapshot: () => string, onChange?: () => void) {
    this.takeSnapshot = takeSnapshot;
    this.onChange = onChange;
    this.reset();
  }

  private notify(): void {
    this.onChange?.();
  }

  private clearCoalesceTimer(): void {
    if (this.coalesceTimer !== null) {
      clearTimeout(this.coalesceTimer);
      this.coalesceTimer = null;
    }
  }

  private clearCoalesce(): void {
    this.clearCoalesceTimer();
    this.coalesceKey = null;
  }

  private armCoalesceTimer(): void {
    this.clearCoalesceTimer();
    this.coalesceTimer = setTimeout(() => {
      this.coalesceTimer = null;
      this.coalesceKey = null;
    }, TEXT_COALESCE_MS);
  }

  reset(): void {
    this.clearCoalesce();
    this.snapshots = [this.takeSnapshot()];
    this.cursor = 0;
    this.notify();
  }

  record(coalesceKey?: string): void {
    if (this.disposed) return;
    if (this.cursor < 0 || this.snapshots.length === 0) {
      this.snapshots = [this.takeSnapshot()];
      this.cursor = 0;
      this.clearCoalesce();
      this.notify();
      return;
    }

    const current = this.takeSnapshot();
    const key = coalesceKey ?? null;

    if (key !== null && this.coalesceKey === key) {
      if (current !== this.snapshots[this.cursor]) {
        if (this.cursor > 0 && current === this.snapshots[this.cursor - 1]) {
          // Ввод вернулся к предыдущему состоянию — не оставляем пустой шаг.
          this.snapshots.splice(this.cursor, 1);
          this.cursor -= 1;
          this.clearCoalesce();
        } else {
          this.snapshots[this.cursor] = current;
          this.armCoalesceTimer();
        }
        this.notify();
      } else {
        this.armCoalesceTimer();
      }
      return;
    }

    // Новый ключ или дискретное действие закрывают предыдущую серию ввода.
    this.clearCoalesce();

    if (current === this.snapshots[this.cursor]) return;

    if (this.cursor < this.snapshots.length - 1) {
      this.snapshots.length = this.cursor + 1;
    }
    this.snapshots.push(current);
    this.cursor = this.snapshots.length - 1;

    const maxLength = HISTORY_LIMIT + 1;
    if (this.snapshots.length > maxLength) {
      this.snapshots.splice(0, this.snapshots.length - maxLength);
      this.cursor = this.snapshots.length - 1;
    }

    if (key !== null) {
      this.coalesceKey = key;
      this.armCoalesceTimer();
    }
    this.notify();
  }

  flush(): void {
    this.clearCoalesce();
  }

  undo(): string | null {
    this.flush();
    if (!this.canUndo()) return null;
    this.cursor -= 1;
    this.notify();
    return this.snapshots[this.cursor];
  }

  redo(): string | null {
    this.flush();
    if (!this.canRedo()) return null;
    this.cursor += 1;
    this.notify();
    return this.snapshots[this.cursor];
  }

  canUndo(): boolean {
    return this.cursor > 0;
  }

  canRedo(): boolean {
    return this.cursor >= 0 && this.cursor < this.snapshots.length - 1;
  }

  dispose(): void {
    this.disposed = true;
    this.clearCoalesce();
  }
}
