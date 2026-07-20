// Human-readable rendering of HeadlessX operator results. Tools return clean
// text summaries (like omp-discord) while the raw payload stays in `details`.
import type { OperatorGroup } from "./catalog.ts";
import { asNumber, asString, clip, isRecord } from "./util.ts";

function unwrap(data: unknown): unknown {
  // REST responses wrap the payload as { success, data: {...} } or { data: {...} }.
  if (isRecord(data) && "data" in data && isRecord(data.data)) return data.data;
  return data;
}

function compactNumber(value: unknown): string {
  const n = asNumber(value, Number.NaN);
  if (!Number.isFinite(n)) return "";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

function line(label: string, value: unknown): string | undefined {
  const text = asString(value).trim();
  return text ? `${label}: ${text}` : undefined;
}

function fmtDate(value: unknown): string {
  const s = asString(value).trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return s;
}

function renderYoutube(root: unknown): string {
  const info = isRecord(root) && isRecord(root.info) ? root.info : root;
  if (!isRecord(info) || (!info.title && !info.webpage_url && !info.id)) {
    return "No video info returned.";
  }
  const rows = [
    `♪ ${asString(info.title, "(untitled)")}`,
    line("Channel", info.channel ?? info.uploader ?? info.uploader_id),
    line("Duration", info.duration_string ?? info.duration),
    line("Views", compactNumber(info.view_count)),
    line("Likes", compactNumber(info.like_count)),
    line("Uploaded", fmtDate(info.upload_date)),
    line("Category", Array.isArray(info.categories) ? info.categories.join(", ") : info.categories),
    line("URL", info.webpage_url ?? info.original_url),
  ].filter(Boolean);
  const formats = isRecord(root) && Array.isArray(root.formats) ? root.formats.length : 0;
  if (formats) rows.push(`Formats: ${formats}`);
  return rows.join("\n");
}

function renderLinks(root: unknown): string {
  const links = isRecord(root) && Array.isArray(root.links) ? root.links : [];
  if (!links.length) return "No links discovered.";
  const shown = links
    .slice(0, 50)
    .map((l) => `- ${asString(isRecord(l) ? (l.url ?? l.href ?? l) : l)}`)
    .join("\n");
  const extra = links.length > 50 ? `\n…and ${links.length - 50} more` : "";
  return `Discovered ${links.length} links:\n${shown}${extra}`;
}

function renderSearch(root: unknown): string {
  const results =
    isRecord(root) && Array.isArray(root.results) ? root.results : Array.isArray(root) ? root : [];
  const answer = isRecord(root) ? asString(root.answer).trim() : "";
  const head = answer ? `${answer}\n\n` : "";
  if (!results.length) return `${head}No results.`.trim();
  const items = results
    .slice(0, 10)
    .map((r, i) => {
      if (!isRecord(r)) return `${i + 1}. ${asString(r)}`;
      const title = asString(r.title ?? r.url);
      const url = asString(r.url);
      const snippet = clip(asString(r.content ?? r.snippet ?? r.text).replace(/\s+/g, " "), 200);
      return [`${i + 1}. ${title}`, url && `   ${url}`, snippet && `   ${snippet}`]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");
  return `${head}${items}`.trim();
}

function renderKeyValues(root: unknown): string {
  if (!isRecord(root)) return asString(root);
  const rows: string[] = [];
  for (const [key, value] of Object.entries(root)) {
    if (value == null || value === "") continue;
    if (Array.isArray(value)) {
      rows.push(`${key}: ${value.length} item(s)`);
    } else if (isRecord(value)) {
      rows.push(`${key}: ${clip(JSON.stringify(value), 120)}`);
    } else {
      rows.push(`${key}: ${clip(asString(value), 200)}`);
    }
  }
  return rows.length ? rows.join("\n") : "(empty result)";
}

export function renderResult(group: OperatorGroup, label: string, data: unknown): string {
  const root = unwrap(data);

  // Website markdown: return the extracted markdown directly with a small header.
  if (isRecord(root) && typeof root.markdown === "string" && root.markdown.trim()) {
    const title = asString(root.title).trim();
    const url = asString(root.url).trim();
    const header = [title && `# ${title}`, url].filter(Boolean).join("\n");
    return `${header}\n\n${root.markdown.trim()}`.trim();
  }

  switch (group) {
    case "youtube":
      return renderYoutube(root);
    case "website":
      // html scrape or map
      if (isRecord(root) && typeof root.html === "string") {
        const rows = [
          line("URL", root.url),
          line("Title", root.title),
          line("Status", root.statusCode ?? root.status),
          `HTML: ${asString(root.html).length} chars`,
        ].filter(Boolean);
        return rows.join("\n");
      }
      return renderLinks(root);
    case "google":
    case "tavily":
    case "exa":
      return renderSearch(root);
    default:
      return renderKeyValues(root);
  }
}
