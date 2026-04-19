import { Readability } from "@mozilla/readability";
import TurndownService from "turndown";
import type { ArticleData, ImageAsset } from "./article-types";

type ReadabilityResult = NonNullable<ReturnType<Readability["parse"]>>;

type SerializedSubstackRuntimeArticle = {
  title?: string;
  excerpt?: string | null;
  canonicalUrl?: string | null;
  byline?: string;
  bodyHtml: string;
};

type SerializedGrokConversation = {
  title?: string;
  excerpt?: string | null;
  bodyHtml: string;
  language?: string | null;
};

type SerializedXLongformArticle = {
  title?: string;
  excerpt?: string | null;
  canonicalUrl?: string | null;
  byline?: string;
  bodyHtml: string;
  language?: string | null;
};

type ChatGptRole = "user" | "assistant";
type GeminiConversationRole = "user" | "assistant";
type GrokConversationRole = "user" | "assistant";
const CHATGPT_MARKDOWN_ROLE_LABELS: Record<ChatGptRole, string> = {
  user: "You said",
  assistant: "ChatGPT said"
};
const GEMINI_MARKDOWN_ROLE_LABELS: Record<GeminiConversationRole, string> = {
  user: "You said",
  assistant: "Gemini said"
};
const GROK_MARKDOWN_ROLE_LABELS: Record<GrokConversationRole, string> = {
  user: "You said",
  assistant: "Grok said"
};

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-"
});

function extractPreformattedText(element: HTMLElement): string {
  const clone = element.cloneNode(true) as HTMLElement;

  clone.querySelectorAll("br").forEach(br => br.replaceWith("\n"));

  const directText = (clone.textContent ?? "").replace(/\r\n?/g, "\n");
  if (directText.includes("\n")) {
    return directText;
  }

  const children = Array.from(clone.children).filter(child => child instanceof HTMLElement) as HTMLElement[];
  if (children.length) {
    const lineChildren = children.filter(isLikelyLineWrapper);
    if (lineChildren.length === children.length) {
      return lineChildren
        .map(line => extractPreformattedText(line).replace(/\n+$/u, ""))
        .join("\n");
    }
  }

  return directText;
}

function isLikelyLineWrapper(element: HTMLElement): boolean {
  if (element.hasAttribute("data-line-number") || element.hasAttribute("data-code-line") || element.hasAttribute("data-line")) {
    return true;
  }
  const classList = Array.from(element.classList);
  if (!classList.length) {
    return false;
  }
  return classList.some(token => /(^|-)line($|-|\d)/i.test(token) || /^code-line/i.test(token) || token === "hljs-line");
}

turndown.addRule("tables", {
  filter: "table",
  replacement: (_content: any, node: any): string => {
    if (!(node instanceof HTMLTableElement)) return _content ?? "";

    const rows: string[][] = [];
    const allRows = Array.from(node.querySelectorAll("tr")) as HTMLTableRowElement[];

    for (const row of allRows) {
      const cells = Array.from(row.querySelectorAll("td, th")) as HTMLTableCellElement[];
      const cellTexts = cells.map(cell =>
        (cell.textContent ?? "").replace(/\n+/g, " ").replace(/\|/g, "\\|").trim()
      );
      if (cellTexts.some(t => t)) {
        rows.push(cellTexts);
      }
    }

    if (!rows.length) return _content ?? "";

    const columnCount = Math.max(...rows.map(r => r.length));
    if (!columnCount) return _content ?? "";

    for (const row of rows) {
      while (row.length < columnCount) row.push("");
    }

    const firstRowHasHeaders = allRows[0]?.querySelector("th") !== null || allRows[0]?.closest("thead") !== null;
    const separator = Array(columnCount).fill("---");
    const lines: string[] = [];

    if (firstRowHasHeaders) {
      lines.push("| " + rows[0].join(" | ") + " |");
      lines.push("| " + separator.join(" | ") + " |");
      for (const row of rows.slice(1)) {
        lines.push("| " + row.join(" | ") + " |");
      }
    } else {
      lines.push("| " + separator.join(" | ") + " |");
      for (const row of rows) {
        lines.push("| " + row.join(" | ") + " |");
      }
    }

    return "\n\n" + lines.join("\n") + "\n\n";
  }
});

turndown.addRule("removeEmpty", {
  filter: (node: any) =>
    node.nodeName === "DIV" &&
    node.textContent?.trim() === "" &&
    !(node as Element).querySelector?.("img, picture, figure, video, iframe, table, pre, code, blockquote, ul, ol, hr"),
  replacement: () => ""
});

turndown.addRule("preserveImages", {
  filter: "img",
  replacement: (_content: any, node: any) => {
    if (!node || node.nodeName !== "IMG" || typeof node.getAttribute !== "function") {
      return "";
    }
    const src = node.getAttribute("src");
    if (!src) {
      return "";
    }
    const alt = (node.getAttribute("alt") || "").replace(/\s+/g, " ").trim();
    const title = (node.getAttribute("title") || "").replace(/\s+/g, " ").trim();
    const escapedAlt = escapeMarkdown(alt);
    const escapedTitle = title ? ` "${escapeMarkdown(title)}"` : "";
    return `![${escapedAlt}](${src}${escapedTitle})`;
  }
});

turndown.addRule("unwrapImageLinks", {
  filter: (node: any) => {
    if (!node || node.nodeName !== "A" || typeof node.querySelector !== "function") {
      return false;
    }

    const text = (node.textContent ?? "").trim();
    const image = node.querySelector("img");
    return !!image && text.length === 0;
  },
  replacement: (content: any, node: any) => {
    if (!node || typeof node.getAttribute !== "function") {
      return content ?? "";
    }

    const href = node.getAttribute("href")?.trim();
    const image = node.querySelector?.("img");
    const imageSrc = image?.getAttribute?.("src")?.trim();
    const normalizedContent = typeof content === "string" ? content.trim() : "";

    if (!normalizedContent) {
      return "";
    }

    if (!href || (imageSrc && href === imageSrc)) {
      return normalizedContent;
    }

    const escapedHref = href.replace(/([()])/g, "\\$1");
    return `[${normalizedContent}](${escapedHref})`;
  }
});

turndown.addRule("preserveCodeBlocks", {
  filter: (node: any) => {
    if (!(node instanceof HTMLElement)) return false;
    if (node.nodeName === "PRE") {
      return true;
    }
    return node.nodeName === "CODE" && !node.closest("pre");
  },
  replacement: (_content: any, node: any) => {
    if (!(node instanceof HTMLElement)) return "";

    if (node.nodeName === "PRE") {
      const codeElement = node.querySelector("code") ?? node;
      const raw = extractPreformattedText(codeElement as HTMLElement).replace(/\s+$/u, "");
      const languageClass = codeElement.getAttribute("class") ?? "";
      const match = languageClass.match(/language-([\w-]+)/i);
      const language = match ? match[1] : "";
      const fence = "```";
      const header = language ? `${fence}${language}\n` : `${fence}\n`;
      return raw ? `\n\n${header}${raw}\n${fence}\n\n` : "";
    }

    if (node.nodeName === "CODE") {
      const elementNode = node as HTMLElement;
      const rawText = extractPreformattedText(elementNode);
      const trimmed = rawText.trim();
      if (!trimmed) {
        return "";
      }

      const languageClass = elementNode.getAttribute("class") ?? "";
      const match = languageClass.match(/language-([\w-]+)/i);
      const language = match ? match[1] : "";
      const hasLineBreak = /\r?\n/.test(rawText);
      const hasExplicitBreak = !!elementNode.querySelector("br");
      const looksLikeBlock = hasLineBreak || hasExplicitBreak;

      if (looksLikeBlock) {
        const fence = "```";
        const header = language ? `${fence}${language}\n` : `${fence}\n`;
        const body = rawText.replace(/^\n+/u, "").replace(/\s+$/u, "");
        return body ? `\n\n${header}${body}\n${fence}\n\n` : "";
      }

      const escaped = trimmed.replace(/`/g, "\\`");
      return `\`${escaped}\``;
    }

    return "";
  }
});

const AD_KEYWORDS = ["ad-", "ads", "advert", "sponsor", "promo", "banner", "subscribe"];
const TEXT_NOISE_PATTERNS = [
  /\bSuggestions\b/i,
  /\bSuggested\b/i,
  /\bSee all\b/i,
  /继续滑动看下一个/,
  /向上滑动看下一个/,
  /点击[\s\S]{0,10}看下一个/,
  /阅读全文/,
  /原文链接/,
  /Discussion about this post/i,
  /Ready for more\?/i,
  /TopLatestDiscussions/i,
  /CommentsRestacks/i
];
const STRUCTURAL_NOISE_PATTERNS = [
  /This feature is available for registered users/i,
  /\bGift this article free\b/i,
  /\bGift article\b/i,
  /\bShare article\b/i,
  /\bAdd us as preferred source\b/i,
  /\bRelated Topics\b/i,
  /\bRegister\b[\s\S]{0,40}\bLog in\b/i,
  /\bComment speech bubble icon\b/i
];

function getHostnameFromUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isTelegraphHostName(hostname: string | null | undefined): boolean {
  if (!hostname) {
    return false;
  }

  return hostname === "telegraph.co.uk" || hostname.endsWith(".telegraph.co.uk");
}

function isTelegraphUrl(url: string): boolean {
  return isTelegraphHostName(getHostnameFromUrl(url));
}

function countMatchingPatterns(patterns: RegExp[], text: string): number {
  return patterns.reduce((count, pattern) => count + (pattern.test(text) ? 1 : 0), 0);
}

function normalizeWhitespacePreservingParagraphs(text: string): string {
  return text
    .replace(/\u00A0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function getPreferredContentSelectors(baseUrl: string): string[] {
  const hostname = getHostnameFromUrl(baseUrl);
  const siteSpecific: string[] = [];

  if (isTelegraphHostName(hostname)) {
    siteSpecific.push(
      '[itemprop="articleBody"]',
      '[data-testid="article-body"]',
      '[data-testid*="article-body"]',
      '[class*="articleBody"]',
      '[class*="article-body"]',
      '[class*="ArticleBody"]',
      '[class*="story-body"]',
      '[class*="storyBody"]'
    );
  }

  return [
    ...siteSpecific,
    "#js_content",
    ".rich_media_content",
    ".available-content .body.markup",
    ".available-content .markup",
    ".available-content",
    ".body.markup",
    ".substack-post-body",
    ".post-body",
    ".post-content",
    ".article-content",
    ".entry-content",
    '[data-testid="post-body"]',
    '[data-testid*="post"]',
    '[class*="post-body"]',
    '[class*="post-content"]',
    '[class*="article-content"]',
    '[class*="article-body"]',
    '[class*="markup"]',
    '[class*="prose"]',
    '[class*="story-body"]',
    "article",
    '[role="article"]',
    "main",
    '[role="main"]'
  ];
}

function getSchemaTypes(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }

  return [];
}

function isArticleSchemaType(types: string[]): boolean {
  return types.some(type => /(^|:)(article|newsarticle|reportagenewsarticle|analysisnewsarticle|blogposting)$/i.test(type));
}

function extractSchemaText(value: unknown): string | undefined {
  if (typeof value === "string") {
    const normalized = normalizeWhitespacePreservingParagraphs(value);
    return normalized || undefined;
  }

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const candidates = [record.name, record.headline, record.description, record.text];
    for (const candidate of candidates) {
      if (typeof candidate === "string") {
        const normalized = normalizeWhitespacePreservingParagraphs(candidate);
        if (normalized) {
          return normalized;
        }
      }
    }
  }

  return undefined;
}

function extractSchemaAuthorName(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value.trim() || undefined;
  }

  if (Array.isArray(value)) {
    const names = value
      .map(entry => extractSchemaAuthorName(entry))
      .filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
    return names.length ? names.join(", ") : undefined;
  }

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return extractSchemaText(record.name ?? record.author);
  }

  return undefined;
}

function collectJsonLdObjects(value: unknown): Array<Record<string, unknown>> {
  const results: Array<Record<string, unknown>> = [];

  const visit = (node: unknown) => {
    if (!node) {
      return;
    }

    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }

    if (typeof node !== "object") {
      return;
    }

    const record = node as Record<string, unknown>;
    results.push(record);

    if (record["@graph"]) {
      visit(record["@graph"]);
    }
  };

  visit(value);
  return results;
}

function splitStructuredArticleBody(text: string): string[] {
  const normalized = normalizeWhitespacePreservingParagraphs(text);
  if (!normalized) {
    return [];
  }

  const blocks = normalized
    .split(/\n{2,}|\n+/)
    .map(block => block.trim())
    .filter(Boolean);

  if (blocks.length > 0) {
    return blocks;
  }

  return [normalized];
}

function buildStructuredArticleHtml(documentRef: Document, text: string): string {
  const container = documentRef.createElement("div");

  for (const paragraph of splitStructuredArticleBody(text)) {
    const element = documentRef.createElement("p");
    element.textContent = paragraph;
    container.appendChild(element);
  }

  return container.innerHTML;
}

function extractStructuredArticleFromJsonLd(
  documentRef: Document,
  sourceUrl: string
): Omit<ArticleData, "fetchedAt"> | null {
  const scripts = Array.from(documentRef.querySelectorAll('script[type="application/ld+json"]'));
  let bestCandidate: Omit<ArticleData, "fetchedAt"> | null = null;
  let bestScore = 0;

  for (const script of scripts) {
    const text = script.textContent?.trim();
    if (!text) {
      continue;
    }

    try {
      const parsed = JSON.parse(text) as unknown;
      const candidates = collectJsonLdObjects(parsed);

      for (const candidate of candidates) {
        if (!isArticleSchemaType(getSchemaTypes(candidate["@type"]))) {
          continue;
        }

        const articleBody = extractSchemaText(candidate.articleBody);
        if (!articleBody || articleBody.length < 400) {
          continue;
        }

        const contentHtml = buildStructuredArticleHtml(documentRef, articleBody);
        const tempContainer = documentRef.createElement("div");
        tempContainer.innerHTML = contentHtml;
        const textContent = tempContainer.textContent?.trim() ?? "";
        if (!hasMeaningfulArticleContent(tempContainer, textContent, sourceUrl)) {
          continue;
        }

        const articleUrl =
          extractSchemaText(candidate.url) ||
          extractSchemaText(candidate.mainEntityOfPage) ||
          extractCanonicalUrl(documentRef, sourceUrl) ||
          sourceUrl;

        const score = textContent.length;
        if (score <= bestScore) {
          continue;
        }

        bestScore = score;
        bestCandidate = {
          url: articleUrl,
          title:
            extractSchemaText(candidate.headline) ||
            extractSchemaText(candidate.name) ||
            documentRef.title ||
            "未命名文章",
          byline: extractSchemaAuthorName(candidate.author),
          excerpt: extractSchemaText(candidate.description) ?? undefined,
          contentHtml,
          textContent,
          images: [],
          language: extractSchemaText(candidate.inLanguage) || documentRef.documentElement.lang || undefined
        };
      }
    } catch (error) {
      console.warn("Failed to parse JSON-LD article", error);
    }
  }

  return bestCandidate;
}

function isLikelyAd(node: Element): boolean {
  if (!node.getAttribute) return false;
  const className = node.getAttribute("class")?.toLowerCase() ?? "";
  const id = node.getAttribute("id")?.toLowerCase() ?? "";
  return AD_KEYWORDS.some(keyword => className.includes(keyword) || id.includes(keyword));
}

function isNoiseBlock(node: HTMLElement): boolean {
  const text = node.textContent ?? "";
  const normalised = text.replace(/\s+/g, "").trim();
  if (!normalised) return false;
  return TEXT_NOISE_PATTERNS.some(pattern => pattern.test(normalised));
}

function absolutifyUrl(url: string, baseUrl: string): string {
  try {
    return new URL(url, baseUrl).toString();
  } catch (error) {
    console.warn("Failed to resolve URL", url, error);
    return url;
  }
}

function isWeChatImageHost(hostname: string): boolean {
  return hostname.includes("mmbiz.qpic.cn") || hostname.includes("mmbiz.qlogo.cn");
}

/**
 * 清理微信公众号图片 URL，移除导致水印/追踪的参数。
 * data-src 通常只有 wx_fmt，而浏览器渲染后的 src 会被微信 JS 注入
 * tp=wxpic、wxfrom、wx_lazy、wx_co 等参数，这些参数会触发 CDN 添加水印。
 */
function cleanWeChatImageUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (!isWeChatImageHost(parsed.hostname)) {
      return url;
    }
    const paramsToRemove = ["tp", "wxfrom", "wx_lazy", "wx_co", "retryload", "watermark"];
    for (const param of paramsToRemove) {
      parsed.searchParams.delete(param);
    }
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return url;
  }
}

/**
 * 通过 images.weserv.nl 代理微信图片，绕过防盗链和水印。
 * 微信 CDN 会根据 Referer 等请求上下文决定是否添加水印，
 * 代理服务以无上下文方式请求原始图片，从而获取无水印版本。
 */
function proxyWeChatImageUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (!isWeChatImageHost(parsed.hostname)) {
      return url;
    }
    const encodedUrl = encodeURIComponent(url);
    let proxyUrl = `https://images.weserv.nl/?url=${encodedUrl}`;
    if (url.toLowerCase().includes("wx_fmt=gif") || url.toLowerCase().includes("/mmbiz_gif/")) {
      proxyUrl += "&n=-1";
    }
    return proxyUrl;
  } catch {
    return url;
  }
}

/**
 * 从 img 元素获取最佳图片 URL。
 * 优先使用 data-* 属性（懒加载原始 URL），避免浏览器渲染后 src 被注入水印/追踪参数
 * （如微信公众号的 tp=wxpic&wxfrom=5 等）。
 * srcset 放在最后，避免某些 CDN（如 Substack）在 srcset URL 中自带逗号时被错误拆分。
 */
function getImageSource(el: HTMLImageElement, baseUrl: string): string | null {
  // 1. 优先使用 data-* 属性（懒加载场景下保存的是原始干净 URL）
  const dataSrc = (
    el.getAttribute("data-src") ||
    el.getAttribute("data-original") ||
    el.getAttribute("data-actualsrc") ||
    el.getAttribute("data-url") ||
    el.getAttribute("data-lazy-src") ||
    el.getAttribute("data-srcset") ||
    el.getAttribute("data-medium") ||
    el.getAttribute("data-large") ||
    el.getAttribute("data-thumb") ||
    el.getAttribute("data-image") ||
    el.getAttribute("data-file") ||
    el.getAttribute("data-link")
  );

  if (dataSrc) {
    const resolved = absolutifyUrl(dataSrc, baseUrl);
    if (resolved.startsWith("http://") || resolved.startsWith("https://")) {
      return resolved;
    }
    if (!resolved.startsWith("(") && !resolved.includes("nonexistent") && !resolved.includes("undefined")) {
      return resolved;
    }
  }

  // 2. 回退到 src 属性
  const src = el.getAttribute("src");
  if (src) {
    const resolved = absolutifyUrl(src, baseUrl);
    if (resolved.startsWith("http://") || resolved.startsWith("https://")) {
      return resolved;
    }
    if (!resolved.startsWith("(") && !resolved.includes("nonexistent") && !resolved.includes("undefined")) {
      return resolved;
    }
  }

  // 3. 最后尝试 srcset（避免某些 CDN 如 Substack 在 srcset URL 中自带逗号时被错误拆分）
  const srcset = el.getAttribute("srcset");
  if (srcset) {
    const candidates = parseSrcset(srcset);
    if (candidates.length > 0) {
      const best = candidates.reduce((max, curr) =>
        (curr.width || curr.density || 0) > (max.width || max.density || 0) ? curr : max
      );
      if (best.url) {
        return absolutifyUrl(best.url, baseUrl);
      }
    }
  }

  return null;
}

function normalizeExtractedText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function stripTelegraphNoise(container: HTMLElement): void {
  const candidates = Array.from(
    container.querySelectorAll("section, div, aside, ul, ol, nav, header, footer, p")
  );

  for (const element of candidates) {
    if (element === container) {
      continue;
    }

    const text = normalizeExtractedText(element.textContent ?? "");
    if (!text) {
      continue;
    }

    const noiseHits = countMatchingPatterns(STRUCTURAL_NOISE_PATTERNS, text);
    const looksLikeAuthorCard =
      /is The (Sunday )?Telegraph'?s .* Editor/i.test(text) ||
      /can be contacted at .*@telegraph\.co\.uk/i.test(text);
    const looksLikeUtilityCluster = element.querySelectorAll("a, button").length >= 3;

    if (
      noiseHits >= 2 ||
      (noiseHits >= 1 && looksLikeUtilityCluster) ||
      looksLikeAuthorCard
    ) {
      element.remove();
    }
  }
}

