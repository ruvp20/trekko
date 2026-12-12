import { ensureSchema, errorResponse, jsonResponse, type PagesContext } from "./_db";

export async function onRequestGet(context: PagesContext): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse("D1 database binding (DB) is not configured.", 500);
  }
  try {
    await ensureSchema(context.env.DB);
    const row = await context.env.DB.prepare("SELECT COUNT(*) AS count FROM trips").first<{
      count: number;
    }>();
    return jsonResponse({
      ok: true,
      database: context.env.TREKKO_DB_NAME ?? "trekko-db",
      env: context.env.TREKKO_APP_ENV ?? "production",
      cloudDb: context.env.VITE_TREKKO_CLOUD_DB === "true",
      tripCount: Number(row?.count ?? 0),
    });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Database check failed.", 500);
  }
}
