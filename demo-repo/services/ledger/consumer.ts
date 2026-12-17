export async function handleLedgerCommand(
  seenPaymentIds: Set<string>,
  event: { payment_id: string; amountMinor: number },
): Promise<boolean> {
  if (seenPaymentIds.has(event.payment_id)) return false;
  seenPaymentIds.add(event.payment_id);
  return true;
}

