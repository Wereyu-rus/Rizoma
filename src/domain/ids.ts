export function genId(): string {
  return "n" + Math.random().toString(36).slice(2, 10);
}

export function genBookId(): string {
  return "b" + Math.random().toString(36).slice(2, 10);
}

export function genArchiveId(): string {
  return "a" + Math.random().toString(36).slice(2, 10);
}
