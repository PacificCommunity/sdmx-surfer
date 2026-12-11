import { callSharedMcpTool } from "@sdmx-surfer/core/mcp-client";
import { loadIndex, semanticSearch } from "@sdmx-surfer/core/embeddings";
import { loadCoverage } from "@sdmx-surfer/core/coverage/load";
import { formatFlowSummary, summarizeFlow } from "@sdmx-surfer/core/coverage/query";
import { profile } from "@sdmx-surfer/core/profile";

// The country lookup is a multi-second gateway call (measured 3.5-4.1s) and
// the default listing is the whole catalogue. Neither is per-user, and neither
// moves faster than the daily index refresh.
const REFERENCE_CACHE = { "cache-control": "private, max-age=3600" };

/**
 * GET /api/explore — list all dataflows (from pre-built index, no MCP)
 * GET /api/explore?country=FJ — find dataflows with data for a country (MCP)
 * GET /api/explore?q=climate+vulnerability — semantic search (index + embedding API)
 *
 * Index-backed listings carry `coverage`, a one-line summary from
 * models/dataflow-coverage.json ("560 indicators · 25 areas · 1980–2026").
 */
export async function GET(req: Request) {
  try {
    const flows = loadCoverage()?.artifact.flows;
    const coverageLine = (id: string) => {
      const flow = flows?.[id];
      return flow ? formatFlowSummary(summarizeFlow(flow)) : null;
    };
    const url = new URL(req.url);
    const country = url.searchParams.get("country");
    const query = url.searchParams.get("q");
    const index = loadIndex();

    // Semantic search — embed query, compare against index
    if (query && index) {
      try {
        const results = await semanticSearch(query, 20);
        // Enrich with categories from index
        const catMap = new Map(
          (index?.entries || []).map((e) => [e.id, e.categories || []]),
        );
        return Response.json({
          dataflows: results.map((r) => ({
            id: r.id,
            name: r.name,
            description: r.description,
            score: r.score,
            endpoint: r.endpoint,
            categories: catMap.get(r.id) || [],
            coverage: coverageLine(r.id),
          })),
          total: results.length,
          searchType: "semantic",
        });
      } catch (err) {
        console.error("[api/explore] Semantic search failed, falling back to keyword:", err instanceof Error ? err.message : err, err instanceof Error ? err.stack : "");
        // Fallback: keyword filter against the index entries
        const words = query.toLowerCase().split(/\s+/);
        const filtered = index.entries.filter((e) => {
          const text = (e.id + " " + e.name + " " + e.description).toLowerCase();
          return words.some((w) => text.includes(w));
        });
        return Response.json({
          dataflows: filtered.map((e) => ({
            id: e.id, name: e.name, description: e.description,
            endpoint: e.endpoint,
            categories: e.categories || [],
            coverage: coverageLine(e.id),
          })),
          total: filtered.length,
          searchType: "keyword",
        });
      }
    }

    // Country filter — needs MCP (index doesn't have per-country availability)
    if (country) {
      const result = await callSharedMcpTool("find_code_usage_across_dataflows", {
        code: country.toUpperCase(),
        dimension_id: profile.data.geoDimension,
      });
      return Response.json(result, { headers: REFERENCE_CACHE });
    }

    // Default: serve the full dataflow list from the pre-built index (instant, no MCP)
    if (index && index.entries.length > 0) {
      return Response.json({
        dataflows: index.entries.map((e) => ({
          id: e.id,
          name: e.name,
          description: e.description,
          endpoint: e.endpoint,
          categories: e.categories || [],
          coverage: coverageLine(e.id),
        })),
        total: index.entries.length,
      }, { headers: REFERENCE_CACHE });
    }

    // No index: list (or keyword-search) the default endpoint through the gateway.
    const allDataflows: unknown[] = [];
    let offset = 0;
    const limit = 50;
    let hasMore = true;
    while (hasMore) {
      const result = (await callSharedMcpTool("list_dataflows", {
        limit,
        offset,
        ...(query ? { keywords: query } : {}),
      })) as {
        dataflows: unknown[];
        pagination: { has_more: boolean };
      };
      allDataflows.push(...result.dataflows);
      hasMore = result.pagination.has_more;
      offset += limit;
    }

    return Response.json({
      dataflows: allDataflows,
      total: allDataflows.length,
      ...(query ? { searchType: "keyword" } : {}),
    }, { headers: REFERENCE_CACHE });
  } catch (error) {
    console.error("[api/explore] Failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to fetch dataflows" },
      { status: 500 },
    );
  }
}