function isLikelyRecommendationBlock(container: ParentNode, text: string): boolean {
  const normalizedText = normalizeExtractedText(text);
  if (!normalizedText) {
    return false;
  }

  const followMatches = normalizedText.match(/\bFollow\b/gi) ?? [];
  const suggestionMatches = normalizedText.match(/\bSuggestions?\b/gi) ?? [];
  const links = Array.from(container.querySelectorAll("a"));
  const profileLinks = links.filter(link => {
    const href = link.getAttribute("href") ?? "";
    return href.includes("substack.com/@") || href.includes("substack.com/profile/");
  });

  return suggestionMatches.length >= 1 && followMatches.length >= 3 && profileLinks.length >= 3;
}

function extractCanonicalUrl(documentRef: Document, fallbackUrl: string): string | null {
  const candidates = [
    documentRef.querySelector('link[rel="canonical"]')?.getAttribute("href"),
    documentRef.querySelector('meta[property="og:url"]')?.getAttribute("content"),
    documentRef.querySelector('meta[name="twitter:url"]')?.getAttribute("content")
  ];

  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }

    try {
      return new URL(candidate, fallbackUrl).toString();
    } catch (error) {
      console.warn("Failed to parse canonical URL", candidate, error);
    }
  }

  return null;
}

function decodeJsonParseStringLiteral(serialized: string): string | null {
  try {
    return JSON.parse(serialized) as string;
  } catch (error) {
    console.warn("Failed to decode JSON.parse string literal", error);
    return null;
  }
}

function extractSubstackPreloads(documentRef: Document): Record<string, unknown> | null {
  const scripts = Array.from(documentRef.querySelectorAll("script"));

  for (const script of scripts) {
    const text = script.textContent ?? "";
    if (!text.includes("window._preloads") || !text.includes("JSON.parse(")) {
      continue;
    }

    const match = text.match(/window\._preloads\s*=\s*JSON\.parse\((["'][\s\S]*?["'])\)/);
    if (!match?.[1]) {
      continue;
    }

    const decoded = decodeJsonParseStringLiteral(match[1]);
    if (!decoded) {
      continue;
    }

    try {
      return JSON.parse(decoded) as Record<string, unknown>;
    } catch (error) {
      console.warn("Failed to parse Substack preload payload", error);
    }
  }

  return null;
}

function extractSubstackByline(preloads: Record<string, unknown>): string | undefined {
  const publishedBylines = preloads.publishedBylines;
  if (!Array.isArray(publishedBylines)) {
    return undefined;
  }

  const names = publishedBylines
    .map(entry => (entry && typeof entry === "object" && "name" in entry ? entry.name : undefined))
    .filter((name): name is string => typeof name === "string" && name.trim().length > 0);

  return names.length ? names.join(", ") : undefined;
}

function extractSubstackCanonicalUrlFromPreloads(
  preloads: Record<string, unknown>,
  documentRef: Document,
  sourceUrl: string
): string | null {
  const post = preloads.post;
  const canonicalFromPost =
    post && typeof post === "object" && "canonical_url" in post && typeof post.canonical_url === "string"
      ? post.canonical_url
      : null;

  const canonicalFromRoot =
    "canonicalUrl" in preloads && typeof preloads.canonicalUrl === "string"
      ? preloads.canonicalUrl
      : null;

  return canonicalFromPost || canonicalFromRoot || extractCanonicalUrl(documentRef, sourceUrl);
}

function extractSubstackArticleFromPreloads(
  documentRef: Document,
  sourceUrl: string
): Omit<ArticleData, "fetchedAt"> | null {
  const preloads = extractSubstackPreloads(documentRef);
  if (!preloads) {
    return null;
  }

  const post = preloads.post;
  if (!post || typeof post !== "object") {
    return null;
  }

  const bodyHtml = "body_html" in post && typeof post.body_html === "string" ? post.body_html : null;
  if (!bodyHtml) {
    return null;
  }

  const canonicalUrl = extractSubstackCanonicalUrlFromPreloads(preloads, documentRef, sourceUrl);

  const articleUrl = getPreferredArticleUrl(sourceUrl, canonicalUrl);
  const tempContainer = documentRef.createElement("div");
  tempContainer.innerHTML = bodyHtml;
  tempContainer.querySelectorAll("script, style, noscript").forEach(node => node.remove());

  const images = sanitizeContent(tempContainer as HTMLElement, articleUrl);
  const textContent = tempContainer.textContent?.trim() ?? "";

  if (!hasMeaningfulArticleContent(tempContainer, textContent, articleUrl)) {
    return null;
  }

  const title =
    ("title" in post && typeof post.title === "string" ? post.title : null) ||
    documentRef.title ||
    "未命名文章";

  const excerpt =
    ("subtitle" in post && typeof post.subtitle === "string" ? post.subtitle : null) ||
    ("description" in post && typeof post.description === "string" ? post.description : null) ||
    ("truncated_body_text" in post && typeof post.truncated_body_text === "string" ? post.truncated_body_text : null) ||
    null;

  return {
    url: articleUrl,
    title,
    byline: extractSubstackByline(preloads),
    excerpt,
    contentHtml: tempContainer.innerHTML,
    textContent,
    images,
    language: documentRef.documentElement.lang || undefined
  };
}

function buildSubstackArticleFromSerializedPayload(
  documentRef: Document,
  sourceUrl: string,
  payload: SerializedSubstackRuntimeArticle
): Omit<ArticleData, "fetchedAt"> | null {
  const articleUrl = getPreferredArticleUrl(sourceUrl, payload.canonicalUrl ?? null);
  const tempContainer = documentRef.createElement("div");
  tempContainer.innerHTML = payload.bodyHtml;
  tempContainer.querySelectorAll("script, style, noscript").forEach(node => node.remove());

  const images = sanitizeContent(tempContainer as HTMLElement, articleUrl);
  const textContent = tempContainer.textContent?.trim() ?? "";
  if (!hasMeaningfulArticleContent(tempContainer, textContent, articleUrl)) {
    return null;
  }

  return {
    url: articleUrl,
    title: payload.title?.trim() || documentRef.title || "未命名文章",
    byline: payload.byline,
    excerpt: payload.excerpt ?? undefined,
    contentHtml: tempContainer.innerHTML,
    textContent,
    images,
    language: documentRef.documentElement.lang || undefined
  };
}

function extractSubstackCanonicalUrl(documentRef: Document, sourceUrl: string): string | null {
  const preloads = extractSubstackPreloads(documentRef);
  if (preloads) {
    return extractSubstackCanonicalUrlFromPreloads(preloads, documentRef, sourceUrl);
  }

  return extractCanonicalUrl(documentRef, sourceUrl);
}

function shouldResolveCanonicalSourceUrl(currentUrl: string, canonicalUrl: string | null): canonicalUrl is string {
  if (!canonicalUrl) {
    return false;
  }

  try {
    const current = new URL(currentUrl);
    const canonical = new URL(canonicalUrl);

    if (canonical.href === current.href) {
      return false;
    }

    return current.hostname === "substack.com" && current.pathname.startsWith("/home/post/");
  } catch {
    return false;
  }
}

function getPreferredArticleUrl(currentUrl: string, canonicalUrl: string | null): string {
  return shouldResolveCanonicalSourceUrl(currentUrl, canonicalUrl) ? canonicalUrl : currentUrl;
}

function isChatGptHost(hostname: string): boolean {
  return hostname === "chatgpt.com" || hostname === "chat.openai.com";
}

function isChatGptConversationUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return isChatGptHost(parsed.hostname) && (parsed.pathname.startsWith("/c/") || parsed.pathname.startsWith("/share/"));
  } catch {
    return false;
  }
}

function isGeminiHost(hostname: string): boolean {
  return hostname === "gemini.google.com";
}

function isGeminiConversationUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return isGeminiHost(parsed.hostname) && parsed.pathname.startsWith("/app/");
  } catch {
    return false;
  }
}

function isGrokHost(hostname: string): boolean {
  return hostname === "grok.com" || hostname === "www.grok.com";
}

function isGrokConversationUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return isGrokHost(parsed.hostname) && (
      parsed.pathname.startsWith("/c/") ||
      parsed.pathname.startsWith("/share/")
    );
  } catch {
    return false;
  }
}

function isXHost(hostname: string): boolean {
  return hostname === "x.com" || hostname === "www.x.com" || hostname === "twitter.com" || hostname === "www.twitter.com";
}

function isXStatusPath(pathname: string): boolean {
  return /^\/(?:i\/web\/)?status\/\d+/i.test(pathname) || /^\/[^/]+\/status\/\d+/i.test(pathname);
}

function isXArticlePath(pathname: string): boolean {
  return /^\/i\/article\/\d+/i.test(pathname);
}

function isXStatusUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return isXHost(parsed.hostname) && isXStatusPath(parsed.pathname);
  } catch {
    return false;
  }
}

function isXArticleUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return isXHost(parsed.hostname) && isXArticlePath(parsed.pathname);
  } catch {
    return false;
  }
}

function isXLongformUrl(url: string): boolean {
  return isXStatusUrl(url) || isXArticleUrl(url);
}

function normalizeXArticleUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (!isXHost(parsed.hostname) || !isXArticlePath(parsed.pathname)) {
      return null;
    }

    parsed.protocol = "https:";
    parsed.hostname = "x.com";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return null;
  }
}

