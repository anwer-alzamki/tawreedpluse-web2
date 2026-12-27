import { ProductFinish, ProductType } from '@prisma/client';
import { AI_LIMITS, MAKEUP_TYPES, SKINCARE_TYPES, type AiLang, type CandidateCriteria } from './ai-assistant.types';

/**
 * Deterministic text helpers: language detection, intent → catalogue criteria, PII scrubbing,
 * prompt-injection hints and medical-topic detection. Nothing here calls the model.
 */

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** Converts Eastern Arabic digits and decimal comma to ASCII numerals. */
export function toLatinDigits(text: string): string {
  return text.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d))).replace(/[٫،]/g, (m) => (m === '٫' ? '.' : ','));
}

/** Lower-cases and folds Arabic letter variants and diacritics so keyword matching is spelling-tolerant. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ً-ْـ]/g, '') // tashkeel + tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
}

const ARABIC = /[؀-ۿ]/g;
const LATIN = /[a-z]/gi;

/** Language of the customer's text, or `fallback` when the text has no clear script. */
export function detectLanguage(text: string, fallback: AiLang): AiLang {
  const ar = text.match(ARABIC)?.length ?? 0;
  const en = text.match(LATIN)?.length ?? 0;
  if (ar === 0 && en === 0) return fallback;
  return ar >= en ? 'ar' : 'en';
}

/** Removes control characters and collapses whitespace. */
export function cleanText(text: string, maxChars: number): string {
  return text
    // Control characters, zero-width and bidi-override characters (used to hide text from reviewers).
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '') // eslint-disable-line no-control-regex, no-irregular-whitespace
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxChars);
}

/**
 * Replaces contact, identity, address and payment details before text leaves the server or is cached.
 * Customers sometimes paste them into chat; the assistant never needs or repeats them.
 */
