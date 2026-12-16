import en from "@/messages/en.json";

// Fixed public copy. To add a language, copy messages/en.json, add its code
// to `locales`, and register the import in `catalogs`. Pass that code to
// `messages()` from the public pages, and the same object to MessagesProvider
// in the public shell. Database content (names, claims, theme labels) stays
// in the database. Placeholders such as {count} keep word order flexible.
export const locales = ["en"] as const;
export type Locale = (typeof locales)[number];
export type Messages = typeof en;

const catalogs: Record<Locale, Messages> = { en };

export function messages(locale: Locale = "en"): Messages {
  return catalogs[locale];
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
  );
}
