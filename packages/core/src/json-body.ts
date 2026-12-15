import type { z } from "zod";

/**
 * A route handler's JSON body, checked against `schema`, or the 400 to answer
 * instead: "Invalid JSON" when the body does not parse, "Invalid input" when
 * it parses to the wrong shape. Shaped like requireAdmin's gate, so a handler
 * reads it the same way:
 *
 *   const body = await readJsonBody(req, schema);
 *   if ("response" in body) return body.response;
 */
export async function readJsonBody<Schema extends z.ZodType>(
  req: Request,
  schema: Schema,
): Promise<{ data: z.output<Schema> } | { response: Response }> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return { response: Response.json({ error: "Invalid JSON" }, { status: 400 }) };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return { response: Response.json({ error: "Invalid input" }, { status: 400 }) };
  }
  return { data: parsed.data };
}