async function extractXLongformPayloadInPage(): Promise<SerializedXLongformArticle | null> {
  const normalizeText = (value: string | null | undefined) =>
    (value ?? "").replace(/\u00A0/g, " ").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim();

  const isXHostName = (hostname: string) =>
    hostname === "x.com" || hostname === "www.x.com" || hostname === "twitter.com" || hostname === "www.twitter.com";

  const isStatusPathname = (pathname: string) =>
    /^\/(?:i\/web\/)?status\/\d+/i.test(pathname) || /^\/[^/]+\/status\/\d+/i.test(pathname);

  const isArticlePathname = (pathname: string) => /^\/i\/article\/\d+/i.test(pathname);

  const normalizeArticleUrl = (value: string | null | undefined) => {
    if (!value) {
      return null;
    }

    try {
      const parsed = new URL(value, location.href);
      if (!isXHostName(parsed.hostname) || !isArticlePathname(parsed.pathname)) {
        return null;
      }

      parsed.protocol = "https:";
      parsed.hostname = "x.com";
      parsed.hash = "";
      return parsed.toString();
    } catch {
      return null;
    }
  };

  const xNoisePatterns = [
    /^要查看键盘快捷键，按下问号$/u,
    /^查看键盘快捷键$/u,
    /Relevant users/i,
    /What'?s happening/i,
    /Who to follow/i,
    /You might like/i,
    /Terms of Service/i,
    /Privacy Policy/i,
    /Cookie Policy/i,
    /Posts?$/i,
    /^Post$/i,
    /^Home$/i,
    /^Explore$/i,
    /^Notifications$/i,
    /^Messages$/i,
    /^Bookmarks$/i,
    /^Profile$/i,
    /^Follow$/i,
    /^More$/i,
    /^Premium$/i,
    /^Grok$/i,
    /^Communities$/i,
    /^Lists$/i,
    /^文章$/u,
    /^主页$/u,
    /^探索$/u,
    /^通知$/u,
    /^关注$/u,
    /^聊天$/u,
    /^书签$/u,
    /^创作者工作室$/u,
    /^个人资料$/u,
    /^更多$/u,
    /^发帖$/u,
    /^查看新帖子$/u,
    /^对话$/u,
    /^相关用户$/u,
    /^有什么新鲜事$/u,
    /^显示更多$/u
  ];

  const isNoiseText = (text: string) => {
    const normalized = normalizeText(text);
    if (!normalized) {
      return false;
    }
    return xNoisePatterns.some((pattern) => pattern.test(normalized));
  };

  const collectRoots = () => {
    const roots: Array<Document | ShadowRoot> = [document];
    const queue: Array<Document | ShadowRoot> = [document];
    const seen = new Set<Node>([document]);

    while (queue.length > 0) {
      const root = queue.shift();
      if (!root) {
        continue;
      }

      const elements = Array.from(root.querySelectorAll("*"));
      for (const element of elements) {
        const shadowRoot = (element as HTMLElement).shadowRoot;
        if (shadowRoot && !seen.has(shadowRoot)) {
          seen.add(shadowRoot);
          roots.push(shadowRoot);
          queue.push(shadowRoot);
        }
      }
    }

    return roots;
  };

  const extractArticleUrlFromState = () => {
    const fromLocation = normalizeArticleUrl(location.href);
    if (fromLocation) {
      return fromLocation;
    }

    const anchors = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/i/article/"]'));
    for (const anchor of anchors) {
      const normalized = normalizeArticleUrl(anchor.href || anchor.getAttribute("href"));
      if (normalized) {
        return normalized;
      }
    }

    try {
      const windowRecord = window as typeof window & {
        __INITIAL_STATE__?: {
          entities?: {
            tweets?: {
              entities?: Record<string, {
                entities?: {
                  urls?: Array<{ expanded_url?: string; url?: string }>;
                };
              }>;
            };
          };
        };
      };

      const state = windowRecord.__INITIAL_STATE__;
      const statusId = location.pathname.match(/\/status\/(\d+)/)?.[1];
      const tweet = statusId ? state?.entities?.tweets?.entities?.[statusId] : undefined;
      const urls = tweet?.entities?.urls ?? [];
      for (const entry of urls) {
        const normalized = normalizeArticleUrl(entry?.expanded_url || entry?.url);
        if (normalized) {
          return normalized;
        }
      }
    } catch {
      // Ignore X runtime state parsing failures.
    }

    return null;
  };

  const hasMeaningfulXArticle = (element: HTMLElement | null) => {
    if (!element) {
      return false;
    }

    const text = normalizeText(element.innerText || element.textContent);
    if (text.length < 500) {
      return false;
    }

    const lines = (element.innerText || element.textContent || "")
      .split(/\n+/)
      .map((part) => normalizeText(part))
      .filter(Boolean);

    const imageCount = element.querySelectorAll("img").length;
    const dirAutoCount = element.querySelectorAll('[dir="auto"]').length;

    return (
      text.length >= 1400 ||
      (text.length >= 900 && lines.length >= 8) ||
      (text.length >= 650 && lines.length >= 6 && (imageCount > 0 || dirAutoCount >= 4))
    );
  };

  const scoreCandidate = (element: HTMLElement) => {
    if (element.closest("nav, aside, footer, form, header, button")) {
      return Number.NEGATIVE_INFINITY;
    }

    const rect = element.getBoundingClientRect();
    if (rect.width < 220 || rect.height < 80) {
      return Number.NEGATIVE_INFINITY;
    }

    const text = normalizeText(element.innerText || element.textContent);
    if (text.length < 180 || isNoiseText(text)) {
      return Number.NEGATIVE_INFINITY;
    }

    const lines = (element.innerText || element.textContent || "")
      .split(/\n+/)
      .map((part) => normalizeText(part))
      .filter(Boolean);

    const imageCount = element.querySelectorAll("img").length;
    const linkCount = element.querySelectorAll("a").length;
    const paragraphLikeCount = element.querySelectorAll('p, blockquote, li, [dir="auto"]').length;
    const dataTestId = element.getAttribute("data-testid") ?? "";
    const viewportCenterX = window.innerWidth / 2;
    const candidateCenterX = rect.left + rect.width / 2;
    const centerDistance = Math.abs(candidateCenterX - viewportCenterX);
    const leadingNoiseCount = lines.slice(0, 20).filter((line) => isNoiseText(line)).length;

    let score = Math.min(text.length, 22000);
    score += Math.min(lines.length, 80) * 40;
    score += paragraphLikeCount * 75;
    score += imageCount * 45;
    score -= linkCount * 3;
    score += Math.min(rect.height, 2600) / 4;
    score += Math.max(0, 260 - centerDistance);
    score -= leadingNoiseCount * 220;

    if (text.length >= 1200) {
      score += 900;
    }
    if (lines.length >= 8) {
      score += 400;
    }
    if (element.tagName.toLowerCase() === "article") {
      score += 240;
    }
    if (dataTestId === "cellInnerDiv") {
      score += 120;
    }
    if (rect.width >= 280 && rect.width <= Math.min(window.innerWidth * 0.52, 760)) {
      score += 220;
    }
    if (rect.width > Math.min(window.innerWidth * 0.72, 980)) {
      score -= 900;
    }
    if (linkCount > 80) {
      score -= 800;
    }
    if (leadingNoiseCount >= 4) {
      score -= 1400;
    }
    if (centerDistance > window.innerWidth * 0.2) {
      score -= 600;
    }

    return score;
  };

  const findBestXCandidate = () => {
    const roots = collectRoots();
    const selectors = [
      "main article",
      'main [data-testid="cellInnerDiv"]',
      "main section",
      "main div"
    ];
    const candidates: Array<{ element: HTMLElement; score: number }> = [];
    const seen = new Set<HTMLElement>();

    for (const root of roots) {
      for (const selector of selectors) {
        const matches = Array.from(root.querySelectorAll<HTMLElement>(selector));
        for (const match of matches) {
          if (seen.has(match)) {
            continue;
          }

          seen.add(match);
          const score = scoreCandidate(match);
          if (Number.isFinite(score)) {
            candidates.push({ element: match, score });
          }
        }
      }
    }

    candidates.sort((left, right) => right.score - left.score);
    return candidates[0]?.element ?? null;
  };

  const makeParagraphBlocks = (text: string) => {
    const rawBlocks = text
      .replace(/\r\n?/g, "\n")
      .split(/\n{2,}/)
      .map((part) => normalizeText(part))
      .filter(Boolean);

    if (rawBlocks.length >= 3) {
      return rawBlocks;
    }

    return text
      .replace(/\r\n?/g, "\n")
      .split(/\n+/)
      .map((part) => normalizeText(part))
      .filter(Boolean);
  };

  const looksLikeMetaLine = (text: string) => {
    const normalized = normalizeText(text);
    if (!normalized) {
      return true;
    }

    return (
      /^@\w+/i.test(normalized) ||
      /^https?:\/\//i.test(normalized) ||
      /^[\d\s.,万亿kKmM]+$/.test(normalized) ||
      /^(?:AM|PM|\d{1,2}:\d{2})/i.test(normalized) ||
      (normalized.length <= 32 && /(?:^|[\s|])\d+(?:\.\d+)?(?:万|k|m)?(?:[\s|]|$)/i.test(normalized))
    );
  };

  const parseFontWeight = (value: string) => {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) {
      return numeric;
    }

    if (value === "bold" || value === "bolder") {
      return 700;
    }

    return 400;
  };

  const isVisibleElement = (element: HTMLElement) => {
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity || "1") === 0) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    return rect.width >= 8 && rect.height >= 8;
  };

  const countMeaningfulImages = (element: HTMLElement) =>
    Array.from(element.querySelectorAll("img")).filter((img) => img.naturalWidth >= 120).length;

  const getDirectTextLength = (element: HTMLElement) =>
    Array.from(element.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => normalizeText(node.textContent))
      .join(" ").length;

  const isSemanticBlockTag = (tagName: string) =>
    tagName === "p" ||
    tagName === "blockquote" ||
    tagName === "pre" ||
    tagName === "figure" ||
    tagName === "li" ||
    tagName === "ul" ||
    tagName === "ol" ||
    /^h[1-6]$/.test(tagName);

  const isCandidateBlockElement = (element: HTMLElement) => {
    const tagName = element.tagName.toLowerCase();
    const display = getComputedStyle(element).display;

    return (
      tagName === "article" ||
      tagName === "section" ||
      tagName === "div" ||
      tagName === "p" ||
      tagName === "blockquote" ||
      tagName === "pre" ||
      tagName === "figure" ||
      tagName === "li" ||
      tagName === "ul" ||
      tagName === "ol" ||
      /^h[1-6]$/.test(tagName) ||
      element.getAttribute("dir") === "auto" ||
      display === "block" ||
      display === "flex" ||
      display === "grid" ||
      display === "flow-root" ||
      display === "list-item" ||
      display === "-webkit-box"
    );
  };

  const median = (values: number[]) => {
    if (values.length === 0) {
      return 0;
    }

    const sorted = [...values].sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? (sorted[middle - 1] + sorted[middle]) / 2
      : sorted[middle];
  };

  const isFooterText = (text: string) => {
    const normalized = normalizeText(text);
    if (!normalized) {
      return false;
    }

    return (
      /查看引用/u.test(normalized) ||
      /(?:^|[\s·])\d{4}年\d{1,2}月\d{1,2}日/u.test(normalized) ||
      /^(?:上午|下午|凌晨|中午|晚上)\d/u.test(normalized) ||
      /^(?:#[^#\s]+(?:\s+#[^#\s]+){1,})$/u.test(normalized) ||
      /(?:查看|views?)$/i.test(normalized)
    );
  };

  const looksLikeCodeText = (text: string, fontFamily = "") => {
    const source = text
      .replace(/\u00A0/g, " ")
      .replace(/\r\n?/g, "\n")
      .replace(/\t/g, "  ");
    const lines = source
      .split(/\n+/)
      .map((line) => line.replace(/\s+$/u, ""))
      .filter((line) => line.trim().length > 0);

    if (lines.length === 0) {
      return false;
    }

    const lowerFont = fontFamily.toLowerCase();
    if (lowerFont.includes("mono") || lowerFont.includes("code")) {
      return true;
    }

    const codeLikeLineCount = lines.filter((line) => {
      const trimmed = line.trim();
      return (
        /[{}[\];]|=>/.test(trimmed) ||
        /^(?:import|from|def|class|function|const|let|var|if\b|elif\b|else:|for\b|while\b|return\b|git\b|pip\b|python\b|docker\b|RUN\b|ENV\b|CMD\b|COPY\b)/.test(trimmed)
      );
    }).length;
    const indentedLineCount = lines.filter((line) => /^\s{2,}\S/.test(line)).length;

    return (
      lines.length >= 2 &&
      (
        codeLikeLineCount >= Math.max(2, Math.ceil(lines.length * 0.4)) ||
        indentedLineCount >= Math.max(2, Math.ceil(lines.length * 0.4))
      )
    );
  };

  const splitStructuredText = (text: string) => {
    const source = text
      .replace(/\u00A0/g, " ")
      .replace(/\r\n?/g, "\n")
      .trim();

    if (!source) {
      return [];
    }

    if (looksLikeCodeText(source)) {
      return [source];
    }

    const normalized = source
      .replace(/\u00A0/g, " ")
      .replace(/\r\n?/g, "\n")
      .replace(/([^\n])\s+(?=(?:[❌✅🔑🌐📊🔍📥🧪🔄🤖📈✍️📤🌟⚠️📋⏰])\s*[^\s])/gu, "$1\n\n")
      .replace(/([。！？.!?])\s*(?=[📊🛠️📑🔍📥🧪🔄🤖📈✍️📤🌟🔑🚀⚠️❌✅📋⏰])/gu, "$1\n\n")
      .replace(/([。！？.!?])\s*(?=(?:第[一二三四五六七八九十0-9]+[章节步]|[一二三四五六七八九十0-9]+[、.．:：]))/gu, "$1\n\n")
      .replace(/([)）】」"'A-Za-z0-9\u4e00-\u9fff])\s*(?=(?:核心优势|具体使用场景|账号获取建议|配置建议|使用技巧|安装步骤|开发流程|开发框架选择|常见问题(?:及解决方案)?|示例(?:使用)?|拆解要点|拆解重点|关键词组合策略|工作流程|评估维度|决策公式|决策矩阵|危险信号|验证方法|理性选择建议|主流平台|热门Skill推荐|优质项目推荐|目标期刊|字数限制|章节要求)[:：])/gu, "$1\n\n")
      .replace(/([:：])\s*(?=(?:核心优势|具体使用场景|账号获取建议|配置建议|使用技巧|安装步骤|开发流程|常见问题|示例使用|拆解要点|关键词组合策略|工作流程|评估维度|决策公式|决策矩阵|危险信号|验证方法|理性选择建议))/gu, "$1\n\n")
      .replace(/([:：])\s*(?=(?:#|git\b|pip\b|python\b|export\b|docker\b|FROM\b|RUN\b|ENV\b|CMD\b|COPY\b))/gu, "$1\n\n")
      .replace(/\s*(?=(?:[-*•]\s+|\d+\.\s+))/g, "\n");

    const coarseBlocks = normalized
      .split(/\n{2,}/)
      .map((part) => normalizeText(part))
      .filter(Boolean);

    return coarseBlocks.length > 0 ? coarseBlocks : makeParagraphBlocks(text);
  };

  const createListNode = (segment: string) => {
    const lines = segment
      .split(/\n+/)
      .map((line) => normalizeText(line))
      .filter(Boolean);

    if (lines.length < 2) {
      return null;
    }

    const bulletPattern = /^[-*•]\s+/;
    const orderedPattern = /^\d+\.\s+/;

    if (lines.every((line) => bulletPattern.test(line))) {
      const list = document.createElement("ul");
      for (const line of lines) {
        const item = document.createElement("li");
        item.textContent = line.replace(bulletPattern, "");
        list.appendChild(item);
      }
      return list;
    }

    if (lines.every((line) => orderedPattern.test(line))) {
      const list = document.createElement("ol");
      for (const line of lines) {
        const item = document.createElement("li");
        item.textContent = line.replace(orderedPattern, "");
        list.appendChild(item);
      }
      return list;
    }

    return null;
  };

  const collectStructuredBlocks = (root: HTMLElement) => {
    const blocks: Array<{
      element: HTMLElement;
      rawText: string;
      text: string;
      top: number;
      bottom: number;
      fontSize: number;
      fontWeight: number;
      fontFamily: string;
      imageCount: number;
      tagName: string;
    }> = [];

    const buildBlock = (element: HTMLElement) => {
      const rawText = (element.innerText || element.textContent || "")
        .replace(/\u00A0/g, " ")
        .replace(/\r\n?/g, "\n");
      const text = normalizeText(rawText);
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        element,
        rawText,
        text,
        top: rect.top + window.scrollY,
        bottom: rect.bottom + window.scrollY,
        fontSize: parseFloat(style.fontSize || "0") || 0,
        fontWeight: parseFontWeight(style.fontWeight || "400"),
        fontFamily: style.fontFamily || "",
        imageCount: countMeaningfulImages(element),
        tagName: element.tagName.toLowerCase()
      };
    };

    const visit = (element: HTMLElement) => {
      if (!isCandidateBlockElement(element) || !isVisibleElement(element)) {
        return;
      }

      if (element.closest("nav, aside, footer, form, header, button")) {
        return;
      }

      const block = buildBlock(element);
      if (block.imageCount === 0 && block.text.length < 8) {
        return;
      }

      if ((isNoiseText(block.text) || isFooterText(block.text)) && block.imageCount === 0) {
        return;
      }

      const childBlocks = Array.from(element.children)
        .filter((child): child is HTMLElement => child instanceof HTMLElement)
        .filter((child) => isCandidateBlockElement(child) && isVisibleElement(child))
        .map(buildBlock)
        .filter((child) => child.imageCount > 0 || child.text.length >= 8)
        .filter((child) => !(isNoiseText(child.text) && child.imageCount === 0));

      const childTextCoverage = childBlocks.reduce((sum, child) => sum + child.text.length, 0);
      const childImageCoverage = childBlocks.reduce((sum, child) => sum + child.imageCount, 0);
      const directTextLength = getDirectTextLength(element);
      const shouldDescend = (
        childBlocks.length > 0 &&
        !isSemanticBlockTag(block.tagName) &&
        element.getAttribute("dir") !== "auto" &&
        directTextLength < Math.max(24, block.text.length * 0.18) &&
        (
          childBlocks.length === 1 ||
          childTextCoverage >= block.text.length * 0.55 ||
          childImageCoverage >= block.imageCount
        )
      );

      if (shouldDescend) {
        for (const child of childBlocks) {
          visit(child.element);
        }
        return;
      }

      blocks.push(block);
    };

    visit(root);

    const deduped: typeof blocks = [];
    for (const block of blocks.sort((left, right) =>
      left.top !== right.top ? left.top - right.top : left.text.length - right.text.length
    )) {
      const duplicateIndex = deduped.findIndex((existing) =>
        Math.abs(existing.top - block.top) < 10 &&
        (existing.element.contains(block.element) || block.element.contains(existing.element)) &&
        (
          existing.text === block.text ||
          existing.text.includes(block.text) ||
          block.text.includes(existing.text)
        )
      );

      if (duplicateIndex < 0) {
        deduped.push(block);
        continue;
      }

      if (block.text.length < deduped[duplicateIndex].text.length) {
        deduped[duplicateIndex] = block;
      }
    }

    return deduped.sort((left, right) =>
      left.top !== right.top ? left.top - right.top : left.text.length - right.text.length
    );
  };

  const buildNormalizedBody = (element: HTMLElement) => {
    const wrapper = document.createElement("div");
    const seenImageUrls = new Set<string>();

    const blocks = collectStructuredBlocks(element);
    if (blocks.length === 0) {
      return {
        title: "",
        bodyHtml: "",
        bodyText: ""
      };
    }

    const paragraphLikeBlocks = blocks.filter((block) =>
      !isNoiseText(block.text) &&
      !looksLikeMetaLine(block.text) &&
      block.text.length >= 40 &&
      /[。！？.!?]/.test(block.text)
    );
    const paragraphFontSize = median(paragraphLikeBlocks.map((block) => block.fontSize).filter((size) => size > 0)) || 16;

    const scorePotentialTitle = (block: typeof blocks[number], index: number) => {
      if (isNoiseText(block.text) || looksLikeMetaLine(block.text) || isFooterText(block.text)) {
        return Number.NEGATIVE_INFINITY;
      }

      let score = 0;
      if (block.text.length >= 18 && block.text.length <= 220) {
        score += 220;
      } else if (block.text.length >= 12 && block.text.length <= 260) {
        score += 80;
      } else {
        score -= 120;
      }

      if (/[:：!！?？]/.test(block.text)) {
        score += 140;
      }
      if (/[\u4e00-\u9fff]/u.test(block.text)) {
        score += 80;
      }
      if (block.text.length >= 24 && block.text.length <= 120) {
        score += 120;
      }
      if (block.text.length > 160) {
        score -= 80;
      }
      if (block.fontSize > paragraphFontSize) {
        score += Math.min(320, (block.fontSize - paragraphFontSize) * 80);
      }
      if (block.fontWeight >= 600) {
        score += 120;
      }
      if (isSemanticBlockTag(block.tagName)) {
        score += 60;
      }
      if (index < 8) {
        score += 180 - index * 18;
      }
      if (/\|/.test(block.text) && block.text.length < 40) {
        score -= 260;
      }

      const nextContentBlocks = blocks
        .slice(index + 1)
        .filter((part) => !isNoiseText(part.text) && !looksLikeMetaLine(part.text) && !isFooterText(part.text))
        .slice(0, 3);

      if (nextContentBlocks.length >= 2) {
        score += 80;
      }
      if (nextContentBlocks.some((part) => /^@\w+/i.test(part.text))) {
        score -= 220;
      }
      if (nextContentBlocks.some((part) => part.text.length >= 80 && /[。！？.!?]/.test(part.text))) {
        score += 240;
      }

      return score;
    };

    let titleIndex = 0;
    let bestTitleScore = Number.NEGATIVE_INFINITY;
    for (const [index, block] of blocks.entries()) {
      const score = scorePotentialTitle(block, index);
      if (score > bestTitleScore) {
        bestTitleScore = score;
        titleIndex = index;
      }
    }

    const title = blocks[titleIndex]?.text ?? "";
    const titleFontSize = blocks[titleIndex]?.fontSize || paragraphFontSize;

    const getSingleLineText = (value: string) => normalizeText(value.replace(/\r\n?/g, " "));

    const appendImageNodes = (sourceElement: HTMLElement) => {
      const images = Array.from(sourceElement.querySelectorAll("img"))
        .filter((img) => img.naturalWidth >= 120)
        .slice(0, 6);

      for (const image of images) {
        const source = (image as HTMLImageElement).currentSrc || image.getAttribute("src");
        if (!source || seenImageUrls.has(source)) {
          continue;
        }

        seenImageUrls.add(source);
        const img = document.createElement("img");
        img.src = source;
        const alt = image.getAttribute("alt");
        if (alt) {
          img.alt = alt;
        }
        wrapper.appendChild(img);
      }
    };

    const appendCodeBlock = (text: string) => {
      const trimmed = text.replace(/\s+$/u, "");
      if (!trimmed) {
        return;
      }

      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = trimmed;
      pre.appendChild(code);
      wrapper.appendChild(pre);
    };

    const isHeadingSegment = (segment: string, block: typeof blocks[number]) => {
      if (segment.length < 6 || segment.length > 140) {
        return false;
      }

      if (looksLikeMetaLine(segment) || isNoiseText(segment)) {
        return false;
      }

      if (/^[📊🛠️📑🔍📥🧪🔄🤖📈✍️📤🌟🔑🚀⚠️❌✅📋⏰]/u.test(segment)) {
        return true;
      }

      if (/^(?:第[一二三四五六七八九十0-9]+[章节步]|[一二三四五六七八九十0-9]+[、.．:：])/u.test(segment)) {
        return true;
      }

      if (block.fontWeight >= 600 && block.fontSize >= paragraphFontSize * 1.05) {
        return true;
      }

      return !/[。！？.!?]/.test(segment) && segment.length <= 60 && block.fontSize >= paragraphFontSize;
    };

    const getListType = (segment: string) => {
      if (/^[-*•]\s+/.test(segment)) {
        return "ul";
      }

      if (/^\d+\.\s+/.test(segment)) {
        return "ol";
      }

      return null;
    };

    const stripListMarker = (segment: string) =>
      segment.replace(/^[-*•]\s+/, "").replace(/^\d+\.\s+/, "");

    let activeList: HTMLUListElement | HTMLOListElement | null = null;
    let activeListType: "ul" | "ol" | null = null;
    const resetActiveList = () => {
      activeList = null;
      activeListType = null;
    };
    const ensureList = (type: "ul" | "ol") => {
      if (!activeList || activeListType !== type) {
        activeList = document.createElement(type);
        activeListType = type;
        wrapper.appendChild(activeList);
      }
      return activeList;
    };

    let bodyStarted = false;

    for (const [index, block] of blocks.entries()) {
      if (index < titleIndex) {
        if (block.imageCount > 0 && Math.abs(block.top - blocks[titleIndex].top) < 320) {
          appendImageNodes(block.element);
        }
        continue;
      }

      if (index === titleIndex) {
        continue;
      }

      if (isFooterText(block.text)) {
        resetActiveList();
        if (bodyStarted) {
          break;
        }
        continue;
      }

      if (isNoiseText(block.text) || looksLikeMetaLine(block.text)) {
        resetActiveList();
        continue;
      }

      if (block.imageCount > 0) {
        appendImageNodes(block.element);
        if (block.text.length < 24) {
          resetActiveList();
          continue;
        }
      }

      const segments = splitStructuredText(block.rawText);
      if (segments.length === 0) {
        resetActiveList();
        continue;
      }

      for (const segment of segments) {
        const singleLineSegment = getSingleLineText(segment);
        if (!singleLineSegment || isNoiseText(singleLineSegment) || looksLikeMetaLine(singleLineSegment) || isFooterText(singleLineSegment)) {
          resetActiveList();
          continue;
        }

        if (looksLikeCodeText(segment, block.fontFamily)) {
          resetActiveList();
          appendCodeBlock(segment);
          bodyStarted = true;
          continue;
        }

        const listNode = createListNode(segment);
        if (listNode) {
          resetActiveList();
          wrapper.appendChild(listNode);
          bodyStarted = true;
          continue;
        }

        const listType = getListType(singleLineSegment);
        if (listType) {
          const list = ensureList(listType);
          const item = document.createElement("li");
          item.textContent = stripListMarker(singleLineSegment);
          list.appendChild(item);
          bodyStarted = true;
          continue;
        }

        resetActiveList();

        if (isHeadingSegment(singleLineSegment, block)) {
          const heading = document.createElement(
            block.fontSize >= Math.max(titleFontSize * 0.82, paragraphFontSize * 1.18) ? "h2" : "h3"
          );
          heading.textContent = singleLineSegment;
          wrapper.appendChild(heading);
          bodyStarted = true;
          continue;
        }

        if (block.tagName === "blockquote") {
          const quote = document.createElement("blockquote");
          const paragraph = document.createElement("p");
          paragraph.textContent = singleLineSegment;
          quote.appendChild(paragraph);
          wrapper.appendChild(quote);
        } else {
          const paragraph = document.createElement("p");
          paragraph.textContent = singleLineSegment;
          wrapper.appendChild(paragraph);
        }
        bodyStarted = true;
      }
    }

    if (wrapper.childNodes.length === 0 && title) {
      const paragraph = document.createElement("p");
      paragraph.textContent = title;
      wrapper.appendChild(paragraph);
    }

    const bodyText = normalizeText(wrapper.textContent);
    return {
      title,
      bodyHtml: wrapper.innerHTML,
      bodyText
    };
  };

  if (!isXHostName(location.hostname) || !(isStatusPathname(location.pathname) || isArticlePathname(location.pathname))) {
    return null;
  }

  const titleFromDocument = (document.title || "")
    .replace(/\s*\/\s*X\s*$/i, "")
    .replace(/\s*on X:?\s*$/i, "")
    .trim();

  const startedAt = Date.now();
  let candidate = findBestXCandidate();
  while (Date.now() - startedAt < 8000 && !hasMeaningfulXArticle(candidate)) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    candidate = findBestXCandidate();
  }

  if (!candidate || !hasMeaningfulXArticle(candidate)) {
    return null;
  }

  const articleUrl = extractArticleUrlFromState();
  const normalizedBody = buildNormalizedBody(candidate);
  if (!normalizedBody.bodyHtml || normalizedBody.bodyText.length < 400) {
    return null;
  }

  return {
    title: normalizedBody.title || titleFromDocument,
    excerpt: normalizedBody.bodyText.slice(0, 220) || null,
    canonicalUrl: articleUrl,
    bodyHtml: normalizedBody.bodyHtml,
    language: document.documentElement.lang || null
  };
}

async function buildXLongformArticleFromCurrentPage(sourceUrl: string): Promise<ArticleData | null> {
  const payload = await extractXLongformPayloadInPage();
  if (!payload?.bodyHtml) {
    return null;
  }

  const tempDoc = new DOMParser().parseFromString("<!DOCTYPE html><html><head></head><body></body></html>", "text/html");
  const article = buildXLongformArticleFromSerializedPayload(tempDoc, sourceUrl, payload);
  if (!article) {
    return null;
  }

  return {
    ...article,
    fetchedAt: Date.now()
  };
}

function normalizeChatGptBlockText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00A0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isSameChatGptTurnDescendant(candidate: Element, turn: HTMLElement): boolean {
  const closest = candidate.closest("[data-message-author-role]");
  return !closest || closest === turn;
}

function scoreChatGptContentNode(candidate: HTMLElement): number {
  const textLength = normalizeExtractedText(candidate.innerText || candidate.textContent || "").length;
  const paragraphCount = candidate.querySelectorAll("p").length;
  const codeCount = candidate.querySelectorAll("pre, code").length;
  const listCount = candidate.querySelectorAll("li").length;
  const imageCount = candidate.querySelectorAll("img").length;
  return textLength + paragraphCount * 180 + codeCount * 220 + listCount * 90 + imageCount * 60;
}

function findChatGptTurnContent(turn: HTMLElement): HTMLElement {
  const selectors = [
    '[data-testid="conversation-turn-content"]',
    '[data-message-id]',
    '.markdown',
    '[class*="markdown"]',
    '.prose',
    '[class*="prose"]',
    'pre',
    'p',
    'ol',
    'ul',
    'table',
    '[dir="auto"]'
  ];

  const candidates: HTMLElement[] = [];
  for (const selector of selectors) {
    const matches = turn.matches(selector) ? [turn] : [];
    const descendants = Array.from(turn.querySelectorAll<HTMLElement>(selector)).filter((candidate) =>
      isSameChatGptTurnDescendant(candidate, turn)
    );

    for (const match of [...matches, ...descendants]) {
      if (!candidates.includes(match)) {
        candidates.push(match);
      }
    }
  }

  candidates.sort((left, right) => scoreChatGptContentNode(right) - scoreChatGptContentNode(left));
  return candidates[0] ?? turn;
}

function sanitizeChatGptTurnClone(source: HTMLElement): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll("button, textarea, input, select, form, nav, aside, footer, canvas, svg, audio, video")
    .forEach((node) => node.remove());

  clone.querySelectorAll<HTMLElement>("[contenteditable]").forEach((node) => {
    node.removeAttribute("contenteditable");
  });

  clone.querySelectorAll<HTMLElement>("[aria-hidden='true']").forEach((node) => {
    if (!node.querySelector("img") && normalizeExtractedText(node.textContent || "").length === 0) {
      node.remove();
    }
  });

  const hasStructuredContent = !!clone.querySelector(
    "p, pre, ul, ol, li, table, blockquote, h1, h2, h3, h4, h5, h6, img"
  );

  if (!hasStructuredContent) {
    const text = normalizeChatGptBlockText(source.innerText || source.textContent || "");
    clone.innerHTML = "";

    const paragraphs = text
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter(Boolean);

    for (const paragraphText of paragraphs) {
      const paragraph = document.createElement("p");
      paragraph.textContent = paragraphText;
      clone.appendChild(paragraph);
    }
  }

  return clone;
}

function buildChatGptConversationFromCurrentPage(url: string): ArticleData | null {
  const roots = collectRootsFromCurrentDocument();
  const turns: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();

  for (const root of roots) {
    const matches = Array.from(root.querySelectorAll<HTMLElement>("[data-message-author-role]"));
    for (const match of matches) {
      const role = match.getAttribute("data-message-author-role");
      if (role !== "user" && role !== "assistant") {
        continue;
      }

      const parentRoleNode = match.parentElement?.closest("[data-message-author-role]");
      if (parentRoleNode) {
        continue;
      }

      if (!seen.has(match)) {
        seen.add(match);
        turns.push(match);
      }
    }
  }

  if (turns.length === 0) {
    return null;
  }

  const article = document.createElement("article");
  let firstUserText = "";
  let firstAssistantText = "";

  for (const turn of turns) {
    const role = (turn.getAttribute("data-message-author-role") ?? "assistant") as ChatGptRole;
    const source = findChatGptTurnContent(turn);
    const clone = sanitizeChatGptTurnClone(source);
    const text = normalizeChatGptBlockText(clone.innerText || clone.textContent || "");
    const hasImage = !!clone.querySelector("img");

    if (!text && !hasImage) {
      continue;
    }

    if (!firstUserText && role === "user") {
      firstUserText = text;
    }
    if (!firstAssistantText && role === "assistant") {
      firstAssistantText = text;
    }

    const section = document.createElement("section");
    section.setAttribute("data-chatgpt-role", role);

    const heading = document.createElement("h1");
    heading.textContent = CHATGPT_MARKDOWN_ROLE_LABELS[role];
    section.appendChild(heading);

    if (clone.childNodes.length > 0) {
      section.append(...Array.from(clone.childNodes));
    } else if (text) {
      const paragraph = document.createElement("p");
      paragraph.textContent = text;
      section.appendChild(paragraph);
    }

    article.appendChild(section);
  }

  if (article.childNodes.length === 0) {
    return null;
  }

  const titleFromDocument = (document.title || "").replace(/\s*[-|]\s*ChatGPT\s*$/i, "").trim();
  const fallbackTitle = firstUserText ? firstUserText.slice(0, 80) : "ChatGPT Conversation";
  const excerptSource = firstAssistantText || firstUserText;

  const tempContainer = document.createElement("div");
  tempContainer.innerHTML = article.innerHTML;
  tempContainer.querySelectorAll("script, style, noscript").forEach((node) => node.remove());

  const images = sanitizeContent(tempContainer as HTMLElement, url);
  const textContent = tempContainer.textContent?.trim() ?? "";
  if (!hasMeaningfulArticleContent(tempContainer, textContent)) {
    return null;
  }

  return {
    url,
    title: titleFromDocument || fallbackTitle,
    byline: "ChatGPT",
    excerpt: excerptSource ? excerptSource.slice(0, 220) : undefined,
    contentHtml: tempContainer.innerHTML,
    textContent,
    images: dedupeImages(images),
    language: document.documentElement.lang || undefined,
    fetchedAt: Date.now()
  };
}

type GeminiRoleMarker = {
  element: HTMLElement;
  role: GeminiConversationRole;
  text: string;
};

function normalizeGeminiBlockText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isGeminiUserRoleText(text: string): boolean {
  return /^你说$/i.test(text) || /^You said$/i.test(text);
}

function isGeminiAssistantRoleText(text: string): boolean {
  return /^Gemini\s*说$/i.test(text) || /^Gemini said$/i.test(text);
}

function matchGeminiRole(text: string): GeminiConversationRole | null {
  if (isGeminiUserRoleText(text)) {
    return "user";
  }
  if (isGeminiAssistantRoleText(text)) {
    return "assistant";
  }
  return null;
}

function isGeminiNoiseText(text: string): boolean {
  const exactNoisePatterns = [
    /^与 Gemini 对话$/i,
    /^Chat with Gemini$/i,
    /^Gemini$/i,
    /^升级到 Google AI(?: Plus| Pro)?$/i,
    /^Upgrade to Google AI(?: Plus| Pro)?$/i,
    /^Google AI (?:Plus| Pro)$/i,
    /^工具$/i,
    /^Tools$/i,
    /^Pro$/i
  ];
  const blockNoisePatterns = [
    /Gemini 是一款 AI 工具/i,
    /Gemini is an AI tool/i,
    /你的隐私权与 Gemini/i,
    /Your privacy & Gemini/i,
    /opens in a new window/i
  ];

  return (
    exactNoisePatterns.some((pattern) => pattern.test(text)) ||
    blockNoisePatterns.some((pattern) => pattern.test(text))
  );
}

function collectGeminiRoleMarkers(): GeminiRoleMarker[] {
  const scope = document.querySelector("main") ?? document.body;
  const rawMarkers = Array.from(
    scope.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6, p, span, div, strong, section")
  )
    .map((element) => {
      const text = normalizeGeminiBlockText(element.textContent || "");
      const role = matchGeminiRole(text);
      if (!role) {
        return null;
      }
      if (element.closest("nav, aside, footer")) {
        return null;
      }
      return { element, role, text };
    })
    .filter((marker): marker is GeminiRoleMarker => !!marker);

  const deduped = rawMarkers.filter((candidate) => {
    return !rawMarkers.some(
      (other) =>
        other !== candidate &&
        other.role === candidate.role &&
        candidate.element.contains(other.element) &&
        other.text === candidate.text
    );
  });

  deduped.sort((left, right) => {
    if (left.element === right.element) {
      return 0;
    }
    return left.element.compareDocumentPosition(right.element) & Node.DOCUMENT_POSITION_FOLLOWING
      ? -1
      : 1;
  });

  return deduped;
}

async function waitForGeminiRoleMarkers(): Promise<GeminiRoleMarker[]> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 8000) {
    const markers = collectGeminiRoleMarkers();
    if (markers.some((marker) => marker.role === "user") && markers.some((marker) => marker.role === "assistant")) {
      return markers;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return collectGeminiRoleMarkers();
}

function geminiMarkerContainsOtherTurn(
  container: HTMLElement,
  currentMarker: GeminiRoleMarker,
  markers: GeminiRoleMarker[]
): boolean {
  return markers.some((marker) => marker !== currentMarker && container.contains(marker.element));
}

function findGeminiTurnContainer(
  marker: GeminiRoleMarker,
  markers: GeminiRoleMarker[]
): HTMLElement {
  let candidate: HTMLElement | null = null;

  for (
    let current: HTMLElement | null = marker.element;
    current && current !== document.body;
    current = current.parentElement
  ) {
    const text = normalizeGeminiBlockText(current.innerText || current.textContent || "");
    const hasStructuredContent = !!current.querySelector(
      "p, pre, ul, ol, li, table, blockquote, img, h1, h2, h3, h4, h5, h6"
    );
    const containsOtherTurn = geminiMarkerContainsOtherTurn(current, marker, markers);

    if (!containsOtherTurn && (text.length >= marker.text.length + 20 || hasStructuredContent)) {
      candidate = current;
      continue;
    }

    if (containsOtherTurn && candidate) {
      break;
    }
  }

  return candidate ?? marker.element.parentElement ?? marker.element;
}

function sanitizeGeminiTurnClone(source: HTMLElement): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement;

  clone
    .querySelectorAll("button, textarea, input, select, form, nav, aside, footer, canvas, svg, audio, video")
    .forEach((node) => node.remove());

  clone.querySelectorAll<HTMLElement>("[contenteditable]").forEach((node) => {
    node.removeAttribute("contenteditable");
  });

  clone.querySelectorAll<HTMLElement>("img").forEach((img) => {
    const alt = normalizeGeminiBlockText(img.getAttribute("alt") || "");
    const src = img.getAttribute("src") || "";
    if (
      /个人资料|头像|profile photo|profile picture|avatar/i.test(alt) ||
      /googleusercontent\.com\/a\//i.test(src)
    ) {
      img.remove();
    }
  });

  const allNodes = [clone, ...Array.from(clone.querySelectorAll<HTMLElement>("*"))];
  for (const node of allNodes.reverse()) {
    if (node.closest("pre, code")) {
      continue;
    }

    const text = normalizeGeminiBlockText(node.innerText || node.textContent || "");
    if (!text) {
      continue;
    }

    const isRoleHeading = isGeminiUserRoleText(text) || isGeminiAssistantRoleText(text);
    const isExactNoise = isGeminiNoiseText(text);
    const isBlockNoise = text.length <= 260 && isGeminiNoiseText(text);

    if (isRoleHeading || isExactNoise || isBlockNoise) {
      node.remove();
    }
  }

  clone.querySelectorAll<HTMLElement>("a").forEach((link) => {
    if (isGeminiNoiseText(normalizeGeminiBlockText(link.textContent || "")) && !link.querySelector("img")) {
      link.remove();
    }
  });

  clone.querySelectorAll<HTMLElement>("div, section, article, span, p, li").forEach((node) => {
    const text = normalizeGeminiBlockText(node.innerText || node.textContent || "");
    if (!text && !node.querySelector("img, pre, code, table, ul, ol, blockquote")) {
      node.remove();
    }
  });

  const hasStructuredContent = !!clone.querySelector(
    "p, pre, ul, ol, li, table, blockquote, h1, h2, h3, h4, h5, h6, img"
  );

  if (!hasStructuredContent) {
    const text = normalizeGeminiBlockText(source.innerText || source.textContent || "");
    clone.innerHTML = "";

    const paragraphs = text
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter(
        (part) =>
          part &&
          !isGeminiNoiseText(part) &&
          !isGeminiUserRoleText(part) &&
          !isGeminiAssistantRoleText(part)
      );

    for (const paragraphText of paragraphs) {
      const paragraph = document.createElement("p");
      paragraph.textContent = paragraphText;
      clone.appendChild(paragraph);
    }
  }

  return clone;
}

async function buildGeminiConversationFromCurrentPage(url: string): Promise<ArticleData | null> {
  const markers = await waitForGeminiRoleMarkers();
  if (markers.length === 0) {
    return null;
  }

  const article = document.createElement("article");
  const seenTurnContainers = new Set<HTMLElement>();
  let firstUserText = "";
  let firstAssistantText = "";

  for (const marker of markers) {
    const container = findGeminiTurnContainer(marker, markers);
    if (seenTurnContainers.has(container)) {
      continue;
    }
    seenTurnContainers.add(container);

    const clone = sanitizeGeminiTurnClone(container);
    const text = normalizeGeminiBlockText(clone.innerText || clone.textContent || "");
    const hasImage = !!clone.querySelector("img");
    if (!text && !hasImage) {
      continue;
    }

    if (!firstUserText && marker.role === "user") {
      firstUserText = text;
    }
    if (!firstAssistantText && marker.role === "assistant") {
      firstAssistantText = text;
    }

    const section = document.createElement("section");
    section.setAttribute("data-gemini-role", marker.role);

    const heading = document.createElement("h1");
    heading.textContent = GEMINI_MARKDOWN_ROLE_LABELS[marker.role];
    section.appendChild(heading);

    if (clone.childNodes.length > 0) {
      section.append(...Array.from(clone.childNodes));
    } else if (text) {
      const paragraph = document.createElement("p");
      paragraph.textContent = text;
      section.appendChild(paragraph);
    }

    article.appendChild(section);
  }

  if (!article.childNodes.length) {
    return null;
  }

  const titleFromDocument = (document.title || "").replace(/\s*[-|]\s*Gemini\s*$/i, "").trim();
  const fallbackTitle = firstUserText ? firstUserText.slice(0, 80) : "Gemini Conversation";
  const excerptSource = firstAssistantText || firstUserText;

  const tempContainer = document.createElement("div");
  tempContainer.innerHTML = article.innerHTML;
  tempContainer.querySelectorAll("script, style, noscript").forEach((node) => node.remove());

  const images = sanitizeContent(tempContainer as HTMLElement, url);
  const textContent = tempContainer.textContent?.trim() ?? "";
  if (!hasMeaningfulArticleContent(tempContainer, textContent)) {
    return null;
  }

  return {
    url,
    title: titleFromDocument || fallbackTitle,
    byline: "Gemini",
    excerpt: excerptSource ? excerptSource.slice(0, 220) : undefined,
    contentHtml: tempContainer.innerHTML,
    textContent,
    images: dedupeImages(images),
    language: document.documentElement.lang || navigator.language || undefined,
    fetchedAt: Date.now()
  };
}

function buildGrokConversationFromSerializedPayload(
  documentRef: Document,
  sourceUrl: string,
  payload: SerializedGrokConversation
): Omit<ArticleData, "fetchedAt"> | null {
  const tempContainer = documentRef.createElement("div");
  tempContainer.innerHTML = payload.bodyHtml;
  tempContainer.querySelectorAll("script, style, noscript").forEach((node) => node.remove());

  const images = sanitizeContent(tempContainer as HTMLElement, sourceUrl);
  const textContent = tempContainer.textContent?.trim() ?? "";
  if (!hasMeaningfulArticleContent(tempContainer, textContent)) {
    return null;
  }

  return {
    url: sourceUrl,
    title: payload.title?.trim() || documentRef.title || "Grok Conversation",
    byline: "Grok",
    excerpt: payload.excerpt ?? undefined,
    contentHtml: tempContainer.innerHTML,
    textContent,
    images: dedupeImages(images),
    language: payload.language || documentRef.documentElement.lang || undefined
  };
}

function buildXLongformArticleFromSerializedPayload(
  documentRef: Document,
  sourceUrl: string,
  payload: SerializedXLongformArticle
): Omit<ArticleData, "fetchedAt"> | null {
  const articleUrl = normalizeXArticleUrl(payload.canonicalUrl ?? sourceUrl) ?? sourceUrl;
  const tempContainer = documentRef.createElement("div");
  tempContainer.innerHTML = payload.bodyHtml;
  tempContainer.querySelectorAll("script, style, noscript").forEach((node) => node.remove());

  const images = sanitizeContent(tempContainer as HTMLElement, articleUrl);
  const textContent = tempContainer.textContent?.trim() ?? "";
  if (!hasMeaningfulArticleContent(tempContainer, textContent)) {
    return null;
  }

  return {
    url: articleUrl,
    title: payload.title?.trim() || documentRef.title || "未命名文章",
    byline: payload.byline ?? undefined,
    excerpt: payload.excerpt ?? undefined,
    contentHtml: tempContainer.innerHTML,
    textContent,
    images: dedupeImages(images),
    language: payload.language || documentRef.documentElement.lang || undefined
  };
}

type GrokDomTurn = {
  role: GrokConversationRole;
  text: string;
  order: number;
  top: number;
  element: HTMLElement;
  score: number;
};

function normalizeGrokBlockText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00A0/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function isGrokUiNoiseText(text: string): boolean {
  if (!text) {
    return true;
  }

  return [
    /^分享$/i,
    /^share$/i,
    /^编辑$/i,
    /^edit$/i,
    /^复制$/i,
    /^copy$/i,
    /^重试$/i,
    /^retry$/i,
    /^重新生成$/i,
    /^regenerate$/i,
    /^搜索$/i,
    /^search$/i,
    /^语音$/i,
    /^voice$/i,
    /^expert$/i,
    /^deepsearch$/i,
    /^grok$/i
  ].some((pattern) => pattern.test(text));
}

function isGrokAuxiliaryTurnText(text: string): boolean {
  const normalized = normalizeGrokBlockText(text);
  if (!normalized) {
    return true;
  }

  return [
    /^思考了\s*\d+(?:\.\d+)?\s*(?:ms|s|m|h|秒|分钟|分|小时)?$/i,
    /^thought\s+for\s+\d+(?:\.\d+)?\s*(?:ms|s|m|h|seconds?|minutes?|hours?)$/i,
    /^searching(?:\s+the\s+web)?$/i,
    /^搜索中$/i,
    /^\d+\s+sources?$/i,
    /^sources?$/i
  ].some((pattern) => pattern.test(normalized));
}

function isLikelyGrokSourcesBlock(element: HTMLElement, rawText?: string): boolean {
  const text = rawText ? normalizeGrokBlockText(rawText) : normalizeGrokBlockText(element.innerText || element.textContent || "");
  if (!text) {
    return false;
  }

  if (/^\d+\s+sources?$/i.test(text)) {
    return true;
  }

  const imageCount = element.querySelectorAll("img").length;
  const linkCount = element.querySelectorAll("a").length;
  return imageCount >= 2 && linkCount <= imageCount + 2 && text.length <= 120 && /sources?/i.test(text);
}

function countGrokUrls(text: string): number {
  return (text.match(/https?:\/\/\S+/gi) ?? []).length;
}

function looksLikeGrokPromptText(text: string): boolean {
  const normalized = normalizeGrokBlockText(text);
  if (!normalized || isGrokUiNoiseText(normalized) || isGrokAuxiliaryTurnText(normalized)) {
    return false;
  }

  const lineCount = normalized.split("\n").filter(Boolean).length;
  const questionCount = (normalized.match(/[?？]/g) ?? []).length;
  const urlCount = countGrokUrls(normalized);
  const hasPromptStart =
    /^(请你|请帮|帮我|写成|写一篇|根据|基于|估算|解释|分析|总结|翻译|改写|润色|列出|搜索|搜一下|查一下|为什么|怎么|如何|能否|可否|可以|所以|那|write\b|rewrite\b|summari[sz]e\b|translate\b|analy[sz]e\b|explain\b|estimate\b|help me\b|can you\b|could you\b|would you\b|why\b|what\b|how\b|please\b)/iu.test(
      normalized
    );
  const hasPromptConstraint =
    /(禁止使用|使用.*风格|技术博客|微信公众号|根据以下|基于以下|给我|帮我|写成|整理成|估算一下|解释一下|总结一下|改写成|translate|rewrite|summari[sz]e|explain|estimate)/iu.test(
      normalized
    );
  const hasPromptEnding = /[?？]\s*$/.test(normalized);

  return lineCount <= 12 && (hasPromptEnding || questionCount > 0 || hasPromptStart || (urlCount > 0 && hasPromptConstraint));
}

function looksLikeGrokAnswerText(text: string, structuredCount = 0): boolean {
  const normalized = normalizeGrokBlockText(text);
  if (!normalized || isGrokAuxiliaryTurnText(normalized)) {
    return false;
  }

  const paragraphCount = normalized.split(/\n{2,}/).filter(Boolean).length;
  const lineCount = normalized.split("\n").filter(Boolean).length;
  const hasList = /(?:^|\n)\s*(?:[-*•]|\d+\.)\s+/m.test(normalized);
  const hasTable = /\|.+\|/.test(normalized);

  return structuredCount > 0 || hasList || hasTable || paragraphCount >= 2 || (lineCount >= 3 && normalized.length >= 220);
}

function normalizeGrokTurnSequence<T extends { role: GrokConversationRole; text: string }>(turns: T[]): T[] {
  const adjusted = turns.map((turn) => ({ ...turn }));

  for (const [index, turn] of adjusted.entries()) {
    const promptLike = looksLikeGrokPromptText(turn.text);
    const answerLike = looksLikeGrokAnswerText(turn.text);
    if (!(turn.role === "assistant" && promptLike && !answerLike)) {
      continue;
    }

    const previousUsers = adjusted.slice(0, index).filter((candidate) => candidate.role === "user").length;
    const next = adjusted[index + 1];
    if (index === 0 || previousUsers === 0 || (next && next.role === "assistant")) {
      turn.role = "user";
    }
  }

  return adjusted.filter(
    (turn, index, list) => list.findIndex((candidate) => candidate.role === turn.role && candidate.text === turn.text) === index
  );
}

function hasCompleteGrokConversation<T extends { role: GrokConversationRole }>(turns: T[]): boolean {
  return turns.length >= 2 && new Set(turns.map((turn) => turn.role)).size === 2;
}

function appendPlainTextBlocks(container: HTMLElement, text: string): void {
  const blocks = text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      continue;
    }

    if (lines.every((line) => /^[-*]\s+/.test(line))) {
      const list = document.createElement("ul");
      for (const line of lines) {
        const li = document.createElement("li");
        li.textContent = line.replace(/^[-*]\s+/, "");
        list.appendChild(li);
      }
      container.appendChild(list);
      continue;
    }

    if (lines.every((line) => /^\d+\.\s+/.test(line))) {
      const list = document.createElement("ol");
      for (const line of lines) {
        const li = document.createElement("li");
        li.textContent = line.replace(/^\d+\.\s+/, "");
        list.appendChild(li);
      }
      container.appendChild(list);
      continue;
    }

    const paragraph = document.createElement("p");
    paragraph.textContent = lines.join(" ");
    container.appendChild(paragraph);
  }
}

