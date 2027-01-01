import type { Lang } from '../../common/decorators';
import { normalizeStorefrontPhone, toAsciiDigits } from './storefront-phone';

export type OnboardingStage =
  | 'awaiting_customer_name'
  | 'awaiting_customer_phone'
  | 'awaiting_customer_type'
  | 'awaiting_returning_name'
  | 'awaiting_returning_phone'
  | 'awaiting_returning_otp'
  | 'awaiting_returning_retry'
  | 'awaiting_business_name'
  | 'awaiting_business_location'
  | 'awaiting_business_activity'
  | 'awaiting_purchasing_type'
  | 'awaiting_offers_permission'
  | 'onboarding_completed';

export type PurchasingType = 'wholesale' | 'retail' | 'personal';

export interface StorefrontOnboardingState {
  stage: OnboardingStage;
  customerName?: string;
  customerPhone?: string;
  phoneVerified?: boolean;
  returningCandidateName?: string;
  returningCandidatePhone?: string;
  businessName?: string;
  businessLocation?: string;
  businessActivity?: string;
  purchasingType?: PurchasingType;
  customerType?: 'business' | 'individual';
  businessQualified: boolean;
  offersPermission?: boolean | null;
  offersDeclined?: boolean;
}

export interface StorefrontChoice {
  label: string;
  value: string;
}

export interface OnboardingStepResult {
  nextState: StorefrontOnboardingState;
  handled: boolean;
  replyText?: string;
  choices?: StorefrontChoice[];
  lookupReturningCustomer?: { name: string; normalizedPhone: string };
  checkNewCustomerPhone?: { normalizedPhone: string };
  verifyReturningOtp?: { otpCode: string };
  resendReturningOtp?: boolean;
  checkInboundVerification?: boolean;
  shouldStartDiscovery?: boolean;
  profileUpdated?: boolean;
}

export function buildStepChoices(stage: OnboardingStage, lang: Lang): StorefrontChoice[] | undefined {
  const isAr = lang === 'ar';
  switch (stage) {
    case 'awaiting_customer_type':
      return isAr
        ? [
            { label: 'نشاط تجاري', value: 'نشاط تجاري' },
            { label: 'استخدام شخصي', value: 'استخدام شخصي' },
          ]
        : [
            { label: 'Business', value: 'Business' },
            { label: 'Personal use', value: 'Personal use' },
          ];
    case 'awaiting_returning_otp':
      return isAr
        ? [
            { label: 'تحققت من الإرسال', value: 'تحققت من الإرسال' },
            { label: 'تسجيل عميل جديد', value: 'تسجيل عميل جديد' },
          ]
        : [
            { label: 'I sent the message', value: 'I sent the message' },
            { label: 'Register as new customer', value: 'Register as new customer' },
          ];
    case 'awaiting_returning_retry':
      return isAr
        ? [
            { label: 'تسجيل عميل جديد', value: 'تسجيل عميل جديد' },
            { label: 'إعادة إدخال البيانات', value: 'إعادة إدخال البيانات' },
          ]
        : [
            { label: 'Register as new customer', value: 'Register as new customer' },
            { label: 'Re-enter details', value: 'Re-enter details' },
          ];
    case 'awaiting_purchasing_type':
      return isAr
        ? [
            { label: 'جملة', value: 'جملة' },
            { label: 'تجزئة', value: 'تجزئة' },
          ]
        : [
            { label: 'Wholesale', value: 'Wholesale' },
            { label: 'Retail', value: 'Retail' },
          ];
    case 'awaiting_offers_permission':
      return isAr
        ? [
            { label: 'نعم، اعرض المنتجات والعروض', value: 'نعم، اعرض المنتجات والعروض' },
            { label: 'لا، شكراً', value: 'لا، شكراً' },
          ]
        : [
            { label: 'Yes, show products and offers', value: 'Yes, show products and offers' },
            { label: 'No, thanks', value: 'No, thanks' },
          ];
    default:
      return undefined;
  }
}

export function computeBusinessQualified(state: Partial<StorefrontOnboardingState>): boolean {
  if (state.customerType !== 'business') return false;
  if (!state.customerName?.trim()) return false;
  if (!state.businessName?.trim()) return false;
  if (!state.businessLocation?.trim()) return false;
  if (!state.businessActivity?.trim()) return false;
  if (state.purchasingType !== 'wholesale' && state.purchasingType !== 'retail') return false;
  return true;
}

export function buildInitialOnboardingState(profile?: {
  fullName?: string | null;
  phone?: string | null;
  businessName?: string | null;
  city?: string | null;
  isWholesaleBuyer?: boolean | null;
}): StorefrontOnboardingState {
  const customerName = profile?.fullName?.trim() || undefined;
  const customerPhone = profile?.phone?.trim() ? normalizeStorefrontPhone(profile.phone) ?? undefined : undefined;
  const businessName = profile?.businessName?.trim() || undefined;
  const businessLocation = profile?.city?.trim() || undefined;
  const customerType: 'business' | 'individual' | undefined =
    profile?.isWholesaleBuyer === false
      ? 'individual'
      : businessName || profile?.isWholesaleBuyer === true
        ? 'business'
        : undefined;
  const purchasingType: PurchasingType | undefined =
    profile?.isWholesaleBuyer === false
      ? 'personal'
      : profile?.isWholesaleBuyer === true
        ? 'wholesale'
        : undefined;

  const base: StorefrontOnboardingState = {
    stage: 'awaiting_customer_name',
    customerName,
    customerPhone,
    phoneVerified: Boolean(customerPhone),
    businessName,
    businessLocation,
    customerType,
    purchasingType,
    businessQualified: false,
    offersPermission: null,
    offersDeclined: false,
  };

  base.stage = nextMissingOnboardingStage(base);
  base.businessQualified = computeBusinessQualified(base);
  return base;
}

