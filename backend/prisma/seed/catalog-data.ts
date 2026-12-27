/**
 * SHELY starter catalog: 4 categories × 10 products.
 *
 * Single source of truth for both the database seed (./catalog.ts) and the product
 * illustrations (scripts/generate-product-svgs.ts), so swatch colours in the database
 * always match the artwork. Prices are SAR (seeded with Product.currency = SAR; their YER value comes
 * from the SAR→YER exchange rate, see ./catalog.ts).
 *
 * Pricing convention: `price` is what the customer pays. When `originalPrice` is set the
 * product is on sale: it is stored as sellingPrice = originalPrice, discountPrice = price.
 */

export type CategoryKey = 'nail-polish' | 'lipstick' | 'face-powder' | 'skincare';
export type BrandKey = 'shely' | 'velvet-rose' | 'lumiere-nude' | 'pearl-petal' | 'sanaa-botanicals' | 'aden-glow' | 'rose-atelier';

export type NailShape = 'round' | 'square' | 'drop' | 'slim' | 'duo' | 'hex' | 'cube' | 'ball' | 'flask' | 'trio';
export type LipShape = 'bullet' | 'square' | 'liquid' | 'gloss' | 'balm' | 'crayon' | 'oil' | 'slant' | 'slim' | 'duo';
export type PowderShape = 'compact' | 'loose' | 'blush' | 'palette' | 'baked' | 'square' | 'duo' | 'jar' | 'cushion' | 'heart';
export type CreamShape = 'jar' | 'dropper' | 'airless' | 'tube' | 'dome' | 'pump' | 'hand' | 'eye' | 'toner' | 'tub';

export interface ProductArt {
  shape: NailShape | LipShape | PowderShape | CreamShape;
  /** Hero colour: the product shade, or the packaging tint for skincare. */
  color: string;
  /** Extra colours (palette pans, set bottles, secondary tones). */
  colors?: string[];
  finish?: 'cream' | 'matte' | 'shimmer' | 'glitter' | 'sheer';
  /** Short label printed on the pack. */
  label: string;
}

export interface SeedVariant {
  /** Appended to the product SKU: `${sku}-${code}`. */
  code: string;
  titleEn: string;
  titleAr: string;
  type: 'COLOR' | 'VOLUME' | 'SIZE';
  /** Hex colour for COLOR variants, e.g. "#E8B4B8"; free text otherwise ("100ml"). */
  value: string;
  additionalPrice?: string;
  stock: number;
}

export interface SeedProduct {
  sku: string;
  slug: string;
  category: CategoryKey;
  brand: BrandKey;
  nameEn: string;
  nameAr: string;
  shortDescEn: string;
  shortDescAr: string;
  descriptionEn: string;
  descriptionAr: string;
  price: string;
  originalPrice?: string;
  /** Unit cost (purchase price). */
  cost: string;
  /** Stock for products without variants; ignored when `variants` is set (stock is per variant). */
  stock?: number;
  variants?: SeedVariant[];
  status: 'ACTIVE' | 'DRAFT';
  isFeatured: boolean;
  isBestSeller?: boolean;
  isNewArrival?: boolean;
  createdAt: string;
  /** Path under public/images/products, e.g. "nail-polish/nail-01.svg". */
  image: string;
  art: ProductArt;
}

export interface SeedCategory {
  key: CategoryKey;
  slug: string;
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  /** Path under public/images, e.g. "categories/nail-polish.svg". */
  image: string;
  /** lucide icon name used by the dashboard. */
  icon: string;
  sortOrder: number;
  /** Folder under public/images/products and SVG filename prefix. */
  folder: string;
  filePrefix: string;
}

export interface SeedBrand {
  key: BrandKey;
  name: string;
  descriptionEn: string;
  descriptionAr: string;
}

export const SEED_CATEGORIES: SeedCategory[] = [
  {
    key: 'nail-polish',
    slug: 'nail-polish',
    nameEn: 'Nail Polish',
    nameAr: 'مناكير أظافر',
    descriptionEn: 'Long-wear, breathable and gel-effect nail colours in soft nudes, pinks and roses.',
    descriptionAr: 'ألوان أظافر طويلة الثبات وقابلة للتنفس وبتأثير الجل بدرجات النود والوردي الناعمة.',
    image: 'categories/nail-polish.svg',
    icon: 'Sparkles',
    sortOrder: 1,
    folder: 'nail-polish',
    filePrefix: 'nail',
  },
  {
    key: 'lipstick',
    slug: 'lipstick',
    nameEn: 'Lipstick',
    nameAr: 'أحمر شفاه',
    descriptionEn: 'Satin, matte and liquid lip colours, glosses and tinted balms.',
    descriptionAr: 'أحمر شفاه ساتان ومطفي وسائل، ملمعات ومرطبات شفاه ملونة.',
    image: 'categories/lipstick.svg',
    icon: 'Heart',
    sortOrder: 2,
    folder: 'lipstick',
    filePrefix: 'lipstick',
  },
  {
    key: 'face-powder',
    slug: 'face-powder',
    nameEn: 'Face Powder',
    nameAr: 'بودرة وجه',
    descriptionEn: 'Pressed and loose powders, blushes, bronzers and highlighters for a flawless finish.',
    descriptionAr: 'بودرة مضغوطة وسائبة، أحمر خدود وبرونزر وهايلايتر لإطلالة مثالية.',
    image: 'categories/face-powder.svg',
    icon: 'CircleDot',
    sortOrder: 3,
    folder: 'face-powder',
    filePrefix: 'powder',
  },
  {
    key: 'skincare',
    slug: 'skincare-creams',
    nameEn: 'Skincare Creams',
    nameAr: 'كريمات العناية بالبشرة',
    descriptionEn: 'Moisturisers, serums, sunscreens and treatments made for warm, sunny climates.',
    descriptionAr: 'مرطبات وسيرومات وواقيات شمس وعلاجات مناسبة للأجواء الحارة والمشمسة.',
    image: 'categories/skincare.svg',
    icon: 'Droplets',
    sortOrder: 4,
    folder: 'skincare',
    filePrefix: 'cream',
  },
];

export const SEED_BRANDS: SeedBrand[] = [
  { key: 'shely', name: 'SHELY', descriptionEn: 'SHELY house label: everyday beauty essentials.', descriptionAr: 'علامة شيلي الخاصة: أساسيات الجمال اليومية.' },
  { key: 'velvet-rose', name: 'Velvet Rose', descriptionEn: 'Rich, comfortable lip and cheek colour.', descriptionAr: 'ألوان غنية ومريحة للشفاه والخدود.' },
  { key: 'lumiere-nude', name: 'Lumière Nude', descriptionEn: 'Skin-perfecting powders in true-to-skin shades.', descriptionAr: 'بودرة مثالية للبشرة بدرجات تطابق لون البشرة.' },
  { key: 'pearl-petal', name: 'Pearl & Petal', descriptionEn: 'Modern nail lacquers with a gel-like shine.', descriptionAr: 'طلاءات أظافر عصرية بلمعة تشبه الجل.' },
  { key: 'sanaa-botanicals', name: 'Sanaa Botanicals', descriptionEn: 'Botanical skincare with rose, shea and natural oils.', descriptionAr: 'عناية نباتية بالبشرة بالورد والشيا والزيوت الطبيعية.' },
  { key: 'aden-glow', name: 'Aden Glow', descriptionEn: 'Lightweight care and colour for hot, humid days.', descriptionAr: 'عناية وألوان خفيفة للأيام الحارة والرطبة.' },
  { key: 'rose-atelier', name: 'Rosé Atelier', descriptionEn: 'Fashion-forward shades and limited collections.', descriptionAr: 'درجات عصرية ومجموعات محدودة الإصدار.' },
];

const color = (code: string, titleEn: string, titleAr: string, value: string, stock: number): SeedVariant => ({ code, titleEn, titleAr, type: 'COLOR', value, stock });
const volume = (code: string, titleEn: string, titleAr: string, stock: number, additionalPrice = '0'): SeedVariant => ({
  code,
  titleEn,
  titleAr,
  type: 'VOLUME',
  value: titleEn.replace(/\s+/g, '').toLowerCase(),
  additionalPrice,
  stock,
});

