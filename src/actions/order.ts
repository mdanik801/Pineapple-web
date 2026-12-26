"use server";
import { createCheckoutOrderOnServer, type CheckoutOrderInput } from "@/lib/order-create";

export type OrderInput = Omit<CheckoutOrderInput, "payment"> & { payment: "cod" };
export type OrderResult = { error: string } | { orderNumber: string };

export async function placeOrderAction(input: OrderInput): Promise<OrderResult> {
  const res = await createCheckoutOrderOnServer({ ...input, payment: "cod" });
  if ("error" in res) return { error: res.error };
  return { orderNumber: res.orderNumber };
}