export function nextMissingOnboardingStage(state: StorefrontOnboardingState): OnboardingStage {
  if (!state.customerName?.trim()) return 'awaiting_customer_name';
  if (!state.customerPhone?.trim()) return 'awaiting_customer_phone';
  if (!state.customerType) return 'awaiting_customer_type';

  if (state.customerType === 'individual') {
    if (!state.businessLocation?.trim() && state.stage !== 'awaiting_offers_permission' && state.stage !== 'onboarding_completed') {
      return 'awaiting_business_location';
    }
    if (state.offersPermission === null || state.offersPermission === undefined) {
      return 'awaiting_offers_permission';
    }
    return 'onboarding_completed';
  }

  if (!state.businessName?.trim()) return 'awaiting_business_name';
  if (!state.businessActivity?.trim()) return 'awaiting_business_activity';
  if (!state.businessLocation?.trim() && state.stage !== 'awaiting_purchasing_type' && state.stage !== 'awaiting_offers_permission' && state.stage !== 'onboarding_completed') {
    return 'awaiting_business_location';
  }
  if (state.purchasingType !== 'wholesale' && state.purchasingType !== 'retail') {
    return 'awaiting_purchasing_type';
  }
  if (state.offersPermission === null || state.offersPermission === undefined) {
    return 'awaiting_offers_permission';
  }
  return 'onboarding_completed';
}

export function buildStepPrompt(stage: OnboardingStage, lang: Lang, state: StorefrontOnboardingState): string {
  const isAr = lang === 'ar';
  const name = state.customerName?.trim();
  const biz = state.businessName?.trim();
  const loc = state.businessLocation?.trim();

  switch (stage) {
    case 'awaiting_customer_name':
      return isAr
        ? 'يا مرحبا بك في توريد بلس 🌹\n\nحياك الله ونورتنا! يسعدني أساعدك تحصل على أفضل المنتجات والعروض المناسبة لاحتياجك.\n\nخلينا نتعرف عليك أولاً، ما اسمك الكريم؟'
        : "Welcome to Tawreed Plus! 🌹\n\nI'm glad you're here and would be happy to help you find the best products and offers for your needs.\n\nLet's get to know you first — what is your name?";

    case 'awaiting_customer_phone':
      return isAr
        ? `تشرفنا أستاذ ${name ?? ''} 🌹\n\nالرجاء إدخال رقم جوالك مع رمز الدولة (الافتراضي لليمن 967+):`
        : `Nice to meet you, ${name ?? ''} 🌹\n\nPlease enter your mobile phone number with country code (default for Yemen +967):`;

    case 'awaiting_customer_type':
      return isAr
        ? 'هل تشتري لصالح نشاط تجاري أم للاستخدام الشخصي؟'
        : 'Are you purchasing for a business or for personal use?';

    case 'awaiting_returning_name':
      return isAr
        ? 'يا مرحبا بعودتك في توريد بلس 🌹\n\nإذا سبق وتعاملت معنا، ما اسمك الكريم المسجل لدينا؟'
        : 'Welcome back to Tawreed Plus! 🌹\n\nWhat is your registered full name?';

    case 'awaiting_returning_phone':
      return isAr
        ? `شكراً أستاذ ${state.returningCandidateName ?? ''} 🌹\n\nالرجاء إدخال رقم هاتفك مع رمز الدولة (الافتراضي لليمن 967+):`
        : `Thank you, ${state.returningCandidateName ?? ''} 🌹\n\nPlease enter your mobile phone number with country code (default for Yemen +967):`;

    case 'awaiting_returning_otp':
      return isAr
        ? 'لتأكيد ملكية رقمك واسترجاع بياناتك، أرسل أي رسالة من رقمك عبر واتساب إلى الرقم +1 (555) 983-8579 عبر الزر أدناه، ثم اضغط «تحققت من الإرسال»:'
        : 'To verify ownership of your number and restore your profile, send any WhatsApp message from your number to +1 (555) 983-8579 using the button below, then tap "I sent the message":';

    case 'awaiting_returning_retry':
      return isAr
        ? 'لم نعثر على سجل عميل مطابق للبيانات المدخلة.\n\nهل تفضل تسجيل عميل جديد أم إعادة إدخال البيانات؟'
        : 'We could not find a matching customer record for the details provided.\n\nWould you like to register as a new customer or re-enter your details?';

    case 'awaiting_business_name':
      return isAr
        ? 'ما اسم نشاطك التجاري؟\n\nمثلاً: مؤسسة النور، بقالة البركة، مكتبة الأمل، سوبر ماركت الوفاء.'
        : 'What is your business or shop name?\n\nFor example: Noor Trading, Al Baraka Grocery, Al Amal Bookshop, Al Wafaa Supermarket.';

    case 'awaiting_business_location':
      if (state.customerType === 'individual') {
        if (isAr) {
          return name
            ? `على الرحب والسعة أستاذ ${name}، نخدم الأفراد بكل سرور (علماً أن عرض الأسعار يتطلب تسجيل بيانات نشاط تجاري).\n\nفي أي مدينة أو منطقة تتواجد حالياً؟`
            : 'على الرحب والسعة، نخدم الأفراد بكل سرور (علماً أن عرض الأسعار يتطلب تسجيل بيانات نشاط تجاري).\n\nفي أي مدينة أو منطقة تتواجد حالياً؟';
        }
        return name
          ? `Gladly, ${name} — we are happy to help individual visitors too (please note that viewing product prices requires business details).\n\nWhich city or area are you located in?`
          : 'Gladly — which city or area are you located in?';
      }
      if (isAr) {
        return biz
          ? `ممتاز، حيا الله ${biz}.\n\nفي أي مدينة أو منطقة يقع نشاطكم التجاري؟`
          : 'ممتاز.\n\nفي أي مدينة أو منطقة يقع نشاطكم التجاري؟';
      }
      return biz
        ? `Wonderful, welcome ${biz}.\n\nWhich city or area is your business located in?`
        : 'Wonderful.\n\nWhich city or area is your business located in?';

    case 'awaiting_business_activity':
      return isAr
        ? 'تمام، وما طبيعة المنتجات اللي يوفرها نشاطكم؟'
        : 'Got it — what kind of products does your business carry?';

    case 'awaiting_purchasing_type':
      return isAr
        ? 'جميل جداً.\n\nهل طبيعة شرائكم غالباً بالجملة أم بالتجزئة؟'
        : 'Great.\n\nDo you usually purchase wholesale or retail?';

    case 'awaiting_offers_permission':
      if (state.customerType === 'individual') {
        if (isAr) {
          return 'تم تسجيل بياناتك بنجاح. نظراً لأن سياسة الأسعار مخصصة للأنشطة التجارية، يمكنك تصفح المنتجات ومواصفاتها بدون أسعار.\n\nتحب أعرض لك المنتجات المتوفرة حالياً؟';
        }
        return 'Your details are noted. Since pricing is currently gated to registered business details, you can browse products and specifications without prices.\n\nWould you like me to show you our available products?';
      }
      if (isAr) {
        return 'تمام، اكتملت بيانات نشاطكم.\n\nتحب أعرض لك الآن المنتجات المتوفرة وأسعارها؟';
      }
      return 'Great, your business details are complete.\n\nWould you like me to show you our available products and prices now?';

    case 'onboarding_completed':
    default:
      return isAr ? 'كيف أقدر أساعدك اليوم؟' : 'How can I help you today?';
  }
}

