export const remainingContract = {
  schema_version: "1",
  path: "remaining.ts",
  function: "remaining",
  parameters: [
    { name: "balance", sort: "bigint", min: "0", max: "1000000" },
    { name: "amount", sort: "bigint", min: "0", max: "1000000" },
  ],
  return_sort: "bigint",
  requires: {
    op: "and",
    args: [
      {
        op: "and",
        args: [
          {
            op: "ge",
            args: [
              { op: "var", name: "balance" },
              { op: "int", value: "0" },
            ],
          },
          {
            op: "le",
            args: [
              { op: "var", name: "balance" },
              { op: "int", value: "1000000" },
            ],
          },
        ],
      },
      {
        op: "and",
        args: [
          {
            op: "ge",
            args: [
              { op: "var", name: "amount" },
              { op: "int", value: "0" },
            ],
          },
          {
            op: "le",
            args: [
              { op: "var", name: "amount" },
              { op: "var", name: "balance" },
            ],
          },
        ],
      },
    ],
  },
  ensures: {
    op: "eq",
    args: [
      { op: "var", name: "result" },
      {
        op: "sub",
        args: [
          { op: "var", name: "balance" },
          { op: "var", name: "amount" },
        ],
      },
    ],
  },
  approval: {
    reference: "local-demo-contract-v1",
    approved_by: "demo fixture author",
    approved_at: "2026-11-13T00:00:00.000Z",
  },
} as const;
export const balanceBase =
  "export function remaining(balance: bigint, amount: bigint): bigint { return balance - amount; }";
export const balanceBroken =
  "export function remaining(balance: bigint, amount: bigint): bigint { return amount < balance ? balance - amount : balance; }";
export const balanceFixed = balanceBase;
export const secondBug =
  "export function capped(total: bigint, used: bigint): bigint { return used <= total ? total - used : used - total; }";
export const clean =
  "export function canWithdraw(balance: bigint, amount: bigint): boolean { return amount <= balance && balance >= 0n; }";
export const unsupported =
  "export function remaining(balance: bigint, amount: bigint): bigint { while (amount > 0n) amount--; return balance; }";
export const timeoutCase =
  "export function slow(value: bigint): bigint { return value + 1n; }";
export const inconsistentContract = {
  ...remainingContract,
  requires: {
    op: "and",
    args: [
      { op: "bool", value: false },
      { op: "bool", value: true },
    ],
  },
};
