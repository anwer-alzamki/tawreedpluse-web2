export type StorefrontLang = "ar" | "en";

export const STOREFRONT_COPY: Record<
  StorefrontLang,
  {
    brandTitle: string;
    brandSubtitle: string;
    welcomeMessage: string;
    starters: string[];
    composerPlaceholder: string;
    send: string;
    typing: string;
    retry: string;
    errorTitle: string;
    sidePanelTitle: string;
    recentProductsTitle: string;
    noRecentProducts: string;
    currentOrderTitle: string;
    noOrderItems: string;
    subtotal: string;
    deliveryFee: string;
    deliveryPending: string;
    discount: string;
    total: string;
    inStock: string;
    outOfStock: string;
    availableQty: string;
    skuLabel: string;
    unitLabel: string;
    quantityLabel: string;
    addToOrder: string;
    addingToOrder: string;
    viewDetails: string;
    close: string;
    reviewOrder: string;
    confirmOrder: string;
    confirmingOrder: string;
    orderConfirmedBadge: string;
    orderNumberLabel: string;
    orderStatusLabel: string;
    removeItem: string;
    signIn: string;
    signOut: string;
    signInPromptTitle: string;
    signInPromptDesc: string;
    registerTab: string;
    loginTab: string;
    fullNameLabel: string;
    phoneOrEmailLabel: string;
    phoneLabel: string;
    passwordLabel: string;
    cityLabel: string;
    submitLogin: string;
    submitRegister: string;
    switchLang: string;
    addedConfirmation: string;
    currencyLabel: string;
    noImageAlt: string;
    priceHiddenNotice: string;
    welcomeReturningChoice: string;
    welcomeNewChoice: string;
    countryCodeLabel: string;
    returningPhonePlaceholder: string;
    goToCartAndInvoice: string;
    addAnotherProduct: string;
  }
