import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CustomerStatus, Prisma, WholesaleQualificationStatus } from '@prisma/client';
import type { Lang } from '../../common/decorators';
import type { AppConfig } from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { AccessControlService } from '../auth/access-control.service';
import { WhatsAppCustomerService } from './whatsapp-customer.service';
import type { WhatsAppDraftCheckout } from './whatsapp.types';

export interface QualificationHandlingResult {
  handled: boolean;
  replyText?: string;
  buttons?: Array<{ id: string; title: string }>;
  qualificationStatus: WholesaleQualificationStatus;
}

const YES_WHOLESALE_RE =
  /^(?:نعم|ايوه|أيوه|أيوة|ايوة|بلى|صحيح|أكيد|اكيد|تاجر|محل|صاحب محل|صاحب عمل|جملة|yes|yeah|yep|owner|shop|business|wholesale|wholesaler)(?=$|\s|[!.,،؟])/i;
const NO_WHOLESALE_RE =
  /^(?:لا|لأ|كلا|فرد|شخصي|مستهلك|عادي|no|nope|personal|individual|retail)(?=$|\s|[!.,،؟])/i;
const GREETING_ONLY_RE = /^(?:مرحبا|مرحباً|اهلا|أهلا|أهلاً|السلام عليكم|هلا|hello|hi|hey|start|menu)$/i;

