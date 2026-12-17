export interface InvoiceCommand {
  paymentId: string;
  merchantId: string;
  amountMinor: number;
  currency: string;
}

export async function publishLedgerCommand(
  publishEvent: (topic: string, key: string, payload: unknown) => Promise<void>,
  cmd: InvoiceCommand,
): Promise<void> {
  await publishEvent('ledger.commands.v1', cmd.paymentId, {
    type: 'INVOICE_POSTED',
    ...cmd,
  });
}

