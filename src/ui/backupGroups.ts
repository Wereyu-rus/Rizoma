import type { BackupInfo } from "../storage/vault";

export interface BackupGroup {
  day: string;
  items: BackupInfo[];
}

const BACKUP_NAME_RE = /^rizoma-(\d{4}-\d{2}-\d{2})-\d{6}\.riz\.json$/;

function dayFromCreatedMs(ms: number): string {
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function groupBackupsByDay(items: readonly BackupInfo[]): BackupGroup[] {
  const groups = new Map<string, BackupInfo[]>();
  for (const item of items) {
    const match = BACKUP_NAME_RE.exec(item.name);
    const day = match ? match[1] : dayFromCreatedMs(item.createdMs);
    const list = groups.get(day);
    if (list) list.push(item);
    else groups.set(day, [item]);
  }
  const result = Array.from(groups.entries()).map(([day, list]) => ({
    day,
    items: list.slice().sort((a, b) => b.createdMs - a.createdMs || b.name.localeCompare(a.name)),
  }));
  result.sort((a, b) => b.day.localeCompare(a.day));
  return result;
}
