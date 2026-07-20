// Declarative catalog of HeadlessX operator tools. Each entry maps a native
// OMP tool name to a REST call against the local HeadlessX API, mirroring the
// upstream MCP tool surface (names kept identical for familiarity).
//
// `build` turns validated params into { method, path, body } and `paramSchema`
// declares the zod shape (built lazily from the host's zod in tools.ts).

export type OperatorGroup = "website" | "google" | "tavily" | "exa" | "youtube" | "jobs";

export interface CatalogRequest {
  method: "GET" | "POST";
  path: string;
  body?: Record<string, unknown>;
}

export interface CatalogEntry {
  name: string;
  label: string;
  description: string;
  group: OperatorGroup;
  // zod schema builder — `z` is the host-provided zod module.
  schema: (z: ZodLike) => unknown;
  build: (params: Record<string, unknown>) => CatalogRequest;
  optional?: boolean;
}

// Minimal structural view of the zod surface we use.
export interface ZodLike {
  object: (shape: Record<string, unknown>) => unknown;
  string: () => ZodString;
  number: () => ZodNumber;
  boolean: () => ZodChain;
  enum: (values: string[]) => ZodChain;
  array: (inner: unknown) => ZodChain;
}
interface ZodChain {
  optional: () => ZodChain;
  describe: (text: string) => ZodChain;
  default: (value: unknown) => ZodChain;
  min: (n: number) => ZodChain;
  max: (n: number) => ZodChain;
}
interface ZodString extends ZodChain {
  url: () => ZodChain;
  trim: () => ZodString;
}
interface ZodNumber extends ZodChain {
  int: () => ZodNumber;
  positive: () => ZodNumber;
}

function str(z: ZodLike, desc: string): unknown {
  return z.string().describe(desc);
}
function optStr(z: ZodLike, desc: string): unknown {
  return z.string().optional().describe(desc);
}
function optBool(z: ZodLike, desc: string): unknown {
  return z.boolean().optional().describe(desc);
}
function optNum(z: ZodLike, desc: string): unknown {
  return z.number().optional().describe(desc);
}

function pruneUndefined(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) if (v !== undefined) out[k] = v;
  return out;
}