function extractGrokDomTurns(scope: ParentNode = document.querySelector("main") ?? document.body): GrokDomTurn[] {
  const scopeRoot = scope instanceof HTMLElement ? scope : document.body;
  const scopeRect = scopeRoot.getBoundingClientRect();
  const scopeWidth = Math.max(scopeRect.width, 1);
  const rawCandidates = Array.from(scopeRoot.querySelectorAll<HTMLElement>("article, section, div"));

  const candidates = rawCandidates
    .map((element, index) => {
      if (element.closest("nav, aside, footer, form, button")) {
        return null;
      }

      const rect = element.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 18) {
        return null;
      }

      const text = normalizeGrokBlockText(element.innerText || element.textContent || "");
      if (!text || isGrokUiNoiseText(text) || isGrokAuxiliaryTurnText(text) || isLikelyGrokSourcesBlock(element, text)) {
        return null;
      }

      const structuredCount = element.querySelectorAll("p, pre, ul, ol, li, table, blockquote, img").length;
      const promptLike = looksLikeGrokPromptText(text);
      const answerLike = looksLikeGrokAnswerText(text, structuredCount);
      const leftOffset = rect.left - scopeRect.left;
      const rightOffset = scopeRect.right - rect.right;
      const widthRatio = rect.width / scopeWidth;

      let userScore = 0;
      let assistantScore = 0;

      if (promptLike) {
        userScore += 5;
      }
      if (answerLike) {
        assistantScore += 4;
      }
      if (rightOffset < leftOffset) {
        userScore += 3;
      }
      if (leftOffset < rightOffset) {
        assistantScore += 2;
      }
      if (widthRatio <= 0.78) {
        userScore += 1;
      }
      if (widthRatio >= 0.36) {
        assistantScore += 1;
      }
      if (structuredCount > 0) {
        assistantScore += 2;
      }
      if (countGrokUrls(text) > 0 && promptLike) {
        userScore += 1;
      }

      const role: GrokConversationRole | null =
        userScore >= assistantScore + 2 ? "user" : assistantScore >= userScore + 2 ? "assistant" : null;

      if (!role) {
        return null;
      }

      return {
        element,
        role,
        text,
        top: rect.top + window.scrollY,
        order: index,
        score: text.length + structuredCount * 180
      };
    })
    .filter((candidate): candidate is GrokDomTurn => !!candidate);

  const minimalCandidates = candidates.filter((candidate) => {
    return !candidates.some((other) => {
      if (other === candidate) {
        return false;
      }

      if (!candidate.element.contains(other.element)) {
        return false;
      }

      if (other.role !== candidate.role && other.text.length >= 8) {
        return true;
      }

      if (other.role !== candidate.role) {
        return false;
      }

      return other.text.length >= candidate.text.length * 0.65 && other.score >= candidate.score * 0.75;
    });
  });

  const ordered = minimalCandidates
    .sort((left, right) =>
      left.top !== right.top ? left.top - right.top : left.text.length !== right.text.length ? left.text.length - right.text.length : left.order - right.order
    )
    .filter((candidate, index, list) => {
      return list.findIndex((other) => other.role === candidate.role && other.text === candidate.text) === index;
    });

  const merged: GrokDomTurn[] = [];
  for (const candidate of ordered) {
    if (
      merged.some((turn) =>
        turn.role === candidate.role &&
        (turn.element.contains(candidate.element) || candidate.element.contains(turn.element))
      )
    ) {
      continue;
    }

    const last = merged[merged.length - 1];
    if (last && last.role === candidate.role && candidate.top - last.top < 120) {
      continue;
    }

    merged.push(candidate);
  }

  return normalizeGrokTurnSequence(merged);
}

