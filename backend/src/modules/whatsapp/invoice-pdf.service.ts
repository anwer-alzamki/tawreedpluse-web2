import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InvoiceDeliveryStatus, Prisma } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { money } from '../../common/utils/money';
import { normalizeMediaUrl } from '../../common/utils/media-url';
import { StorageService } from '../../common/storage/storage.service';
import type { AppConfig } from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { SettingsService } from '../app-content/settings.service';
import { WhatsAppClient, type WhatsAppSendResult } from './whatsapp.client';
import { normalizeWaId } from './whatsapp.types';

export interface InvoiceDeliveryReport {
  invoiceNumber: string;
  pdfUrl: string | null;
  customerStatus: InvoiceDeliveryStatus;
  adminStatus: InvoiceDeliveryStatus;
  adminPhone: string | null;
}

@Injectable()
export class InvoicePdfService {
  private readonly logger = new Logger(InvoicePdfService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly storage: StorageService,
    private readonly settings: SettingsService,
    private readonly waClient: WhatsAppClient,
  ) {}

  async generatePdfBuffer(orderId: string): Promise<{ invoiceNumber: string; filename: string; buffer: Buffer; orderNumber: string }> {
    const [order, store, contact] = await Promise.all([
      this.prisma.order.findUnique({
        where: { id: orderId },
        include: {
          customer: {
            select: {
              id: true,
              fullName: true,
              phone: true,
              email: true,
              businessName: true,
              businessAddress: true,
            },
          },
          items: true,
          pickupPoint: true,
        },
      }),
      this.settings.getStore(),
      this.prisma.appSetting.findUnique({ where: { key: 'CONTACT_INFO' } }),
    ]);

    if (!order) throw new NotFoundException('Order not found');
    const invoiceNumber = `INV-${order.orderNumber}`;
    const filename = `${invoiceNumber}.pdf`;
    const contactInfo = (contact?.value as Record<string, unknown> | undefined) ?? {};
    const buffer = await renderInvoicePdf({ order, store, contactInfo, invoiceNumber });
    return { invoiceNumber, filename, buffer, orderNumber: order.orderNumber };
  }