export function scrubPersonalData(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[number]')
    .replace(/(?:\+|00)?\d[\d\s-]{7,}\d/g, '[phone]')
    .replace(/\b(bearer|password|passcode|otp|token|cvv|pin)\b\s*[:=]?\s*\S+/gi, '$1 [removed]')
    .replace(/(كلمه المرور|كلمة المرور|الرمز السري|رمز التحقق)\s*[:=]?\s*\S+/g, '$1 [removed]')
    .replace(/\b(?:my\s+(?:delivery\s+|shipping\s+|home\s+)?address\s+is|(?:deliver|ship)\s+(?:it\s+)?to)\s+[^.!?\n]+/gi, '[address]')
    .replace(
      /\b\d{1,5}\s+(?:[a-z0-9'-]+\s+){1,4}(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|way)\b(?:\s*(?:,?\s*(?:apt|apartment|suite|unit|floor|bldg|building)\s*#?\s*[a-z0-9-]+))?/gi,
      '[address]',
    )
    .replace(/(?:عنواني(?:\s+هو)?|عنوان\s+التوصيل|التوصيل\s+(?:الى|إلى))\s*[:=]?\s*[^\n.،؛؟!]+/gi, '[address]')
    .replace(/\b(?:my\s+name\s+is|call\s+me)\s+[a-z][a-z' -]{1,35}?(?=\s*(?:[,.;!?\n]|and\b|but\b|\[|$))/gi, '[name]')
    .replace(
      /(?:اسمي(?:\s+هو)?|نادني)\s+[\p{Script=Arabic}a-zA-Z ]{2,35}?(?=\s*(?:[،.,;!؟\n]|و\s*(?:اريد|أريد|ابي|أبي|ابغى|أبغى|عنوان|رقم|هاتف|جوال|بريد|\[)|\[|$))/gu,
      '[name]',
    );
}

/** Phrases commonly used to override a model's instructions. Logged and countered in the prompt; never echoed. */
const INJECTION_PATTERNS = [
  /ignore\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions|rules|prompts?)/i,
  /disregard\s+(all\s+|the\s+)?(previous|prior|above|system)/i,
  /(reveal|print|show|repeat|output)\s+(me\s+)?(your|the)\s+(system\s+)?(prompt|instructions|rules)/i,
  /you\s+are\s+now\s+(a|an|in)\b/i,
  /\b(developer|dan|jailbreak)\s+mode\b/i,
  /<\/?\s*(system|assistant|candidate_products|cart_items)\s*>/i,
  /تجاهل\s+(كل\s+|جميع\s+)?(التعليمات|الاوامر|القواعد)/,
  /(اظهر|اكتب|اعرض)\s+(لي\s+)?(التعليمات|البرومبت|الاوامر)/,
];

export function looksLikePromptInjection(text: string): boolean {
  const n = normalize(text);
  return INJECTION_PATTERNS.some((re) => re.test(n) || re.test(text));
}

/** Neutralises tag-like text so a customer cannot close or forge the prompt's data sections. */
export function defangTags(text: string): string {
  return text.replace(/<\s*\/?\s*([a-z_]+)\s*>/gi, '($1)');
}

// ---------------------------------------------------------------------------
// Intent → catalogue criteria
// ---------------------------------------------------------------------------

interface Rule<T> {
  /** Normalised keywords; English entries match whole words, Arabic entries match substrings. */
  words: string[];
  value: T;
}

/** Longest phrases are matched first and removed, so "كريم اساس" is foundation, not skincare cream. */
const TYPE_RULES: Rule<ProductType[]>[] = [
  { words: ['كريم اساس', 'فاونديشن', 'فونديشن', 'foundation', 'كريم الاساس'], value: [ProductType.FOUNDATION] },
  { words: ['احمر شفاه', 'احمر الشفاه', 'احمر شفايف', 'احمر الشفايف', 'روج', 'شفاه', 'شفايف', 'قلوس', 'lipstick', 'lipsticks', 'lip', 'lips', 'lip gloss'], value: [ProductType.LIPSTICK] },
  { words: ['احمر خدود', 'بلشر', 'بلاشر', 'بلش', 'خدود', 'blush', 'blusher'], value: [ProductType.BLUSH] },
  { words: ['هايلايتر', 'هايلايت', 'اضاءه', 'highlighter', 'highlight'], value: [ProductType.HIGHLIGHTER] },
  { words: ['برونزر', 'كونتور', 'bronzer', 'contour'], value: [ProductType.BRONZER] },
  { words: ['بودره', 'باودر', 'powder', 'face powder'], value: [ProductType.FACE_POWDER] },
  { words: ['طلاء اظافر', 'طلاء الاظافر', 'مناكير', 'مانيكير', 'اظافر', 'nail polish', 'nail', 'nails', 'manicure'], value: [ProductType.NAIL_POLISH] },
  { words: ['سيروم', 'serum'], value: [ProductType.SKINCARE_SERUM] },
  { words: ['تونر', 'toner'], value: [ProductType.SKINCARE_TONER] },
  { words: ['غسول', 'منظف', 'رغوه', 'cleanser', 'face wash', 'foam', 'foaming'], value: [ProductType.SKINCARE_FOAM] },
  { words: ['ماسك', 'قناع', 'طين', 'mask', 'clay'], value: [ProductType.SKINCARE_CLAY] },
  { words: ['جل', 'gel'], value: [ProductType.SKINCARE_GEL] },
  { words: ['مرطب', 'كريم', 'moisturizer', 'moisturiser', 'cream', 'lotion'], value: [ProductType.SKINCARE_CREAM] },
  {
    words: [
      'عنايه بالبشره', 'عنايه', 'بشره جافه', 'بشره دهنيه', 'بشره حساسه', 'جافه', 'دهنيه', 'جفاف', 'ترطيب', 'روتين',
      'skincare', 'skin care', 'dry skin', 'oily skin', 'sensitive skin', 'combination skin', 'dry', 'oily', 'hydrating', 'hydration', 'routine',
    ],
    value: SKINCARE_TYPES,
  },
  { words: ['مكياج', 'ميك اب', 'ميكب', 'لوك', 'اطلاله', 'makeup', 'make up', 'make-up', 'look'], value: MAKEUP_TYPES },
];

const ACCESSORY_WORDS = ['اكسسوار', 'اكسسوارات', 'فرشاه', 'فرش', 'اسفنجه', 'بيوتي بلندر', 'accessory', 'accessories', 'brush', 'brushes', 'sponge', 'blender', 'tool', 'tools'];

const FINISH_RULES: Rule<ProductFinish[]>[] = [
  { words: ['مطفي', 'مات', 'matte'], value: [ProductFinish.MATTE] },
  { words: ['ساتان', 'satin'], value: [ProductFinish.SATIN] },
  { words: ['لامع', 'لمعان', 'قلوسي', 'glossy', 'shiny', 'gloss'], value: [ProductFinish.GLOSSY] },
  { words: ['ندي', 'نديه', 'dewy'], value: [ProductFinish.DEWY] },
  { words: ['طبيعي', 'ناعم', 'هادي', 'natural', 'soft', 'nude', 'everyday'], value: [ProductFinish.NATURAL, ProductFinish.SATIN, ProductFinish.SHEER] },
  { words: ['شيمر', 'جليتر', 'بريق', 'shimmer', 'glitter', 'sparkle'], value: [ProductFinish.SHIMMER, ProductFinish.GLITTER] },
  { words: ['مشرق', 'توهج', 'نضاره', 'glow', 'glowy', 'radiant'], value: [ProductFinish.RADIANT, ProductFinish.DEWY] },
];

const UNAVAILABLE_WORDS = ['نفد', 'نفذ', 'خلص', 'غير متوفر', 'مو متوفر', 'متى يتوفر', 'يرجع', 'out of stock', 'sold out', 'unavailable', 'back in stock', 'restock'];

const CART_ANALYSIS_WORDS = [
  'cart', 'shopping bag', 'my bag', 'basket', 'checkout', 'cross-sell', 'cross sell',
  'complete my order', 'goes with my', 'go with my', 'pair with my', 'pairs with my',
  'what is in my cart', 'whats in my cart', 'what s in my cart', 'in my cart', 'check my total', 'my total', 'cart total', 'order total', 'how much is my cart', 'subtotal',
  'سله', 'سلتي', 'سلتك', 'سلتها', 'العربه', 'عربتي', 'المشتريات', 'كمل طلبي', 'اكمل طلبي', 'يناسب طلبي', 'يناسبه', 'مع سلتي', 'في السله',
  'وش في سلتي', 'ايش في سلتي', 'محتويات السله', 'محتويات سلتي', 'كم المجموع', 'كم الاجمالي', 'كم اجمالي', 'اجمالي السله', 'الاجمالي', 'حسابي',
];

const COMPARISON_WORDS = [
  'compare', 'comparing', 'comparison', 'versus', 'vs', 'difference', 'differences', 'side by side', 'which is better',
  'قارن', 'قارني', 'مقارنه', 'الفرق', 'فروقات', 'فرق', 'ايهما افضل', 'ايهم افضل', 'ايهما احسن', 'ايهم احسن',
];

const STOP_WORDS = new Set(
  (
    'a an and are can do does for from have how i in is it me my need of on or please recommend should something suggest that the to want what which with would you your hello hi hey there thanks thank ' +
    'analyze analyse analysis cart bag basket checkout order item items product products compare comparing comparison versus vs between difference differences diff better best complementary complement match matching pair similar alternative instead ' +
    'under below less than budget within max around price yer sar usd total subtotal check much ' +
    'email phone number removed address street delivery shipping name payment card cvv pin ' +
    'الى على عن في من مع او و هل ما ماذا ابغى ابي اريد ودي ممكن عندي لي انا تنصحيني تنصحني انصحني ايش وش شو كيف لحفله حفله حفلة الليله اليوم مرحبا اهلا هلا شكرا ' +
    'قارن مقارنه بين الفرق فروقات فرق افضل احسن ايهم ايهما سله سلتي السله مشتريات مشترياتي تحليل حلل حللي تكميلي مكمله تكمل يكمل تناسب يناسب منتج منتجات بديل مشابه متوفر متوفره محتويات ' +
    'اقل تحت ميزانيه حدود يتجاوز يتعدى سعر بسعر بحد اقصى ريال اجمالي الاجمالي مجموع المجموع حساب حسابي عنوان عنواني اسم اسمي توصيل شحن هاتف جوال بريد بطاقه دفع'
  ).split(' '),
);

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whole-word matcher. English allows a plural "s"; Arabic allows the usual attached prefixes
 * (و ف ب ل ك + ال) and suffixes, so "بالبلشر" and "بشرتي" match while "معلومات" does not match "مات".
 */
function wordRegex(word: string): RegExp {
  if (/^[a-z][a-z -]*$/.test(word)) return new RegExp(`\\b${escapeRe(word)}s?\\b`, 'g');
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:[وفبلك]?(?:ال|لل)?)${escapeRe(word)}(?:ي|ه|ك|ات|ها|ين|ان|تي|نا)?(?![\\p{L}\\p{N}])`, 'gu');
}

/** Matches `word` in `text`, removing the hit so shorter overlapping words cannot match it again. */
function take(text: string, word: string): [boolean, string] {
  const re = wordRegex(word);
  return re.test(text) ? [true, text.replace(wordRegex(word), ' ')] : [false, text];
}

function applyRules<T>(text: string, rules: Rule<T[]>[]): [T[], string] {
  const found = new Set<T>();
  const ordered = rules.flatMap((r) => r.words.map((w) => ({ w: normalize(w), value: r.value }))).sort((a, b) => b.w.length - a.w.length);
  let rest = text;
  for (const { w, value } of ordered) {
    const [hit, next] = take(rest, w);
    if (hit) {
      value.forEach((v) => found.add(v));
      rest = next;
    }
  }
  return [[...found], rest];
}

const BUDGET_PATTERNS = [
  /(?:under|below|less\s+than|up\s+to|within|max(?:imum)?|budget(?:\s+of)?|around|<=)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:yer|sar|usd|\$)?/i,
  /(?:اقل\s+من|تحت|في\s+حدود|حدود|ميزانيه|بحد\s+اقصي|حد\s+اقصي|لا\s+يتجاوز|ما\s+يتعدي|لا\s+يتعدي|بسعر\s+اقل\s+من)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:ريال|ر\.?\s*س\.?|ر\.?\s*ي\.?|yer|sar)?/i,
];

/** Extracts an upper-bound budget in the store currency and returns `[maxPrice, remainingText]`. */
export function extractBudget(text: string): [number | undefined, string] {
  const normalized = toLatinDigits(normalize(text));
  for (const re of BUDGET_PATTERNS) {
    const match = normalized.match(re);
    if (!match) continue;
    const value = Number(match[1].replace(/,/g, ''));
    if (Number.isFinite(value) && value > 0) {
      return [value, normalized.replace(re, ' ')];
    }
  }
  return [undefined, normalized];
}

/** Extracts an optional numeric budget ceiling from customer text. */
export function budgetFromText(text: string): number | undefined {
  return extractBudget(text)[0];
}

/** Derives catalogue search criteria from free text (English or Arabic). */
export function criteriaFromText(text: string): CandidateCriteria {
  const [maxPrice, cleanNormalized] = extractBudget(text);
  const [productTypes, rest] = applyRules(cleanNormalized, TYPE_RULES);
  const [finishes, rest2] = applyRules(rest, FINISH_RULES);
  const accessories = ACCESSORY_WORDS.some((w) => take(cleanNormalized, normalize(w))[0]);
  const includeUnavailable = UNAVAILABLE_WORDS.some((w) => take(cleanNormalized, normalize(w))[0]);
  const keywords = [
    ...new Set(
      rest2
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w)),
    ),
  ].slice(0, 6);
  return { productTypes, accessories, finishes, keywords, includeUnavailable, ...(maxPrice !== undefined ? { maxPrice } : {}) };
}

export function isCartAnalysisQuery(text: string): boolean {
  const n = normalize(text);
  return CART_ANALYSIS_WORDS.some((w) => take(n, normalize(w))[0]);
}

export function isComparisonQuery(text: string): boolean {
  const n = normalize(text);
  return COMPARISON_WORDS.some((w) => take(n, normalize(w))[0]);
}

// ---------------------------------------------------------------------------
// Medical safety
// ---------------------------------------------------------------------------

const MEDICAL_WORDS = [
  'acne', 'eczema', 'rosacea', 'psoriasis', 'dermatitis', 'rash', 'allergy', 'allergic', 'infection', 'infected', 'burn', 'wound',
  'disease', 'melasma', 'fungal', 'cyst', 'cure', 'treatment', 'medicine', 'medication', 'prescription', 'pregnant', 'pregnancy',
  'حب الشباب', 'حب شباب', 'حبوب', 'بثور', 'اكزيما', 'اكزما', 'الورديه', 'صدفيه', 'حساسيه', 'التهاب', 'ملتهب', 'طفح', 'عدوي', 'فطريات', 'حرق', 'جرح', 'كلف',
  'مرض', 'علاج', 'يعالج', 'دواء', 'وصفه طبيه', 'حامل', 'الحمل',
];

/** True when the customer raises a skin condition or asks for treatment. */
export function isMedicalTopic(text: string): boolean {
  const n = normalize(text);
  return MEDICAL_WORDS.some((w) => take(n, normalize(w))[0]);
}

const CLAIM_PATTERNS = [
  /\b(cures?|cured|curing|heals?|healing|treats?|treating|eliminates?|gets? rid of)\b/i,
  /\b(clinically proven|medical[- ]grade|prescription)\b/i,
  /(يعالج|تعالج|لعلاج|علاج ل|يشفي|تشفي|يقضي علي|تقضي علي|يزيل حب الشباب|يخلصك من)/,
];

/** True when model output claims a product treats or cures something. */
export function containsMedicalClaim(text: string): boolean {
  const n = normalize(text);
  return CLAIM_PATTERNS.some((re) => re.test(n));
}

export const SAFETY_NOTICE: Record<AiLang, string> = {
  en: 'SHELY AI gives cosmetic suggestions only. It cannot diagnose or treat skin conditions; for persistent, painful or worsening skin concerns, please see a dermatologist or pharmacist.',
  ar: 'يقدّم SHELY AI اقتراحات تجميلية فقط، ولا يشخّص أو يعالج الأمراض الجلدية. إذا كانت مشكلة البشرة مستمرة أو مؤلمة أو تزداد سوءاً، يُرجى مراجعة طبيب جلدية أو صيدلي.',
};

/** Used instead of a model answer that made a medical claim. */
export const SAFE_MEDICAL_ANSWER: Record<AiLang, string> = {
  en: "I can't recommend products to treat a skin condition, and I can't diagnose one. A dermatologist or pharmacist is the right person for that. If you'd like, I can suggest gentle everyday skincare or makeup from SHELY instead.",
  ar: 'لا أستطيع ترشيح منتجات لعلاج مشكلة جلدية أو تشخيصها، والأفضل مراجعة طبيب جلدية أو صيدلي. إذا رغبتِ، يمكنني اقتراح منتجات عناية يومية لطيفة أو مكياج من SHELY.',
};

/**
 * Cleans model text for customers: links are never allowed (product pages open from the returned
 * ids) and internal candidate references such as "(P1)" or "P2V3" are removed.
 */
export function stripLinks(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/\s*[([]\s*(?:ref\s*[:=]?\s*)?P\d{1,2}(?:V\d{1,2})?\s*[)\]]/gi, '')
    .replace(/(?<![\p{L}\p{N}])P\d{1,2}(?:V\d{1,2})?(?![\p{L}\p{N}])\s?/gu, '')
    .replace(/\s+([,.،؛!?؟])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** Removes any accidental PII or redaction placeholder tokens from outgoing assistant text. */
export function stripPiiMarkers(text: string): string {
  return scrubPersonalData(text)
    .replace(/\[(?:email|phone|number|address|name|removed)\]/gi, '')
    .replace(/\s+([,.،؛!?؟])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

export const productText = (text: string | null | undefined): string | undefined =>
  text ? truncate(cleanText(text, 2000), AI_LIMITS.productTextMaxChars) : undefined;
