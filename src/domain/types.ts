// Базовые типы домена Rizoma 2.0.
// Структуры должны быть бинарно совместимы с legacy/RIzoma1.9.4.html,
// чтобы сериализация/десериализация проходила без потери данных.

export type BookStatus = "progress" | "done" | "frozen" | "abandoned";

export type NodeColor = "red" | "orange" | "yellow" | "green" | "blue" | "purple";

export type NodeType = "page";

export type PageTheme = "dark" | "sepia" | "green" | "night";

export type PageAlign = "left" | "justify" | "center";

export type EdgeDash = "solid" | "dashed" | "dotted" | "dashdot" | "chain";

export type Side = "left" | "right" | "top" | "bottom";

/** Метка-термин внутри заметки (см. PARITY_CHECKLIST, раздел 6). */
export interface TermMark {
  term: string;
  targetBookId: string;
  targetPath: string[];
  targetNodeId: string;
}

export type SceneVersionScope = "node" | "branch";

/** Именованный снимок блока. Массив версий иммутабелен: заменять, не мутировать. */
export interface SceneVersion {
  id: string;
  name: string;
  createdAt: number;
  scope: SceneVersionScope;
  words: number;
  nodes: number;
  preview: string;
  /** Без sceneVersions и view на любом уровне; для scope "node" — без child. */
  snapshot: Node;
}

/** Узел/блок полотна (может содержать вложенный подграф child). */
export interface Node {
  id: string;
  num: number;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  customSize?: boolean;
  locked?: boolean;
  color?: NodeColor | null;
  icon?: string | null;
  type?: NodeType | null;
  child?: Graph;
  pageTitle?: string | null;
  pageTheme?: PageTheme | null;
  pageFontSize?: number | null;
  pageAlign?: PageAlign | null;
  termMarks?: TermMark[] | null;
  sceneVersions?: SceneVersion[] | null;
}

/** Стиль ребра (толщина, вид штриховки и цвет — ключ NODE_COLORS). */
export interface EdgeStyle {
  thickness?: number;
  dash?: EdgeDash | string;
  color?: string;
}

/** Ориентированная связь from -> to. */
export interface Edge {
  from: string;
  to: string;
  style?: EdgeStyle | null;
}

/** Состояние вьюпорта конкретного уровня графа. */
export interface ViewState {
  x: number;
  y: number;
  z: number;
}

/** Граф уровня: узлы + связи + (опционально) сохранённый вьюпорт. */
export interface Graph {
  nodes: Record<string, Node>;
  edges: Edge[];
  view?: ViewState | null;
}

/** Раздел (книга). */
export interface Book {
  id: string;
  name: string;
  root: Graph;
  nextNum: number;
  status: BookStatus;
  pinnedEmojis: string[];
}

/** Карточка архива с сохранённым фрагментом подграфа. */
export interface ArchiveItem {
  id: string;
  title: string;
  preview: string;
  origin: string;
  fragment: Graph;
}

/** Запись в списке недавно отредактированных блоков. */
export interface RecentBlock {
  bookId: string;
  bookName: string;
  path: string[];
  nodeId: string;
  num: number | string;
  preview: string;
  ts: number;
}

/** Пользовательский шаблон (фрагмент графа, сохранённый из выделения или текста). */
export interface UserTemplate {
  id: string;
  name: string;
  createdAt: number;
  fragment: Graph;
}

/** Ссылка на последний отредактированный блок (пункт «Продолжить»). */
export interface LastEditedRef {
  bookId: string;
  path: string[];
  nodeId: string;
  num: number | string;
}

/** Корневая структура библиотеки, сохраняемая в localStorage. */
export interface Library {
  version: number;
  currentBookId: string | null;
  books: Record<string, Book>;
  archive: ArchiveItem[];
  currentPath: string[];
  recentBlocks: RecentBlock[];
  lastEdited: LastEditedRef | null;
  userTemplates?: UserTemplate[];
}

export type SearchScope = "branch" | "book" | "all";

export interface SearchQuery {
  text?: string;
  scope?: SearchScope;
  emoji?: string;
}

export interface SearchResult {
  bookId: string;
  bookName: string;
  path: string[];
  nodeId: string;
  num: number | string;
  text: string;
  pageTitle: string | null;
}

/** Результат поиска узла внутри книги (узел + путь к нему). */
export interface NodeRef {
  node: Node;
  path: string[];
}
