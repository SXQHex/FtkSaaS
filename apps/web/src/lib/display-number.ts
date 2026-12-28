import { displayLocale } from "../i18n/instance";

export function formatDisplayNumber(value: number | bigint, options?: Intl.NumberFormatOptions) {
  return new Intl.NumberFormat(displayLocale(), options).format(value);
}

/** Kaynaktaki baz puanı yüzde olarak gösterir: 5000 → %50. */
export function formatDisplayRate(basisPoints: number) {
  return formatDisplayNumber(basisPoints / 10_000, { style: "percent", maximumFractionDigits: 2 });
}