@Injectable()
export class WholesaleQualificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly access: AccessControlService,
    private readonly waCustomers: WhatsAppCustomerService,
  ) {}

  async assertEligible(customerId: string) {
    const c = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, status: true, deletedAt: true, qualificationStatus: true, businessName: true, businessAddress: true },
    });
    if (!c || c.deletedAt || c.status !== CustomerStatus.ACTIVE) {
      throw new ForbiddenException('Customer account is suspended or inactive');
    }
    if (c.qualificationStatus !== WholesaleQualificationStatus.ELIGIBLE) {
      throw new ForbiddenException('Wholesale qualification is required before viewing wholesale prices or placing orders');
    }
    return c;
  }

  /**
   * Authoritative PostgreSQL-backed qualification gate for inbound WhatsApp messages.
   * Returns `{ handled: true, ... }` when the customer is not yet ELIGIBLE so Gemini
   * shopping tools and wholesale prices are completely bypassed until qualified.
   */
  async handleInboundGate(input: {
    conversationId: string;
    customerId: string;
    draftCheckout: WhatsAppDraftCheckout;
    messageText: string;
    interactiveId?: string;
    lang: Lang;
  }): Promise<QualificationHandlingResult> {
    const customer = await this.prisma.customer.findUnique({
      where: { id: input.customerId },
      select: {
        id: true,
        status: true,
        deletedAt: true,
        qualificationStatus: true,
        isWholesaleBuyer: true,
        businessName: true,
        businessAddress: true,
      },
    });
    if (!customer || customer.deletedAt) {
      throw new ForbiddenException('Customer account is not active');
    }

    const isAr = input.lang === 'ar';

    if (customer.status === CustomerStatus.SUSPENDED || customer.qualificationStatus === WholesaleQualificationStatus.SUSPENDED) {
      return {
        handled: true,
        qualificationStatus: WholesaleQualificationStatus.SUSPENDED,
        replyText: isAr
          ? 'تم إيقاف حسابك التجاري مؤقتاً من قبل الإدارة. يرجى التواصل مع خدمة العملاء للمراجعة.'
          : 'Your wholesale account is currently suspended. Please contact customer support for review.',
      };
    }

    // Qualified customers never get asked qualification questions again.
    if (customer.qualificationStatus === WholesaleQualificationStatus.ELIGIBLE) {
      return { handled: false, qualificationStatus: WholesaleQualificationStatus.ELIGIBLE };
    }

    const text = input.messageText.trim();

    if (customer.qualificationStatus === WholesaleQualificationStatus.NOT_ELIGIBLE) {
      if (input.interactiveId === 'QUAL_REAPPLY' || YES_WHOLESALE_RE.test(text)) {
        await this.prisma.customer.update({
          where: { id: customer.id },
          data: { qualificationStatus: WholesaleQualificationStatus.QUALIFICATION_PENDING, isWholesaleBuyer: true },
        });
        await this.access.invalidateCustomer(customer.id);
        return {
          handled: true,
          qualificationStatus: WholesaleQualificationStatus.QUALIFICATION_PENDING,
          replyText: isAr
            ? 'ممتاز! لاستكمال تأهيل حساب الجملة، ما اسم المحل أو النشاط التجاري؟'
            : 'Great! To complete wholesale qualification, what is your business or shop name?',
        };
      }
      return {
        handled: true,
        qualificationStatus: WholesaleQualificationStatus.NOT_ELIGIBLE,
        replyText: isAr
          ? 'عذراً، أسعار الجملة والطلبات في توريد بلس (tawreedpluse.ye) مخصصة لأصحاب المحلات والأعمال وتجار الجملة فقط.'
          : 'Sorry, wholesale prices and ordering on Tawreed Plus (tawreedpluse.ye) are exclusively for shop owners, businesses, and wholesalers.',
        buttons:
          isAr
            ? [{ id: 'QUAL_REAPPLY', title: 'أنا صاحب نشاط تجاري' }]
            : [{ id: 'QUAL_REAPPLY', title: 'I own a business' }],
      };
    }

    // Step 1: Confirm whether the customer is a shop owner / business owner / wholesaler.
    if (customer.qualificationStatus === WholesaleQualificationStatus.NEW || customer.isWholesaleBuyer === null) {
      if (input.interactiveId === 'QUAL_NO' || NO_WHOLESALE_RE.test(text)) {
        await this.prisma.customer.update({
          where: { id: customer.id },
          data: { qualificationStatus: WholesaleQualificationStatus.NOT_ELIGIBLE, isWholesaleBuyer: false },
        });
        await this.access.invalidateCustomer(customer.id);
        return {
          handled: true,
          qualificationStatus: WholesaleQualificationStatus.NOT_ELIGIBLE,
          replyText: isAr
            ? 'شكراً لتواصلك مع توريد بلس (tawreedpluse.ye). عروض وأسعار الجملة متاحة فقط لأصحاب المحلات والأعمال وتجار الجملة.'
            : 'Thank you for contacting Tawreed Plus (tawreedpluse.ye). Wholesale pricing is only available to shop owners, businesses, and wholesalers.',
        };
      }

      if (input.interactiveId === 'QUAL_YES' || YES_WHOLESALE_RE.test(text)) {
        await this.prisma.customer.update({
          where: { id: customer.id },
          data: { qualificationStatus: WholesaleQualificationStatus.QUALIFICATION_PENDING, isWholesaleBuyer: true },
        });
        await this.access.invalidateCustomer(customer.id);
        return {
          handled: true,
          qualificationStatus: WholesaleQualificationStatus.QUALIFICATION_PENDING,
          replyText: isAr
            ? 'أهلاً بك شريكنا التجاري! لعرض أسعار الجملة وتفعيل الطلب، أجبنا على الخطوتين التاليتين:\nما اسم المحل أو النشاط التجاري؟'
            : 'Welcome! To unlock wholesale prices and ordering:\nWhat is your shop or business name?',
        };
      }

      // First contact: ask Q1 with interactive Yes/No buttons.
      await this.prisma.customer.update({
        where: { id: customer.id },
        data: { qualificationStatus: WholesaleQualificationStatus.QUALIFICATION_PENDING },
      });
      await this.access.invalidateCustomer(customer.id);
      return {
        handled: true,
        qualificationStatus: WholesaleQualificationStatus.QUALIFICATION_PENDING,
        replyText: isAr
          ? 'مرحباً بك في توريد بلس (tawreedpluse.ye)!\nقبل عرض أسعار الجملة، يرجى تأكيد التالي:\nهل أنت صاحب محل أو صاحب عمل أو تاجر جملة؟'
          : 'Welcome to Tawreed Plus (tawreedpluse.ye)!\nBefore we share wholesale prices, please confirm:\nAre you a shop owner, business owner, or wholesaler?',
        buttons: isAr
          ? [
              { id: 'QUAL_YES', title: 'نعم، صاحب عمل/جملة' },
              { id: 'QUAL_NO', title: 'لا، طلب شخصي' },
            ]
          : [
              { id: 'QUAL_YES', title: 'Yes, Business/Shop' },
              { id: 'QUAL_NO', title: 'No, Personal' },
            ],
      };
    }

    // Step 2: Collect business/shop name.
    if (!customer.businessName) {
      if (!text || text.length < 2 || GREETING_ONLY_RE.test(text) || /^\d+$/.test(text)) {
        return {
          handled: true,
          qualificationStatus: WholesaleQualificationStatus.QUALIFICATION_PENDING,
          replyText: isAr
            ? 'يرجى كتابة اسم المحل أو النشاط التجاري بوضوح (حرفان على الأقل).'
            : 'Please enter your shop or business name clearly (at least 2 characters).',
        };
      }
      await this.prisma.customer.update({
        where: { id: customer.id },
        data: { businessName: text.slice(0, 160), qualificationStatus: WholesaleQualificationStatus.QUALIFICATION_PENDING },
      });
      await this.access.invalidateCustomer(customer.id);
      return {
        handled: true,
        qualificationStatus: WholesaleQualificationStatus.QUALIFICATION_PENDING,
        replyText: isAr
          ? `تم حفظ اسم النشاط: *${text.slice(0, 160)}*\nالآن يرجى كتابة عنوان أو موقع المحل التجاري (المدينة والمنطقة والشارع).`
          : `Saved business name: *${text.slice(0, 160)}*\nNow please provide your business address or location (city, area, street).`,
      };
    }

    // Step 3: Collect business address/location.
    if (!customer.businessAddress) {
      if (!text || text.length < 3 || GREETING_ONLY_RE.test(text)) {
        return {
          handled: true,
          qualificationStatus: WholesaleQualificationStatus.QUALIFICATION_PENDING,
          replyText: isAr
            ? 'يرجى كتابة عنوان أو موقع المحل التجاري بوضوح (المدينة والمنطقة).'
            : 'Please provide your business address or location clearly (city and area).',
        };
      }

      const autoQualify = this.config.get<AppConfig['wholesale']>('wholesale')?.autoQualify ?? true;
      const nextStatus = autoQualify ? WholesaleQualificationStatus.ELIGIBLE : WholesaleQualificationStatus.QUALIFICATION_PENDING;
      const cleanAddress = text.slice(0, 300);

      await this.prisma.customer.update({
        where: { id: customer.id },
        data: {
          businessAddress: cleanAddress,
          city: cleanAddress.split(/[،,-]/)[0]?.trim().slice(0, 80) || undefined,
          qualificationStatus: nextStatus,
          ...(autoQualify ? { qualifiedAt: new Date() } : {}),
        },
      });
      await this.access.invalidateCustomer(customer.id);

      await this.prisma.auditLog
        .create({
          data: {
            action: 'STATUS_CHANGE',
            entityType: 'CustomerQualification',
            entityId: customer.id,
            newValues: {
              qualificationStatus: nextStatus,
              isWholesaleBuyer: true,
              businessName: customer.businessName,
              businessAddress: cleanAddress,
            } as Prisma.InputJsonValue,
          },
        })
        .catch(() => undefined);

      await this.waCustomers.updateConversationDraft(input.conversationId, input.draftCheckout, {
        stage: autoQualify ? 'BROWSING' : 'QUALIFICATION_REVIEW',
      });

      if (autoQualify) {
        return {
          handled: true,
          qualificationStatus: WholesaleQualificationStatus.ELIGIBLE,
          replyText: isAr
            ? `تم تأهيل حسابك التجاري بنجاح في توريد بلس (tawreedpluse.ye)!\nالنشاط: *${customer.businessName}*\nالموقع: *${cleanAddress}*\n\nيمكنك الآن السؤال عن أي منتج أو السعر بالجملة أو إرسال اسم المنتج وسنخدمك فوراً.`
            : `Your wholesale account is now qualified on Tawreed Plus (tawreedpluse.ye)!\nBusiness: *${customer.businessName}*\nLocation: *${cleanAddress}*\n\nYou can now ask for wholesale prices, search products, and place orders.`,
        };
      }

      return {
        handled: true,
        qualificationStatus: WholesaleQualificationStatus.QUALIFICATION_PENDING,
        replyText: isAr
          ? `تم استلام بياناتك التجارية وهي الآن قيد مراجعة الإدارة. سنقوم بإبلاغك فور تفعيل أسعار الجملة لحسابك.`
          : `Your business details have been received and are pending admin review. We'll notify you as soon as wholesale pricing is activated.`,
      };
    }

    // All 3 answers exist, waiting for manual admin review when autoQualify=false.
    return {
      handled: true,
      qualificationStatus: customer.qualificationStatus,
      replyText: isAr
        ? 'طلب تأهيل حسابك التجاري قيد المراجعة من قبل الإدارة. سيتم إشعارك فور الموافقة.'
        : 'Your wholesale account qualification is pending admin review. You will be notified upon approval.',
    };
  }
}
