import type { Library } from "./types";

export function createEmptyLibrary(): Library {
  return {
    version: 194,
    currentBookId: null,
    books: {},
    archive: [],
    currentPath: [],
    recentBlocks: [],
    lastEdited: null,
    userTemplates: [],
  };
}
