/* GET /api/status?id=tr_...: de bedankpagina vraagt hier of een betaling gelukt is.
   Geeft alleen de status, de aanvraagcode en het bedrag terug; geen klantgegevens. */
import { json, originOf, mollieKey, isPaymentId, mollie } from "../lib/server.mjs";

export const config = {
  path: "/api/status",
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] }
};

export default async req => {
  if (req.method !== "GET") return json(405, {});
  const origin = originOf(req), key = mollieKey(origin);
  const id = new URL(req.url).searchParams.get("id");
  if (!key || !isPaymentId(id)) return json(404, { status: "unknown" });
  try {
    const p = await mollie(key, `/payments/${id}`);
    return json(200, { status: p.status, ref: p.metadata?.ref || null, amount: p.amount?.value || null });
  } catch (e) {
    return json(e.status === 404 ? 404 : 502, { status: "unknown" });
  }
};