const GREETING_RE =
  /^(?:مرحبا+|مرحبًا|اهلا+|أهلا+|اهلين|أهلين|السلام عليكم(?: ورحمة الله(?: وبركاته)?)?|وعليكم السلام|هلا+|هلا والله|حياك|صباح الخير|مساء الخير|hi|hello|hey|good morning|good evening|greetings)[!.،؟?\s]*$/i;

const INDIVIDUAL_RE =
  /^(?:لا\s*يوجد|لا\s*امثل|لا\s*أمثل|ما\s*عندي(?:\s*محل|\s*نشاط|\s*شركة)?|بدون(?:\s*محل|\s*شركة)?|فردي|عميل\s*فردي|شخصي|استخدام\s*شخصي|حساب\s*شخصي|لنفسي|انا\s*فرد|أنا\s*فرد|no\s*business|not\s*a\s*business|individual|personal(?:\s*use)?|just\s*me|none|skip|تخطي)[!.،؟?\s]*$/i;

const SKIP_RE = /^(?:تخطي|لاحقا|لاحقاً|لا\s*ارغب|لا\s*أرغب|skip|later|pass|none|n\/a)[!.،؟?\s]*$/i;

const AFFIRMATIVE_RE =
  /^(?:نعم|ايوه|أيوه|أيوة|ايوة|اكيد|أكيد|طبعا|طبعاً|تفضل|اعرض|أعرض|اعرضها|وريني|ورني|هات|موافق|تمام|اوكي|أوكي|ok|okay|yes|yeah|yep|sure|please|go\s*ahead|show\s*me|of\s*course|definitely)[!.،؟?\s]*/i;

const NEGATIVE_RE =
  /^(?:لا|لأ|لا\s*شكرا|لا\s*شكراً|ما\s*احتاج|ما\s*أحتاج|بعدين|لاحقا|لاحقاً|ليس\s*الان|ليس\s*الآن|مش\s*الحين|مش\s*الآن|no|no\s*thanks|nope|not\s*now|later|decline)[!.،؟?\s]*$/i;

