// How much of a registration that reads "not paid" has already been collected.
// No column records it, so it is read from the change history: a paid
// registration goes back to not paid either because its price changed (the money
// for the old price stays collected) or because an admin undid the mark (it
// counts as never collected). Cancelling resets it.

export type PaymentHistoryRow = { oldData: unknown; newData: unknown };

type Image = { status?: unknown; totalPrice?: unknown; paidUndone?: unknown };
const image = (v: unknown): Image => (typeof v === "object" && v !== null ? (v as Image) : {});

// `rows` oldest first; rows that do not move in or out of PAID are ignored.
export function receivedBefore(rows: readonly PaymentHistoryRow[]): number {
  let received = 0;
  let beforeMark = 0;
  for (const row of rows) {
    const from = image(row.oldData);
    const to = image(row.newData);
    if (to.status === "CANCELLED") {
      received = 0;
    } else if (from.status !== "PAID" && to.status === "PAID") {
      beforeMark = received;
    } else if (from.status === "PAID" && to.status !== "PAID") {
      if (to.paidUndone === true) received = beforeMark;
      else if (typeof from.totalPrice === "number" && typeof to.totalPrice === "number" && from.totalPrice !== to.totalPrice) {
        received = from.totalPrice;
      } else received = beforeMark;
    }
  }
  return received;
}
