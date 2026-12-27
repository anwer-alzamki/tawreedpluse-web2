/** Cache namespaces invalidated by admin mutations. */
export const CacheKeys = {
  catalog: 'catalog:', // categories, brands, product collections
  content: 'content:', // home, banners, settings, faqs
  delivery: 'delivery:', // delivery method settings, public pickup points
  paymentMethods: 'payment-methods:', // dynamic customer-available payment methods
} as const;
