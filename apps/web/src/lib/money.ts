import { displayLocale } from "../i18n/instance";

function currencyFormat(currency: string, currencyDisplay?: "symbol" | "narrowSymbol") {
  return new Intl.NumberFormat(displayLocale(), { style: "currency", currency, currencyDisplay });
}

export function currencySymbol(currency: string, display?: "symbol" | "narrowSymbol") {
  if (!/^[A-Z]{3}$/.test(currency)) return undefined;
  return currencyFormat(currency, display)
    .formatToParts(0)
    .find(({ type }) => type === "currency")?.value;
}

// Display only: money stays an integer string, including above JS safe integer.
export function formatMinorAmount(
  minor: string,
  currency: string,
  { trimZeroFraction = false } = {},
) {
  const format = currencyFormat(currency);
  const digits = format.resolvedOptions().maximumFractionDigits ?? 0;
  const amount = BigInt(minor);
  const absolute = amount < 0n ? -amount : amount;
  const divisor = 10n ** BigInt(digits);
  const whole = absolute / divisor;
  const fraction = (absolute % divisor).toString().padStart(digits, "0");
  const signed = amount < 0n ? (whole === 0n ? -0 : -whole) : whole;
  return format
    .formatToParts(signed)
    .filter(
      (part) =>
        !(
          trimZeroFraction &&
          absolute % divisor === 0n &&
          (part.type === "decimal" || part.type === "fraction")
        ),
    )
    .map((part) => (part.type === "fraction" ? fraction : part.value))
    .join("");
}

// Numeric input uses the currency's major unit. A dot can group thousands and
// only a comma introduces the fractional part.
export function parseMajorAmount(value: string, currency: string): string | undefined {
  const match = /^(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d+))?$/.exec(value.trim());
  if (!match || !/^[A-Z]{3}$/.test(currency)) return;
  const digits = currencyFractionDigits(currency);
  const whole = match[1]!.replaceAll(".", "").replace(/^0+(?=\d)/, "");
  const fraction = match[2] ?? "";
  if (whole.length > 19 || fraction.length > digits) return;
  const minor = BigInt(whole + fraction.padEnd(digits, "0"));
  return minor <= 9223372036854775807n ? minor.toString() : undefined;
}

export function currencyFractionDigits(currency: string) {
  return currencyFormat(currency).resolvedOptions().maximumFractionDigits ?? 0;
}

export function majorAmountForInput(minor: string, currency: string) {
  if (!minor) return "";
  const digits = currencyFractionDigits(currency);
  const amount = BigInt(minor);
  const sign = amount < 0n ? "-" : "";
  const absolute = amount < 0n ? -amount : amount;
  const unit = 10n ** BigInt(digits);
  const fraction = absolute % unit;
  const whole = sign + new Intl.NumberFormat("tr-TR").format(absolute / unit);
  return digits ? `${whole},${fraction.toString().padStart(digits, "0")}` : whole;
}

export function formatMajorAmountInput(value: string, currency: string) {
  const minor = parseMajorAmount(value, currency);
  return minor === undefined ? value : majorAmountForInput(minor, currency);
}
