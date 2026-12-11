import { NextResponse } from "next/server";
import { auth } from "@sdmx-surfer/core/auth";
import { checkCsrf } from "@sdmx-surfer/core/csrf";

export async function POST(req: Request) {
  const csrfError = checkCsrf(req);
  if (csrfError) return csrfError;

  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  let body: { indicator?: string; dataflow?: string; error?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  if (!body.indicator) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  console.warn("[country-snapshots] indicator failure", {
    indicator: body.indicator,
    dataflow: body.dataflow,
    error: body.error?.slice(0, 200),
    userId: session.user.userId,
  });
  return NextResponse.json({ ok: true });
}