> = {
  ar: {
    brandTitle: "توريد بلس",
    brandSubtitle: "مساعد المبيعات الذكي",
    welcomeMessage:
      "يا مرحبا بك في توريد بلس 🌹\n\nحياك الله ونورتنا! إذا سبق وتعاملت معنا اختر «عميل حالي» عشان نتعرف عليك ونرجع بيانات متجرك، أو اكتب اسمك الكريم للبدء كعميل جديد.",
    starters: [
      "أبحث عن منتجات بسعر الجملة لمتجري",
      "ما هي المنتجات المتوفرة حالياً؟",
      "اعرض لي ملخص الطلب الحالي",
      "أريد متابعة حالة طلبي",
    ],
    composerPlaceholder: "اكتب ردك أو طلبك هنا…",
    send: "إرسال",
    typing: "مستشار المبيعات يكتب الرد…",
    retry: "إعادة المحاولة",
    errorTitle: "تعذر الاتصال حالياً، يرجى المحاولة مرة أخرى.",
    sidePanelTitle: "سياق المحادثة",
    recentProductsTitle: "منتجات مقترحة مؤخراً",
    noRecentProducts: "ستظهر هنا المنتجات التي نرشحها لك أثناء المحادثة.",
    currentOrderTitle: "ملخص الطلب الحالي",
    noOrderItems: "لم تضف أي منتجات بعد. اطلب أي منتج من المحادثة أو اضغط على صورته.",
    subtotal: "المجموع الفرعي",
    deliveryFee: "رسوم التوصيل",
    deliveryPending: "تُحسب عند تحديد التوصيل",
    discount: "الخصم",
    total: "الإجمالي النهائي",
    inStock: "متوفر",
    outOfStock: "نفد المخزون",
    availableQty: "المتوفر: {qty}",
    skuLabel: "رمز المنتج",
    unitLabel: "الوحدة",
    quantityLabel: "الكمية",
    addToOrder: "اطلب هذا المنتج",
    addingToOrder: "جارٍ الإضافة…",
    viewDetails: "عرض تفاصيل {name}",
    close: "إغلاق",
    reviewOrder: "مراجعة الطلب",
    confirmOrder: "تأكيد الطلب الآن",
    confirmingOrder: "جارٍ تأكيد الطلب…",
    orderConfirmedBadge: "تم تأكيد الطلب بنجاح",
    orderNumberLabel: "رقم الطلب",
    orderStatusLabel: "الحالة",
    removeItem: "حذف",
    signIn: "تسجيل الدخول",
    signOut: "خروج",
    signInPromptTitle: "سجّل دخولك لحفظ الطلب",
    signInPromptDesc: "يمكنك التصفح والبحث بحرية، وعند إضافة منتجات أو تأكيد الطلب سجّل دخولك برقم هاتفك.",
    registerTab: "حساب جديد",
    loginTab: "دخول",
    fullNameLabel: "الاسم الكامل",
    phoneOrEmailLabel: "رقم الهاتف أو البريد",
    phoneLabel: "رقم الهاتف",
    passwordLabel: "كلمة المرور",
    cityLabel: "المدينة (اختياري)",
    submitLogin: "دخول ومتابعة الطلب",
    submitRegister: "إنشاء حساب ومتابعة الطلب",
    switchLang: "English",
    addedConfirmation: "تمام، أضفت لك {qty} من {name} إلى السلة ✅\nهل تريد إضافة منتج آخر أو الانتقال إلى السلة والفاتورة؟",
    currencyLabel: "ر.ي",
    noImageAlt: "صورة منتج غير متوفرة",
    priceHiddenNotice: "سجّل بيانات نشاطك التجاري لمعرفة الأسعار.",
    welcomeReturningChoice: "عميل حالي",
    welcomeNewChoice: "تسجيل عميل جديد",
    countryCodeLabel: "رمز الدولة",
    returningPhonePlaceholder: "أدخل رقم الجوال (مثال: 771234567)",
    goToCartAndInvoice: "الانتقال إلى السلة والفاتورة",
    addAnotherProduct: "إضافة منتج آخر",
  },
  en: {
    brandTitle: "Tawreed Plus",
    brandSubtitle: "AI Sales Consultant",
    welcomeMessage:
      "Welcome to Tawreed Plus! 🌹\n\nIf you have shopped with us before, choose \"Returning customer\" so we can recognize your store profile, or enter your name to start as a new customer.",
    starters: [
      "I am looking for wholesale products for my store",
      "What products are currently available?",
      "Show me my current order summary",
      "Check my recent order status",
    ],
    composerPlaceholder: "Type your reply or request here…",
    send: "Send",
    typing: "Sales consultant is typing…",
    retry: "Retry",
    errorTitle: "Connection error. Please try again.",
    sidePanelTitle: "Conversation Context",
    recentProductsTitle: "Recently Recommended",
    noRecentProducts: "Products recommended in the chat will appear here.",
    currentOrderTitle: "Current Order Summary",
    noOrderItems: "No items added yet. Ask for a product in chat or tap any product image.",
    subtotal: "Subtotal",
    deliveryFee: "Delivery Fee",
    deliveryPending: "Calculated once delivery is selected",
    discount: "Discount",
    total: "Total",
    inStock: "In Stock",
    outOfStock: "Out of Stock",
    availableQty: "Available: {qty}",
    skuLabel: "SKU",
    unitLabel: "Unit",
    quantityLabel: "Quantity",
    addToOrder: "Add to Order",
    addingToOrder: "Adding…",
    viewDetails: "View details for {name}",
    close: "Close",
    reviewOrder: "Review Order",
    confirmOrder: "Confirm Order",
    confirmingOrder: "Confirming…",
    orderConfirmedBadge: "Order Confirmed",
    orderNumberLabel: "Order Number",
    orderStatusLabel: "Status",
    removeItem: "Remove",
    signIn: "Sign in",
    signOut: "Sign out",
    signInPromptTitle: "Sign in to save your order",
    signInPromptDesc: "You can browse freely. Sign in or create an account to add items and confirm your order.",
    registerTab: "New Account",
    loginTab: "Sign In",
    fullNameLabel: "Full Name",
    phoneOrEmailLabel: "Phone or Email",
    phoneLabel: "Phone Number",
    passwordLabel: "Password",
    cityLabel: "City (optional)",
    submitLogin: "Sign in & Continue",
    submitRegister: "Create Account & Continue",
    switchLang: "العربية",
    addedConfirmation: "Added {qty} of {name} to your cart ✅\nWould you like to add another product or go to your cart and invoice?",
    currencyLabel: "YER",
    noImageAlt: "Product image unavailable",
    priceHiddenNotice: "Complete your business information to view product prices.",
    welcomeReturningChoice: "Returning customer",
    welcomeNewChoice: "New customer",
    countryCodeLabel: "Country code",
    returningPhonePlaceholder: "Enter mobile number (e.g. 771234567)",
    goToCartAndInvoice: "Go to cart & invoice",
    addAnotherProduct: "Add another product",
  },
};