  /**
   * Generates (or reuses) the order's PDF invoice and delivers it via WhatsApp to:
   *  1) the customer's WhatsApp number, and
   *  2) the admin WhatsApp phone configured in Dashboard (`CONTACT_INFO.whatsapp`).
   * Never throws or cancels an already-created order on WhatsApp delivery failures.
   */
  async generateAndDeliver(orderId: string, customerWaId?: string): Promise<InvoiceDeliveryReport | null> {
    let invoiceRecord = await this.prisma.orderInvoice.findUnique({ where: { orderId } });
    const generated = await this.generatePdfBuffer(orderId);

    if (!invoiceRecord) {
      let storageKey: string | undefined;
      let pdfUrl: string | null = null;
      try {
        const stored = await this.storage.save(generated.buffer, {
          folder: 'invoices',
          ext: 'pdf',
          mime: 'application/pdf',
        });
        storageKey = stored.key;
        pdfUrl = this.toPublicUrl(stored.url);
      } catch (err) {
        this.logger.warn(`Invoice storage save failed for ${generated.orderNumber}: ${(err as Error).message}`);
      }

      try {
        invoiceRecord = await this.prisma.orderInvoice.create({
          data: {
            orderId,
            invoiceNumber: generated.invoiceNumber,
            storageKey,
            pdfUrl,
          },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          invoiceRecord = await this.prisma.orderInvoice.findUnique({ where: { orderId } });
        } else {
          throw err;
        }
      }
    }
    if (!invoiceRecord) return null;

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: { select: { fullName: true, phone: true, businessName: true, whatsappAccount: { select: { waId: true } } } },
      },
    });
    if (!order) return null;

    const resolvedCustomerWaId = normalizeWaId(customerWaId || order.customer.whatsappAccount?.waId || order.customer.phone || '');
    const contactRow = await this.prisma.appSetting.findUnique({ where: { key: 'CONTACT_INFO' } });
    const contactVal = (contactRow?.value as { whatsapp?: unknown } | undefined) ?? {};
    const adminWaRaw = typeof contactVal.whatsapp === 'string' ? contactVal.whatsapp : '';
    const adminWaId = normalizeWaId(adminWaRaw);

    let mediaId: string | null = null;
    if (this.waClient.canSend) {
      mediaId = await this.waClient.uploadMedia(generated.buffer, generated.filename, 'application/pdf');
    }

    // 1. Customer delivery (idempotent: never re-send if already SENT)
    let customerStatus = invoiceRecord.customerDeliveryStatus;
    if (customerStatus !== InvoiceDeliveryStatus.SENT) {
      if (!resolvedCustomerWaId) {
        customerStatus = InvoiceDeliveryStatus.SKIPPED;
        await this.prisma.orderInvoice.update({
          where: { id: invoiceRecord.id },
          data: { customerDeliveryStatus: customerStatus, customerLastError: 'Missing customer WhatsApp number' },
        });
      } else {
        const caption = `فاتورة طلبك رقم ${order.orderNumber} - توريد بلس (tawreedpluse.ye)\nInvoice ${generated.invoiceNumber} · Total: ${money(order.totalAmount)} ${order.currency}`;
        const sendRes = await this.sendPdfDocument(resolvedCustomerWaId, mediaId, invoiceRecord.pdfUrl, generated.filename, caption);
        customerStatus = sendRes.status === 'SENT' ? InvoiceDeliveryStatus.SENT : InvoiceDeliveryStatus.FAILED;
        await this.prisma.orderInvoice.update({
          where: { id: invoiceRecord.id },
          data: {
            customerDeliveryStatus: customerStatus,
            customerAttempts: { increment: 1 },
            customerExternalMsgId: sendRes.externalMessageId ?? undefined,
            customerLastError: sendRes.status === 'SENT' ? null : sendRes.errorMessage?.slice(0, 500),
            ...(sendRes.status === 'SENT' ? { customerSentAt: new Date() } : {}),
          },
        });
      }
    }

    // 2. Admin copy delivery (configured in Dashboard Settings -> Contact -> WhatsApp, never hardcoded)
    let adminStatus = invoiceRecord.adminDeliveryStatus;
    if (adminStatus !== InvoiceDeliveryStatus.SENT) {
      if (!adminWaId || adminWaId.length < 8) {
        adminStatus = InvoiceDeliveryStatus.SKIPPED;
        await this.prisma.orderInvoice.update({
          where: { id: invoiceRecord.id },
          data: {
            adminDeliveryStatus: adminStatus,
            adminPhone: null,
            adminLastError: 'Admin WhatsApp phone is not configured in Dashboard Settings (CONTACT_INFO.whatsapp)',
          },
        });
      } else {
        const biz = order.customer.businessName ? ` (${order.customer.businessName})` : '';
        const adminCaption = `طلب جملة جديد ${order.orderNumber}\nالعميل: ${order.customer.fullName}${biz}\nالهاتف: ${order.customer.phone}\nالإجمالي: ${money(order.totalAmount)} ${order.currency}`;
        const sendRes = await this.sendPdfDocument(adminWaId, mediaId, invoiceRecord.pdfUrl, generated.filename, adminCaption);
        adminStatus = sendRes.status === 'SENT' ? InvoiceDeliveryStatus.SENT : InvoiceDeliveryStatus.FAILED;
        await this.prisma.orderInvoice.update({
          where: { id: invoiceRecord.id },
          data: {
            adminDeliveryStatus: adminStatus,
            adminPhone: adminWaId,
            adminAttempts: { increment: 1 },
            adminExternalMsgId: sendRes.externalMessageId ?? undefined,
            adminLastError: sendRes.status === 'SENT' ? null : sendRes.errorMessage?.slice(0, 500),
            ...(sendRes.status === 'SENT' ? { adminSentAt: new Date() } : {}),
          },
        });
      }
    }

    return {
      invoiceNumber: invoiceRecord.invoiceNumber,
      pdfUrl: invoiceRecord.pdfUrl,
      customerStatus,
      adminStatus,
      adminPhone: adminWaId || null,
    };
  }

  private async sendPdfDocument(
    toWaId: string,
    mediaId: string | null,
    pdfUrl: string | null,
    filename: string,
    caption: string,
  ): Promise<WhatsAppSendResult> {
    if (mediaId) {
      return this.waClient.sendDocumentById(toWaId, mediaId, filename, caption);
    }
    if (pdfUrl) {
      return this.waClient.sendDocumentByUrl(toWaId, pdfUrl, filename, caption);
    }
    return { externalMessageId: null, status: 'FAILED', errorMessage: 'No WhatsApp mediaId or HTTPS pdfUrl available' };
  }

  private toPublicUrl(raw: string): string | null {
    const publicUrl = this.config.get<AppConfig['publicUrl']>('publicUrl');
    const driver = this.config.get<string>('storage.driver');
    const mediaBaseUrl = driver === 's3' ? this.config.get<string>('storage.s3.publicUrl') : undefined;
    return normalizeMediaUrl(raw, { publicUrl, mediaBaseUrl }) ?? null;
  }
}