const PRODUCT_INTENT_RE =
  /(?:منتج|منتجات|عروض|سعر|اسعار|أسعار|أقلام|اقلام|دفاتر|ورق|أدوات|ادوات|مكتبية|طلب|سلة|كتالوج|بحث|متوفر|توصيل|خصم|products?|catalog|offers?|prices?|pens?|notebooks?|paper|office\s*supplies|cart|order|delivery|discount|buy|search)/i;

function isUnclearText(raw: string): boolean {
  const t = raw.trim();
  if (!t || t.length < 2) return true;
  if (/^[\d\s\p{P}\p{S}]+$/u.test(t)) return true;
  if (/^(?:نعم|لا|اوكي|ok|yes|no|\?+|؟+)$/i.test(t)) return true;
  return false;
}

function cleanCustomerName(raw: string): string | null {
  const s = raw
    .trim()
    .replace(/^(?:اسمي(?:\s+الكريم)?|أنا|انا|معك|معكم|الاسم|my\s+name\s+is|i\s+am|i'm|this\s+is|name\s*:?)\s+/i, '')
    .replace(/[.،,!؟?]+$/g, '')
    .trim();
  if (!s || s.length < 2 || s.length > 60) return null;
  if (PRODUCT_INTENT_RE.test(s) || GREETING_RE.test(s) || INDIVIDUAL_RE.test(s)) return null;
  if (/^[\d\s\p{P}\p{S}]+$/u.test(s)) return null;
  return s;
}

function cleanBusinessName(raw: string): string | null {
  const s = raw
    .trim()
    .replace(
      /^(?:اسمه|اسمها|اسم\s+المحل|اسم\s+الشركة|اسم\s+المؤسسة|أمثل|امثل|نحن|نعمل\s+في|the\s+business\s+name\s+is|business\s+name\s+is|company\s+name\s+is|we\s+are|i\s+represent|it's|its)\s+/i,
      '',
    )
    .replace(/[.،,!؟?]+$/g, '')
    .trim();
  if (!s || s.length < 2 || s.length > 90) return null;
  if (GREETING_RE.test(s) || isUnclearText(s)) return null;
  if (PRODUCT_INTENT_RE.test(s) && s.split(/\s+/).length > 5) return null;
  return s;
}

function cleanLocation(raw: string): string | null {
  const s = raw
    .trim()
    .replace(/^(?:في|بمدينة|مدينة|منطقة|محافظة|نتواجد\s+في|يقع\s+في|موقعنا\s+في|located\s+in|we\s+are\s+in|in|from|city\s*:?)\s+/i, '')
    .replace(/[.،,!؟?]+$/g, '')
    .trim();
  if (!s || s.length < 2 || s.length > 80) return null;
  if (GREETING_RE.test(s) || isUnclearText(s) || PRODUCT_INTENT_RE.test(s)) return null;
  return s;
}

function cleanBusinessActivity(raw: string): string | null {
  const s = raw
    .trim()
    .replace(/^(?:نشاطنا|النشاط|مجالنا|نعمل\s+في|our\s+business\s+is|activity\s+is|we\s+sell|type\s*:?)\s+/i, '')
    .replace(/[.،,!؟?]+$/g, '')
    .trim();
  if (!s || s.length < 2 || s.length > 80) return null;
  if (GREETING_RE.test(s) || isUnclearText(s)) return null;
  return s;
}

function parsePurchasingType(raw: string): PurchasingType | null {
  const t = raw.trim().toLowerCase();
  if (/(?:جملة|بالجملة|توريد|wholesale|bulk)/i.test(t)) return 'wholesale';
  if (/(?:تجزئة|بالتجزئة|مفرق|قطاعي|retail)/i.test(t)) return 'retail';
  if (/(?:شخصي|فردي|استخدام\s*شخصي|personal|individual)/i.test(t)) return 'personal';
  return null;
}

function detectExplicitCorrection(
  raw: string,
): { field: 'customerName' | 'businessName' | 'businessLocation' | 'businessActivity'; value: string } | null {
  const t = raw.trim();

  const nameMatch =
    t.match(/^(?:اسمي\s+الصحيح|تصحيح\s+الاسم|تعديل\s+الاسم|غير\s+اسمي\s+(?:إلى|الى)|actually\s+my\s+name\s+is|change\s+my\s+name\s+to|correct\s+my\s+name\s+to)\s+(.+)$/i);
  if (nameMatch?.[1]) {
    const val = cleanCustomerName(nameMatch[1]);
    if (val) return { field: 'customerName', value: val };
  }

  const bizMatch =
    t.match(/^(?:اسم\s+المحل\s+الصحيح|اسم\s+المؤسسة\s+الصحيح|اسم\s+الشركة\s+الصحيح|تعديل\s+اسم\s+(?:المحل|الشركة|المؤسسة)|غير\s+اسم\s+(?:المحل|الشركة|المؤسسة)\s+(?:إلى|الى)|actually\s+(?:the\s+)?(?:business|company|shop)\s+name\s+is|change\s+(?:the\s+)?(?:business|company|shop)\s+name\s+to)\s+(.+)$/i);
  if (bizMatch?.[1]) {
    const val = cleanBusinessName(bizMatch[1]);
    if (val) return { field: 'businessName', value: val };
  }

  const locMatch =
    t.match(/^(?:الموقع\s+الصحيح|المدينة\s+الصحيحة|تعديل\s+(?:الموقع|المدينة)|غير\s+(?:الموقع|المدينة)\s+(?:إلى|الى)|actually\s+(?:the\s+)?(?:location|city)\s+is|change\s+(?:the\s+)?(?:location|city)\s+to)\s+(.+)$/i);
  if (locMatch?.[1]) {
    const val = cleanLocation(locMatch[1]);
    if (val) return { field: 'businessLocation', value: val };
  }

  const actMatch =
    t.match(/^(?:النشاط\s+الصحيح|تعديل\s+النشاط|غير\s+النشاط\s+(?:إلى|الى)|actually\s+(?:the\s+)?(?:business\s+)?activity\s+is)\s+(.+)$/i);
  if (actMatch?.[1]) {
    const val = cleanBusinessActivity(actMatch[1]);
    if (val) return { field: 'businessActivity', value: val };
  }

  return null;
}

export function processOnboardingTurn(params: {
  message: string;
  lang: Lang;
  state: StorefrontOnboardingState;
  isFirstTurn: boolean;
}): OnboardingStepResult {
  const { message, lang, isFirstTurn } = params;
  const trimmed = message.trim();
  const isAr = lang === 'ar';
  const next: StorefrontOnboardingState = { ...params.state };

  const correction = detectExplicitCorrection(trimmed);
  if (correction) {
    let profileUpdated = false;
    if (correction.field === 'customerName') {
      next.customerName = correction.value;
      profileUpdated = true;
    } else if (correction.field === 'businessName') {
      next.businessName = correction.value;
      next.customerType = 'business';
      profileUpdated = true;
    } else if (correction.field === 'businessLocation') {
      next.businessLocation = correction.value;
      profileUpdated = true;
    } else if (correction.field === 'businessActivity') {
      next.businessActivity = correction.value;
      profileUpdated = true;
    }

    next.businessQualified = computeBusinessQualified(next);

    if (next.stage === 'onboarding_completed') {
      const ack = isAr
        ? `تم تحديث بياناتك بكل سرور${next.customerName ? ` أستاذ ${next.customerName}` : ''}. كيف أقدر أساعدك الآن؟`
        : `Updated your details${next.customerName ? `, ${next.customerName}` : ''}. How can I help you next?`;
      return { nextState: next, handled: true, replyText: ack, profileUpdated };
    }

    next.stage = nextMissingOnboardingStage(next);
    return {
      nextState: next,
      handled: true,
      replyText: buildStepPrompt(next.stage, lang, next),
      profileUpdated,
    };
  }

  const RETURNING_INTENT_RE =
    /^(?:عميل\s*حالي|عميل\s*سابق|سبق\s*وتعاملت(?:\s*معكم)?|لدي\s*حساب|عندي\s*متجر\s*مسجل|returning\s*customer|existing\s*customer|i\s*am\s*a\s*returning\s*customer)[!.،؟?\s]*$/i;
  const NEW_CUST_INTENT_RE =
    /^(?:تسجيل\s*عميل\s*جديد|عميل\s*جديد|register\s*as\s*new\s*customer|new\s*customer)[!.،؟?\s]*$/i;
  const RETRY_IDENTIFY_RE =
    /^(?:إعادة\s*إدخال\s*البيانات|اعادة\s*ادخال\s*البيانات|re-enter\s*details|try\s*again)[!.،؟?\s]*$/i;

  switch (next.stage) {
    case 'awaiting_customer_name': {
      if (RETURNING_INTENT_RE.test(trimmed)) {
        next.stage = 'awaiting_returning_name';
        return {
          nextState: next,
          handled: true,
          replyText: buildStepPrompt('awaiting_returning_name', lang, next),
        };
      }
      if (NEW_CUST_INTENT_RE.test(trimmed) || (isFirstTurn && GREETING_RE.test(trimmed))) {
        return {
          nextState: next,
          handled: true,
          replyText: buildStepPrompt('awaiting_customer_name', lang, next),
        };
      }
      const extracted = cleanCustomerName(trimmed);
      if (!extracted) {
        return {
          nextState: next,
          handled: true,
          replyText: isAr
            ? 'على عيني يا غالي، يسعدني أخدمك! بس خلينا نتعرف عليك أولاً: ما اسمك الكريم؟'
            : "I'd be happy to help you! Let's start with a quick introduction — what is your name?",
        };
      }
      next.customerName = extracted;
      next.stage = nextMissingOnboardingStage(next);
      next.businessQualified = computeBusinessQualified(next);
      return {
        nextState: next,
        handled: true,
        replyText: buildStepPrompt(next.stage, lang, next),
        profileUpdated: true,
      };
    }

    case 'awaiting_customer_phone': {
      const normalizedPhone = normalizeStorefrontPhone(trimmed, '967');
      if (!normalizedPhone) {
        return {
          nextState: next,
          handled: true,
          replyText: isAr
            ? 'يرجى إدخال رقم جوال صحيح (مع رمز الدولة، أو رقم يمني ليتم اعتماده بـ 967+).'
            : 'Please enter a valid mobile phone number (with country code, or a local Yemeni number to default to +967).',
        };
      }
      return {
        nextState: next,
        handled: true,
        checkNewCustomerPhone: { normalizedPhone },
      };
    }

    case 'awaiting_customer_type': {
      if (INDIVIDUAL_RE.test(trimmed)) {
        next.customerType = 'individual';
        next.purchasingType = 'personal';
        next.businessName = undefined;
        next.businessActivity = undefined;
        next.businessQualified = false;
        next.stage = nextMissingOnboardingStage(next);
        return {
          nextState: next,
          handled: true,
          replyText: buildStepPrompt(next.stage, lang, next),
          profileUpdated: true,
        };
      }
      const BUSINESS_CHOICE_RE =
        /^(?:نشاط\s*تجاري|تجاري|للتجارة(?:\s*والبيع)?|محل|متجر|مؤسسة|شركة|بقالة|مكتبة|business|commercial|for\s*business|store|shop|company)[!.،؟?\s]*$/i;
      if (BUSINESS_CHOICE_RE.test(trimmed)) {
        next.customerType = 'business';
        next.stage = nextMissingOnboardingStage(next);
        return {
          nextState: next,
          handled: true,
          replyText: buildStepPrompt(next.stage, lang, next),
        };
      }
      return {
        nextState: next,
        handled: true,
        replyText: buildStepPrompt('awaiting_customer_type', lang, next),
        choices: buildStepChoices('awaiting_customer_type', lang),
      };
    }

    case 'awaiting_returning_name': {
      if (NEW_CUST_INTENT_RE.test(trimmed)) {
        next.returningCandidateName = undefined;
        next.returningCandidatePhone = undefined;
        next.stage = 'awaiting_customer_name';
        return {
          nextState: next,
          handled: true,
          replyText: buildStepPrompt('awaiting_customer_name', lang, next),
        };
      }
      const extracted = cleanCustomerName(trimmed);
      if (!extracted) {
        return {
          nextState: next,
          handled: true,
          replyText: isAr
            ? 'الرجاء إدخال اسمك الكريم المسجل لدينا حتى نتمكن من التعرف على متجرك.'
            : 'Please enter your registered full name so we can look up your store.',
        };
      }
      next.returningCandidateName = extracted;
      next.stage = 'awaiting_returning_phone';
      return {
        nextState: next,
        handled: true,
        replyText: buildStepPrompt('awaiting_returning_phone', lang, next),
      };
    }

    case 'awaiting_returning_phone': {
      if (NEW_CUST_INTENT_RE.test(trimmed)) {
        next.returningCandidateName = undefined;
        next.returningCandidatePhone = undefined;
        next.stage = 'awaiting_customer_name';
        return {
          nextState: next,
          handled: true,
          replyText: buildStepPrompt('awaiting_customer_name', lang, next),
        };
      }
      const normalizedPhone = normalizeStorefrontPhone(trimmed, '967');
      if (!normalizedPhone) {
        return {
          nextState: next,
          handled: true,
          replyText: isAr
            ? 'يرجى إدخال رقم هاتف صحيح (مع رمز الدولة، أو رقم يمني يبدأ بالرقم 7 ليتم اعتماده بـ 967+).'
            : 'Please enter a valid mobile phone number (with country code, or a local Yemeni number to default to +967).',
        };
      }
      next.returningCandidatePhone = normalizedPhone;
      return {
        nextState: next,
        handled: true,
        lookupReturningCustomer: {
          name: next.returningCandidateName ?? '',
          normalizedPhone,
        },
      };
    }

    case 'awaiting_returning_otp': {
      if (NEW_CUST_INTENT_RE.test(trimmed)) {
        next.returningCandidateName = undefined;
        next.returningCandidatePhone = undefined;
        next.stage = 'awaiting_customer_name';
        return {
          nextState: next,
          handled: true,
          replyText: buildStepPrompt('awaiting_customer_name', lang, next),
        };
      }
      const CHECK_INBOUND_RE =
        /^(?:تحققت\s*من\s*الإرسال|تحققت\s*من\s*الارسال|تم\s*الإرسال|تم\s*الارسال|أرسلت\s*الرسالة|ارسلت\s*الرسالة|i\s*sent\s*(?:the\s*)?message|check\s*verification|verified)[!.،؟?\s]*$/i;
      if (CHECK_INBOUND_RE.test(trimmed)) {
        return {
          nextState: next,
          handled: true,
          checkInboundVerification: true,
        };
      }
      const RESEND_OTP_RE =
        /^(?:إعادة\s*إرسال\s*الرمز|اعادة\s*ارسال\s*الرمز|أرسل\s*الرمز\s*مجدداً|resend\s*code|resend\s*otp|resend)[!.،؟?\s]*$/i;
      if (RESEND_OTP_RE.test(trimmed)) {
        return {
          nextState: next,
          handled: true,
          resendReturningOtp: true,
        };
      }
      const asciiOtp = toAsciiDigits(trimmed);
      const otpMatch = asciiOtp.match(/\b(\d{6})\b/);
      if (!otpMatch?.[1]) {
        return {
          nextState: next,
          handled: true,
          replyText: isAr
            ? 'يرجى إرسال أي رسالة واتساب إلى +1 (555) 983-8579 عبر الزر أدناه، ثم الضغط على «تحققت من الإرسال».'
            : 'Please send any WhatsApp message to +1 (555) 983-8579 using the button below, then tap "I sent the message".',
          choices: buildStepChoices('awaiting_returning_otp', lang),
        };
      }
      return {
        nextState: next,
        handled: true,
        verifyReturningOtp: { otpCode: otpMatch[1] },
      };
    }

    case 'awaiting_returning_retry': {
      if (RETRY_IDENTIFY_RE.test(trimmed)) {
        next.returningCandidateName = undefined;
        next.returningCandidatePhone = undefined;
        next.stage = 'awaiting_returning_name';
        return {
          nextState: next,
          handled: true,
          replyText: buildStepPrompt('awaiting_returning_name', lang, next),
        };
      }
      next.returningCandidateName = undefined;
      next.returningCandidatePhone = undefined;
      next.stage = 'awaiting_customer_name';
      return {
        nextState: next,
        handled: true,
        replyText: buildStepPrompt('awaiting_customer_name', lang, next),
      };
    }

    case 'awaiting_business_name': {
      if (INDIVIDUAL_RE.test(trimmed)) {
        next.customerType = 'individual';
        next.purchasingType = 'personal';
        next.businessName = undefined;
        next.businessActivity = undefined;
        next.businessQualified = false;
        next.stage = nextMissingOnboardingStage(next);
        return {
          nextState: next,
          handled: true,
          replyText: buildStepPrompt(next.stage, lang, next),
          profileUpdated: true,
        };
      }
      const extracted = cleanBusinessName(trimmed);
      if (!extracted) {
        return {
          nextState: next,
          handled: true,
          replyText: isAr
            ? 'قبل عرض الأسعار نحتاج فقط اسم المحل التجاري أو البقالة أو المؤسسة التي تمثلها (أو اكتب "شخصي" للاستخدام الفردي).'
            : 'Before showing prices, please share the name of the shop, store, or organization you represent (or type "personal" for individual use).',
        };
      }
      next.customerType = 'business';
      next.businessName = extracted;
      if (!next.businessActivity?.trim()) {
        const inferred = inferBusinessActivityFromName(extracted, lang);
        if (inferred) {
          next.businessActivity = inferred;
        }
      }
      next.stage = nextMissingOnboardingStage(next);
      next.businessQualified = computeBusinessQualified(next);
      return {
        nextState: next,
        handled: true,
        replyText: buildStepPrompt(next.stage, lang, next),
        profileUpdated: true,
      };
    }

    case 'awaiting_business_location': {
      if (SKIP_RE.test(trimmed)) {
        if (next.customerType === 'individual') {
          next.businessLocation = undefined;
          next.stage = 'awaiting_offers_permission';
          next.businessQualified = false;
          return {
            nextState: next,
            handled: true,
            replyText: buildStepPrompt('awaiting_offers_permission', lang, next),
          };
        }
        return {
          nextState: next,
          handled: true,
          replyText: isAr
            ? 'لفتح الأسعار نحتاج فقط معرفة المدينة أو المنطقة التي يقع فيها نشاطكم التجاري.'
            : 'To unlock pricing, we just need the city or area where your business is located.',
        };
      }
      const extracted = cleanLocation(trimmed);
      if (!extracted) {
        return {
          nextState: next,
          handled: true,
          replyText: isAr
            ? 'ممكن تذكر لي فقط المدينة أو المنطقة التي تتواجدون فيها؟ (مثلاً: عدن أو صنعاء أو المكلا)'
            : 'Could you share the city or area you are located in? (for example: Aden, Sanaa, or Mukalla)',
        };
      }
      next.businessLocation = extracted;
      next.stage = nextMissingOnboardingStage(next);
      next.businessQualified = computeBusinessQualified(next);
      return {
        nextState: next,
        handled: true,
        replyText: buildStepPrompt(next.stage, lang, next),
        profileUpdated: true,
      };
    }

    case 'awaiting_business_activity': {
      if (INDIVIDUAL_RE.test(trimmed)) {
        next.customerType = 'individual';
        next.purchasingType = 'personal';
        next.businessName = undefined;
        next.businessActivity = undefined;
        next.businessQualified = false;
        next.stage = 'awaiting_offers_permission';
        return {
          nextState: next,
          handled: true,
          replyText: buildStepPrompt('awaiting_offers_permission', lang, next),
          profileUpdated: true,
        };
      }
      const extracted = cleanBusinessActivity(trimmed);
      if (!extracted) {
        return {
          nextState: next,
          handled: true,
          replyText: isAr
            ? 'ما نوع النشاط التجاري لمحلكم؟ (مثلاً: بقالة، مكتبة، قرطاسية، مطعم، تجارة عامة)'
            : 'What type of business activity do you run? (e.g., grocery store, stationery, office supplies)',
        };
      }
      next.businessActivity = extracted;
      next.stage = nextMissingOnboardingStage(next);
      next.businessQualified = computeBusinessQualified(next);
      return {
        nextState: next,
        handled: true,
        replyText: buildStepPrompt(next.stage, lang, next),
        profileUpdated: true,
      };
    }

    case 'awaiting_purchasing_type': {
      const parsed = parsePurchasingType(trimmed);
      if (!parsed) {
        return {
          nextState: next,
          handled: true,
          replyText: isAr
            ? 'هل طبيعة شرائكم غالباً بالجملة أم بالتجزئة؟'
            : 'Do you usually purchase wholesale or retail?',
        };
      }
      next.purchasingType = parsed;
      if (parsed === 'personal') {
        next.customerType = 'individual';
        next.businessQualified = false;
      } else {
        next.customerType = 'business';
        next.businessQualified = computeBusinessQualified(next);
      }
      next.stage = 'awaiting_offers_permission';
      return {
        nextState: next,
        handled: true,
        replyText: buildStepPrompt('awaiting_offers_permission', lang, next),
        profileUpdated: true,
      };
    }

    case 'awaiting_offers_permission': {
      if (NEGATIVE_RE.test(trimmed)) {
        next.offersPermission = false;
        next.offersDeclined = true;
        next.stage = 'onboarding_completed';
        next.businessQualified = computeBusinessQualified(next);
        const declineReply = isAr
          ? `على راحتك${next.customerName ? ` أستاذ ${next.customerName}` : ''}، نحترم قرارك بكل سرور. كيف أقدر أساعدك اليوم؟`
          : `No problem at all${next.customerName ? `, ${next.customerName}` : ''} — we completely respect your preference. How can I help you today?`;
        return {
          nextState: next,
          handled: true,
          replyText: declineReply,
          shouldStartDiscovery: false,
        };
      }

      if (AFFIRMATIVE_RE.test(trimmed) || PRODUCT_INTENT_RE.test(trimmed)) {
        next.offersPermission = true;
        next.offersDeclined = false;
        next.stage = 'onboarding_completed';
        next.businessQualified = computeBusinessQualified(next);
        return {
          nextState: next,
          handled: false,
          shouldStartDiscovery: true,
        };
      }

      return {
        nextState: next,
        handled: true,
        replyText: next.businessQualified
          ? isAr
            ? 'تمام، اكتملت بيانات نشاطكم. تحب أعرض لك المنتجات المتوفرة وأسعارها الآن؟'
            : 'Your business details are complete. Would you like me to show you our available products and prices now?'
          : isAr
            ? 'تحب أعرض لك المنتجات المتوفرة حالياً (بدون أسعار حتى تسجيل بيانات نشاط تجاري)؟'
            : 'Would you like me to show you our available products right now (without prices until business details are registered)?',
      };
    }

    case 'onboarding_completed':
    default:
      next.businessQualified = computeBusinessQualified(next);
      return {
        nextState: next,
        handled: false,
      };
  }
}

const BUSINESS_ACTIVITY_RULES: Array<{ re: RegExp; ar: string; en: string }> = [
  { re: /(?:سوبر\s*ماركت|سوبرماركت|هايبر|supermarket|hypermarket)/i, ar: 'سوبر ماركت', en: 'Supermarket' },
  { re: /(?:بقالة|بقاله|تموينات|ميني\s*ماركت|grocery|minimarket|mini\s*market)/i, ar: 'بقالة', en: 'Grocery' },
  {
    re: /(?:مكتبة|مكتبه|قرطاسية|قرطاسيه|أدوات\s*مكتبية|ادوات\s*مكتبية|bookshop|bookstore|stationery|office\s*supplies)/i,
    ar: 'مكتبة وقرطاسية',
    en: 'Stationery / Bookshop',
  },
  { re: /(?:صيدلية|صيدليه|pharmacy)/i, ar: 'صيدلية', en: 'Pharmacy' },
  { re: /(?:مطعم|كافيه|مقهى|بوفيه|restaurant|cafe|coffee)/i, ar: 'مطعم ومقهى', en: 'Restaurant / Cafe' },
  { re: /(?:مخبز|مخبوزات|أفران|bakery)/i, ar: 'مخبز', en: 'Bakery' },
  { re: /(?:ملابس|أزياء|ازياء|بوتيك|clothing|fashion|boutique)/i, ar: 'ملابس وأزياء', en: 'Clothing' },
  { re: /(?:إلكترونيات|الكترونيات|جوالات|هواتف|كمبيوتر|electronics|mobile)/i, ar: 'إلكترونيات', en: 'Electronics' },
  { re: /(?:تجميل|عطور|cosmetics|beauty|perfume)/i, ar: 'تجميل وعطور', en: 'Cosmetics & Perfumes' },
  {
    re: /(?:مؤسسة|مؤسسه|شركة|شركه|تجارة|تجارية|تجاريه|للتجارة|trading|enterprise|company|general\s*trading)/i,
    ar: 'مؤسسة تجارية / تجارة عامة',
    en: 'General trading',
  },
];

export function inferBusinessActivityFromName(businessName: string, lang: Lang): string | undefined {
  const clean = businessName.trim();
  if (!clean) return undefined;
  for (const rule of BUSINESS_ACTIVITY_RULES) {
    if (rule.re.test(clean)) {
      return lang === 'ar' ? rule.ar : rule.en;
    }
  }
  return undefined;
}