// ---------------------------------------------------------------- nail polish
const NAIL_POLISH: SeedProduct[] = [
  {
    sku: 'SHL-NAIL-01',
    slug: 'gel-shine-nail-lacquer',
    category: 'nail-polish',
    brand: 'pearl-petal',
    nameEn: 'Gel Shine Nail Lacquer',
    nameAr: 'طلاء أظافر جل شاين',
    shortDescEn: 'High-gloss gel finish without a UV lamp.',
    shortDescAr: 'لمعة الجل العالية بدون جهاز أشعة.',
    descriptionEn:
      'A plumping gel-effect lacquer that gives salon shine in two coats. The wide brush covers the nail in one stroke and the formula resists chipping for up to 7 days. No UV lamp needed; removes with regular polish remover.',
    descriptionAr:
      'طلاء بتأثير الجل يمنح لمعة الصالون من طبقتين فقط. الفرشاة العريضة تغطي الظفر بضربة واحدة والتركيبة تقاوم التقشر حتى 7 أيام. لا يحتاج إلى جهاز أشعة ويُزال بمزيل الطلاء العادي.',
    price: '35.00',
    cost: '14.00',
    variants: [
      color('BLUSH', 'Blush Nude', 'نود خجول', '#E8B4B8', 40),
      color('QUARTZ', 'Rose Quartz', 'روز كوارتز', '#F2A7C3', 55),
      color('BALLET', 'Ballet Pink', 'وردي باليه', '#F7CAD0', 35),
    ],
    status: 'ACTIVE',
    isFeatured: true,
    isBestSeller: true,
    createdAt: '2026-08-02T09:00:00.000Z',
    image: 'nail-polish/nail-01.svg',
    art: { shape: 'round', color: '#F2A7C3', finish: 'cream', label: 'GEL SHINE' },
  },
  {
    sku: 'SHL-NAIL-02',
    slug: 'velvet-matte-nail-polish',
    category: 'nail-polish',
    brand: 'rose-atelier',
    nameEn: 'Velvet Matte Nail Polish',
    nameAr: 'طلاء أظافر مخملي مطفي',
    shortDescEn: 'Soft-touch matte finish in muted rose tones.',
    shortDescAr: 'لمسة مطفية ناعمة بدرجات وردية هادئة.',
    descriptionEn:
      'A velvety matte polish that dries to a smooth, suede-like finish in minutes. Highly pigmented for full coverage in one to two coats. Wear it alone or add a glossy top coat to switch the look.',
    descriptionAr:
      'طلاء مخملي مطفي يجف خلال دقائق بلمسة ناعمة تشبه الشامواه. غني بالصبغة ويمنح تغطية كاملة من طبقة إلى طبقتين. استخدميه وحده أو أضيفي طبقة لامعة لتغيير الإطلالة.',
    price: '39.00',
    cost: '16.00',
    variants: [
      color('DUSTY', 'Dusty Rose', 'وردي مغبر', '#C98B9B', 30),
      color('MAUVE', 'Mauve', 'موف', '#B07D8F', 25),
      color('CLAY', 'Nude Clay', 'نود طيني', '#C9A08C', 20),
    ],
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-08-06T09:00:00.000Z',
    image: 'nail-polish/nail-02.svg',
    art: { shape: 'square', color: '#C98B9B', finish: 'matte', label: 'VELVET MATTE' },
  },
  {
    sku: 'SHL-NAIL-03',
    slug: 'pearl-shimmer-nail-polish',
    category: 'nail-polish',
    brand: 'shely',
    nameEn: 'Pearl Shimmer Nail Polish',
    nameAr: 'طلاء أظافر لؤلؤي لامع',
    shortDescEn: 'Luminous pearl shimmer for occasions.',
    shortDescAr: 'لمعة لؤلؤية مضيئة للمناسبات.',
    descriptionEn:
      'Fine pearl pigments catch the light for an elegant, glowing manicure. Perfect for weddings and Eid gatherings. Layer over a nude base for a soft sheen or build up for an opaque pearl finish.',
    descriptionAr:
      'جزيئات لؤلؤية دقيقة تعكس الضوء لمناكير أنيقة ومشرقة. مثالي للأعراس وتجمعات العيد. ضعيه فوق لون نود للمعة خفيفة أو كرري الطبقات للحصول على لمسة لؤلؤية كاملة.',
    price: '32.00',
    cost: '12.50',
    variants: [
      color('WHITE', 'Pearl White', 'أبيض لؤلؤي', '#F5ECE8', 28),
      color('CHAMP', 'Champagne', 'شامبين', '#EBD3C0', 32),
      color('PINK', 'Pink Pearl', 'لؤلؤي وردي', '#F3C7D3', 26),
    ],
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-08-11T09:00:00.000Z',
    image: 'nail-polish/nail-03.svg',
    art: { shape: 'drop', color: '#F3C7D3', finish: 'shimmer', label: 'PEARL' },
  },
  {
    sku: 'SHL-NAIL-04',
    slug: 'long-wear-gel-effect-polish',
    category: 'nail-polish',
    brand: 'pearl-petal',
    nameEn: 'Long-Wear Gel Effect Polish',
    nameAr: 'طلاء أظافر بتأثير الجل طويل الثبات',
    shortDescEn: 'Up to 10 days of glossy colour.',
    shortDescAr: 'لون لامع يدوم حتى 10 أيام.',
    descriptionEn:
      'An advanced flexible formula that moves with the nail to prevent cracks and chips for up to 10 days. Vivid pinks with a mirror-like shine. Best paired with the Strengthening Base Coat.',
    descriptionAr:
      'تركيبة مرنة متطورة تتحرك مع الظفر لتمنع التشقق والتقشر حتى 10 أيام. درجات وردية زاهية بلمعة تشبه المرآة. يُفضَّل استخدامه مع طبقة الأساس المقوية.',
    price: '45.00',
    originalPrice: '52.00',
    cost: '18.00',
    variants: [
      color('BLOSSOM', 'Cherry Blossom', 'زهر الكرز', '#E88BB5', 45),
      color('PEONY', 'Peony', 'فاوانيا', '#D9668F', 30),
      color('CORAL', 'Coral Pink', 'وردي مرجاني', '#F08A8A', 25),
    ],
    status: 'ACTIVE',
    isFeatured: true,
    createdAt: '2026-08-17T09:00:00.000Z',
    image: 'nail-polish/nail-04.svg',
    art: { shape: 'slim', color: '#E88BB5', finish: 'cream', label: 'LONG WEAR' },
  },
  {
    sku: 'SHL-NAIL-05',
    slug: 'french-manicure-duo',
    category: 'nail-polish',
    brand: 'shely',
    nameEn: 'French Manicure Duo',
    nameAr: 'ثنائي المناكير الفرنسي',
    shortDescEn: 'Sheer pink base and crisp white tip.',
    shortDescAr: 'أساس وردي شفاف وطرف أبيض ناصع.',
    descriptionEn:
      'Everything you need for a classic French manicure at home: a sheer milky-pink base and a fine-brush bright white for clean tips. Each bottle holds 8 ml.',
    descriptionAr:
      'كل ما تحتاجينه لمناكير فرنسية كلاسيكية في المنزل: أساس وردي حليبي شفاف وأبيض ناصع بفرشاة رفيعة لأطراف دقيقة. سعة كل زجاجة 8 مل.',
    price: '55.00',
    cost: '22.00',
    stock: 42,
    status: 'ACTIVE',
    isFeatured: false,
    isBestSeller: true,
    createdAt: '2026-08-23T09:00:00.000Z',
    image: 'nail-polish/nail-05.svg',
    art: { shape: 'duo', color: '#F9D9DF', colors: ['#F9D9DF', '#FFFFFF'], finish: 'sheer', label: 'FRENCH' },
  },
  {
    sku: 'SHL-NAIL-06',
    slug: 'glitter-top-coat',
    category: 'nail-polish',
    brand: 'rose-atelier',
    nameEn: 'Glitter Top Coat',
    nameAr: 'طبقة علوية بالجليتر',
    shortDescEn: 'Dense sparkle over any colour.',
    shortDescAr: 'لمعان كثيف فوق أي لون.',
    descriptionEn:
      'A clear top coat packed with fine and chunky glitter. Apply one coat for a delicate sparkle or two for full party glamour. Dries quickly and seals your manicure.',
    descriptionAr:
      'طبقة علوية شفافة مليئة بجليتر ناعم وكبير. طبقة واحدة للمعان رقيق أو طبقتان لإطلالة احتفالية كاملة. تجف بسرعة وتحمي المناكير.',
    price: '34.00',
    cost: '13.00',
    variants: [color('ROSEGOLD', 'Rose Gold Glitter', 'جليتر ذهبي وردي', '#E4B7A0', 38), color('SILVER', 'Silver Sparkle', 'لمعان فضي', '#DADDE3', 22)],
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-08-29T09:00:00.000Z',
    image: 'nail-polish/nail-06.svg',
    art: { shape: 'hex', color: '#E4B7A0', finish: 'glitter', label: 'GLITTER' },
  },
  {
    sku: 'SHL-NAIL-07',
    slug: 'breathable-halal-nail-polish',
    category: 'nail-polish',
    brand: 'pearl-petal',
    nameEn: 'Breathable Halal Nail Polish',
    nameAr: 'طلاء أظافر حلال قابل للتنفس',
    shortDescEn: 'Water-permeable, wudu-friendly formula.',
    shortDescAr: 'تركيبة تسمح بنفاذ الماء ومناسبة للوضوء.',
    descriptionEn:
      'A breathable, water-permeable polish that lets air and moisture reach the nail. Free from animal-derived ingredients and 10 common harsh chemicals. Rich colour with a soft natural shine.',
    descriptionAr:
      'طلاء قابل للتنفس يسمح بنفاذ الهواء والماء إلى الظفر. خالٍ من المكونات الحيوانية ومن 10 مواد كيميائية قاسية شائعة. لون غني بلمعة طبيعية ناعمة.',
    price: '42.00',
    cost: '17.00',
    variants: [
      color('NUDE', 'Soft Nude', 'نود ناعم', '#DDB8A8', 50),
      color('ROSEWOOD', 'Rosewood', 'خشب الورد', '#A8676F', 40),
      color('COCOA', 'Cocoa Pink', 'وردي كاكاو', '#B98278', 30),
    ],
    status: 'ACTIVE',
    isFeatured: true,
    isBestSeller: true,
    createdAt: '2026-09-04T09:00:00.000Z',
    image: 'nail-polish/nail-07.svg',
    art: { shape: 'cube', color: '#A8676F', finish: 'cream', label: 'BREATHABLE' },
  },
  {
    sku: 'SHL-NAIL-08',
    slug: 'quick-dry-nail-color',
    category: 'nail-polish',
    brand: 'shely',
    nameEn: 'Quick Dry Nail Color',
    nameAr: 'طلاء أظافر سريع الجفاف',
    shortDescEn: 'Touch-dry in 60 seconds.',
    shortDescAr: 'يجف خلال 60 ثانية.',
    descriptionEn:
      'Bright, playful colour that sets in about a minute, ideal for busy days. The rounded brush gives a neat line at the cuticle. 9 ml.',
    descriptionAr: 'ألوان زاهية ومرحة تجف خلال دقيقة تقريبًا، مثالية للأيام المزدحمة. الفرشاة المستديرة تمنح خطًا دقيقًا عند الجلد. 9 مل.',
    price: '27.00',
    cost: '10.00',
    variants: [
      color('FUCHSIA', 'Fuchsia', 'فوشيا', '#D63A7E', 35),
      color('RASPBERRY', 'Raspberry', 'توت العليق', '#B8336A', 25),
      color('CANDY', 'Candy Pink', 'وردي حلوى', '#F59AC0', 40),
    ],
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-09-10T09:00:00.000Z',
    image: 'nail-polish/nail-08.svg',
    art: { shape: 'ball', color: '#D63A7E', finish: 'cream', label: 'QUICK DRY' },
  },
  {
    sku: 'SHL-NAIL-09',
    slug: 'strengthening-base-coat',
    category: 'nail-polish',
    brand: 'shely',
    nameEn: 'Strengthening Base Coat',
    nameAr: 'طبقة أساس مقوية للأظافر',
    shortDescEn: 'Keratin and calcium care for weak nails.',
    shortDescAr: 'عناية بالكيراتين والكالسيوم للأظافر الضعيفة.',
    descriptionEn:
      'A milky-pink treatment base enriched with keratin and calcium to strengthen brittle nails and help polish last longer. Use alone for a clean, healthy look or under any colour.',
    descriptionAr:
      'أساس علاجي وردي حليبي غني بالكيراتين والكالسيوم لتقوية الأظافر الهشة ومساعدة الطلاء على الثبات لفترة أطول. استخدميه وحده لمظهر نظيف وصحي أو تحت أي لون.',
    price: '30.00',
    cost: '11.00',
    stock: 64,
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-09-16T09:00:00.000Z',
    image: 'nail-polish/nail-09.svg',
    art: { shape: 'flask', color: '#FBE3EA', finish: 'sheer', label: 'BASE COAT' },
  },
  {
    sku: 'SHL-NAIL-10',
    slug: 'nude-collection-nail-set',
    category: 'nail-polish',
    brand: 'rose-atelier',
    nameEn: 'Nude Collection Nail Set',
    nameAr: 'مجموعة ألوان النود للأظافر',
    shortDescEn: 'Three mini nudes in a gift box.',
    shortDescAr: 'ثلاث درجات نود صغيرة في علبة هدية.',
    descriptionEn:
      'A curated trio of wearable nudes (Almond, Taupe Rose and Mocha) in 5 ml minis. Beautifully boxed, it makes an easy gift for every skin tone.',
    descriptionAr: 'ثلاثية مختارة من درجات النود العملية (لوزي، وردي رمادي، موكا) بحجم 5 مل. معبأة بعلبة أنيقة لتكون هدية مناسبة لكل ألوان البشرة.',
    price: '79.00',
    originalPrice: '95.00',
    cost: '32.00',
    stock: 18,
    status: 'ACTIVE',
    isFeatured: false,
    isNewArrival: true,
    createdAt: '2026-10-28T09:00:00.000Z',
    image: 'nail-polish/nail-10.svg',
    art: { shape: 'trio', color: '#C9A3A0', colors: ['#E6C3AD', '#C9A3A0', '#9C7062'], finish: 'cream', label: 'NUDE SET' },
  },
];