async function renderInvoicePdf(input: {
  order: {
    orderNumber: string;
    placedAt: Date;
    subtotal: Prisma.Decimal;
    discountAmount: Prisma.Decimal;
    shippingFee: Prisma.Decimal;
    taxAmount: Prisma.Decimal;
    paymentFeeSnapshot: Prisma.Decimal;
    totalAmount: Prisma.Decimal;
    currency: string;
    deliveryMethod: string;
    shippingAddress: Prisma.JsonValue;
    customer: {
      fullName: string;
      phone: string | null;
      email: string | null;
      businessName: string | null;
      businessAddress: string | null;
    };
    items: Array<{
      productNameEn: string;
      productNameAr: string;
      variantTitle: string | null;
      sku: string;
      quantity: number;
      unitPrice: Prisma.Decimal;
      totalPrice: Prisma.Decimal;
    }>;
  };
  store: { storeNameEn: string; addressEn: string | null };
  contactInfo: Record<string, unknown>;
  invoiceNumber: string;
}): Promise<Buffer> {
  const { order, store, contactInfo, invoiceNumber } = input;
  const doc = new PDFDocument({ size: 'A4', margin: 45 });
  const chunks: Buffer[] = [];

  return new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    doc.fillColor('#147A5D').fontSize(20).font('Helvetica-Bold').text('TAWREED PLUS  |  tawreedpluse.ye');
    doc.fillColor('#1B2D27').fontSize(10).font('Helvetica').text(store.storeNameEn || 'Tawreed Plus');
    if (store.addressEn) doc.text(store.addressEn);
    if (typeof contactInfo.phone === 'string' && contactInfo.phone) doc.text(`Phone: ${contactInfo.phone}`);
    if (typeof contactInfo.email === 'string' && contactInfo.email) doc.text(`Email: ${contactInfo.email}`);

    doc.moveDown(0.8);
    doc.strokeColor('#CEE6DD').lineWidth(1).moveTo(45, doc.y).lineTo(550, doc.y).stroke();
    doc.moveDown(0.8);

    // Invoice & Order metadata
    doc.fillColor('#1B2D27').fontSize(14).font('Helvetica-Bold').text('WHOLESALE TAX / ORDER INVOICE');
    doc.moveDown(0.3);
    doc.fontSize(10).font('Helvetica');
    doc.text(`Invoice Number: ${invoiceNumber}`);
    doc.text(`Order Number:   ${order.orderNumber}`);
    doc.text(`Order Date:     ${order.placedAt.toISOString().replace('T', ' ').slice(0, 19)} UTC`);
    doc.text(`Currency:       ${order.currency}`);

    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').text('Customer & Business Details');
    doc.font('Helvetica');
    doc.text(`Customer: ${safeAsciiOrUtf(order.customer.fullName)} (${order.customer.phone})`);
    if (order.customer.businessName) doc.text(`Business Name: ${safeAsciiOrUtf(order.customer.businessName)}`);
    if (order.customer.businessAddress) doc.text(`Business Location: ${safeAsciiOrUtf(order.customer.businessAddress)}`);
    doc.text(`Delivery Method: ${order.deliveryMethod}`);

    const addr = order.shippingAddress as Record<string, unknown> | null;
    if (addr && typeof addr === 'object') {
      const summary = [addr.city, addr.area, addr.street, addr.fullAddress]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map(safeAsciiOrUtf)
        .join(', ');
      if (summary) doc.text(`Delivery Address: ${summary}`);
    }

    doc.moveDown(1);

    // Table header
    const tableTop = doc.y;
    doc.rect(45, tableTop, 505, 22).fill('#E3F5EE');
    doc.fillColor('#1B2D27').font('Helvetica-Bold').fontSize(9);
    doc.text('#', 52, tableTop + 6, { width: 22 });
    doc.text('Product / SKU', 76, tableTop + 6, { width: 235 });
    doc.text('Qty', 315, tableTop + 6, { width: 45, align: 'right' });
    doc.text('Unit Price', 368, tableTop + 6, { width: 85, align: 'right' });
    doc.text('Total', 458, tableTop + 6, { width: 85, align: 'right' });

    let y = tableTop + 28;
    doc.font('Helvetica').fontSize(9);
    order.items.forEach((item, idx) => {
      if (y > 720) {
        doc.addPage();
        y = 50;
      }
      const title = safeAsciiOrUtf(item.productNameEn || item.productNameAr);
      const variant = item.variantTitle ? ` (${safeAsciiOrUtf(item.variantTitle)})` : '';
      doc.fillColor('#1B2D27').text(String(idx + 1), 52, y, { width: 22 });
      doc.text(`${title}${variant} [${item.sku}]`, 76, y, { width: 235 });
      doc.text(String(item.quantity), 315, y, { width: 45, align: 'right' });
      doc.text(`${money(item.unitPrice)} ${order.currency}`, 368, y, { width: 85, align: 'right' });
      doc.text(`${money(item.totalPrice)} ${order.currency}`, 458, y, { width: 85, align: 'right' });
      y += 20;
      doc.strokeColor('#EBF5F1').lineWidth(0.5).moveTo(45, y - 3).lineTo(550, y - 3).stroke();
    });

    y += 12;
    const drawSummaryRow = (label: string, val: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 10);
      doc.text(label, 330, y, { width: 120, align: 'right' });
      doc.text(val, 455, y, { width: 90, align: 'right' });
      y += bold ? 20 : 16;
    };

    drawSummaryRow('Subtotal:', `${money(order.subtotal)} ${order.currency}`);
    drawSummaryRow('Delivery Fee:', `${money(order.shippingFee)} ${order.currency}`);
    if (Number(order.discountAmount) > 0) {
      drawSummaryRow('Discount:', `-${money(order.discountAmount)} ${order.currency}`);
    }
    if (Number(order.taxAmount) > 0) {
      drawSummaryRow('Tax:', `${money(order.taxAmount)} ${order.currency}`);
    }
    if (Number(order.paymentFeeSnapshot) > 0) {
      drawSummaryRow('Payment Fee:', `${money(order.paymentFeeSnapshot)} ${order.currency}`);
    }
    doc.strokeColor('#147A5D').lineWidth(1).moveTo(330, y).lineTo(550, y).stroke();
    y += 6;
    drawSummaryRow('FINAL TOTAL:', `${money(order.totalAmount)} ${order.currency}`, true);

    doc.moveDown(2);
    doc.fillColor('#546E66').font('Helvetica').fontSize(9).text('Thank you for doing business with Tawreed Plus (tawreedpluse.ye).', 45);
    doc.end();
  });
}

function safeAsciiOrUtf(input: string): string {
  // Built-in PDFKit Helvetica supports WinAnsi; strip ASCII control characters cleanly.
  return Array.from(input, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : ch;
  })
    .join('')
    .trim();
}