async function waitForGrokDomTurns(): Promise<GrokDomTurn[]> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 8000) {
    const turns = extractGrokDomTurns();
    if (hasCompleteGrokConversation(turns)) {
      return turns;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return extractGrokDomTurns();
}

function sanitizeGrokTurnClone(source: HTMLElement): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll("button, textarea, input, select, form, nav, aside, footer, canvas, svg, audio, video")
    .forEach((node) => node.remove());

  clone
    .querySelectorAll<HTMLImageElement>('img[src*="google.com/s2/favicons"], img[src*="www.google.com/s2/favicons"]')
    .forEach((node) => node.remove());

  clone.querySelectorAll<HTMLElement>("[contenteditable]").forEach((node) => {
    node.removeAttribute("contenteditable");
  });

  const allNodes = [clone, ...Array.from(clone.querySelectorAll<HTMLElement>("*"))];
  for (const node of allNodes.reverse()) {
    if (node.closest("pre, code, table")) {
      continue;
    }

    const text = normalizeGrokBlockText(node.innerText || node.textContent || "");
    if (!text) {
      continue;
    }

    if ((text.length <= 40 && isGrokUiNoiseText(text) && !node.querySelector("img")) || isGrokAuxiliaryTurnText(text) || isLikelyGrokSourcesBlock(node, text)) {
      node.remove();
    }
  }

  clone.querySelectorAll<HTMLElement>("div, section, article, span, p, li").forEach((node) => {
    const text = normalizeGrokBlockText(node.innerText || node.textContent || "");
    if ((!text || isGrokAuxiliaryTurnText(text) || isLikelyGrokSourcesBlock(node, text)) && !node.querySelector("img, pre, code, table, ul, ol, blockquote")) {
      node.remove();
    }
  });

  return clone;
}

async function buildGrokConversationFromCurrentPage(url: string): Promise<ArticleData | null> {
  const turns = normalizeGrokTurnSequence(await waitForGrokDomTurns());
  if (turns.length === 0 || !hasCompleteGrokConversation(turns)) {
    return null;
  }

  const article = document.createElement("article");
  let firstUserText = "";
  let firstAssistantText = "";

  for (const turn of turns) {
    const clone = sanitizeGrokTurnClone(turn.element);
    const text = normalizeGrokBlockText(clone.innerText || clone.textContent || "");
    const hasImage = !!clone.querySelector("img");

    if (!text && !hasImage) {
      continue;
    }

    if (!firstUserText && turn.role === "user") {
      firstUserText = turn.text;
    }
    if (!firstAssistantText && turn.role === "assistant") {
      firstAssistantText = turn.text;
    }

    const section = document.createElement("section");
    section.setAttribute("data-grok-role", turn.role);

    const heading = document.createElement("h1");
    heading.textContent = GROK_MARKDOWN_ROLE_LABELS[turn.role];
    section.appendChild(heading);

    if (clone.childNodes.length > 0) {
      section.append(...Array.from(clone.childNodes));
    } else {
      appendPlainTextBlocks(section, turn.text);
    }

    article.appendChild(section);
  }

  if (!article.childNodes.length) {
    return null;
  }

  const titleFromDocument = (document.title || "").replace(/\s*[-|]\s*(?:Grok|xAI)\s*$/i, "").trim();
  const fallbackTitle = firstUserText ? firstUserText.slice(0, 80) : "Grok Conversation";
  const excerptSource = firstAssistantText || firstUserText;

  const tempContainer = document.createElement("div");
  tempContainer.innerHTML = article.innerHTML;
  tempContainer.querySelectorAll("script, style, noscript").forEach((node) => node.remove());

  const images = sanitizeContent(tempContainer as HTMLElement, url);
  const textContent = tempContainer.textContent?.trim() ?? "";
  if (!hasMeaningfulArticleContent(tempContainer, textContent)) {
    return null;
  }

  return {
    url,
    title: titleFromDocument || fallbackTitle,
    byline: "Grok",
    excerpt: excerptSource ? excerptSource.slice(0, 220) : undefined,
    contentHtml: tempContainer.innerHTML,
    textContent,
    images: dedupeImages(images),
    language: document.documentElement.lang || navigator.language || undefined,
    fetchedAt: Date.now()
  };
}

function scoreContentCandidate(element: Element): number {
  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("script, style, noscript, svg, form, input, textarea, select, button, nav, footer, aside").forEach(node => node.remove());

  const text = normalizeExtractedText(clone.textContent ?? "");
  const textLength = text.length;
  if (textLength < 80) {
    return Number.NEGATIVE_INFINITY;
  }

  if (isLikelyRecommendationBlock(clone, text)) {
    return Number.NEGATIVE_INFINITY;
  }

   if (
    /Discussion about this post/i.test(text) ||
    /Ready for more\?/i.test(text) ||
    /TopLatestDiscussions/i.test(text) ||
    /CommentsRestacks/i.test(text)
  ) {
    return Number.NEGATIVE_INFINITY;
  }

  const paragraphCount = clone.querySelectorAll("p").length;
  const listCount = clone.querySelectorAll("li").length;
  const quoteCount = clone.querySelectorAll("blockquote").length;
  const codeBlockCount = clone.querySelectorAll("pre").length;
  const headingCount = clone.querySelectorAll("h2, h3, h4, h5, h6").length;
  const imageCount = clone.querySelectorAll("img").length;
  const linkCount = clone.querySelectorAll("a").length;
  const buttonCount = clone.querySelectorAll("button").length;
  const noiseHits = countMatchingPatterns(STRUCTURAL_NOISE_PATTERNS, text);

  let score = Math.min(textLength, 12000);
  score += paragraphCount * 260;
  score += listCount * 80;
  score += quoteCount * 140;
  score += codeBlockCount * 140;
  score += headingCount * 110;
  score += imageCount * 30;
  score -= linkCount * 6;
  score -= buttonCount * 100;
  score -= noiseHits * 700;

  if (paragraphCount === 0 && listCount === 0 && quoteCount === 0 && codeBlockCount === 0) {
    score -= 800;
  }

  if (paragraphCount < 2 && textLength < 1200) {
    score -= 500;
  }

  const className = element.getAttribute("class")?.toLowerCase() ?? "";
  const id = element.getAttribute("id")?.toLowerCase() ?? "";
  const marker = `${className} ${id}`;

  if (/(content|body|article|post|markup|prose|story)/.test(marker)) {
    score += 140;
  }

  if (/(header|hero|meta|author|toolbar|sidebar|footer|related|recommend)/.test(marker)) {
    score -= 220;
  }

  if (/(comment|discussion|reply|restack)/.test(marker)) {
    score -= 1200;
  }

  if (noiseHits >= 2) {
    score -= 1600;
  }

  if (element.tagName.toLowerCase() === "article") {
    score += 120;
  }

  if (element.tagName.toLowerCase() === "main") {
    score -= 80;
  }

  return score;
}

function findBestContentContainer(documentRef: Document): Element | null {
  const selectors = getPreferredContentSelectors(documentRef.baseURI || documentRef.URL);

  const seen = new Set<Element>();
  const candidates: Array<{ element: Element; score: number }> = [];

  for (const selector of selectors) {
    const elements = Array.from(documentRef.querySelectorAll(selector));
    for (const element of elements) {
      if (seen.has(element)) {
        continue;
      }

      seen.add(element);
      const score = scoreContentCandidate(element);
      if (Number.isFinite(score)) {
        candidates.push({ element, score });
      }
    }
  }

  candidates.sort((left, right) => right.score - left.score);
  return candidates[0]?.element ?? null;
}

function hasMeaningfulArticleContent(container: ParentNode, text: string, sourceUrl?: string): boolean {
  const normalizedText = normalizeExtractedText(text);
  if (normalizedText.length < 180) {
    return false;
  }

  if (isLikelyRecommendationBlock(container, normalizedText)) {
    return false;
  }

  const paragraphCount = container.querySelectorAll("p").length;
  const listCount = container.querySelectorAll("li").length;
  const quoteCount = container.querySelectorAll("blockquote").length;
  const codeBlockCount = container.querySelectorAll("pre").length;
  const blockCount = paragraphCount + listCount + quoteCount + codeBlockCount;
  const linkCount = container.querySelectorAll("a").length;
  const sentenceCount = normalizedText
    .split(/[.!?。！？]+/u)
    .map(segment => segment.trim())
    .filter(Boolean).length;
  const noiseHits = countMatchingPatterns(STRUCTURAL_NOISE_PATTERNS, normalizedText);

  if (noiseHits >= 3) {
    return false;
  }

  if (noiseHits >= 2 && paragraphCount < 5) {
    return false;
  }

  if (linkCount > Math.max(12, paragraphCount * 6) && paragraphCount < 4) {
    return false;
  }

  if (sourceUrl && isTelegraphUrl(sourceUrl) && noiseHits >= 1 && paragraphCount < 6) {
    return false;
  }

  if (paragraphCount >= 3 && sentenceCount >= 4) {
    return true;
  }

  if ((paragraphCount >= 2 || blockCount >= 3) && sentenceCount >= 8 && noiseHits === 0) {
    return true;
  }

  return normalizedText.length >= 1800 && sentenceCount >= 12 && noiseHits === 0;
}

function parseSrcset(srcset: string): Array<{ url: string; width?: number; density?: number }> {
  const candidates: Array<{ url: string; width?: number; density?: number }> = [];
  const candidatePattern = /(\S[\s\S]*?\S)\s+(\d+w|\d+(?:\.\d+)?x)(?:\s*,\s*|$)/g;

  for (const match of srcset.matchAll(candidatePattern)) {
    const url = match[1]?.trim();
    const descriptor = match[2]?.trim();
    if (!url || !descriptor) {
      continue;
    }

    const widthMatch = descriptor.match(/^(\d+)w$/);
    if (widthMatch) {
      candidates.push({ url, width: parseInt(widthMatch[1], 10) });
      continue;
    }

    const densityMatch = descriptor.match(/^(\d+(?:\.\d+)?)x$/);
    if (densityMatch) {
      candidates.push({ url, density: parseFloat(densityMatch[1]) });
      continue;
    }

    candidates.push({ url });
  }

  if (candidates.length > 0) {
    return candidates;
  }

  const fallback = srcset.trim();
  return fallback ? [{ url: fallback }] : [];
}

function sanitizeContent(container: HTMLElement, baseUrl: string): ImageAsset[] {
  if (isTelegraphUrl(baseUrl)) {
    stripTelegraphNoise(container);
  }

  const images: ImageAsset[] = [];
  const elements = Array.from(container.querySelectorAll("*"));

  // 第一步：处理 picture 元素的 source 标签，转换为 img 标签
  container.querySelectorAll("picture").forEach(picture => {
    const sources = Array.from(picture.querySelectorAll("source"));
    for (const source of sources) {
      const srcset = source.getAttribute("srcset");
      const media = source.getAttribute("media");
      if (srcset) {
        // 创建临时的 img 元素以保持一致的处理逻辑
        const img = container.ownerDocument.createElement("img");
        img.setAttribute("srcset", srcset);
        if (media) img.setAttribute("data-media", media);
        // 将 img 插入到 picture 的最后
        picture.appendChild(img);
      }
    }
  });

  for (const el of elements) {
    if (el instanceof HTMLElement && (isLikelyAd(el) || isNoiseBlock(el))) {
      el.remove();
      continue;
    }

    if (el instanceof HTMLAnchorElement) {
      el.referrerPolicy = "no-referrer";
      el.rel = "noreferrer noopener";
      el.href = absolutifyUrl(el.href, baseUrl);
    }

    if (el instanceof HTMLImageElement) {
      // 检查是否在包含"广告"的 figure 标签内
      const figureEl = el.closest("figure");
      if (figureEl?.innerText.replace(/\s+/g, "").includes("广告")) {
        el.remove();
        continue;
      }

      // 检查是否是 Lazy Loaded 图片
      // 使用增强版的图片源获取方法
      let source = getImageSource(el, baseUrl);

      // 如果还是没有找到源，尝试从父元素或相邻元素寻找
      if (!source) {
        // 尝试从父标签获取 background-image
        const parent = el.parentElement;
        if (parent) {
          const parentStyle = parent.getAttribute("style");
          if (parentStyle) {
            const bgMatch = parentStyle.match(/background-image:\s*url\(['"]?([^'")]+)['"]?\)/i);
            if (bgMatch && bgMatch[1]) {
              source = absolutifyUrl(bgMatch[1], baseUrl);
            }
          }
        }
      }

      // 如果还是没有找到源，检查是否有 src 但被过滤掉了
      if (!source) {
        const rawSrc = el.getAttribute("src");
        if (rawSrc) {
          // 尝试直接使用原始 src（即使是看起来像占位符的值）
          const resolved = absolutifyUrl(rawSrc, baseUrl);
          // 排除明显的占位符
          const placeholders = ["placeholder", "blank", "transparent", "1x1", "pixel", "spacer"];
          const isPlaceholder = placeholders.some(p => resolved.toLowerCase().includes(p));
          if (!isPlaceholder && resolved.length > 10) {
            source = resolved;
          }
        }
      }

      if (!source) {
        // 如果还是无法获取图片源，保留图片但标记为无效
        // 而不是直接删除，这样可以在后续处理中保留结构
        console.warn("无法解析图片源:", el.outerHTML.slice(0, 200));
        el.remove();
        continue;
      }

      // 清理微信图片 URL 中的水印/追踪参数，然后通过代理绕过防盗链
      source = cleanWeChatImageUrl(source);
      source = proxyWeChatImageUrl(source);
      el.src = source;
      el.removeAttribute("srcset");
      el.removeAttribute("data-src");
      el.removeAttribute("data-original");
      el.removeAttribute("data-actualsrc");
      el.removeAttribute("data-url");
      el.removeAttribute("data-lazy-src");
      el.removeAttribute("data-srcset");
      el.removeAttribute("data-medium");
      el.removeAttribute("data-large");
      el.removeAttribute("data-thumb");
      el.removeAttribute("data-image");
      el.removeAttribute("data-file");
      el.removeAttribute("data-link");

      images.push({
        url: source,
        alt: el.alt || undefined
      });

      const altCaption = el.closest("figure")?.querySelector("figcaption");
      if (altCaption && !el.alt) {
        el.alt = altCaption.textContent?.trim() ?? "";
      }
    }

    if (el instanceof HTMLDivElement && el.querySelector("iframe")) {
      el.remove();
    }
  }

  return images;
}

/**
 * 从指定标签页获取页面内容
 * 通过注入脚本获取已加载页面的完整 DOM，适用于需要登录或动态加载的网站
 */