// ---------------------------------------------------------------- lipstick
const LIPSTICK: SeedProduct[] = [
  {
    sku: 'SHL-LIP-01',
    slug: 'satin-luxe-lipstick',
    category: 'lipstick',
    brand: 'velvet-rose',
    nameEn: 'Satin Luxe Lipstick',
    nameAr: 'أحمر شفاه ساتان فاخر',
    shortDescEn: 'Creamy satin colour with shea butter.',
    shortDescAr: 'لون ساتان كريمي بزبدة الشيا.',
    descriptionEn:
      'A cushiony satin lipstick that glides on in one swipe with rich, even colour. Shea butter and vitamin E keep lips soft for hours without feeling heavy. Presented in a weighted gold case.',
    descriptionAr:
      'أحمر شفاه ساتان ناعم ينزلق بتمريرة واحدة بلون غني ومتساوٍ. زبدة الشيا وفيتامين E تحافظ على نعومة الشفاه لساعات دون إحساس بالثقل. في علبة ذهبية فاخرة.',
    price: '69.00',
    cost: '27.00',
    variants: [
      color('NUDE', 'Rose Nude', 'نود وردي', '#C97B84', 40),
      color('PINK', 'Classic Pink', 'وردي كلاسيكي', '#E06C9F', 35),
      color('BERRY', 'Berry', 'توتي', '#9E2B53', 25),
    ],
    status: 'ACTIVE',
    isFeatured: true,
    isBestSeller: true,
    createdAt: '2026-08-03T09:00:00.000Z',
    image: 'lipstick/lipstick-01.svg',
    art: { shape: 'bullet', color: '#C97B84', finish: 'cream', label: 'SATIN LUXE' },
  },
  {
    sku: 'SHL-LIP-02',
    slug: 'matte-velvet-lipstick',
    category: 'lipstick',
    brand: 'velvet-rose',
    nameEn: 'Matte Velvet Lipstick',
    nameAr: 'أحمر شفاه مخملي مطفي',
    shortDescEn: 'Comfortable full-coverage matte.',
    shortDescAr: 'تغطية كاملة بلمسة مطفية مريحة.',
    descriptionEn:
      'A blurring matte lipstick with a powdery, velvet feel. Lightweight oils prevent dryness while the colour stays put through meals and long evenings.',
    descriptionAr: 'أحمر شفاه مطفي بلمسة مخملية بودرية. زيوت خفيفة تمنع الجفاف بينما يبقى اللون ثابتًا أثناء الوجبات والسهرات الطويلة.',
    price: '75.00',
    cost: '30.00',
    variants: [
      color('MAUVE', 'Mauve Kiss', 'قبلة الموف', '#A8677A', 30),
      color('BRICK', 'Brick Rose', 'وردي طوبي', '#B5545C', 22),
      color('PLUM', 'Deep Plum', 'برقوقي داكن', '#6E2C43', 18),
    ],
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-08-09T09:00:00.000Z',
    image: 'lipstick/lipstick-02.svg',
    art: { shape: 'square', color: '#A8677A', finish: 'matte', label: 'MATTE VELVET' },
  },
  {
    sku: 'SHL-LIP-03',
    slug: 'liquid-matte-lip-cream',
    category: 'lipstick',
    brand: 'rose-atelier',
    nameEn: 'Liquid Matte Lip Cream',
    nameAr: 'كريم شفاه سائل مطفي',
    shortDescEn: 'Transfer-proof liquid lipstick.',
    shortDescAr: 'أحمر شفاه سائل لا ينتقل.',
    descriptionEn:
      'A whipped liquid lipstick that sets to a soft matte in 30 seconds and stays transfer-proof for up to 12 hours. The precise doe-foot applicator defines the lip line easily.',
    descriptionAr:
      'أحمر شفاه سائل بقوام مخفوق يثبت بلمسة مطفية ناعمة خلال 30 ثانية ولا ينتقل حتى 12 ساعة. أداة التطبيق الدقيقة تحدد الشفاه بسهولة.',
    price: '65.00',
    cost: '24.00',
    variants: [
      color('PINKNUDE', 'Pink Nude', 'نود وردي', '#D4919A', 45),
      color('ROSEWOOD', 'Rosewood', 'خشب الورد', '#A35D6A', 35),
      color('RED', 'Red Velvet', 'أحمر مخملي', '#A3243B', 28),
    ],
    status: 'ACTIVE',
    isFeatured: false,
    isBestSeller: true,
    createdAt: '2026-08-15T09:00:00.000Z',
    image: 'lipstick/lipstick-03.svg',
    art: { shape: 'liquid', color: '#A35D6A', finish: 'matte', label: 'LIP CREAM' },
  },
  {
    sku: 'SHL-LIP-04',
    slug: 'hydrating-lip-gloss',
    category: 'lipstick',
    brand: 'shely',
    nameEn: 'Hydrating Lip Gloss',
    nameAr: 'ملمع شفاه مرطب',
    shortDescEn: 'Non-sticky glass-shine gloss.',
    shortDescAr: 'ملمع بلمعة زجاجية غير لزج.',
    descriptionEn:
      'A cushiony, non-sticky gloss with hyaluronic acid and jojoba oil for plump, hydrated lips. Wear alone for a glassy shine or over lipstick for extra dimension.',
    descriptionAr: 'ملمع ناعم غير لزج بحمض الهيالورونيك وزيت الجوجوبا لشفاه ممتلئة ومرطبة. ضعيه وحده للمعة زجاجية أو فوق أحمر الشفاه لعمق إضافي.',
    price: '45.00',
    cost: '16.00',
    variants: [
      color('CRYSTAL', 'Crystal Pink', 'وردي كريستالي', '#F6B6CE', 50),
      color('PEACH', 'Peach Glow', 'توهج الخوخ', '#F4B49C', 30),
      color('CLEAR', 'Clear Shine', 'لمعة شفافة', '#FBE7EE', 40),
    ],
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-08-21T09:00:00.000Z',
    image: 'lipstick/lipstick-04.svg',
    art: { shape: 'gloss', color: '#F6B6CE', finish: 'sheer', label: 'GLOSS' },
  },
  {
    sku: 'SHL-LIP-05',
    slug: 'tinted-lip-balm-spf15',
    category: 'lipstick',
    brand: 'sanaa-botanicals',
    nameEn: 'Tinted Lip Balm SPF 15',
    nameAr: 'مرطب شفاه ملون بعامل حماية 15',
    shortDescEn: 'Sheer colour and sun protection.',
    shortDescAr: 'لون خفيف وحماية من الشمس.',
    descriptionEn:
      'A nourishing balm with shea butter, rosehip oil and SPF 15 to protect lips from strong sun. Gives a sheer wash of colour and lasting moisture.',
    descriptionAr: 'مرطب مغذٍ بزبدة الشيا وزيت ثمر الورد وعامل حماية 15 لحماية الشفاه من الشمس القوية. يمنح لونًا خفيفًا وترطيبًا يدوم.',
    price: '35.00',
    cost: '12.00',
    variants: [color('ROSE', 'Rose', 'وردي', '#E89AAE', 60), color('CHERRY', 'Cherry', 'كرزي', '#C94B6D', 45)],
    status: 'ACTIVE',
    isFeatured: false,
    isBestSeller: true,
    createdAt: '2026-08-27T09:00:00.000Z',
    image: 'lipstick/lipstick-05.svg',
    art: { shape: 'balm', color: '#E89AAE', finish: 'sheer', label: 'SPF 15' },
  },
  {
    sku: 'SHL-LIP-06',
    slug: 'long-lasting-lip-crayon',
    category: 'lipstick',
    brand: 'rose-atelier',
    nameEn: 'Long-Lasting Lip Crayon',
    nameAr: 'قلم شفاه طويل الثبات',
    shortDescEn: 'Line, fill and go in one step.',
    shortDescAr: 'حددي واملئي بخطوة واحدة.',
    descriptionEn: 'A twist-up jumbo crayon that lines and fills in one step. Semi-matte colour that wears up to 8 hours. No sharpener needed.',
    descriptionAr: 'قلم شفاه عريض يُدار للأعلى يحدد ويملأ بخطوة واحدة. لون شبه مطفي يدوم حتى 8 ساعات. لا يحتاج إلى مبراة.',
    price: '49.00',
    cost: '18.00',
    variants: [
      color('NUDEPINK', 'Nude Pink', 'وردي نود', '#D59A97', 30),
      color('CORAL', 'Coral', 'مرجاني', '#E2725B', 22),
      color('FUCHSIA', 'Fuchsia', 'فوشيا', '#C7357A', 20),
    ],
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-09-02T09:00:00.000Z',
    image: 'lipstick/lipstick-06.svg',
    art: { shape: 'crayon', color: '#D59A97', finish: 'matte', label: 'CRAYON' },
  },
  {
    sku: 'SHL-LIP-07',
    slug: 'sheer-glow-lip-oil',
    category: 'lipstick',
    brand: 'shely',
    nameEn: 'Sheer Glow Lip Oil',
    nameAr: 'زيت الشفاه اللامع',
    shortDescEn: 'Nourishing tinted lip oil.',
    shortDescAr: 'زيت شفاه ملون ومغذٍ.',
    descriptionEn:
      'A lightweight blend of rosehip, jojoba and sweet almond oils with a sheer rosy tint. Softens dry lips overnight and gives a juicy glow by day.',
    descriptionAr: 'مزيج خفيف من زيت ثمر الورد والجوجوبا واللوز الحلو بلون وردي شفاف. ينعّم الشفاه الجافة ليلًا ويمنح لمعة نضرة نهارًا.',
    price: '55.00',
    originalPrice: '65.00',
    cost: '20.00',
    variants: [color('HONEY', 'Rose Honey', 'عسل الورد', '#E8A0A8', 32), color('DEW', 'Pink Dew', 'ندى وردي', '#F3B5C8', 28)],
    status: 'ACTIVE',
    isFeatured: false,
    isNewArrival: true,
    createdAt: '2026-10-24T09:00:00.000Z',
    image: 'lipstick/lipstick-07.svg',
    art: { shape: 'oil', color: '#E8A0A8', finish: 'sheer', label: 'LIP OIL' },
  },
  {
    sku: 'SHL-LIP-08',
    slug: 'bridal-red-lipstick',
    category: 'lipstick',
    brand: 'velvet-rose',
    nameEn: 'Bridal Red Lipstick',
    nameAr: 'أحمر شفاه العروس',
    shortDescEn: 'Statement red for the big day.',
    shortDescAr: 'أحمر جريء ليومك المميز.',
    descriptionEn:
      'A luxurious, high-impact red created for brides and celebrations. Long-wearing creamy colour that photographs beautifully, in a faceted rose-gold case.',
    descriptionAr: 'أحمر فاخر وجريء صُمم للعرائس والمناسبات. لون كريمي طويل الثبات يظهر بشكل رائع في الصور، في علبة ذهبية وردية متعددة الأوجه.',
    price: '89.00',
    cost: '34.00',
    variants: [color('BRIDAL', 'Bridal Red', 'أحمر العروس', '#B01E3A', 25), color('RUBY', 'Ruby Rose', 'وردي ياقوتي', '#9C1C3B', 20)],
    status: 'ACTIVE',
    isFeatured: true,
    createdAt: '2026-09-08T09:00:00.000Z',
    image: 'lipstick/lipstick-08.svg',
    art: { shape: 'slant', color: '#B01E3A', finish: 'cream', label: 'BRIDAL' },
  },
  {
    sku: 'SHL-LIP-09',
    slug: 'slim-matte-lipstick',
    category: 'lipstick',
    brand: 'aden-glow',
    nameEn: 'Slim Matte Lipstick',
    nameAr: 'أحمر شفاه نحيف مطفي',
    shortDescEn: 'Precise slim bullet, soft matte.',
    shortDescAr: 'رأس نحيف دقيق بلمسة مطفية ناعمة.',
    descriptionEn: 'A slim, precise lipstick that defines and fills without a liner. Heat-resistant formula that stays fresh on hot days. Fits easily in any clutch.',
    descriptionAr: 'أحمر شفاه نحيف ودقيق يحدد ويملأ دون الحاجة إلى محدد. تركيبة مقاومة للحرارة تبقى منتعشة في الأيام الحارة. يناسب أي حقيبة صغيرة.',
    price: '59.00',
    cost: '22.00',
    variants: [
      color('TOFFEE', 'Toffee Nude', 'نود توفي', '#B07A6A', 26),
      color('CLAY', 'Pink Clay', 'طين وردي', '#C78A8A', 30),
      color('ROSY', 'Rosy Brown', 'بني وردي', '#9A5B5E', 18),
    ],
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-09-14T09:00:00.000Z',
    image: 'lipstick/lipstick-09.svg',
    art: { shape: 'slim', color: '#C78A8A', finish: 'matte', label: 'SLIM MATTE' },
  },
  {
    sku: 'SHL-LIP-10',
    slug: 'lip-duo-lipstick-liner',
    category: 'lipstick',
    brand: 'velvet-rose',
    nameEn: 'Lip Duo: Lipstick & Liner',
    nameAr: 'ثنائي أحمر الشفاه ومحدد الشفاه',
    shortDescEn: 'Perfectly matched lipstick and liner.',
    shortDescAr: 'أحمر شفاه ومحدد متطابقان تمامًا.',
    descriptionEn: 'A matching satin lipstick and creamy liner for defined, fuller-looking lips. The liner prevents feathering and helps colour last longer.',
    descriptionAr: 'أحمر شفاه ساتان مع محدد كريمي مطابق لشفاه محددة وأكثر امتلاءً. يمنع المحدد انتشار اللون ويساعده على الثبات لفترة أطول.',
    price: '95.00',
    originalPrice: '110.00',
    cost: '38.00',
    variants: [color('DUSTY', 'Dusty Rose Duo', 'ثنائي الوردي المغبر', '#B9737F', 20), color('NUDE', 'Nude Duo', 'ثنائي النود', '#C79A8F', 16)],
    status: 'ACTIVE',
    isFeatured: false,
    isNewArrival: true,
    createdAt: '2026-10-30T09:00:00.000Z',
    image: 'lipstick/lipstick-10.svg',
    art: { shape: 'duo', color: '#B9737F', finish: 'cream', label: 'LIP DUO' },
  },
];

