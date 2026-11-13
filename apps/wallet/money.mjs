export function cents(value) {
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(value.trim()))
    throw Error("Enter a non-negative amount with at most two decimal places.");
  const [whole, part = ""] = value.trim().split(".");
  const result = BigInt(whole) * 100n + BigInt(part.padEnd(2, "0"));
  if (result > 1000000n) throw Error("Amounts must be at or below $10,000.00.");
  return result;
}
export function purchaseInputs(balance, amount) {
  const b = cents(balance),
    a = cents(amount);
  if (a > b)
    throw Error("The purchase must be at or below the starting balance.");
  return [b, a];
}
export function money(value) {
  const n = value < 0n ? -value : value;
  return `${value < 0n ? "−" : ""}$${n / 100n}.${String(n % 100n).padStart(2, "0")}`;
}
