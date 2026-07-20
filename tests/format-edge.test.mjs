import { expect, test } from "bun:test";
import { renderResult } from "../src/format.ts";

// Edge cases: HeadlessX responses vary in shape and can be empty, wrapped, or
// partial. The renderer must always produce clean human text — never raw JSON
// dumps, never throw — regardless of the payload it gets.

test("unwraps { success, data } envelope", () => {
  const out = renderResult("youtube", "YT", {
    success: true,
    data: { info: { title: "Song X", uploader: "Artist" } },
  });
  expect(out).toContain("Song X");
  expect(out).toContain("Artist");
  expect(out).not.toContain("success");
});

test("youtube with no info returns a clean message, not a crash", () => {
  expect(renderResult("youtube", "YT", {})).toBe("No video info returned.");
  expect(renderResult("youtube", "YT", null)).toBe("No video info returned.");
});

test("youtube formats numbers compactly and skips empty fields", () => {
  const out = renderResult("youtube", "YT", {
    info: {
      title: "T",
      view_count: 9_077_000_000,
      like_count: 56_000_000,
      upload_date: "20170113",
    },
  });
  expect(out).toContain("Views: 9.08B");
  expect(out).toContain("Likes: 56.0M");
  expect(out).toContain("Uploaded: 2017-01-13");
  expect(out).not.toContain("Channel:"); // absent field omitted
});

test("website markdown is passed through with a title/url header", () => {
  const out = renderResult("website", "MD", {
    title: "Example",
    url: "https://ex.com",
    markdown: "# Hello\n\nBody text.",
  });
  expect(out.startsWith("# Example")).toBe(true);
  expect(out).toContain("https://ex.com");
  expect(out).toContain("Body text.");
});

test("website html shape reports size, never dumps full html", () => {
  const html = "<html>".padEnd(5000, "x");
  const out = renderResult("website", "HTML", { url: "https://ex.com", statusCode: 200, html });
  expect(out).toContain("Status: 200");
  expect(out).toContain(`HTML: ${html.length} chars`);
  expect(out).not.toContain("xxxxxxxxxx"); // body not inlined
});

test("website map lists links and caps the count", () => {
  const links = Array.from({ length: 60 }, (_, i) => ({ url: `https://ex.com/${i}` }));
  const out = renderResult("website", "MAP", { links });
  expect(out).toContain("Discovered 60 links");
  expect(out).toContain("…and 10 more");
});

test("empty link map is a clean message", () => {
  expect(renderResult("website", "MAP", { links: [] })).toBe("No links discovered.");
});

test("search renders answer + numbered results with snippet", () => {
  const out = renderResult("tavily", "TAV", {
    answer: "Short answer.",
    results: [{ title: "R1", url: "https://a.com", content: "some   spaced   text" }],
  });
  expect(out).toContain("Short answer.");
  expect(out).toContain("1. R1");
  expect(out).toContain("https://a.com");
  expect(out).toContain("some spaced text");
});

test("empty search results is a clean message", () => {
  expect(renderResult("exa", "EXA", { results: [] })).toBe("No results.");
});

test("unknown/job shapes fall back to clean key:value, not JSON blob", () => {
  const out = renderResult("jobs", "JOB", {
    id: "abc",
    status: "completed",
    nested: { a: 1 },
    items: [1, 2, 3],
    empty: "",
  });
  expect(out).toContain("id: abc");
  expect(out).toContain("status: completed");
  expect(out).toContain("items: 3 item(s)");
  expect(out).not.toContain("empty:"); // empty string skipped
  expect(out).not.toMatch(/^\s*\{/); // not a raw JSON object dump
});

test("never throws on odd inputs", () => {
  for (const bad of [undefined, 0, "", [], "plain string", { data: 5 }]) {
    expect(() => renderResult("jobs", "X", bad)).not.toThrow();
  }
});