// ---------------------------------------------------------------- face powder
const FACE_POWDER: SeedProduct[] = [
  {
    sku: 'SHL-PWD-01',
    slug: 'silk-finish-pressed-powder',
    category: 'face-powder',
    brand: 'lumiere-nude',
    nameEn: 'Silk Finish Pressed Powder',
    nameAr: 'بودرة مضغوطة بلمسة حريرية',
    shortDescEn: 'Soft-focus finish, controls shine.',
    shortDescAr: 'لمسة ناعمة تتحكم باللمعان.',
    descriptionEn:
      'A finely milled pressed powder that blurs pores and controls shine for up to 8 hours without looking cakey. Comes in a mirrored compact with a velvet puff for touch-ups on the go.',
    descriptionAr:
      'بودرة مضغوطة مطحونة بدقة تخفي المسام وتتحكم باللمعان حتى 8 ساعات دون تكتل. في علبة بمرآة مع إسفنجة مخملية للتعديل أثناء التنقل.',
    price: '85.00',
    cost: '33.00',
    variants: [
      color('IVORY', 'Ivory', 'عاجي', '#F3DCC8', 30),
      color('BEIGE', 'Natural Beige', 'بيج طبيعي', '#E3BE9E', 40),
      color('SAND', 'Warm Sand', 'رملي دافئ', '#CFA07A', 30),
    ],
    status: 'ACTIVE',
    isFeatured: true,
    isBestSeller: true,
    createdAt: '2026-08-04T09:00:00.000Z',
    image: 'face-powder/powder-01.svg',
    art: { shape: 'compact', color: '#E3BE9E', finish: 'matte', label: 'SILK FINISH' },
  },
  {
    sku: 'SHL-PWD-02',
    slug: 'translucent-setting-powder',
    category: 'face-powder',
    brand: 'shely',
    nameEn: 'Translucent Setting Powder',
    nameAr: 'بودرة تثبيت شفافة',
    shortDescEn: 'Locks makeup, suits every skin tone.',
    shortDescAr: 'تثبت المكياج وتناسب كل ألوان البشرة.',
    descriptionEn:
      'A weightless loose powder that sets foundation and concealer for all-day wear in heat and humidity. Colourless on every skin tone, with no white cast in photos.',
    descriptionAr: 'بودرة سائبة خفيفة جدًا تثبت كريم الأساس والكونسيلر طوال اليوم في الحرارة والرطوبة. شفافة على كل ألوان البشرة ولا تترك أثرًا أبيض في الصور.',
    price: '79.00',
    cost: '29.00',
    stock: 75,
    status: 'ACTIVE',
    isFeatured: false,
    isBestSeller: true,
    createdAt: '2026-08-10T09:00:00.000Z',
    image: 'face-powder/powder-02.svg',
    art: { shape: 'loose', color: '#F6EDE6', finish: 'matte', label: 'SETTING' },
  },
  {
    sku: 'SHL-PWD-03',
    slug: 'rose-petal-blush',
    category: 'face-powder',
    brand: 'velvet-rose',
    nameEn: 'Rose Petal Blush',
    nameAr: 'أحمر خدود بتلات الورد',
    shortDescEn: 'Buildable, natural flush.',
    shortDescAr: 'احمرار طبيعي قابل للبناء.',
    descriptionEn: 'A silky powder blush embossed with a rose motif. Blends seamlessly for a natural flush and builds up to a vibrant pop of colour.',
    descriptionAr: 'أحمر خدود بودرة حريري منقوش بزخرفة الورد. يندمج بسلاسة لاحمرار طبيعي ويمكن بناؤه للحصول على لون أكثر حيوية.',
    price: '65.00',
    cost: '25.00',
    variants: [
      color('PETAL', 'Petal Pink', 'وردي بتلات', '#EFA3B4', 35),
      color('PEACH', 'Peach Rose', 'وردي خوخي', '#F2A88F', 28),
      color('BERRY', 'Berry Flush', 'احمرار توتي', '#C8687F', 22),
    ],
    status: 'ACTIVE',
    isFeatured: true,
    createdAt: '2026-08-16T09:00:00.000Z',
    image: 'face-powder/powder-03.svg',
    art: { shape: 'blush', color: '#EFA3B4', finish: 'matte', label: 'ROSE PETAL' },
  },
  {
    sku: 'SHL-PWD-04',
    slug: 'blush-glow-palette',
    category: 'face-powder',
    brand: 'lumiere-nude',
    nameEn: 'Blush & Glow Palette',
    nameAr: 'باليت أحمر الخدود والإضاءة',
    shortDescEn: 'Two blushes, two highlighters.',
    shortDescAr: 'لونان لأحمر الخدود ولونان للإضاءة.',
    descriptionEn: 'Four coordinated shades for sculpted, glowing cheeks: two soft matte blushes and two luminous highlighters. Includes a large mirror.',
    descriptionAr: 'أربع درجات متناسقة لخدود منحوتة ومشرقة: لونان مطفيان لأحمر الخدود ولونان مضيئان للهايلايتر. مع مرآة كبيرة.',
    price: '129.00',
    originalPrice: '149.00',
    cost: '52.00',
    stock: 24,
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-08-22T09:00:00.000Z',
    image: 'face-powder/powder-04.svg',
    art: { shape: 'palette', color: '#EBA4B2', colors: ['#EBA4B2', '#D98E8A', '#F4DCCB', '#EFC9B8'], finish: 'shimmer', label: 'BLUSH & GLOW' },
  },
  {
    sku: 'SHL-PWD-05',
    slug: 'baked-highlighter',
    category: 'face-powder',
    brand: 'aden-glow',
    nameEn: 'Baked Highlighter',
    nameAr: 'هايلايتر مخبوز',
    shortDescEn: 'Wet or dry, luminous glow.',
    shortDescAr: 'إشراقة مضيئة جافة أو مبللة.',
    descriptionEn: 'A marbled baked highlighter that melts into skin for a lit-from-within glow. Use dry for a soft sheen or with a damp brush for intense shine.',
    descriptionAr: 'هايلايتر مخبوز بتأثير الرخام يذوب في البشرة لإشراقة من الداخل. استخدميه جافًا للمعة ناعمة أو بفرشاة مبللة للمعان أقوى.',
    price: '75.00',
    cost: '28.00',
    variants: [color('CHAMP', 'Champagne Pearl', 'لؤلؤ الشامبين', '#EED9C4', 30), color('ROSEGOLD', 'Rose Gold', 'ذهبي وردي', '#E8B9A6', 26)],
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-08-28T09:00:00.000Z',
    image: 'face-powder/powder-05.svg',
    art: { shape: 'baked', color: '#EED9C4', colors: ['#EED9C4', '#E8B9A6', '#F7EADF'], finish: 'shimmer', label: 'BAKED GLOW' },
  },
  {
    sku: 'SHL-PWD-06',
    slug: 'mattifying-compact-powder-spf20',
    category: 'face-powder',
    brand: 'aden-glow',
    nameEn: 'Mattifying Compact Powder SPF 20',
    nameAr: 'بودرة مضغوطة مطفية بعامل حماية 20',
    shortDescEn: 'Oil control with daily sun protection.',
    shortDescAr: 'تحكم بالزيوت مع حماية يومية من الشمس.',
    descriptionEn: 'An oil-absorbing compact with SPF 20, made for oily and combination skin in hot weather. Medium coverage that evens skin tone and keeps shine away.',
    descriptionAr: 'بودرة مضغوطة ماصة للزيوت بعامل حماية 20، مصممة للبشرة الدهنية والمختلطة في الطقس الحار. تغطية متوسطة توحد لون البشرة وتمنع اللمعان.',
    price: '69.00',
    cost: '26.00',
    variants: [
      color('LIGHT', 'Light', 'فاتح', '#F1D5BD', 28),
      color('MEDIUM', 'Medium', 'متوسط', '#DDB08C', 34),
      color('TAN', 'Tan', 'برونزي', '#C08F68', 22),
    ],
    status: 'ACTIVE',
    isFeatured: false,
    isBestSeller: true,
    createdAt: '2026-09-03T09:00:00.000Z',
    image: 'face-powder/powder-06.svg',
    art: { shape: 'square', color: '#DDB08C', finish: 'matte', label: 'SPF 20' },
  },
  {
    sku: 'SHL-PWD-07',
    slug: 'bronzer-contour-duo',
    category: 'face-powder',
    brand: 'lumiere-nude',
    nameEn: 'Bronzer & Contour Duo',
    nameAr: 'ثنائي البرونزر والكونتور',
    shortDescEn: 'Warm bronzer and cool contour.',
    shortDescAr: 'برونزر دافئ وكونتور بارد.',
    descriptionEn: 'A warm bronzer to add sun-kissed warmth and a cool-toned contour to define cheekbones and jawline. Soft, blendable powders that never look muddy.',
    descriptionAr: 'برونزر دافئ لإضافة لمسة مشمسة وكونتور بدرجة باردة لتحديد عظام الخد والفك. بودرة ناعمة سهلة الدمج لا تبدو باهتة أبدًا.',
    price: '89.00',
    cost: '34.00',
    stock: 30,
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-09-09T09:00:00.000Z',
    image: 'face-powder/powder-07.svg',
    art: { shape: 'duo', color: '#C69274', colors: ['#C69274', '#A98273'], finish: 'matte', label: 'SCULPT DUO' },
  },
  {
    sku: 'SHL-PWD-08',
    slug: 'mineral-loose-powder',
    category: 'face-powder',
    brand: 'sanaa-botanicals',
    nameEn: 'Mineral Loose Powder',
    nameAr: 'بودرة معدنية سائبة',
    shortDescEn: 'Breathable mineral coverage.',
    shortDescAr: 'تغطية معدنية تسمح للبشرة بالتنفس.',
    descriptionEn: 'A talc-free mineral powder that gives light-to-medium coverage and lets skin breathe. Gentle enough for sensitive skin; enriched with rice powder and zinc.',
    descriptionAr: 'بودرة معدنية خالية من التلك تمنح تغطية خفيفة إلى متوسطة وتسمح للبشرة بالتنفس. لطيفة على البشرة الحساسة وغنية ببودرة الأرز والزنك.',
    price: '95.00',
    cost: '37.00',
    variants: [
      color('FAIR', 'Fair', 'فاتح جدًا', '#F4DFCC', 20),
      color('LBEIGE', 'Light Beige', 'بيج فاتح', '#E6C4A6', 26),
      color('HONEY', 'Honey', 'عسلي', '#D1A27B', 18),
    ],
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-09-15T09:00:00.000Z',
    image: 'face-powder/powder-08.svg',
    art: { shape: 'jar', color: '#E6C4A6', finish: 'matte', label: 'MINERAL' },
  },
  {
    sku: 'SHL-PWD-09',
    slug: 'powder-foundation-compact',
    category: 'face-powder',
    brand: 'shely',
    nameEn: 'Powder Foundation Compact',
    nameAr: 'كريم أساس بودرة مضغوط',
    shortDescEn: 'Foundation and powder in one.',
    shortDescAr: 'كريم أساس وبودرة في منتج واحد.',
    descriptionEn: 'A two-in-one powder foundation that applies like a cream and finishes like a powder. Buildable coverage with a sponge applicator; ideal for quick touch-ups.',
    descriptionAr: 'كريم أساس بودرة 2 في 1 يُطبّق مثل الكريم ويمنح لمسة البودرة. تغطية قابلة للبناء مع إسفنجة، مثالي للتعديل السريع.',
    price: '99.00',
    cost: '39.00',
    variants: [
      color('PORCELAIN', 'Porcelain', 'بورسلين', '#F2D9C6', 22),
      color('BEIGE', 'Beige', 'بيج', '#DFB896', 30),
      color('CARAMEL', 'Caramel', 'كراميل', '#BF8C62', 20),
    ],
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-09-21T09:00:00.000Z',
    image: 'face-powder/powder-09.svg',
    art: { shape: 'cushion', color: '#DFB896', finish: 'matte', label: '2-IN-1' },
  },
  {
    sku: 'SHL-PWD-10',
    slug: 'heart-glow-highlighter-palette',
    category: 'face-powder',
    brand: 'rose-atelier',
    nameEn: 'Heart Glow Highlighter Palette',
    nameAr: 'باليت هايلايتر على شكل قلب',
    shortDescEn: 'Three pearly glows in a heart compact.',
    shortDescAr: 'ثلاث إشراقات لؤلؤية في علبة على شكل قلب.',
    descriptionEn: 'A limited-edition heart-shaped palette with three pearly highlighters: pink pearl, champagne and rose gold. Mix them for a custom glow.',
    descriptionAr: 'باليت محدود الإصدار على شكل قلب بثلاث درجات هايلايتر لؤلؤية: وردي لؤلؤي، شامبين، وذهبي وردي. امزجيها لإشراقة مخصصة.',
    price: '139.00',
    originalPrice: '159.00',
    cost: '55.00',
    stock: 15,
    status: 'ACTIVE',
    isFeatured: true,
    isNewArrival: true,
    createdAt: '2026-11-01T09:00:00.000Z',
    image: 'face-powder/powder-10.svg',
    art: { shape: 'heart', color: '#F3C7D3', colors: ['#F3C7D3', '#EED9C4', '#E8B9A6'], finish: 'shimmer', label: 'HEART GLOW' },
  },
];

