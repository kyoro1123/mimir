// The interface language: English, or Chinese. Strings live in locales/ (en.ts
// is the source; zh.ts has the same keys). English until the player switches
// in the top bar; the choice is remembered.
//
// Components read text with useT(), so a switch re-renders them in place (the
// canvas keeps its view). Code outside components (the store, core/) calls t().

import { create } from "zustand";
import { en } from "./locales/en";
import { zh } from "./locales/zh";

export type Lang = "en" | "zh";
export type Key = keyof typeof en;
/** A text that changes with a count: Intl.PluralRules picks the form from `n`. */
type Plural = { one: string; other: string };
export type Catalog = Record<Key, string | Plural>;

const CATALOGS: Record<Lang, Catalog> = { en, zh };

export const useLang = create<{ lang: Lang; setLang: (lang: Lang) => void }>((set) => ({
  lang: localStorage.getItem("mimir.lang") === "zh" ? "zh" : "en",
  setLang: (lang) => {
    localStorage.setItem("mimir.lang", lang);
    set({ lang });
  },
}));

export function t(key: Key, params: Record<string, string | number> = {}): string {
  const lang = useLang.getState().lang;
  let s = CATALOGS[lang][key];
  if (typeof s !== "string") s = new Intl.PluralRules(lang).select(Number(params.n)) === "one" ? s.one : s.other;
  return s.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

/** t() for components: re-renders them when the language changes. */
export function useT(): typeof t {
  useLang((s) => s.lang);
  return t;
}
