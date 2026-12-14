import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { greeting } from "@example/hello-greeting";

/** GET /api/hello: public (the manifest's publicPaths), so it reads nothing about the visitor. */
export function GET(): Response {
  return Response.json({ greeting: greeting.text, product: DEPLOYMENT.profile.product.name });
}