async function fetchArticleFromTab(tabId: number, url: string): Promise<ArticleData> {
  try {
    // 对于微信公众号文章，通过原始 HTTP 请求获取未被 JS 修改的图片 URL。
    // 微信的页面 JS 会在浏览器中将 data-src 中的图片路径替换为完全不同的
    // 带水印版本（不同的 CDN 路径），因此从 DOM 中读取的 data-src 已经不是原始值。
    // 直接 fetch 原始 HTML 可以拿到未被修改的 data-src，从而获取无水印图片。
    const isWeChatArticle = (() => {
      try {
        return new URL(url).hostname === "mp.weixin.qq.com";
      } catch {
        return false;
      }
    })();

    let rawWeChatImageUrls: string[] = [];
    if (isWeChatArticle) {
      try {
        const rawResults = await chrome.scripting.executeScript({
          target: { tabId },
          func: async () => {
            try {
              const resp = await fetch(location.href, { cache: "no-store" });
              if (!resp.ok) return [];
              const html = await resp.text();
              const rawDoc = new DOMParser().parseFromString(html, "text/html");
              const contentEl = rawDoc.querySelector("#js_content") || rawDoc.querySelector(".rich_media_content");
              if (!contentEl) return [];
              const imgs = contentEl.querySelectorAll("img[data-src]");
              const urls: string[] = [];
              imgs.forEach(img => {
                const ds = img.getAttribute("data-src");
                if (ds && (ds.includes("mmbiz.qpic.cn") || ds.includes("mmbiz.qlogo.cn"))) {
                  urls.push(ds);
                }
              });
              return urls;
            } catch {
              return [];
            }
          }
        });
        rawWeChatImageUrls = (rawResults?.[0]?.result as string[] | undefined) ?? [];
        console.log(`从微信原始 HTML 提取到 ${rawWeChatImageUrls.length} 个原始图片 URL`);
      } catch (error) {
        console.warn("获取微信原始图片 URL 失败:", error);
      }
    }

    // 等待一小段时间让图片完全加载（针对懒加载图片）
    await new Promise(resolve => setTimeout(resolve, 1000));

    if (isXLongformUrl(url)) {
      const xResults = await chrome.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        func: extractXLongformPayloadInPage
      } as any);

      const xPayload = xResults?.[0]?.result as SerializedXLongformArticle | null | undefined;
      if (xPayload?.bodyHtml) {
        const xDoc = new DOMParser().parseFromString("<!DOCTYPE html><html><head></head><body></body></html>", "text/html");
        const xArticle = buildXLongformArticleFromSerializedPayload(xDoc, url, xPayload);
        if (xArticle) {
          console.log(`从 X 长文页面提取正文：${xArticle.images.length} 张图片，${xArticle.textContent.length} 字符`);
          return {
            ...xArticle,
            fetchedAt: Date.now()
          };
        }
      }
    }

    const isSubstackWrapperUrl = (() => {
      try {
        const parsed = new URL(url);
        return parsed.hostname === "substack.com" && parsed.pathname.startsWith("/home/post/");
      } catch {
        return false;
      }
    })();

    if (isSubstackWrapperUrl) {
      const runtimeResults = await chrome.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        func: () => {
          const postIdMatch = location.pathname.match(/\/home\/post\/p-(\d+)/);
          const targetPostId = postIdMatch ? Number(postIdMatch[1]) : null;

          const bylineFromEntries = (entries: unknown): string | undefined => {
            if (!Array.isArray(entries)) {
              return undefined;
            }

            const names = entries
              .map(entry => (entry && typeof entry === "object" && "name" in entry ? (entry as { name?: unknown }).name : undefined))
              .filter((name): name is string => typeof name === "string" && name.trim().length > 0);

            return names.length ? names.join(", ") : undefined;
          };

          const toPayload = (candidate: Record<string, unknown>, post: Record<string, unknown>) => {
            const bodyHtml = typeof post.body_html === "string" ? post.body_html : null;
            if (!bodyHtml) {
              return null;
            }

            const postId = typeof post.id === "number" ? post.id : typeof post.post_id === "number" ? post.post_id : null;
            if (targetPostId && postId && postId !== targetPostId) {
              return null;
            }

            const canonicalUrl =
              (typeof post.canonical_url === "string" ? post.canonical_url : null) ||
              (typeof candidate.canonicalUrl === "string" ? candidate.canonicalUrl : null) ||
              (typeof candidate.ogUrl === "string" ? candidate.ogUrl : null);

            const publishedBylines =
              (Array.isArray(candidate.publishedBylines) ? candidate.publishedBylines : null) ||
              (Array.isArray(post.publishedBylines) ? post.publishedBylines : null);

            return {
              title: typeof post.title === "string" ? post.title : undefined,
              excerpt:
                (typeof post.subtitle === "string" ? post.subtitle : null) ||
                (typeof post.description === "string" ? post.description : null) ||
                (typeof post.truncated_body_text === "string" ? post.truncated_body_text : null),
              canonicalUrl,
              byline: bylineFromEntries(publishedBylines),
              bodyHtml
            };
          };

          const roots: Array<unknown> = [];
          const explicitRootNames = [
            "_preloads",
            "__NEXT_DATA__",
            "__INITIAL_STATE__",
            "__APOLLO_STATE__",
            "__REMIX_CONTEXT__",
            "__remixContext",
            "__NUXT__",
            "__data"
          ];

          const windowRecord = window as unknown as Record<string, unknown>;

          for (const name of explicitRootNames) {
            const value = windowRecord[name];
            if (value != null) {
              roots.push(value);
            }
          }

          for (const name of Object.getOwnPropertyNames(window)) {
            if (!/(preload|state|store|data|cache|router|post|publication|apollo|redux|query|relay)/i.test(name)) {
              continue;
            }
            try {
              const value = windowRecord[name];
              if (value != null) {
                roots.push(value);
              }
            } catch {
              // Ignore inaccessible properties.
            }
          }

          const queue = roots.map(value => ({ value, depth: 0 }));
          const seen = new WeakSet<object>();
          let visited = 0;

          while (queue.length > 0 && visited < 5000) {
            const current = queue.shift();
            if (!current) {
              break;
            }

            const { value, depth } = current;
            if (!value || typeof value !== "object") {
              continue;
            }

            if (seen.has(value)) {
              continue;
            }
            seen.add(value);
            visited += 1;

            const record = value as Record<string, unknown>;
            const directPayload = toPayload(record, record);
            if (directPayload) {
              return directPayload;
            }

            const nestedPost = record.post;
            if (nestedPost && typeof nestedPost === "object") {
              const nestedPayload = toPayload(record, nestedPost as Record<string, unknown>);
              if (nestedPayload) {
                return nestedPayload;
              }
            }

            if (depth >= 6) {
              continue;
            }

            const children = Array.isArray(value) ? value.slice(0, 100) : Object.values(record).slice(0, 100);

            for (const child of children) {
              if (child && typeof child === "object") {
                queue.push({ value: child, depth: depth + 1 });
              }
            }
          }

          return null;
        }
      } as any);

      const runtimeArticle = runtimeResults?.[0]?.result as SerializedSubstackRuntimeArticle | null | undefined;
      if (runtimeArticle?.bodyHtml) {
        const runtimeDoc = new DOMParser().parseFromString("<!DOCTYPE html><html><head></head><body></body></html>", "text/html");
        const articleFromRuntime = buildSubstackArticleFromSerializedPayload(runtimeDoc, url, runtimeArticle);
        if (articleFromRuntime) {
          console.log(`从 Substack 运行时状态提取正文：${articleFromRuntime.images.length} 张图片，${articleFromRuntime.textContent.length} 字符`);
          return {
            ...articleFromRuntime,
            fetchedAt: Date.now()
          };
        }
      }
    }

    if (isGrokConversationUrl(url)) {
      const grokResults = await chrome.scripting.executeScript({
        target: { tabId },
        args: [GROK_MARKDOWN_ROLE_LABELS.user, GROK_MARKDOWN_ROLE_LABELS.assistant, "Grok Conversation"],
        func: async (userRoleLabel: string, assistantRoleLabel: string, fallbackConversationTitle: string) => {
          type ConversationRole = "user" | "assistant";
          type GrokTurn = {
            role: ConversationRole;
            text: string;
            order: number;
            top: number;
            element: HTMLElement;
            score: number;
          };

          const normalizeText = (value: string | null | undefined) =>
            (value ?? "").replace(/\r\n?/g, "\n").replace(/\u00A0/g, " ").replace(/[ \t]+/g, " ").trim();

          const isUiNoiseText = (text: string) => {
            if (!text) {
              return true;
            }

            return [
              /^分享$/i,
              /^share$/i,
              /^编辑$/i,
              /^edit$/i,
              /^复制$/i,
              /^copy$/i,
              /^重试$/i,
              /^retry$/i,
              /^重新生成$/i,
              /^regenerate$/i,
              /^搜索$/i,
              /^search$/i,
              /^语音$/i,
              /^voice$/i,
              /^expert$/i,
              /^deepsearch$/i,
              /^grok$/i
            ].some((pattern) => pattern.test(text));
          };

          const isAuxiliaryTurnText = (text: string) => {
            const normalized = normalizeText(text);
            if (!normalized) {
              return true;
            }

            return [
              /^思考了\s*\d+(?:\.\d+)?\s*(?:ms|s|m|h|秒|分钟|分|小时)?$/i,
              /^thought\s+for\s+\d+(?:\.\d+)?\s*(?:ms|s|m|h|seconds?|minutes?|hours?)$/i,
              /^searching(?:\s+the\s+web)?$/i,
              /^搜索中$/i,
              /^\d+\s+sources?$/i,
              /^sources?$/i
            ].some((pattern) => pattern.test(normalized));
          };

          const isLikelySourcesBlock = (element: HTMLElement, rawText?: string) => {
            const text = rawText ? normalizeText(rawText) : normalizeText(element.innerText || element.textContent);
            if (!text) {
              return false;
            }

            if (/^\d+\s+sources?$/i.test(text)) {
              return true;
            }

            const imageCount = element.querySelectorAll("img").length;
            const linkCount = element.querySelectorAll("a").length;
            return imageCount >= 2 && linkCount <= imageCount + 2 && text.length <= 120 && /sources?/i.test(text);
          };

          const countUrls = (text: string) => (text.match(/https?:\/\/\S+/gi) ?? []).length;

          const looksLikePromptText = (text: string) => {
            const normalized = normalizeText(text);
            if (!normalized || isUiNoiseText(normalized) || isAuxiliaryTurnText(normalized)) {
              return false;
            }

            const lineCount = normalized.split("\n").filter(Boolean).length;
            const questionCount = (normalized.match(/[?？]/g) ?? []).length;
            const urlCount = countUrls(normalized);
            const hasPromptStart =
              /^(请你|请帮|帮我|写成|写一篇|根据|基于|估算|解释|分析|总结|翻译|改写|润色|列出|搜索|搜一下|查一下|为什么|怎么|如何|能否|可否|可以|所以|那|write\b|rewrite\b|summari[sz]e\b|translate\b|analy[sz]e\b|explain\b|estimate\b|help me\b|can you\b|could you\b|would you\b|why\b|what\b|how\b|please\b)/iu.test(
                normalized
              );
            const hasPromptConstraint =
              /(禁止使用|使用.*风格|技术博客|微信公众号|根据以下|基于以下|给我|帮我|写成|整理成|估算一下|解释一下|总结一下|改写成|translate|rewrite|summari[sz]e|explain|estimate)/iu.test(
                normalized
              );
            const hasPromptEnding = /[?？]\s*$/.test(normalized);

            return lineCount <= 12 && (hasPromptEnding || questionCount > 0 || hasPromptStart || (urlCount > 0 && hasPromptConstraint));
          };

          const looksLikeAnswerText = (text: string, structuredCount = 0) => {
            const normalized = normalizeText(text);
            if (!normalized || isAuxiliaryTurnText(normalized)) {
              return false;
            }

            const paragraphCount = normalized.split(/\n{2,}/).filter(Boolean).length;
            const lineCount = normalized.split("\n").filter(Boolean).length;
            const hasList = /(?:^|\n)\s*(?:[-*•]|\d+\.)\s+/m.test(normalized);
            const hasTable = /\|.+\|/.test(normalized);

            return (
              structuredCount > 0 ||
              hasList ||
              hasTable ||
              paragraphCount >= 2 ||
              (lineCount >= 3 && normalized.length >= 220)
            );
          };

          const normalizeTurnSequence = (turns: GrokTurn[]) => {
            const adjusted = turns.map((turn) => ({ ...turn }));

            for (const [index, turn] of adjusted.entries()) {
              const promptLike = looksLikePromptText(turn.text);
              const answerLike = looksLikeAnswerText(turn.text);
              if (!(turn.role === "assistant" && promptLike && !answerLike)) {
                continue;
              }

              const previousUsers = adjusted.slice(0, index).filter((candidate) => candidate.role === "user").length;
              const next = adjusted[index + 1];
              if (index === 0 || previousUsers === 0 || (next && next.role === "assistant")) {
                turn.role = "user";
              }
            }

            return adjusted.filter(
              (turn, index, list) => list.findIndex((candidate) => candidate.role === turn.role && candidate.text === turn.text) === index
            );
          };

          const hasCompleteConversation = (turns: GrokTurn[]) => {
            return turns.length >= 2 && new Set(turns.map((turn) => turn.role)).size === 2;
          };

          const extractDomTurns = (): GrokTurn[] => {
            const scope = document.querySelector("main") ?? document.body;
            const scopeRect = scope.getBoundingClientRect();
            const scopeWidth = Math.max(scopeRect.width, 1);
            const rawCandidates = Array.from(scope.querySelectorAll<HTMLElement>("article, section, div"));

            const candidates = rawCandidates
              .map((element, index) => {
                if (element.closest("nav, aside, footer, form, button")) {
                  return null;
                }

                const rect = element.getBoundingClientRect();
                if (rect.width < 120 || rect.height < 18) {
                  return null;
                }

                const text = normalizeText(element.innerText || element.textContent);
                if (!text || isUiNoiseText(text) || isAuxiliaryTurnText(text) || isLikelySourcesBlock(element, text)) {
                  return null;
                }

                const structuredCount = element.querySelectorAll("p, pre, ul, ol, li, table, blockquote, img").length;
                const promptLike = looksLikePromptText(text);
                const answerLike = looksLikeAnswerText(text, structuredCount);
                const leftOffset = rect.left - scopeRect.left;
                const rightOffset = scopeRect.right - rect.right;
                const widthRatio = rect.width / scopeWidth;

                let userScore = 0;
                let assistantScore = 0;

                if (promptLike) {
                  userScore += 5;
                }
                if (answerLike) {
                  assistantScore += 4;
                }
                if (rightOffset < leftOffset) {
                  userScore += 3;
                }
                if (leftOffset < rightOffset) {
                  assistantScore += 2;
                }
                if (widthRatio <= 0.78) {
                  userScore += 1;
                }
                if (widthRatio >= 0.36) {
                  assistantScore += 1;
                }
                if (structuredCount > 0) {
                  assistantScore += 2;
                }
                if (countUrls(text) > 0 && promptLike) {
                  userScore += 1;
                }

                const role: ConversationRole | null =
                  userScore >= assistantScore + 2 ? "user" : assistantScore >= userScore + 2 ? "assistant" : null;

                if (!role) {
                  return null;
                }

                return {
                  element,
                  role,
                  text,
                  top: rect.top + window.scrollY,
                  order: index,
                  score: text.length + structuredCount * 180
                };
              })
              .filter((candidate): candidate is GrokTurn => !!candidate);

            const minimalCandidates = candidates.filter((candidate) => {
              return !candidates.some((other) => {
                if (other === candidate) {
                  return false;
                }

                if (!candidate.element.contains(other.element)) {
                  return false;
                }

                if (other.role !== candidate.role && other.text.length >= 8) {
                  return true;
                }

                if (other.role !== candidate.role) {
                  return false;
                }

                return other.text.length >= candidate.text.length * 0.65 && other.score >= candidate.score * 0.75;
              });
            });

            const ordered = minimalCandidates
              .sort((left, right) =>
                left.top !== right.top ? left.top - right.top : left.text.length !== right.text.length ? left.text.length - right.text.length : left.order - right.order
              )
              .filter((candidate, index, list) => list.findIndex((other) => other.role === candidate.role && other.text === candidate.text) === index);

            const merged: GrokTurn[] = [];
            for (const candidate of ordered) {
              if (
                merged.some((turn) =>
                  turn.role === candidate.role &&
                  (turn.element.contains(candidate.element) || candidate.element.contains(turn.element))
                )
              ) {
                continue;
              }

              const last = merged[merged.length - 1];
              if (last && last.role === candidate.role && candidate.top - last.top < 120) {
                continue;
              }

              merged.push(candidate);
            }

            return normalizeTurnSequence(merged);
          };

          const sanitizeTurnClone = (source: HTMLElement) => {
            const clone = source.cloneNode(true) as HTMLElement;
            clone
              .querySelectorAll("button, textarea, input, select, form, nav, aside, footer, canvas, svg, audio, video")
              .forEach((node) => node.remove());

            clone
              .querySelectorAll<HTMLImageElement>('img[src*="google.com/s2/favicons"], img[src*="www.google.com/s2/favicons"]')
              .forEach((node) => node.remove());

            clone.querySelectorAll<HTMLElement>("[contenteditable]").forEach((node) => {
              node.removeAttribute("contenteditable");
            });

            const allNodes = [clone, ...Array.from(clone.querySelectorAll<HTMLElement>("*"))];
            for (const node of allNodes.reverse()) {
              if (node.closest("pre, code, table")) {
                continue;
              }

              const text = normalizeText(node.innerText || node.textContent);
              if (!text) {
                continue;
              }

              if ((text.length <= 40 && isUiNoiseText(text) && !node.querySelector("img")) || isAuxiliaryTurnText(text) || isLikelySourcesBlock(node, text)) {
                node.remove();
              }
            }

            clone.querySelectorAll<HTMLElement>("div, section, article, span, p, li").forEach((node) => {
              const text = normalizeText(node.innerText || node.textContent);
              if ((!text || isAuxiliaryTurnText(text) || isLikelySourcesBlock(node, text)) && !node.querySelector("img, pre, code, table, ul, ol, blockquote")) {
                node.remove();
              }
            });

            return clone;
          };

          const appendPlainTextBlocks = (container: HTMLElement, text: string) => {
            const blocks = text
              .replace(/\r\n?/g, "\n")
              .split(/\n{2,}/)
              .map((block) => block.trim())
              .filter(Boolean);

            for (const block of blocks) {
              const lines = block
                .split("\n")
                .map((line) => line.trim())
                .filter(Boolean);

              if (lines.length === 0) {
                continue;
              }

              if (lines.every((line) => /^[-*]\s+/.test(line))) {
                const list = document.createElement("ul");
                for (const line of lines) {
                  const li = document.createElement("li");
                  li.textContent = line.replace(/^[-*]\s+/, "");
                  list.appendChild(li);
                }
                container.appendChild(list);
                continue;
              }

              if (lines.every((line) => /^\d+\.\s+/.test(line))) {
                const list = document.createElement("ol");
                for (const line of lines) {
                  const li = document.createElement("li");
                  li.textContent = line.replace(/^\d+\.\s+/, "");
                  list.appendChild(li);
                }
                container.appendChild(list);
                continue;
              }

              const paragraph = document.createElement("p");
              paragraph.textContent = lines.join(" ");
              container.appendChild(paragraph);
            }
          };

          const startedAt = Date.now();
          let turns: GrokTurn[] = [];
          while (Date.now() - startedAt < 8000) {
            turns = extractDomTurns();
            if (hasCompleteConversation(turns)) {
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 250));
          }

          turns = normalizeTurnSequence(turns);

          if (turns.length === 0 || !hasCompleteConversation(turns)) {
            return null;
          }

          const article = document.createElement("article");
          let firstUserText = "";
          let firstAssistantText = "";

          for (const turn of turns) {
            const clone = sanitizeTurnClone(turn.element);
            const text = normalizeText(clone.innerText || clone.textContent);
            const hasImage = !!clone.querySelector("img");
            if (!text && !hasImage) {
              continue;
            }

            if (!firstUserText && turn.role === "user") {
              firstUserText = turn.text;
            }
            if (!firstAssistantText && turn.role === "assistant") {
              firstAssistantText = turn.text;
            }

            const section = document.createElement("section");
            section.setAttribute("data-grok-role", turn.role);

            const heading = document.createElement("h1");
            heading.textContent = turn.role === "user" ? userRoleLabel : assistantRoleLabel;
            section.appendChild(heading);

            if (clone.childNodes.length > 0) {
              section.append(...Array.from(clone.childNodes));
            } else {
              appendPlainTextBlocks(section, turn.text);
            }

            article.appendChild(section);
          }

          const titleFromDocument = (document.title || "")
            .replace(/\s*[-|]\s*(?:Grok|xAI)\s*$/i, "")
            .trim();
          const fallbackTitle = firstUserText ? firstUserText.slice(0, 80) : fallbackConversationTitle;
          const excerptSource = firstAssistantText || firstUserText;

          return {
            title: titleFromDocument || fallbackTitle,
            excerpt: excerptSource ? excerptSource.slice(0, 220) : null,
            bodyHtml: article.innerHTML,
            language: document.documentElement.lang || navigator.language || null
          };
        }
      });

      const grokPayload = grokResults?.[0]?.result as SerializedGrokConversation | null | undefined;
      if (grokPayload?.bodyHtml) {
        const grokDoc = new DOMParser().parseFromString("<!DOCTYPE html><html><head></head><body></body></html>", "text/html");
        const grokArticle = buildGrokConversationFromSerializedPayload(grokDoc, url, grokPayload);
        if (grokArticle) {
          console.log(`从 Grok 标签页提取正文：${grokArticle.images.length} 张图片，${grokArticle.textContent.length} 字符`);
          return {
            ...grokArticle,
            fetchedAt: Date.now()
          };
        }
      }
    }

    // 在标签页中执行脚本，获取页面 HTML 和所有图片的完整信息
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: async () => {
        const isSubstackWrapperPage =
          location.hostname === "substack.com" && location.pathname.startsWith("/home/post/");

        const normalizeText = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
        const isTelegraphHost = location.hostname === "telegraph.co.uk" || location.hostname.endsWith(".telegraph.co.uk");
        const structuralNoisePatterns = [
          /This feature is available for registered users/i,
          /\bGift this article free\b/i,
          /\bGift article\b/i,
          /\bShare article\b/i,
          /\bAdd us as preferred source\b/i,
          /\bRelated Topics\b/i,
          /\bRegister\b[\s\S]{0,40}\bLog in\b/i,
          /\bComment speech bubble icon\b/i
        ];
        const countNoiseHits = (value: string) =>
          structuralNoisePatterns.reduce((count, pattern) => count + (pattern.test(value) ? 1 : 0), 0);

        const isRecommendationBlock = (element: Element, text: string) => {
          const normalized = normalizeText(text);
          if (!normalized) {
            return false;
          }

          const followMatches = normalized.match(/\bFollow\b/gi) ?? [];
          const suggestionMatches = normalized.match(/\bSuggestions?\b/gi) ?? [];
          const links = Array.from(element.querySelectorAll("a"));
          const profileLinks = links.filter(link => {
            const href = link.getAttribute("href") ?? "";
            return href.includes("substack.com/@") || href.includes("substack.com/profile/");
          });

          return suggestionMatches.length >= 1 && followMatches.length >= 3 && profileLinks.length >= 3;
        };

        const scoreCandidate = (element: Element) => {
          const clone = element.cloneNode(true) as HTMLElement;
          clone.querySelectorAll("script, style, noscript, svg, form, input, textarea, select, button, nav, footer, aside").forEach(node => node.remove());

          const text = normalizeText(clone.textContent);
          if (text.length < 80 || isRecommendationBlock(clone, text)) {
            return Number.NEGATIVE_INFINITY;
          }

          if (
            /Discussion about this post/i.test(text) ||
            /Ready for more\?/i.test(text) ||
            /TopLatestDiscussions/i.test(text) ||
            /CommentsRestacks/i.test(text)
          ) {
            return Number.NEGATIVE_INFINITY;
          }

          const paragraphCount = clone.querySelectorAll("p").length;
          const listCount = clone.querySelectorAll("li").length;
          const quoteCount = clone.querySelectorAll("blockquote").length;
          const codeBlockCount = clone.querySelectorAll("pre").length;
          const headingCount = clone.querySelectorAll("h2, h3, h4, h5, h6").length;
          const imageCount = clone.querySelectorAll("img").length;
          const linkCount = clone.querySelectorAll("a").length;
          const noiseHits = countNoiseHits(text);

          let score = Math.min(text.length, 12000);
          score += paragraphCount * 260;
          score += listCount * 80;
          score += quoteCount * 140;
          score += codeBlockCount * 140;
          score += headingCount * 110;
          score += imageCount * 30;
          score -= linkCount * 6;
          score -= noiseHits * 700;

          const marker = `${element.getAttribute("class")?.toLowerCase() ?? ""} ${element.getAttribute("id")?.toLowerCase() ?? ""}`;
          if (/(content|body|article|post|markup|prose|story)/.test(marker)) {
            score += 140;
          }
          if (/(header|hero|meta|author|toolbar|sidebar|footer|related|recommend)/.test(marker)) {
            score -= 220;
          }
          if (/(comment|discussion|reply|restack)/.test(marker)) {
            score -= 1200;
          }
          if (noiseHits >= 2) {
            score -= 1600;
          }

          return score;
        };

        const collectRoots = () => {
          const roots: Array<Document | ShadowRoot> = [document];
          const queue: Array<Document | ShadowRoot> = [document];
          const seen = new Set<Node>([document]);

          while (queue.length > 0) {
            const root = queue.shift()!;
            const elements = Array.from(root.querySelectorAll("*"));
            for (const element of elements) {
              const shadowRoot = (element as HTMLElement).shadowRoot;
              if (shadowRoot && !seen.has(shadowRoot)) {
                seen.add(shadowRoot);
                roots.push(shadowRoot);
                queue.push(shadowRoot);
              }

              if (element instanceof HTMLIFrameElement) {
                try {
                  const frameDocument = element.contentDocument;
                  if (frameDocument?.documentElement && !seen.has(frameDocument)) {
                    seen.add(frameDocument);
                    roots.push(frameDocument);
                    queue.push(frameDocument);
                  }
                } catch {
                  // Ignore cross-origin iframes.
                }
              }
            }
          }

          return roots;
        };

        const findDeepArticleCandidate = () => {
          const selectors = [
            ...(isTelegraphHost
              ? [
                  '[itemprop="articleBody"]',
                  '[data-testid="article-body"]',
                  '[data-testid*="article-body"]',
                  '[class*="articleBody"]',
                  '[class*="article-body"]',
                  '[class*="ArticleBody"]',
                  '[class*="story-body"]',
                  '[class*="storyBody"]'
                ]
              : []),
            "#js_content",
            ".rich_media_content",
            ".available-content .body.markup",
            ".available-content .markup",
            ".available-content",
            ".body.markup",
            ".substack-post-body",
            ".post-body",
            ".post-content",
            ".article-content",
            ".entry-content",
            '[data-testid="post-body"]',
            '[data-testid*="post"]',
            '[class*="post-body"]',
            '[class*="post-content"]',
            '[class*="article-content"]',
            '[class*="article-body"]',
            '[class*="markup"]',
            '[class*="prose"]',
            '[class*="story-body"]',
            "article",
            '[role="article"]',
            "main",
            '[role="main"]'
          ];

          const roots = collectRoots();
          const candidates: Array<{ element: Element; score: number }> = [];
          const seen = new Set<Element>();

          for (const root of roots) {
            for (const selector of selectors) {
              const elements = Array.from(root.querySelectorAll(selector));
              for (const element of elements) {
                if (seen.has(element)) {
                  continue;
                }
                seen.add(element);
                const score = scoreCandidate(element);
                if (Number.isFinite(score)) {
                  candidates.push({ element, score });
                }
              }
            }
          }

          candidates.sort((left, right) => right.score - left.score);
          return candidates[0]?.element ?? null;
        };

        const hasMeaningfulSubstackBody = (): boolean => {
          const directBody = findDeepArticleCandidate();
          if (directBody && (directBody.textContent?.trim().length ?? 0) > 800) {
            return true;
          }

          const article = document.querySelector("article, [role='article'], main");
          if (!article) {
            return false;
          }

          const text = article.textContent?.trim() ?? "";
          if (!text || /\bSuggestions\b/i.test(text) || /Discussion about this post/i.test(text)) {
            return false;
          }

          const paragraphCount = article.querySelectorAll("p").length;
          return paragraphCount >= 4 && text.length > 1500;
        };

        if (isSubstackWrapperPage) {
          const startedAt = Date.now();
          while (Date.now() - startedAt < 8000) {
            if (hasMeaningfulSubstackBody()) {
              break;
            }
            await new Promise(resolve => setTimeout(resolve, 250));
          }
        }

        // 获取完整的 HTML（包括动态加载的内容）
        const html = document.documentElement.outerHTML;
        const liveArticleElement = findDeepArticleCandidate();
        const liveArticleHtml = liveArticleElement?.innerHTML ?? null;
        const liveArticleText = normalizeText(liveArticleElement?.textContent);

        // 收集所有图片的当前状态
        const images = Array.from(document.querySelectorAll("img"));
        const imageStates = images.map((img, index) => ({
          index,
          src: img.src,
          currentSrc: (img as HTMLImageElement).currentSrc,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          complete: img.complete,
          hasDataSrc: img.hasAttribute("data-src"),
          hasDataOriginal: img.hasAttribute("data-original"),
          hasSrcset: img.hasAttribute("srcset"),
          alt: img.alt || "",
          className: img.className || "",
          parentElement: img.parentElement?.className || ""
        }));

        const canonicalUrl =
          document.querySelector('link[rel="canonical"]')?.getAttribute("href") ||
          document.querySelector('meta[property="og:url"]')?.getAttribute("content") ||
          null;

        return { html, imageStates, canonicalUrl, liveArticleHtml, liveArticleText };
      }
    });

    if (!results || !results[0]?.result) {
      throw new Error("无法获取页面内容");
    }

    const { html, imageStates, canonicalUrl, liveArticleHtml, liveArticleText } = results[0].result as {
      html: string;
      imageStates: Array<{
        src: string;
        currentSrc: string;
        naturalWidth: number;
        naturalHeight: number;
        complete: boolean;
        alt: string;
        className: string;
        parentElement: string;
      }>;
      canonicalUrl: string | null;
      liveArticleHtml: string | null;
      liveArticleText: string;
    };

    console.log(`从标签页获取：${imageStates.length} 张图片`);

    const resolvedCanonicalUrl = canonicalUrl ? absolutifyUrl(canonicalUrl, url) : null;
    if (shouldResolveCanonicalSourceUrl(url, resolvedCanonicalUrl)) {
      try {
        console.log(`检测到 Substack 包装页，转为抓取 canonical 地址：${resolvedCanonicalUrl}`);
        return await fetchArticle(resolvedCanonicalUrl);
      } catch (error) {
        console.warn("抓取 canonical 地址失败，回退到当前标签页内容", error);
      }
    }

    const parser = new DOMParser();
    const doc = parser.parseFromString(html, "text/html");

    if (!doc) {
      throw new Error("无法解析页面 HTML 内容");
    }

    const base = doc.createElement("base");
    base.href = url;
    doc.head?.prepend(base);

    const substackCanonicalUrl = extractSubstackCanonicalUrl(doc, url);
    if (shouldResolveCanonicalSourceUrl(url, substackCanonicalUrl)) {
      try {
        console.log(`从页面预加载数据检测到 Substack canonical 地址：${substackCanonicalUrl}`);
        return await fetchArticle(substackCanonicalUrl);
      } catch (error) {
        console.warn("根据预加载数据抓取 canonical 地址失败，继续回退当前页面内容", error);
      }
    }

    const preferredUrl = getPreferredArticleUrl(url, substackCanonicalUrl);

    const preloadedArticle = extractSubstackArticleFromPreloads(doc, preferredUrl);
    if (preloadedArticle) {
      console.log(`从 Substack 预加载数据提取正文：${preloadedArticle.images.length} 张图片，${preloadedArticle.textContent.length} 字符`);
      return {
        ...preloadedArticle,
        fetchedAt: Date.now()
      };
    }

    if (isTelegraphUrl(preferredUrl)) {
      const structuredArticle = extractStructuredArticleFromJsonLd(doc, preferredUrl);
      if (structuredArticle) {
        console.log(`从 Telegraph 结构化数据提取正文：${structuredArticle.textContent.length} 字符`);
        return {
          ...structuredArticle,
          fetchedAt: Date.now()
        };
      }
    }

    const contentContainer = findBestContentContainer(doc);

    let contentHtml: string;
    let textContent: string;
    let usedReadability = false;

    if (liveArticleHtml && liveArticleText) {
      contentHtml = liveArticleHtml;
      textContent = liveArticleText;
    } else if (contentContainer) {
      contentHtml = contentContainer.innerHTML;
      textContent = contentContainer.textContent?.trim() ?? "";
    } else {
      contentHtml = "";
      textContent = "";
    }

    // 创建临时容器处理图片
    const tempContainer = doc.createElement("div");
    tempContainer.innerHTML = contentHtml;
    tempContainer.querySelectorAll("script, style, noscript").forEach(node => node.remove());

    // 处理图片：确保使用正确的 src
    const imgElements = tempContainer.querySelectorAll("img");
    const imgSrcMap = new Map<string, string>();

    // 构建图片 src 映射（从标签页获取的完整信息）
    imageStates.forEach(img => {
      if (img.src && img.complete && img.naturalWidth > 0) {
        const cleaned = cleanWeChatImageUrl(img.currentSrc || img.src);
        imgSrcMap.set(img.src, proxyWeChatImageUrl(cleaned));
      }
    });

    // 对于微信文章：使用从原始 HTML 获取的未被 JS 修改的图片 URL
    // 微信的页面 JS 会将 data-src 替换为完全不同的带水印 CDN 路径
    if (rawWeChatImageUrls.length > 0) {
      let rawUrlIndex = 0;
      imgElements.forEach(img => {
        const dataSrc = img.getAttribute("data-src");
        const src = img.getAttribute("src");
        const currentUrl = dataSrc || src || "";
        if (currentUrl.includes("mmbiz.qpic.cn") || currentUrl.includes("mmbiz.qlogo.cn")) {
          if (rawUrlIndex < rawWeChatImageUrls.length) {
            const originalUrl = rawWeChatImageUrls[rawUrlIndex];
            const cleaned = cleanWeChatImageUrl(originalUrl);
            img.setAttribute("src", proxyWeChatImageUrl(cleaned));
            img.setAttribute("data-src", originalUrl);
            rawUrlIndex++;
          }
        }
      });
      console.log(`已用原始 URL 替换 ${rawUrlIndex} 张微信图片`);
    } else {
      // 非微信文章或获取原始 HTML 失败时的回退逻辑
      imgElements.forEach(img => {
        const src = img.getAttribute("src");
        const dataSrc = img.getAttribute("data-src");
        if (dataSrc) {
          const cleaned = cleanWeChatImageUrl(dataSrc);
          img.setAttribute("src", proxyWeChatImageUrl(cleaned));
        } else if (src && imgSrcMap.has(src)) {
          img.setAttribute("src", imgSrcMap.get(src)!);
        }
      });
    }

    // 运行 sanitizeContent 来处理图片和其他清理工作
    let images = sanitizeContent(tempContainer as HTMLElement, preferredUrl);

    console.log(`从内容中提取：${images.length} 张图片`);

    contentHtml = tempContainer.innerHTML;
    textContent = tempContainer.textContent?.trim() ?? "";

    if (!hasMeaningfulArticleContent(tempContainer, textContent, preferredUrl)) {
      console.warn("候选容器更像标题区而不是真正文，回退到 Readability");
      const reader = new Readability(doc, { charThreshold: 50 });
      const article = reader.parse();

      if (article) {
        const fallback = buildContentWithFallback(article, doc, preferredUrl);
        contentHtml = fallback.contentHtml;
        textContent = fallback.textContent;
        images = fallback.images;
        usedReadability = true;
      }
    }

    const finalContainer = doc.createElement("div");
    finalContainer.innerHTML = contentHtml;
    finalContainer.querySelectorAll("script, style, noscript").forEach(node => node.remove());

    if (!hasMeaningfulArticleContent(finalContainer, textContent, preferredUrl)) {
      if (!usedReadability) {
        throw new Error("提取到的内容仍然更像页面头部，未找到真正正文");
      }

      throw new Error("提取的内容过短");
    }

    console.log(`提取完成：${images.length} 张图片，${textContent.length} 字符`);

    return {
      url: preferredUrl,
      title: doc.title || "未命名文章",
      byline: undefined,
      excerpt: undefined,
      contentHtml,
      textContent,
      images,
      language: doc.documentElement.lang || undefined,
      fetchedAt: Date.now()
    };
  } catch (error) {
    if (error instanceof Error) {
      throw new Error(`从标签页获取失败：${error.message}`);
    }
    throw new Error("从标签页获取失败");
  }
}