// ---------------------------------------------------------------- skincare
const SKINCARE: SeedProduct[] = [
  {
    sku: 'SHL-SKN-01',
    slug: 'rose-water-hydrating-cream',
    category: 'skincare',
    brand: 'sanaa-botanicals',
    nameEn: 'Rose Water Hydrating Cream',
    nameAr: 'كريم مرطب بماء الورد',
    shortDescEn: '24-hour hydration with Taifi rose water.',
    shortDescAr: 'ترطيب 24 ساعة بماء الورد الطائفي.',
    descriptionEn:
      'A light, fast-absorbing day cream with Taifi rose water, glycerin and squalane. Keeps skin soft and hydrated for 24 hours without shine, ideal for warm climates. Suitable for all skin types.',
    descriptionAr:
      'كريم نهاري خفيف سريع الامتصاص بماء الورد الطائفي والجلسرين والسكوالان. يحافظ على نعومة البشرة وترطيبها 24 ساعة دون لمعان، مثالي للأجواء الحارة. مناسب لجميع أنواع البشرة.',
    price: '89.00',
    cost: '34.00',
    variants: [volume('50ML', '50 ml', '50 مل', 45), volume('100ML', '100 ml', '100 مل', 25, '40.00')],
    status: 'ACTIVE',
    isFeatured: true,
    isBestSeller: true,
    createdAt: '2026-08-05T09:00:00.000Z',
    image: 'skincare/cream-01.svg',
    art: { shape: 'jar', color: '#F7D6E0', finish: 'cream', label: 'ROSE WATER' },
  },
  {
    sku: 'SHL-SKN-02',
    slug: 'vitamin-c-brightening-serum',
    category: 'skincare',
    brand: 'aden-glow',
    nameEn: 'Vitamin C Brightening Serum',
    nameAr: 'سيروم فيتامين سي للتفتيح',
    shortDescEn: '15% vitamin C for radiant, even skin.',
    shortDescAr: 'فيتامين سي 15% لبشرة مشرقة وموحدة.',
    descriptionEn:
      'A stabilised 15% vitamin C serum with ferulic acid and vitamin E to fade dark spots, even skin tone and boost radiance. Use in the morning under sunscreen. 30 ml.',
    descriptionAr:
      'سيروم فيتامين سي مستقر بتركيز 15% مع حمض الفيروليك وفيتامين E لتفتيح البقع الداكنة وتوحيد لون البشرة وتعزيز إشراقها. يُستخدم صباحًا تحت واقي الشمس. 30 مل.',
    price: '119.00',
    originalPrice: '139.00',
    cost: '45.00',
    stock: 38,
    status: 'ACTIVE',
    isFeatured: true,
    createdAt: '2026-08-12T09:00:00.000Z',
    image: 'skincare/cream-02.svg',
    art: { shape: 'dropper', color: '#F2C9A8', finish: 'sheer', label: 'VITAMIN C' },
  },
  {
    sku: 'SHL-SKN-03',
    slug: 'hyaluronic-acid-moisturizer',
    category: 'skincare',
    brand: 'shely',
    nameEn: 'Hyaluronic Acid Moisturizer',
    nameAr: 'مرطب بحمض الهيالورونيك',
    shortDescEn: 'Oil-free gel-cream for plump skin.',
    shortDescAr: 'جل كريمي خالٍ من الزيوت لبشرة ممتلئة.',
    descriptionEn: 'An oil-free gel-cream with three weights of hyaluronic acid to hydrate deeply and plump fine lines. Airless pump keeps the formula fresh. 50 ml.',
    descriptionAr: 'جل كريمي خالٍ من الزيوت بثلاثة أوزان من حمض الهيالورونيك لترطيب عميق وتنعيم الخطوط الدقيقة. المضخة المحكمة تحافظ على التركيبة. 50 مل.',
    price: '99.00',
    cost: '38.00',
    stock: 52,
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-08-19T09:00:00.000Z',
    image: 'skincare/cream-03.svg',
    art: { shape: 'airless', color: '#FFFFFF', colors: ['#F4C6D6'], finish: 'cream', label: 'HYALURONIC' },
  },
  {
    sku: 'SHL-SKN-04',
    slug: 'sunscreen-gel-spf50',
    category: 'skincare',
    brand: 'aden-glow',
    nameEn: 'Sunscreen Gel SPF 50+',
    nameAr: 'جل واقي شمس بعامل حماية 50+',
    shortDescEn: 'Invisible, non-greasy broad-spectrum SPF.',
    shortDescAr: 'حماية واسعة الطيف شفافة وغير دهنية.',
    descriptionEn: 'A weightless, invisible gel sunscreen with broad-spectrum SPF 50+ PA++++. Sweat-resistant, no white cast, and works beautifully under makeup. 50 ml.',
    descriptionAr: 'واقي شمس جل خفيف وشفاف بعامل حماية واسع الطيف 50+ PA++++. مقاوم للعرق، لا يترك أثرًا أبيض، ومثالي تحت المكياج. 50 مل.',
    price: '79.00',
    cost: '29.00',
    stock: 90,
    status: 'ACTIVE',
    isFeatured: false,
    isBestSeller: true,
    createdAt: '2026-08-25T09:00:00.000Z',
    image: 'skincare/cream-04.svg',
    art: { shape: 'tube', color: '#FCE7F0', colors: ['#E88BB5'], finish: 'cream', label: 'SPF 50+' },
  },
  {
    sku: 'SHL-SKN-05',
    slug: 'night-repair-cream',
    category: 'skincare',
    brand: 'sanaa-botanicals',
    nameEn: 'Night Repair Cream',
    nameAr: 'كريم إصلاح ليلي',
    shortDescEn: 'Rich overnight renewal with retinol.',
    shortDescAr: 'تجديد ليلي غني بالريتينول.',
    descriptionEn:
      'A rich night cream with encapsulated retinol, peptides and argan oil to smooth texture and restore firmness while you sleep. Wake up to softer, more radiant skin. 50 ml.',
    descriptionAr:
      'كريم ليلي غني بالريتينول المغلف والببتيدات وزيت الأرغان لتنعيم ملمس البشرة واستعادة شدها أثناء النوم. استيقظي على بشرة أنعم وأكثر إشراقًا. 50 مل.',
    price: '145.00',
    originalPrice: '165.00',
    cost: '58.00',
    stock: 26,
    status: 'ACTIVE',
    isFeatured: true,
    createdAt: '2026-09-01T09:00:00.000Z',
    image: 'skincare/cream-05.svg',
    art: { shape: 'dome', color: '#C98B9B', finish: 'cream', label: 'NIGHT REPAIR' },
  },
  {
    sku: 'SHL-SKN-06',
    slug: 'gentle-foaming-cleanser',
    category: 'skincare',
    brand: 'shely',
    nameEn: 'Gentle Foaming Cleanser',
    nameAr: 'غسول رغوي لطيف',
    shortDescEn: 'pH-balanced daily face wash.',
    shortDescAr: 'غسول يومي متوازن الحموضة.',
    descriptionEn: 'A soft, pH-balanced foam that removes makeup, sunscreen and excess oil without stripping skin. With green tea and panthenol to calm and refresh.',
    descriptionAr: 'رغوة ناعمة متوازنة الحموضة تزيل المكياج وواقي الشمس والزيوت الزائدة دون تجفيف البشرة. بالشاي الأخضر والبانثينول للتهدئة والانتعاش.',
    price: '59.00',
    cost: '21.00',
    variants: [volume('150ML', '150 ml', '150 مل', 50), volume('250ML', '250 ml', '250 مل', 30, '25.00')],
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-09-07T09:00:00.000Z',
    image: 'skincare/cream-06.svg',
    art: { shape: 'pump', color: '#FCE7F0', colors: ['#E88BB5'], finish: 'cream', label: 'CLEANSER' },
  },
  {
    sku: 'SHL-SKN-07',
    slug: 'shea-butter-hand-cream',
    category: 'skincare',
    brand: 'sanaa-botanicals',
    nameEn: 'Shea Butter Hand Cream',
    nameAr: 'كريم اليدين بزبدة الشيا',
    shortDescEn: 'Fast-absorbing, non-greasy hand care.',
    shortDescAr: 'عناية سريعة الامتصاص وغير دهنية لليدين.',
    descriptionEn: 'A rich yet fast-absorbing hand cream with 20% shea butter and a soft rose scent. Repairs dry hands and cuticles after frequent washing. 75 ml.',
    descriptionAr: 'كريم يدين غني وسريع الامتصاص بزبدة الشيا 20% ورائحة ورد ناعمة. يصلح اليدين والجلد حول الأظافر بعد الغسل المتكرر. 75 مل.',
    price: '39.00',
    cost: '14.00',
    stock: 110,
    status: 'ACTIVE',
    isFeatured: false,
    isBestSeller: true,
    createdAt: '2026-09-13T09:00:00.000Z',
    image: 'skincare/cream-07.svg',
    art: { shape: 'hand', color: '#F3D3C2', colors: ['#D9A48F'], finish: 'cream', label: 'SHEA' },
  },
  {
    sku: 'SHL-SKN-08',
    slug: 'under-eye-brightening-cream',
    category: 'skincare',
    brand: 'aden-glow',
    nameEn: 'Under-Eye Brightening Cream',
    nameAr: 'كريم تفتيح تحت العين',
    shortDescEn: 'Targets dark circles and puffiness.',
    shortDescAr: 'يستهدف الهالات السوداء والانتفاخ.',
    descriptionEn: 'A cooling eye cream with caffeine, niacinamide and peptides to reduce dark circles and morning puffiness. Gentle on the delicate eye area. 15 ml.',
    descriptionAr: 'كريم عين منعش بالكافيين والنياسيناميد والببتيدات لتقليل الهالات السوداء والانتفاخ الصباحي. لطيف على منطقة العين الحساسة. 15 مل.',
    price: '95.00',
    cost: '36.00',
    stock: 34,
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-09-19T09:00:00.000Z',
    image: 'skincare/cream-08.svg',
    art: { shape: 'eye', color: '#F6E3D8', colors: ['#D4A373'], finish: 'cream', label: 'EYE CREAM' },
  },
  {
    sku: 'SHL-SKN-09',
    slug: 'rose-hydrating-toner',
    category: 'skincare',
    brand: 'sanaa-botanicals',
    nameEn: 'Rose Hydrating Toner',
    nameAr: 'تونر ورد مرطب',
    shortDescEn: 'Alcohol-free toner that soothes and preps.',
    shortDescAr: 'تونر خالٍ من الكحول يهدئ ويجهز البشرة.',
    descriptionEn: 'An alcohol-free toner with rose water, aloe vera and hyaluronic acid. Balances skin after cleansing and helps serums absorb better. 200 ml.',
    descriptionAr: 'تونر خالٍ من الكحول بماء الورد والصبار وحمض الهيالورونيك. يوازن البشرة بعد التنظيف ويساعد السيروم على الامتصاص بشكل أفضل. 200 مل.',
    price: '65.00',
    cost: '24.00',
    stock: 48,
    status: 'ACTIVE',
    isFeatured: false,
    createdAt: '2026-09-25T09:00:00.000Z',
    image: 'skincare/cream-09.svg',
    art: { shape: 'toner', color: '#F9CFDD', finish: 'sheer', label: 'ROSE TONER' },
  },
  {
    sku: 'SHL-SKN-10',
    slug: 'pink-clay-purifying-mask',
    category: 'skincare',
    brand: 'shely',
    nameEn: 'Pink Clay Purifying Mask',
    nameAr: 'ماسك الطين الوردي المنقي',
    shortDescEn: 'Gently detoxes pores in 10 minutes.',
    shortDescAr: 'ينقي المسام بلطف خلال 10 دقائق.',
    descriptionEn: 'A creamy mask with French pink clay and kaolin that draws out impurities and refines pores without drying. Leaves skin smooth and glowing. 100 g.',
    descriptionAr: 'ماسك كريمي بالطين الوردي الفرنسي والكاولين يسحب الشوائب وينقي المسام دون تجفيف. يترك البشرة ناعمة ومشرقة. 100 غ.',
    price: '75.00',
    cost: '27.00',
    stock: 40,
    status: 'ACTIVE',
    isFeatured: false,
    isNewArrival: true,
    createdAt: '2026-10-26T09:00:00.000Z',
    image: 'skincare/cream-10.svg',
    art: { shape: 'tub', color: '#EFB5C4', finish: 'cream', label: 'PINK CLAY' },
  },
];

export const SEED_PRODUCTS: SeedProduct[] = [...NAIL_POLISH, ...LIPSTICK, ...FACE_POWDER, ...SKINCARE];

/** Opening stock of a product: the sum of its variants, or its own stock. */
export function openingStock(p: SeedProduct): number {
  return p.variants?.length ? p.variants.reduce((n, v) => n + v.stock, 0) : (p.stock ?? 0);
}

/** Map the seed pricing convention onto the Product columns. */
export function seedPrices(p: SeedProduct): { sellingPrice: string; discountPrice: string | null; purchasePrice: string } {
  return p.originalPrice
    ? { sellingPrice: p.originalPrice, discountPrice: p.price, purchasePrice: p.cost }
    : { sellingPrice: p.price, discountPrice: null, purchasePrice: p.cost };
}
