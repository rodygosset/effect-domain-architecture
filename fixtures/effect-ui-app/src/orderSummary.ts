/** Fails prefer-namespace-imports: no other import here reads as OrderForm, so the namespace is OrderForm. */
import * as CheckoutOrderForm from "./orderForm/component"

export const summary = CheckoutOrderForm.Component
