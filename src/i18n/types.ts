export type Locale = "ru" | "en";

export type TranslationParams = Record<string, string | number>;

/**
 * Строгий тип словаря: ключи выводятся из эталонного русского словаря,
 * поэтому компилятор подсветит любой пропущенный или лишний ключ в `en.ts`
 * и в будущих языках (например, при подготовке Google Play).
 */
export type TranslationDictionary = { [K in keyof typeof import("./ru").ru]: string };

export type TranslationKey = keyof TranslationDictionary;

export type LocaleListener = (locale: Locale) => void;
