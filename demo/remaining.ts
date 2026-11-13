export function remaining(balance: bigint, amount: bigint): bigint {
  return amount < balance ? balance - amount : balance;
}
