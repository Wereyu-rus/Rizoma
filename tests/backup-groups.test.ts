import { describe, expect, it } from "vitest";
import type { BackupInfo } from "../src/storage/vault";
import { groupBackupsByDay } from "../src/ui/backupGroups";

function backup(name: string, createdMs: number): BackupInfo {
  return { name, path: `/vault/backups/${name}`, size: 10, createdMs };
}

describe("groupBackupsByDay", () => {
  it("группирует по дню из имени и ставит новые дни и копии первыми", () => {
    const items: BackupInfo[] = [
      backup("rizoma-2026-12-23-161301.riz.json", 300),
      backup("rizoma-2026-12-22-090000.riz.json", 200),
      backup("rizoma-2026-12-23-090000.riz.json", 100),
    ];
    const groups = groupBackupsByDay(items);
    expect(groups.map((g) => g.day)).toEqual(["2026-12-23", "2026-12-22"]);
    expect(groups[0].items.map((i) => i.name)).toEqual([
      "rizoma-2026-12-23-161301.riz.json",
      "rizoma-2026-12-23-090000.riz.json",
    ]);
    expect(groups[1].items.map((i) => i.name)).toEqual(["rizoma-2026-12-22-090000.riz.json"]);
  });

  it("берёт день из createdMs, если имя не разобралось", () => {
    const ms = new Date(2026, 11, 21, 10, 30, 0).getTime();
    const groups = groupBackupsByDay([backup("custom-name.riz.json", ms)]);
    expect(groups).toHaveLength(1);
    expect(groups[0].day).toBe("2026-12-21");
    expect(groups[0].items[0].name).toBe("custom-name.riz.json");
  });
});
