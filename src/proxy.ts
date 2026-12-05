import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

/** Protect every product page and API, including preview and custom domains. */
export function proxy(request: NextRequest) {
  const accessToken = process.env.DOCUMENT_GENERATOR_ACCESS_TOKEN;
  if (!accessToken) {
    return NextResponse.json({ error: "Document Generator access has not been configured." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const auth = request.headers.get("authorization") || "";
  const [scheme, credentials] = auth.split(" ");
  const expected = scheme.toLowerCase() === "basic"
    ? Buffer.from(`document:${accessToken}`).toString("base64")
    : scheme.toLowerCase() === "bearer" ? accessToken : undefined;
  if (!credentials || !expected || !timingSafeEqual(digest(credentials), digest(expected))) {
    return NextResponse.json({ error: "Authentication required." }, {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="Document Generator", charset="UTF-8"', "Cache-Control": "no-store" },
    });
  }
  return NextResponse.next();
}

export const config = { matcher: "/:path*" };