export async function fetchArticleFromCurrentPage(url = window.location.href): Promise<ArticleData> {
  if (isChatGptConversationUrl(url)) {
    const chatArticle = buildChatGptConversationFromCurrentPage(url);
    if (chatArticle) {
      return chatArticle;
    }
  }

  if (isGeminiConversationUrl(url)) {
    const geminiArticle = await buildGeminiConversationFromCurrentPage(url);
    if (geminiArticle) {
      return geminiArticle;
    }
  }

  if (isGrokConversationUrl(url)) {
    const grokArticle = await buildGrokConversationFromCurrentPage(url);
    if (grokArticle) {
      return grokArticle;
    }
  }

  if (isXLongformUrl(url)) {
    const xArticle = await buildXLongformArticleFromCurrentPage(url);
    if (xArticle) {
      return xArticle;
    }
  }

  // 对于微信公众号文章，通过原始 HTTP 请求获取未被 JS 修改的图片 URL
  const isWeChatArticle = (() => {
    try {
      return new URL(url).hostname === "mp.weixin.qq.com";
    } catch {
      return false;
    }
  })();

  let rawWeChatImageUrls: string[] = [];
  if (isWeChatArticle) {
    try {
      const resp = await fetch(url, { cache: "no-store" });
      if (resp.ok) {
        const rawHtml = await resp.text();
        const rawDoc = new DOMParser().parseFromString(rawHtml, "text/html");
        const contentEl = rawDoc.querySelector("#js_content") || rawDoc.querySelector(".rich_media_content");
        if (contentEl) {
          const imgs = contentEl.querySelectorAll("img[data-src]");
          imgs.forEach(img => {
            const ds = img.getAttribute("data-src");
            if (ds && (ds.includes("mmbiz.qpic.cn") || ds.includes("mmbiz.qlogo.cn"))) {
              rawWeChatImageUrls.push(ds);
            }
          });
        }
        console.log(`从微信原始 HTML 提取到 ${rawWeChatImageUrls.length} 个原始图片 URL`);
      }
    } catch (error) {
      console.warn("获取微信原始图片 URL 失败:", error);
    }
  }

  const html = document.documentElement.outerHTML;
  const liveArticleElement = findDeepLiveArticleCandidate();
  const liveArticleHtml = liveArticleElement?.innerHTML ?? null;
  const liveArticleText = normalizeExtractedText(liveArticleElement?.textContent ?? "");

  const imageStates = Array.from(document.querySelectorAll("img")).map((img) => ({
    src: img.getAttribute("src") || "",
    currentSrc: img.currentSrc || img.src || "",
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
    complete: img.complete,
    alt: img.alt || "",
    className: img.className || "",
    parentElement: img.parentElement?.className || "",
  }));

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");

  if (!doc) {
    throw new Error("无法解析页面 HTML 内容");
  }

  const base = doc.createElement("base");
  base.href = url;
  doc.head?.prepend(base);

  const resolvedCanonicalUrl = (() => {
    const canonical =
      document.querySelector('link[rel="canonical"]')?.getAttribute("href") ||
      document.querySelector('meta[property="og:url"]')?.getAttribute("content") ||
      null;
    return canonical ? absolutifyUrl(canonical, url) : null;
  })();

  const preferredUrl = getPreferredArticleUrl(url, resolvedCanonicalUrl);

  const preloadedArticle = extractSubstackArticleFromPreloads(doc, preferredUrl);
  if (preloadedArticle) {
    return {
      ...preloadedArticle,
      fetchedAt: Date.now()
    };
  }

  if (isTelegraphUrl(preferredUrl)) {
    const structuredArticle = extractStructuredArticleFromJsonLd(doc, preferredUrl);
    if (structuredArticle) {
      return {
        ...structuredArticle,
        fetchedAt: Date.now()
      };
    }
  }

  const contentContainer = findBestContentContainer(doc);

  let contentHtml: string;
  let textContent: string;
  let usedReadability = false;

  if (liveArticleHtml && liveArticleText) {
    contentHtml = liveArticleHtml;
    textContent = liveArticleText;
  } else if (contentContainer) {
    contentHtml = contentContainer.innerHTML;
    textContent = contentContainer.textContent?.trim() ?? "";
  } else {
    contentHtml = "";
    textContent = "";
  }

  const tempContainer = doc.createElement("div");
  tempContainer.innerHTML = contentHtml;
  tempContainer.querySelectorAll("script, style, noscript").forEach(node => node.remove());

  const imgElements = tempContainer.querySelectorAll("img");
  const imgSrcMap = new Map<string, string>();

  imageStates.forEach(img => {
    if (img.src && img.complete && img.naturalWidth > 0) {
      const cleaned = cleanWeChatImageUrl(img.currentSrc || img.src);
      imgSrcMap.set(img.src, proxyWeChatImageUrl(cleaned));
    }
  });

  // 对于微信文章：使用从原始 HTML 获取的未被 JS 修改的图片 URL
  if (rawWeChatImageUrls.length > 0) {
    let rawUrlIndex = 0;
    imgElements.forEach(img => {
      const dataSrc = img.getAttribute("data-src");
      const src = img.getAttribute("src");
      const currentUrl = dataSrc || src || "";
      if (currentUrl.includes("mmbiz.qpic.cn") || currentUrl.includes("mmbiz.qlogo.cn")) {
        if (rawUrlIndex < rawWeChatImageUrls.length) {
          const originalUrl = rawWeChatImageUrls[rawUrlIndex];
          const cleaned = cleanWeChatImageUrl(originalUrl);
          img.setAttribute("src", proxyWeChatImageUrl(cleaned));
          img.setAttribute("data-src", originalUrl);
          rawUrlIndex++;
        }
      }
    });
    console.log(`已用原始 URL 替换 ${rawUrlIndex} 张微信图片`);
  } else {
    imgElements.forEach(img => {
      const src = img.getAttribute("src");
      const dataSrc = img.getAttribute("data-src");
      if (dataSrc) {
        const cleaned = cleanWeChatImageUrl(dataSrc);
        img.setAttribute("src", proxyWeChatImageUrl(cleaned));
      } else if (src && imgSrcMap.has(src)) {
        img.setAttribute("src", imgSrcMap.get(src)!);
      }
    });
  }

  let images = sanitizeContent(tempContainer as HTMLElement, preferredUrl);
  contentHtml = tempContainer.innerHTML;
  textContent = tempContainer.textContent?.trim() ?? "";

  if (!hasMeaningfulArticleContent(tempContainer, textContent, preferredUrl)) {
    const reader = new Readability(doc, { charThreshold: 50 });
    const article = reader.parse();

    if (article) {
      const fallback = buildContentWithFallback(article, doc, preferredUrl);
      contentHtml = fallback.contentHtml;
      textContent = fallback.textContent;
      images = fallback.images;
      usedReadability = true;
    }
  }

  const finalContainer = doc.createElement("div");
  finalContainer.innerHTML = contentHtml;
  finalContainer.querySelectorAll("script, style, noscript").forEach(node => node.remove());

  if (!hasMeaningfulArticleContent(finalContainer, textContent, preferredUrl)) {
    if (!usedReadability) {
      throw new Error("未找到真正正文内容");
    }
    if (!textContent || textContent.length < 100) {
      throw new Error("提取的内容过短，未找到可导出的正文");
    }
  }

  const articleTitle =
    findLivePageTitle() ||
    doc.title ||
    document.title ||
    "未命名文章";

  return {
    url: preferredUrl,
    title: articleTitle.trim(),
    byline: undefined,
    excerpt: undefined,
    contentHtml,
    textContent,
    images,
    language: doc.documentElement.lang || document.documentElement.lang || undefined,
    fetchedAt: Date.now()
  };
}

