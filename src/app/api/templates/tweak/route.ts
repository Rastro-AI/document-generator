export async function POST() {
  return Response.json({ error: "AI layout editing is temporarily unavailable. You can use the manual template editor." }, { status: 503 });
}
