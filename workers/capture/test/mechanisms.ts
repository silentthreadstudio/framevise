/**
 * The ways the navigation code works. The short set has a case for each, and each group of the
 * matrix says which of them it goes through. The pattern is what a page or a case that reaches one
 * has to hold, so that a group cannot name a case that has nothing to do with it.
 */
export const MECHANISMS = {
  link: /href="two\.html"|link\(/,
  "form post": /"post"/,
  "form get": /"get"/,
  "later navigation": /setTimeout/,
  "back link": /history\.back\(|history\.go\(|navigation\.back/,
  "first page's step back": /history\.back\(\)/,
  "router push with data": /pushState|intercept/,
  "page still loading": /intercept|type="module"/,
  "cancelled form": /preventDefault|window\.stop/,
  "patched clock": /performance\.now = |MessageChannel = /,
  leave: /download|204|\.pdf/,
  "script window": /window\.open\(/,
  "new window refused": /_blank/,
  "whole window refused": /_top/,
  refusal: /https:\/\/example\.com/,
  "document with no request": /about:blank|blob:|data:text/,
  "answer status": /404/,
  "step limit named": /limitMs/,
  "database wait": /indexedDB/,
};

export type Mechanism = keyof typeof MECHANISMS;

/** A matrix group's title, with the mechanisms its cases go through. */
export const covers = (_mechanisms: [Mechanism, ...Mechanism[]], title: string) => title;