/**
 * 查找与指定 URL 匹配的已打开标签页 ID
 * 使用更宽松的匹配策略以提高命中率
 */
async function findMatchingTab(url: string): Promise<number | null> {
  try {
    const tabs = await chrome.tabs.query({});
    const normalizedUrl = url.endsWith("/") ? url.slice(0, -1) : url;

    // 解析目标 URL 的各个部分
    let targetHostname: string;
    let targetPathname: string;
    try {
      const parsed = new URL(normalizedUrl);
      targetHostname = parsed.hostname;
      targetPathname = parsed.pathname;
    } catch {
      return null;
    }

    let pathMatch: number | null = null;
    let hostnameMatch: number | null = null;

    for (const tab of tabs) {
      if (!tab.url) continue;

      const tabUrl = tab.url.endsWith("/") ? tab.url.slice(0, -1) : tab.url;

      // 精确匹配或子路径匹配
      if (tabUrl === normalizedUrl || tabUrl.startsWith(normalizedUrl + "#") || tabUrl.startsWith(normalizedUrl + "?")) {
        return tab.id ?? null;
      }

      // 处理 Twitter/X 的 URL 变体
      const normalizedTabUrl = tabUrl.replace(/^https?:\/\/(www\.)?/, "").replace(/^x\.com/, "twitter.com");
      const normalizedTargetUrl = normalizedUrl.replace(/^https?:\/\/(www\.)?/, "").replace(/^x\.com/, "twitter.com");

      if (normalizedTabUrl === normalizedTargetUrl) {
        return tab.id ?? null;
      }

      // 宽松匹配：相同域名且路径包含目标路径
      try {
        const tabParsed = new URL(tabUrl);
        const tabHostname = tabParsed.hostname;
        const tabPathname = tabParsed.pathname;

        // hostname 匹配
        if (tabHostname === targetHostname) {
          if (hostnameMatch === null) {
            hostnameMatch = tab.id ?? null;
          }

          // 路径匹配（目标路径是 tab 路径的子串，或 tab 路径是目标路径的子串）
          if (tabPathname.includes(targetPathname) || targetPathname.includes(tabPathname)) {
            if (pathMatch === null) {
              pathMatch = tab.id ?? null;
            }
          }
        }
      } catch {
        continue;
      }
    }

    // 按优先级返回：路径匹配 > 主机名匹配
    return pathMatch || hostnameMatch;
  } catch (error) {
    console.warn("查找标签页失败", error);
  }

  return null;
}

/**
 * 检查 URL 是否来自动态内容网站（需要标签页抓取）
 */
function isDynamicContentSite(url: string): boolean {
  const dynamicSites = [
    'substack.com',
    'medium.com',
    'telegraph.co.uk',
    'twitter.com',
    'x.com',
    'grok.com',
    'linkedin.com',
    'indiehackers.com',
    'producthunt.com',
    'reddit.com'
  ];

  try {
    const hostname = new URL(url).hostname;
    return dynamicSites.some(site => hostname.includes(site) || hostname.endsWith(site));
  } catch {
    return false;
  }
}

export async function fetchArticle(url: string): Promise<ArticleData> {
  const isDynamicSite = isDynamicContentSite(url);

  // 对于动态内容网站，优先尝试从标签页获取
  if (isDynamicSite) {
    const matchingTabId = await findMatchingTab(url);

    if (matchingTabId) {
      try {
        console.log(`检测到动态内容网站，从标签页 ${matchingTabId} 获取内容...`);
        return await fetchArticleFromTab(matchingTabId, url);
      } catch (tabError) {
        console.warn("从标签页获取失败", tabError);
        throw new Error("无法从标签页获取内容。请确保该页面已在浏览器中完全打开并加载完成。");
      }
    } else {
      // 动态网站且没有匹配的标签页，直接报错
      console.warn(`检测到动态内容网站 (${new URL(url).hostname})，但没有找到已打开的标签页。`);
      throw new Error(`无法提取内容：${new URL(url).hostname} 使用动态加载。

请先在浏览器中打开该页面，等待内容完全加载后，再点击扩展图标进行提取。

支持动态加载的网站：Substack, Medium, Telegraph, Twitter/X, Grok, LinkedIn, IndieHackers, ProductHunt, Reddit 等。`);
    }
  }

  // 非动态网站：检查是否有匹配的标签页
  const matchingTabId = await findMatchingTab(url);

  if (matchingTabId) {
    try {
      // 优先从标签页获取内容（可以获取 JavaScript 动态加载的图片）
      console.log(`从标签页 ${matchingTabId} 获取内容...`);
      return await fetchArticleFromTab(matchingTabId, url);
    } catch (tabError) {
      console.warn("从标签页获取失败，尝试跨域抓取", tabError);
      // 继续尝试 fetch 方案
    }
  }

  console.log("无可用标签页，使用跨域抓取...");

  // 降级方案：跨域 fetch
  const response = await fetch(url, {
    method: "GET",
    headers: {
      "accept": "text/html,application/xhtml+xml",
      // 添加常见的浏览器 User-Agent 以提高兼容性
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    },
    credentials: "omit",
    cache: "no-store"
  });

  if (!response.ok) {
    throw new Error(`请求失败：${response.status} ${response.statusText}`);
  }

  const html = await response.text();
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");

  if (!doc) {
    throw new Error("无法解析页面 HTML 内容");
  }

  const base = doc.createElement("base");
  base.href = url;
  doc.head?.prepend(base);

  const preloadedArticle = extractSubstackArticleFromPreloads(doc, url);
  if (preloadedArticle) {
    console.log(`从 Substack 预加载数据提取正文：${preloadedArticle.images.length} 张图片，${preloadedArticle.textContent.length} 字符`);
    return {
      ...preloadedArticle,
      fetchedAt: Date.now()
    };
  }

  if (isTelegraphUrl(url)) {
    const structuredArticle = extractStructuredArticleFromJsonLd(doc, url);
    if (structuredArticle) {
      console.log(`从 Telegraph 结构化数据提取正文：${structuredArticle.textContent.length} 字符`);
      return {
        ...structuredArticle,
        fetchedAt: Date.now()
      };
    }
  }

  // 只移除 script 和 style，保留其他元素用于图片提取
  doc.querySelectorAll("script").forEach(node => node.remove());

  const reader = new Readability(doc, { charThreshold: 50 }); // 降低阈值以提取更多内容
  const article = reader.parse();

  if (!article) {
    throw new Error("未能提取到正文内容，请确认链接有效。对于 Substack/Medium 等网站，请先在浏览器中打开页面。");
  }

  const { contentHtml, textContent, images } = buildContentWithFallback(article, doc, url);
  const finalContainer = doc.createElement("div");
  finalContainer.innerHTML = contentHtml;

  // 验证提取的内容是否足够
  if (!textContent || textContent.length < 100 || !hasMeaningfulArticleContent(finalContainer, textContent, url)) {
    console.warn(`提取的内容过短：${textContent?.length || 0} 字符`);
    throw new Error("提取的内容过短，可能是动态加载网站。请先在浏览器中打开该页面后再试。");
  }

  console.log(`提取完成：${images.length} 张图片，${textContent.length} 字符`);

  return {
    url,
    title: article.title?.trim() || doc.title || "未命名文章",
    byline: article.byline ?? undefined,
    excerpt: article.excerpt ?? undefined,
    contentHtml,
    textContent,
    images,
    language: doc.documentElement.lang || article.dir || undefined,
    fetchedAt: Date.now()
  };
}

function collectRootsFromCurrentDocument(): Array<Document | ShadowRoot> {
  const roots: Array<Document | ShadowRoot> = [document];
  const queue: Array<Document | ShadowRoot> = [document];
  const seen = new Set<Node>([document]);

  while (queue.length > 0) {
    const root = queue.shift()!;
    const elements = Array.from(root.querySelectorAll("*"));

    for (const element of elements) {
      const shadowRoot = (element as HTMLElement).shadowRoot;
      if (shadowRoot && !seen.has(shadowRoot)) {
        seen.add(shadowRoot);
        roots.push(shadowRoot);
        queue.push(shadowRoot);
      }

      if (element instanceof HTMLIFrameElement) {
        try {
          const frameDocument = element.contentDocument;
          if (frameDocument?.documentElement && !seen.has(frameDocument)) {
            seen.add(frameDocument);
            roots.push(frameDocument);
            queue.push(frameDocument);
          }
        } catch {
          // Ignore cross-origin iframes.
        }
      }
    }
  }

  return roots;
}

function findDeepLiveArticleCandidate(): Element | null {
  const selectors = getPreferredContentSelectors(window.location.href);

  const roots = collectRootsFromCurrentDocument();
  const candidates: Array<{ element: Element; score: number }> = [];
  const seen = new Set<Element>();

  for (const root of roots) {
    for (const selector of selectors) {
      const elements = Array.from(root.querySelectorAll(selector));
      for (const element of elements) {
        if (seen.has(element)) {
          continue;
        }
        seen.add(element);
        const score = scoreContentCandidate(element);
        if (Number.isFinite(score)) {
          candidates.push({ element, score });
        }
      }
    }
  }

  candidates.sort((left, right) => right.score - left.score);
  return candidates[0]?.element ?? null;
}

function findLivePageTitle(): string | null {
  const selectors = [
    'main h1',
    'article h1',
    '[data-testid="conversation-turn-0"] h1',
    '[data-testid="conversation-turn-0"] h2',
    '[data-message-author-role="user"] h1',
    '[data-message-author-role="assistant"] h1',
    'h1'
  ];

  for (const root of collectRootsFromCurrentDocument()) {
    for (const selector of selectors) {
      const element = root.querySelector(selector);
      const text = normalizeExtractedText(element?.textContent ?? "");
      if (text) {
        return text;
      }
    }
  }

  return null;
}

function buildContentWithFallback(
  readabilityArticle: ReadabilityResult,
  documentRef: Document,
  baseUrl: string
): { contentHtml: string; textContent: string; images: ImageAsset[] } {
  const primaryContainer = documentRef.createElement("div");
  primaryContainer.innerHTML = readabilityArticle.content;
  const primaryImages = sanitizeContent(primaryContainer as HTMLElement, baseUrl);
  const primaryText = primaryContainer.textContent?.trim() ?? "";

  if (hasMeaningfulArticleContent(primaryContainer, primaryText, baseUrl)) {
    return {
      contentHtml: primaryContainer.innerHTML,
      textContent: primaryText,
      images: dedupeImages(primaryImages)
    };
  }

  const fallbackTarget =
    documentRef.querySelector("#js_content") ||
    findBestContentContainer(documentRef);

  if (!fallbackTarget) {
    return {
      contentHtml: primaryContainer.innerHTML,
      textContent: primaryText,
      images: dedupeImages(primaryImages)
    };
  }

  const fallbackContainer = documentRef.createElement("div");
  fallbackContainer.innerHTML = fallbackTarget.innerHTML;
  const fallbackImages = sanitizeContent(fallbackContainer as HTMLElement, baseUrl);
  const fallbackText = fallbackContainer.textContent?.trim() ?? "";

  if (
    hasMeaningfulArticleContent(fallbackContainer, fallbackText, baseUrl) &&
    (!hasMeaningfulArticleContent(primaryContainer, primaryText, baseUrl) || fallbackText.length > primaryText.length)
  ) {
    return {
      contentHtml: fallbackContainer.innerHTML,
      textContent: fallbackText,
      images: dedupeImages(fallbackImages)
    };
  }

  return {
    contentHtml: primaryContainer.innerHTML,
    textContent: primaryText,
    images: dedupeImages(primaryImages)
  };
}

function dedupeImages(images: ImageAsset[]): ImageAsset[] {
  return images.filter((asset, index, list) =>
    list.findIndex(candidate => candidate.url === asset.url) === index
  );
}

export function articleToMarkdown(article: ArticleData): string {
  const wrapper = document.createElement("article");
  wrapper.innerHTML = article.contentHtml;
  const firstHeading = wrapper.querySelector("h1, h2");
  if (
    firstHeading &&
    normalizeExtractedText(firstHeading.textContent ?? "") === normalizeExtractedText(article.title)
  ) {
    firstHeading.remove();
  }
  const markdownBody = normalizeMarkdown(turndown.turndown(wrapper.innerHTML));
  return `# ${article.title}\n\n${markdownBody}`.trim();
}


export function articleToPlainText(article: ArticleData): string {
  return `${article.title}\n\n${normalisePlainText(article.textContent)}`;
}


function normalizeMarkdown(markdown: string): string {
  const withoutDecorativeBullets = markdown.replace(/^-+\s*•\s*/gm, "- ");

  const withStructuredCodeBlocks = withoutDecorativeBullets.replace(/```([^\n]*)\n([\s\S]*?)```/g, (_match, lang, body) => {
    const fence = lang ? '```' + lang : '```';
    const cleanedBody = body.replace(/\s+$/u, "");
    return `

${fence}
${cleanedBody}
${'```'}

`;
  });

  const withoutDuplicateOrderedMarkers = withStructuredCodeBlocks.replace(/^(\s*)(\d+)\.\s+\2\.\s+/gm, (_match, indent, index) => `${indent}${index}. `);
  const segments = withoutDuplicateOrderedMarkers.split(/(```[\s\S]*?```)/g);
  const normalizedOutsideCodeFences = segments
    .map(segment => {
      if (segment.startsWith("```") && segment.endsWith("```")) {
        return segment;
      }

      return segment
        .replace(/^[ \t]{4,}(?=!\[[^\n]*\]\([^\n]+\)\s*$)/gm, "")
        .replace(/^[ \t]{4,}(?=\[!\[[^\n]*\]\([^\n]+\)\]\([^\n]+\)\s*$)/gm, "");
    })
    .join("");

  return normalizedOutsideCodeFences
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[\t\u00A0]+/g, " ")
    .trim();
}

export function articleToHtmlDoc(article: ArticleData): string {
  return `<!DOCTYPE html>
<html lang="${article.language || "zh-CN"}">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(article.title)}</title>
    <style>
        @page {
            margin: 2.5cm 2cm 2cm 2cm;
            size: A4;
        }
        
        * {
            box-sizing: border-box;
        }
        
        body {
            font-family: "Times New Roman", "SimSun", "宋体", serif;
            font-size: 12pt;
            line-height: 1.6;
            color: #2c3e50;
            max-width: 21cm;
            margin: 0 auto;
            padding: 0;
            background: white;
        }
        
        h1 {
            font-size: 18pt;
            font-weight: bold;
            color: #2c3e50;
            text-align: center;
            margin: 0 0 24pt 0;
            padding: 0;
            line-height: 1.4;
        }
        
        h2 {
            font-size: 14pt;
            font-weight: bold;
            color: #2c3e50;
            margin: 18pt 0 12pt 0;
            padding: 0;
        }
        
        h3 {
            font-size: 13pt;
            font-weight: bold;
            color: #2c3e50;
            margin: 15pt 0 9pt 0;
            padding: 0;
        }
        
        h4, h5, h6 {
            font-size: 12pt;
            font-weight: bold;
            color: #2c3e50;
            margin: 12pt 0 6pt 0;
            padding: 0;
        }
        
        p {
            margin: 0 0 12pt 0;
            padding: 0;
            text-align: justify;
            text-indent: 2em;
        }
        
        ul, ol {
            margin: 12pt 0;
            padding-left: 2em;
        }
        
        li {
            margin: 6pt 0;
        }
        
        blockquote {
            margin: 12pt 2em;
            padding: 12pt;
            background: #f8f9fa;
            border-left: 4pt solid #e9ecef;
            font-style: italic;
        }
        
        img {
            max-width: 100%;
            height: auto;
            display: block;
            margin: 18pt auto;
            border: 1pt solid #dee2e6;
            padding: 6pt;
            background: white;
        }
        
        figure {
            margin: 18pt 0;
            text-align: center;
        }
        
        figcaption {
            font-size: 10pt;
            color: #6c757d;
            margin-top: 6pt;
            font-style: italic;
        }
        
        table {
            width: 100%;
            border-collapse: collapse;
            margin: 12pt 0;
            font-size: 11pt;
        }
        
        th, td {
            border: 1pt solid #dee2e6;
            padding: 6pt 9pt;
            text-align: left;
        }
        
        th {
            background: #f8f9fa;
            font-weight: bold;
        }
        
        a {
            color: #0066cc;
            text-decoration: underline;
            word-break: break-all;
        }
        
        code {
            font-family: "Courier New", monospace;
            background: #f8f9fa;
            padding: 2pt 4pt;
            border-radius: 2pt;
            font-size: 11pt;
        }
        
        pre {
            background: #f8f9fa;
            padding: 12pt;
            border-radius: 4pt;
            overflow-x: auto;
            margin: 12pt 0;
            border: 1pt solid #e9ecef;
        }
        
        pre code {
            background: none;
            padding: 0;
        }
        
        /* 避免分页时的孤行寡行 */
        h1, h2, h3, h4, h5, h6 {
            page-break-after: avoid;
        }
        
        p, li {
            page-break-inside: avoid;
            orphans: 2;
            widows: 2;
        }
        
        /* 图片避免跨页断开 */
        img, figure {
            page-break-inside: avoid;
        }
        
        /* 表格处理 */
        table {
            page-break-inside: avoid;
        }
        
        /* 确保内容不会超出页面边界 */
        * {
            word-wrap: break-word;
            overflow-wrap: break-word;
        }
        
        /* 移除默认的文本缩进对于特殊元素 */
        h1, h2, h3, h4, h5, h6, ul, ol, blockquote, figure, table {
            text-indent: 0;
        }
    </style>
</head>
<body>
    <h1>${escapeHtml(article.title)}</h1>
    ${article.contentHtml}
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalisePlainText(content: string): string {
  return content
    .replace(/\r\n|\r/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function escapeMarkdown(value: string): string {
  return value.replace(/[\\\[\]\(\)!]/g, match => `\\${match}`);
}
