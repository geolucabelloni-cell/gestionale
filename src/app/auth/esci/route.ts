import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? req.nextUrl.host;
  const proto = req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "");
  const url = new URL("/login", `${proto}://${host}`);
  if (req.nextUrl.searchParams.get("motivo") === "inattivita") url.searchParams.set("motivo", "inattivita");
  return NextResponse.redirect(url, { status: 303 });
}