export const CATALOG: CatalogEntry[] = [
  {
    name: "headlessx_website_get_markdown",
    label: "HeadlessX Website Markdown",
    description:
      "Fetch clean markdown from a URL using the HeadlessX stealth browser (JS rendered by default).",
    group: "website",
    schema: (z) =>
      z.object({
        url: str(z, "Absolute URL to fetch."),
        render_javascript: optBool(z, "Render JavaScript before extraction (default true)."),
        wait_for_selector: optStr(z, "CSS selector to wait for before extracting."),
        timeout_ms: optNum(z, "Per-request timeout in ms (max 180000)."),
        stealth: optBool(z, "Enable stealth/anti-bot mode."),
      }),
    build: (p) => ({
      method: "POST",
      path: "/api/operators/website/scrape/content",
      body: pruneUndefined({
        url: p.url,
        jsEnabled: p.render_javascript,
        waitForSelector: p.wait_for_selector,
        timeout: p.timeout_ms,
        stealth: p.stealth,
      }),
    }),
  },
  {
    name: "headlessx_website_get_html",
    label: "HeadlessX Website HTML",
    description: "Fetch raw HTML from a URL using the HeadlessX scraping engine.",
    group: "website",
    schema: (z) =>
      z.object({
        url: str(z, "Absolute URL to fetch."),
        render_javascript: optBool(z, "Render JavaScript (default false for HTML)."),
        wait_for_selector: optStr(z, "CSS selector to wait for before capture."),
        timeout_ms: optNum(z, "Per-request timeout in ms (max 180000)."),
        stealth: optBool(z, "Enable stealth/anti-bot mode."),
      }),
    build: (p) => ({
      method: "POST",
      path: p.render_javascript
        ? "/api/operators/website/scrape/html-js"
        : "/api/operators/website/scrape/html",
      body: pruneUndefined({
        url: p.url,
        waitForSelector: p.wait_for_selector,
        timeout: p.timeout_ms,
        stealth: p.stealth,
      }),
    }),
  },
  {
    name: "headlessx_website_map_links",
    label: "HeadlessX Website Map",
    description: "Discover and summarize links from a target website.",
    group: "website",
    schema: (z) =>
      z.object({
        url: str(z, "Absolute URL to map."),
        limit: optNum(z, "Max links to return (1-250)."),
        include_subdomains: optBool(z, "Include subdomain links."),
        include_external: optBool(z, "Include external-domain links."),
        use_sitemap: optBool(z, "Use sitemap.xml when available."),
        max_discovery_depth: optNum(z, "Crawl discovery depth (0-3)."),
        crawl_entire_domain: optBool(z, "Crawl the entire domain."),
        ignore_query_parameters: optBool(z, "Ignore query params when deduping."),
        timeout_ms: optNum(z, "Per-request timeout in ms."),
        stealth: optBool(z, "Enable stealth mode."),
      }),
    build: (p) => ({
      method: "POST",
      path: "/api/operators/website/map",
      body: pruneUndefined({
        url: p.url,
        limit: p.limit,
        includeSubdomains: p.include_subdomains,
        includeExternal: p.include_external,
        useSitemap: p.use_sitemap,
        maxDiscoveryDepth: p.max_discovery_depth,
        crawlEntireDomain: p.crawl_entire_domain,
        ignoreQueryParameters: p.ignore_query_parameters,
        timeout: p.timeout_ms,
        stealth: p.stealth,
      }),
    }),
  },
  {
    name: "headlessx_google_ai_search",
    label: "HeadlessX Google AI Search",
    description:
      "Run a Google AI Search scrape (requires one-time cookie bootstrap in the dashboard playground).",
    group: "google",
    schema: (z) => z.object({ query: str(z, "Search query.") }),
    build: (p) => ({
      method: "POST",
      path: "/api/operators/google/ai-search/search",
      body: { query: p.query },
    }),
  },
  {
    name: "headlessx_google_ai_search_status",
    label: "HeadlessX Google AI Search Status",
    description: "Return the current Google AI Search backend status.",
    group: "google",
    schema: (z) => z.object({}),
    build: () => ({ method: "GET", path: "/api/operators/google/ai-search/status" }),
  },
  {
    name: "headlessx_tavily_search",
    label: "HeadlessX Tavily Search",
    description: "Run a Tavily web search (requires TAVILY_API_KEY configured in the stack).",
    group: "tavily",
    optional: true,
    schema: (z) =>
      z.object({
        query: str(z, "Search query."),
        search_depth: optStr(z, "'basic' or 'advanced'."),
        topic: optStr(z, "'general', 'news', or 'finance'."),
        max_results: optNum(z, "Max results (1-20)."),
        include_answer: optBool(z, "Include a synthesized answer."),
        time_range: optStr(z, "'day' | 'week' | 'month' | 'year'."),
      }),
    build: (p) => ({
      method: "POST",
      path: "/api/operators/tavily/search",
      body: pruneUndefined({
        query: p.query,
        searchDepth: p.search_depth,
        topic: p.topic,
        maxResults: p.max_results,
        includeAnswer: p.include_answer,
        timeRange: p.time_range,
      }),
    }),
  },
  {
    name: "headlessx_tavily_research",
    label: "HeadlessX Tavily Research",
    description: "Start a Tavily research workflow; returns a request id for polling.",
    group: "tavily",
    optional: true,
    schema: (z) =>
      z.object({
        query: str(z, "Research query."),
        model: optStr(z, "'auto' | 'mini' | 'pro'."),
        citation_format: optStr(z, "'numbered' | 'mla' | 'apa' | 'chicago'."),
      }),
    build: (p) => ({
      method: "POST",
      path: "/api/operators/tavily/research",
      body: pruneUndefined({
        query: p.query,
        model: p.model,
        citationFormat: p.citation_format,
      }),
    }),
  },
  {
    name: "headlessx_tavily_get_research",
    label: "HeadlessX Tavily Research Result",
    description: "Fetch the result of a previously created Tavily research request.",
    group: "tavily",
    optional: true,
    schema: (z) => z.object({ request_id: str(z, "Research request id.") }),
    build: (p) => ({
      method: "GET",
      path: `/api/operators/tavily/research/${encodeURIComponent(String(p.request_id))}`,
    }),
  },
  {
    name: "headlessx_tavily_status",
    label: "HeadlessX Tavily Status",
    description: "Return the current Tavily integration status.",
    group: "tavily",
    optional: true,
    schema: (z) => z.object({}),
    build: () => ({ method: "GET", path: "/api/operators/tavily/status" }),
  },
  {
    name: "headlessx_exa_search",
    label: "HeadlessX Exa Search",
    description: "Run an Exa search (requires EXA_API_KEY configured in the stack).",
    group: "exa",
    optional: true,
    schema: (z) =>
      z.object({
        query: str(z, "Search query."),
        type: optStr(z, "'auto' | 'fast' | 'instant' | 'deep'."),
        num_results: optNum(z, "Max results (1-20)."),
        content_mode: optStr(z, "'highlights' or 'text'."),
        max_characters: optNum(z, "Max characters of content per result."),
        category: optStr(z, "Result category filter."),
      }),
    build: (p) => ({
      method: "POST",
      path: "/api/operators/exa/search",
      body: pruneUndefined({
        query: p.query,
        type: p.type,
        numResults: p.num_results,
        contentMode: p.content_mode,
        maxCharacters: p.max_characters,
        category: p.category,
      }),
    }),
  },
  {
    name: "headlessx_exa_status",
    label: "HeadlessX Exa Status",
    description: "Return the current Exa integration status.",
    group: "exa",
    optional: true,
    schema: (z) => z.object({}),
    build: () => ({ method: "GET", path: "/api/operators/exa/status" }),
  },
  {
    name: "headlessx_youtube_extract_info",
    label: "HeadlessX YouTube Extract Info",
    description: "Extract YouTube metadata, formats, and subtitles for a video URL.",
    group: "youtube",
    schema: (z) =>
      z.object({
        url: str(z, "YouTube video or playlist URL."),
        include_formats: optBool(z, "Include format inventory (default true)."),
        include_subtitles: optBool(z, "Include subtitles/captions (default true)."),
      }),
    build: (p) => ({
      method: "POST",
      path: "/api/operators/youtube/info",
      body: pruneUndefined({
        url: p.url,
        includeFormats: p.include_formats,
        includeSubtitles: p.include_subtitles,
      }),
    }),
  },
  {
    name: "headlessx_youtube_list_formats",
    label: "HeadlessX YouTube Formats",
    description: "List extracted YouTube format inventory for a video URL.",
    group: "youtube",
    schema: (z) => z.object({ url: str(z, "YouTube video URL.") }),
    build: (p) => ({
      method: "POST",
      path: "/api/operators/youtube/formats",
      body: { url: p.url },
    }),
  },
  {
    name: "headlessx_youtube_list_subtitles",
    label: "HeadlessX YouTube Subtitles",
    description: "List extracted YouTube subtitles and captions for a video URL.",
    group: "youtube",
    schema: (z) => z.object({ url: str(z, "YouTube video URL.") }),
    build: (p) => ({
      method: "POST",
      path: "/api/operators/youtube/subtitles",
      body: { url: p.url },
    }),
  },
  {
    name: "headlessx_youtube_status",
    label: "HeadlessX YouTube Status",
    description: "Return the current YouTube engine integration status.",
    group: "youtube",
    schema: (z) => z.object({}),
    build: () => ({ method: "GET", path: "/api/operators/youtube/status" }),
  },
  {
    name: "headlessx_job_get_status",
    label: "HeadlessX Job Status",
    description: "Get the current status for a queued or in-memory HeadlessX job.",
    group: "jobs",
    schema: (z) => z.object({ job_id: str(z, "Job id.") }),
    build: (p) => ({
      method: "GET",
      path: `/api/jobs/${encodeURIComponent(String(p.job_id))}`,
    }),
  },
  {
    name: "headlessx_job_get_active",
    label: "HeadlessX Active Job",
    description: "Return the currently active job for this API key.",
    group: "jobs",
    schema: (z) => z.object({}),
    build: () => ({ method: "GET", path: "/api/jobs/active" }),
  },
  {
    name: "headlessx_job_list",
    label: "HeadlessX Job List",
    description: "List queued jobs with optional type and status filters.",
    group: "jobs",
    schema: (z) =>
      z.object({
        type: optStr(z, "'scrape' | 'crawl' | 'extract' | 'index'."),
        status: optStr(z, "'queued' | 'active' | 'completed' | 'failed' | 'cancelled'."),
        limit: optNum(z, "Page size (1-100)."),
        offset: optNum(z, "Page offset."),
      }),
    build: (p) => {
      const query = new URLSearchParams();
      for (const key of ["type", "status", "limit", "offset"]) {
        const value = p[key];
        if (value !== undefined && value !== "") query.set(key, String(value));
      }
      const qs = query.toString();
      return { method: "GET", path: `/api/jobs${qs ? `?${qs}` : ""}` };
    },
  },
  {
    name: "headlessx_job_get_metrics",
    label: "HeadlessX Queue Metrics",
    description: "Read current BullMQ queue metrics from the backend.",
    group: "jobs",
    schema: (z) => z.object({}),
    build: () => ({ method: "GET", path: "/api/jobs/metrics" }),
  },
];
