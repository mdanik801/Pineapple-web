import { NextResponse } from "next/server";
import { getPublicPaymentMethodsState } from "@/lib/bkash";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const state = await getPublicPaymentMethodsState();
    return NextResponse.json(
      {
        success: true,
        bkashEnabled: state.bkashEnabled,
        codEnabled: state.codEnabled,
        codConfig: state.codConfig,
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch {
    return NextResponse.json(
      {
        success: false,
        bkashEnabled: false,
        codEnabled: true,
      },
      { status: 500 }
    );
  }
}
