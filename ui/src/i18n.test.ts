import { expect, test } from "vitest";
import { t, useLang } from "./i18n";
import { en } from "./locales/en";
import { zh } from "./locales/zh";

test("English by default, with placeholders filled in", () => {
  expect(t("launch")).toBe("Launch game");
  expect(t("error.notRenpy", { path: "C:/x" })).toBe("Not a Ren'Py game folder (no game/ folder): C:/x");
});

test("a count picks the English form; Chinese has one", () => {
  expect(t("card.keyChoices", { n: 1 })).toBe("1 variable set here is checked elsewhere");
  expect(t("card.keyChoices", { n: 3 })).toBe("3 variables set here are checked elsewhere");
  useLang.getState().setLang("zh");
  expect(t("card.keyChoices", { n: 3 })).toBe("3 个改的变量在别处被判断");
  useLang.getState().setLang("en");
});

test("both languages have the same texts, with the same placeholders", () => {
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
  const holes = (v: string | { one: string; other: string }) =>
    [...(typeof v === "string" ? v : v.other).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const k of Object.keys(en) as (keyof typeof en)[]) expect([k, holes(zh[k])]).toEqual([k, holes(en[k])]);
});
