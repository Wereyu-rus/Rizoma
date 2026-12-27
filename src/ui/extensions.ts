export interface MenuExtension {
  icon: string;
  label(): string;
  open(): void;
  inMenu?: boolean;
  inPage?: boolean;
  inCard?: boolean;
}

export const menuExtensions: MenuExtension[] = [];

export function menuExtensionsFor(place: "menu" | "page" | "card"): MenuExtension[] {
  return menuExtensions.filter((ext) => {
    if (place === "menu") return ext.inMenu !== false;
    if (place === "page") return ext.inPage === true;
    return ext.inCard === true;
  });
}

export const uiDefaults = { noteFontSize: 18 };
