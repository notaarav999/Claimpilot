/**
 * Values that exist only because the local stack ships a demo payment gateway. They are collected here, in one place,
 * so it is obvious what a real deployment must replace: card data would be tokenised by the payment provider's own
 * client-side component, and the application would only ever receive the resulting token. Override at build time with
 * VITE_DEMO_PAYMENT_TOKEN; nothing here is a credential.
 */
export const DEMO_PAYMENT_TOKEN: string = import.meta.env.VITE_DEMO_PAYMENT_TOKEN ?? 'tok_visa_demo';
