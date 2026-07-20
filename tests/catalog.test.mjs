import { expect, test } from "bun:test";
import { CATALOG } from "../src/catalog.ts";

function findEntry(name) {
  const entry = CATALOG.find((e) => e.name === name);
  if (!entry) throw new Error(`missing catalog entry ${name}`);
  return entry;
}

test("catalog covers the full upstream operator surface", () => {
  const names = CATALOG.map((e) => e.name);
  for (const expected of [
    "headlessx_website_get_markdown",
    "headlessx_website_get_html",
    "headlessx_website_map_links",
    "headlessx_google_ai_search",
    "headlessx_tavily_search",
    "headlessx_exa_search",
    "headlessx_youtube_extract_info",
    "headlessx_job_get_metrics",
  ]) {
    expect(names).toContain(expected);
  }
});

test("markdown build hits the content endpoint and prunes undefined", () => {
  const req = findEntry("headlessx_website_get_markdown").build({ url: "https://a.test" });
  expect(req.method).toBe("POST");
  expect(req.path).toBe("/api/operators/website/scrape/content");
  expect(req.body).toEqual({ url: "https://a.test" });
});

test("html build routes to html-js only when render_javascript is set", () => {
  const entry = findEntry("headlessx_website_get_html");
  expect(entry.build({ url: "https://a.test" }).path).toBe("/api/operators/website/scrape/html");
  expect(entry.build({ url: "https://a.test", render_javascript: true }).path).toBe(
    "/api/operators/website/scrape/html-js",
  );
});

test("job status encodes the id into the path", () => {
  const req = findEntry("headlessx_job_get_status").build({ job_id: "a b/c" });
  expect(req.method).toBe("GET");
  expect(req.path).toBe("/api/jobs/a%20b%2Fc");
});

test("job list builds a query string only for provided filters", () => {
  const entry = findEntry("headlessx_job_list");
  expect(entry.build({}).path).toBe("/api/jobs");
  expect(entry.build({ status: "active", limit: 10 }).path).toBe(
    "/api/jobs?status=active&limit=10",
  );
});

test("optional AI operators are flagged optional", () => {
  expect(findEntry("headlessx_tavily_search").optional).toBe(true);
  expect(findEntry("headlessx_exa_search").optional).toBe(true);
  expect(findEntry("headlessx_website_get_markdown").optional).toBeUndefined();
});
