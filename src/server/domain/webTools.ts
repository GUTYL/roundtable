import type { GlobalSettings, WebCitation } from "../../shared/types";

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

export function extractReadableTextFromHtml(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]!.replace(/\s+/g, " ").trim()) : "";
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<\/(p|div|h1|h2|h3|h4|li|tr|br|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decodeHtmlEntities(cleaned)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
  return { title, text };
}

export async function executeWebSearch(
  query: string,
  settings: GlobalSettings,
  signal?: AbortSignal,
): Promise<WebCitation[]> {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) {
    return [];
  }
  const backend = settings.searchBackend;
  const apiKey = settings.searchApiKey.trim();

  try {
    if ((backend === "tavily" || (backend === "auto" && apiKey.startsWith("tvly-"))) && apiKey) {
      const response = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: apiKey,
          query: trimmedQuery,
          max_results: 5,
        }),
        signal,
      });
      if (response.ok) {
        const payload = (await response.json()) as {
          results?: Array<{ title?: string; url?: string; content?: string }>;
        };
        return (payload.results ?? []).slice(0, 5).map((entry) => ({
          query: trimmedQuery,
          title: entry.title || entry.url || "搜索结果",
          url: entry.url || "",
          snippet: (entry.content || "").slice(0, 320),
        }));
      }
    }

    if (backend === "serper" && apiKey) {
      const response = await fetch("https://google.serper.dev/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-KEY": apiKey,
        },
        body: JSON.stringify({ q: trimmedQuery, num: 5 }),
        signal,
      });
      if (response.ok) {
        const payload = (await response.json()) as {
          organic?: Array<{ title?: string; link?: string; snippet?: string }>;
        };
        return (payload.organic ?? []).slice(0, 5).map((entry) => ({
          query: trimmedQuery,
          title: entry.title || entry.link || "搜索结果",
          url: entry.link || "",
          snippet: (entry.snippet || "").slice(0, 320),
        }));
      }
    }

    if (backend === "exa" && apiKey) {
      const response = await fetch("https://api.exa.ai/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
        },
        body: JSON.stringify({ query: trimmedQuery, numResults: 5, contents: { text: true } }),
        signal,
      });
      if (response.ok) {
        const payload = (await response.json()) as {
          results?: Array<{ title?: string; url?: string; text?: string }>;
        };
        return (payload.results ?? []).slice(0, 5).map((entry) => ({
          query: trimmedQuery,
          title: entry.title || entry.url || "搜索结果",
          url: entry.url || "",
          snippet: (entry.text || "").slice(0, 320),
        }));
      }
    }

    const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(trimmedQuery)}`;
    const response = await fetch(ddgUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; CouncilRoom/1.0)",
      },
      signal,
    });
    if (!response.ok) {
      return [];
    }
    const html = await response.text();
    const results: WebCitation[] = [];
    const blockRegex =
      /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
    for (const match of html.matchAll(blockRegex)) {
      if (results.length >= 5) {
        break;
      }
      const rawHref = decodeHtmlEntities(match[1] ?? "");
      const uddgMatch = rawHref.match(/[?&]uddg=([^&]+)/);
      const finalUrl = uddgMatch ? decodeURIComponent(uddgMatch[1]!) : rawHref;
      const cleanTitle = decodeHtmlEntities((match[2] ?? "").replace(/<[^>]+>/g, "").trim());
      const cleanSnippet = decodeHtmlEntities((match[3] ?? "").replace(/<[^>]+>/g, "").trim());
      if (finalUrl && cleanTitle) {
        results.push({
          query: trimmedQuery,
          title: cleanTitle,
          url: finalUrl,
          snippet: cleanSnippet.slice(0, 320),
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

export async function executeReadWebpage(
  url: string,
  signal?: AbortSignal,
): Promise<{ title: string; url: string; content: string }> {
  const trimmedUrl = url.trim();
  try {
    const response = await fetch(trimmedUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; CouncilRoom/1.0)",
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
      },
      signal,
    });
    if (!response.ok) {
      return {
        title: trimmedUrl,
        url: trimmedUrl,
        content: `网页访问返回状态码 ${response.status}`,
      };
    }
    const rawBody = await response.text();
    const { title, text } = extractReadableTextFromHtml(rawBody);
    return {
      title: title || trimmedUrl,
      url: trimmedUrl,
      content: text.slice(0, 6000),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      title: trimmedUrl,
      url: trimmedUrl,
      content: `网页读取失败: ${message}`,
    };
  }
}
