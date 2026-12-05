export async function POST() {
  return Response.json({ error: "AI template generation from PDF is temporarily unavailable. Existing templates can still be filled and rendered." }, { status: 503 });
}
