import 'server-only';
import PDFDocument from 'pdfkit';
import { formatNaira } from '@paysplit/core';
import type { StatementData, UnifiedTransactionDto } from './reporting-service';

function renderPdf(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc);
    doc.end();
  });
}

export async function generateTransactionReceiptPdf(
  tx: UnifiedTransactionDto,
  accountHolder: { name: string; email: string },
): Promise<Buffer> {
  return renderPdf((doc) => {
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#131927').text('PaySplit', { continued: true });
    doc.font('Helvetica').fontSize(12).fillColor('#33a7f5').text('   Transaction Receipt');
    doc.moveDown(0.5);
    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#e2e3de').stroke();
    doc.moveDown(1);

    doc.font('Helvetica-Bold').fontSize(24).fillColor('#131927').text(formatNaira(BigInt(tx.amountMinor)));
    doc.font('Helvetica').fontSize(11).fillColor('#589e67').text(`Status: ${tx.status}`);
    doc.moveDown(1.2);

    const rows: Array<[string, string]> = [
      ['Account Holder', `${accountHolder.name} (${accountHolder.email})`],
      ['Transaction Reference', tx.reference],
      ['Transaction Type', tx.type],
      ['Description', tx.description],
      ['Source', tx.source],
      ['Destination', tx.destination],
      ['Amount', `${formatNaira(BigInt(tx.amountMinor))} (${tx.currency})`],
      ['Fee', formatNaira(BigInt(tx.feeMinor))],
      ['Date & Time (UTC)', tx.createdAt],
      ['Provider Reference', tx.providerReference ?? 'Internal Ledger'],
    ];

    for (const [label, value] of rows) {
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#464646').text(label, { continued: true, width: 180 });
      doc.font('Helvetica').fontSize(10).fillColor('#131927').text(`:  ${value}`);
      doc.moveDown(0.45);
    }

    doc.moveDown(1.5);
    doc.font('Helvetica').fontSize(9).fillColor('#667085').text(
      'Generated from authoritative PaySplit double-entry ledger records.',
    );
  });
}

export async function generateAccountStatementPdf(
  stmt: StatementData,
  accountHolder: { name: string; email: string },
): Promise<Buffer> {
  return renderPdf((doc) => {
    doc.font('Helvetica-Bold').fontSize(18).fillColor('#131927').text('PaySplit — Account Statement');
    doc.font('Helvetica').fontSize(10).fillColor('#464646').text(`Account Holder: ${accountHolder.name} (${accountHolder.email})`);
    doc.text(`Period (UTC): ${stmt.from.slice(0, 10)} to ${stmt.to.slice(0, 10)} | Currency: ${stmt.currency}`);
    doc.moveDown(0.8);

    doc.font('Helvetica-Bold').fontSize(11).fillColor('#131927').text('Reconciliation Summary');
    doc.font('Helvetica').fontSize(10).fillColor('#131927');
    doc.text(`Opening Balance (Salary + Wallets): ${formatNaira(BigInt(stmt.openingBalanceMinor))}`);
    doc.text(`Total Posted Credits:               ${formatNaira(BigInt(stmt.totalCreditsMinor))}`);
    doc.text(`Total Posted Debits:                ${formatNaira(BigInt(stmt.totalDebitsMinor))}`);
    doc.font('Helvetica-Bold').text(`Closing Balance:                    ${formatNaira(BigInt(stmt.closingBalanceMinor))}`);
    doc.moveDown(1);

    doc.font('Helvetica-Bold').fontSize(11).text(`Posted Ledger Movements (${stmt.postedMovements.length})`);
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(9);
    if (stmt.postedMovements.length === 0) {
      doc.fillColor('#667085').text('No posted movements in this period.');
    } else {
      for (const m of stmt.postedMovements.slice(0, 60)) {
        const amt =
          BigInt(m.creditMinor) > 0n
            ? `+${formatNaira(BigInt(m.creditMinor))}`
            : `-${formatNaira(BigInt(m.debitMinor))}`;
        doc.fillColor('#131927').text(`${m.date.slice(0, 10)} | ${m.reference} | ${m.kind} | ${amt} | ${m.description}`);
      }
    }

    if (stmt.pendingOrFailedTransfers.length > 0) {
      doc.moveDown(1);
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#af4b4b').text(
        `Non-Posted Transfers (Pending / Failed — Excluded from Posted Balance)`,
      );
      doc.font('Helvetica').fontSize(9).fillColor('#464646');
      for (const p of stmt.pendingOrFailedTransfers.slice(0, 30)) {
        doc.text(`${p.date.slice(0, 10)} | ${p.reference} | ${p.status} | ${formatNaira(BigInt(p.amountMinor))}`);
      }
    }
  });
}
