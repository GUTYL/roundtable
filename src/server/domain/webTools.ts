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

export function isSafePublicHttpUrl(rawUrl: string): { ok: boolean; reason?: string; normalizedUrl?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "URL 格式不合法" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: `仅支持 http/https 协议，拒绝访问 ${parsed.protocol}` };
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) {
    return { ok: false, reason: "URL 缺少有效主机名" };
  }

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    host === "0:0:0:0:0:0:0:1" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host === "metadata.google.internal"
  ) {
    return { ok: false, reason: "安全策略拦截：禁止访问本地回环或内网主机" };
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = [
      Number(ipv4Match[1]),
      Number(ipv4Match[2]),
      Number(ipv4Match[3]),
      Number(ipv4Match[4]),
    ];
    if (octets.some((num) => num > 255)) {
      return { ok: false, reason: "IPv4 地址不合法" };
    }
    const [a, b] = [octets[0]!, octets[1]!];
    const isPrivateOrReserved =
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224;
    if (isPrivateOrReserved) {
      return { ok: false, reason: "安全策略拦截：禁止访问私网、回环或云元数据 IP" };
    }
  }

  if (host.startsWith("::ffff:")) {
    const mappedV4 = host.slice("::ffff:".length);
    return isSafePublicHttpUrl(`${parsed.protocol}//${mappedV4}`);
  }

  return { ok: true, normalizedUrl: parsed.toString() };
}

export async function executeReadWebpage(
  url: string,
  signal?: AbortSignal,
): Promise<{ title: string; url: string; content: string }> {
  const trimmedUrl = url.trim();
  const safety = isSafePublicHttpUrl(trimmedUrl);
  if (!safety.ok || !safety.normalizedUrl) {
    return {
      title: trimmedUrl || "非法链接",
      url: trimmedUrl,
      content: `网页读取已拦截: ${safety.reason ?? "不安全的 URL"}`,
    };
  }

  const timeoutSignal = AbortSignal.timeout(12000);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  try {
    const response = await fetch(safety.normalizedUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Roundtable/1.0)",
        Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
      },
      redirect: "follow",
      signal: combinedSignal,
    });
    if (response.url) {
      const redirectSafety = isSafePublicHttpUrl(response.url);
      if (!redirectSafety.ok) {
        return {
          title: trimmedUrl,
          url: trimmedUrl,
          content: `网页重定向目标被安全策略拦截: ${redirectSafety.reason}`,
        };
      }
    }
    if (!response.ok) {
      return {
        title: trimmedUrl,
        url: trimmedUrl,
        content: `网页访问返回状态码 ${response.status}`,
      };
    }
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (
      contentType &&
      !contentType.includes("text/") &&
      !contentType.includes("html") &&
      !contentType.includes("xml") &&
      !contentType.includes("json")
    ) {
      return {
        title: trimmedUrl,
        url: trimmedUrl,
        content: `暂不支持解析二进制或非文本内容 (${contentType})`,
      };
    }
    const rawBody = await response.text();
    const { title, text } = extractReadableTextFromHtml(rawBody.slice(0, 250000));
    return {
      title: title || trimmedUrl,
      url: safety.normalizedUrl,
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
