// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./model-fetch", () => ({ fetchModelResource: vi.fn() }));
vi.mock("./search-provider", () => ({ resolveSearchChain: vi.fn() }));

import { fetchModelResource } from "./model-fetch";
import { resolveSearchChain } from "./search-provider";
import {
  fetchPage,
  isChallengePage,
  MAX_EXCERPT_CHARS,
  readPage,
} from "./webfetch";

const mockFetchModel = vi.mocked(fetchModelResource);
const mockResolve = vi.mocked(resolveSearchChain);
const mockExtract = vi.fn();

const respond = (body: string, contentType = "text/html", status = 200) => ({
  status,
  url: "https://example.com/",
  contentType,
  cfMitigated: null,
  data: new TextEncoder().encode(body),
});

const article = (body: string, title = "Deep sea vents") => `<!doctype html>
<html>
<head><title>${title}</title></head>
<body>
<nav><a href="/">Site navigation links</a></nav>
<article>
<h1>Deep sea vents</h1>
${body}
</article>
<footer>Footer junk</footer>
</body>
</html>`;

const prose = (word: string) => `<p>${`${word} `.repeat(40)}</p>`;

const challenge = (status = 200) =>
  respond(
    `<html><head><title>Just a moment...</title></head><body>Performing security verification</body></html>`,
    "text/html",
    status,
  );

const extractedPage = (markdown = "Thread body.") => ({
  url: "https://example.com/forum",
  title: "Forum thread",
  domain: "example.com",
  markdown,
});

beforeEach(() => {
  mockFetchModel.mockReset();
  mockExtract.mockReset();
  mockResolve.mockReset();
  // The chain's crawlers are the fallback; tests that exercise it opt in.
  mockExtract.mockRejectedValue(new Error("extract down"));
  mockResolve.mockResolvedValue([
    { label: "Exa", provider: { search: vi.fn(), extract: mockExtract } },
  ]);
});

describe("fetchPage", () => {
  it("extracts the article and drops the surrounding navigation", async () => {
    mockFetchModel.mockResolvedValue(
      respond(
        article(
          `${prose("hydrothermal")}${prose("chemosynthesis")}${prose("tubeworms")}`,
        ),
      ),
    );
    const page = await fetchPage("https://example.com/notes");

    expect(page.domain).toBe("example.com");
    expect(page.title).toBe("Deep sea vents");
    expect(page.markdown).toContain("hydrothermal");
    expect(page.markdown).not.toContain("Site navigation links");
    expect(page.markdown).not.toContain("Footer junk");
    expect(mockExtract).not.toHaveBeenCalled();
  });

  it("resolves a relative link against the page URL", async () => {
    mockFetchModel.mockResolvedValue(
      respond(
        article(
          `${prose("currents")}<p><a href="/docs/guide">Read the guide</a></p>`,
        ),
      ),
    );
    const page = await fetchPage("https://example.com/notes");

    expect(page.markdown).toContain("](https://example.com/docs/guide)");
  });

  it("rejects non-http(s) and local targets before fetching", async () => {
    const urls = [
      "file:///etc/passwd",
      "ftp://example.com/page",
      "http://localhost:3000/page",
      "http://printer.local/page",
      "http://127.0.0.1/page",
      "http://10.0.0.1/page",
      "http://192.168.1.10/page",
      "http://172.16.5.4/page",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/page",
      "http://0.0.0.0/page",
    ];
    for (const url of urls) await expect(fetchPage(url)).rejects.toThrow();
    expect(mockFetchModel).not.toHaveBeenCalled();
  });

  it("rejects a response that is not text when extract also fails", async () => {
    mockFetchModel.mockResolvedValueOnce(respond("binary", "image/png"));
    await expect(fetchPage("https://example.com/image.png")).rejects.toThrow(
      "content type",
    );
  });

  it("truncates markdown at 8k characters", async () => {
    mockFetchModel.mockResolvedValue(
      respond(article(prose("sediment").repeat(120))),
    );
    const page = await fetchPage("https://example.com/long");

    expect(page.markdown.endsWith("\n\n[content truncated]")).toBe(true);
    expect(page.markdown).toHaveLength(
      8_000 + "\n\n[content truncated]".length,
    );
  });

  it("falls back to the body text when Readability finds no article", async () => {
    mockFetchModel.mockResolvedValue(
      respond(
        `<html><head><title>Bare page</title></head><body><div>Just a short note.</div></body></html>`,
      ),
    );
    const page = await fetchPage("https://example.com/bare");

    expect(page.title).toBe("Bare page");
    expect(page.markdown).toContain("Just a short note.");
  });

  it("passes the native byte cap and timeout to model fetch", async () => {
    mockFetchModel.mockResolvedValueOnce(respond(article(prose("currents"))));
    const page = await fetchPage("https://example.com/notes");

    expect(page.markdown).toContain("currents");
    expect(mockFetchModel).toHaveBeenCalledTimes(1);
    expect(mockFetchModel).toHaveBeenCalledWith({
      url: "https://example.com/notes",
      maxBytes: 4 * 1024 * 1024,
      timeoutMs: 30_000,
    });
    expect(mockExtract).not.toHaveBeenCalled();
  });

  it("rejects a non-2xx status instead of reading its body as a page", async () => {
    mockFetchModel.mockResolvedValueOnce(
      respond(article(prose("error page")), "text/html", 503),
    );
    await expect(fetchPage("https://example.com/down")).rejects.toThrow(
      "direct: HTTP 503",
    );
  });

  it("falls back to extract when native model fetch refuses an oversized body", async () => {
    mockFetchModel.mockRejectedValueOnce(
      new Error("response exceeds the 4194304 byte limit"),
    );
    mockExtract.mockResolvedValueOnce(extractedPage("Extracted content."));
    const page = await fetchPage("https://example.com/oversized");

    expect(page.markdown).toBe("Extracted content.");
    expect(mockFetchModel).toHaveBeenCalledTimes(1);
  });

  it("falls back to the source extract when the direct fetch fails", async () => {
    mockFetchModel.mockRejectedValueOnce(new Error("direct down"));
    mockExtract.mockResolvedValueOnce(extractedPage("Extracted content."));
    const page = await fetchPage("https://example.com/forum");

    expect(mockFetchModel).toHaveBeenCalledTimes(1);
    expect(mockExtract).toHaveBeenCalledWith("https://example.com/forum");
    expect(page.markdown).toBe("Extracted content.");
  });

  it("falls back to extract when the local read comes back empty", async () => {
    mockFetchModel.mockResolvedValueOnce(respond("<html><body></body></html>"));
    mockExtract.mockResolvedValueOnce(extractedPage("Extracted content."));
    const page = await fetchPage("https://example.com/empty");

    expect(mockFetchModel).toHaveBeenCalledTimes(1);
    expect(page.markdown).toBe("Extracted content.");
  });

  it("names both failures when direct and extract attempts fail", async () => {
    mockFetchModel.mockRejectedValueOnce(new Error("direct down"));
    mockExtract.mockRejectedValueOnce(new Error("HTTP 429"));
    await expect(fetchPage("https://example.com/page")).rejects.toThrow(
      "Couldn't read the page (direct: direct down; Exa: HTTP 429)",
    );
  });

  it("reads through extract when the page is a challenge", async () => {
    mockFetchModel.mockResolvedValueOnce(challenge());
    mockExtract.mockResolvedValueOnce(extractedPage());

    const page = await fetchPage("https://example.com/forum");

    expect(page.markdown).toBe("Thread body.");
    // The direct read saw the challenge; the crawler is the next reader.
    expect(mockFetchModel).toHaveBeenCalledTimes(1);
    expect(mockExtract).toHaveBeenCalledWith("https://example.com/forum");
  });

  it("treats a cf-mitigated response as a bot check", async () => {
    mockFetchModel.mockResolvedValueOnce({
      ...respond("<html></html>", "text/html", 403),
      cfMitigated: "challenge",
    });
    mockExtract.mockResolvedValueOnce(extractedPage());

    const page = await fetchPage("https://example.com/forum");

    expect(page.markdown).toBe("Thread body.");
    expect(mockFetchModel).toHaveBeenCalledTimes(1);
  });

  it("does not return a challenge page from extract", async () => {
    mockFetchModel.mockRejectedValueOnce(new Error("direct down"));
    mockExtract.mockResolvedValueOnce({
      url: "https://example.com/forum",
      title: "Just a moment...",
      domain: "example.com",
      markdown: "Performing security verification",
    });

    await expect(fetchPage("https://example.com/forum")).rejects.toThrow(
      "Couldn't read the page (direct: direct down; Exa: bot check)",
    );
  });

  it("names the bot check when extract also fails", async () => {
    mockFetchModel.mockResolvedValueOnce(challenge());
    mockExtract.mockRejectedValueOnce(new Error("extract down"));

    await expect(fetchPage("https://example.com/forum")).rejects.toThrow(
      "Couldn't read the page (direct: bot check; Exa: extract down)",
    );
  });

  it("reports when a chain source has no extract", async () => {
    mockResolve.mockResolvedValueOnce([
      { label: "SearXNG", provider: { search: vi.fn() } },
    ]);
    mockFetchModel.mockRejectedValueOnce(new Error("direct down"));

    await expect(fetchPage("https://example.com/page")).rejects.toThrow(
      "Couldn't read the page (direct: direct down; SearXNG: no extract)",
    );
  });

  it("falls through to the next source's extract", async () => {
    const second = vi.fn().mockResolvedValue(extractedPage("Second read."));
    mockResolve.mockResolvedValueOnce([
      { label: "Exa", provider: { search: vi.fn(), extract: mockExtract } },
      { label: "Firecrawl", provider: { search: vi.fn(), extract: second } },
    ]);
    mockFetchModel.mockRejectedValueOnce(new Error("direct down"));

    const page = await fetchPage("https://example.com/forum");
    expect(page.markdown).toBe("Second read.");
    expect(mockExtract).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("aggregates every extract reason when the whole chain fails", async () => {
    mockResolve.mockResolvedValueOnce([
      { label: "Exa", provider: { search: vi.fn(), extract: mockExtract } },
      { label: "Firecrawl", provider: null, reason: "needs an API key" },
    ]);
    mockFetchModel.mockRejectedValueOnce(new Error("direct down"));

    await expect(fetchPage("https://example.com/forum")).rejects.toThrow(
      "Couldn't read the page (direct: direct down; Exa: extract down; Firecrawl: needs an API key)",
    );
  });
});

describe("isChallengePage", () => {
  it("recognizes a bot check by title or body", () => {
    expect(isChallengePage({ title: "Just a moment..." })).toBe(true);
    expect(
      isChallengePage({ markdown: "Attention Required! | Cloudflare" }),
    ).toBe(true);
    expect(
      isChallengePage({ markdown: "Performing security verification" }),
    ).toBe(true);
    expect(
      isChallengePage({ title: "Thread", markdown: "A normal forum post." }),
    ).toBe(false);
  });
});

describe("readPage", () => {
  const longArticle = () => respond(article(prose("sediment").repeat(12)));

  it("replaces a long page with the passages selected for the focus", async () => {
    mockFetchModel.mockResolvedValue(longArticle());
    const condense = vi.fn(
      async (_page: { markdown: string }, _focus: string) =>
        "Only the relevant passage.",
    );

    const page = await readPage(
      "https://example.com/long",
      "what settles here",
      condense,
    );

    expect(condense).toHaveBeenCalledTimes(1);
    expect(condense.mock.calls[0]?.[1]).toBe("what settles here");
    expect(page.markdown).toBe("Only the relevant passage.");
    expect(page.title).toBe("Deep sea vents");
  });

  it("falls back to the full page when the model cannot condense", async () => {
    mockFetchModel.mockResolvedValue(longArticle());
    const condense = vi.fn(async () => {
      throw new Error("model down");
    });

    const page = await readPage(
      "https://example.com/long",
      "what settles here",
      condense,
    );

    expect(page.markdown).toContain("sediment");
    expect(page.markdown.endsWith("[content truncated]")).toBe(false);
  });

  it("does not spend a model call on a short page or without a focus", async () => {
    mockFetchModel.mockResolvedValue(respond(article(prose("currents"))));
    const condense = vi.fn(async () => "unused");

    const focused = await readPage(
      "https://example.com/short",
      "currents",
      condense,
    );
    mockFetchModel.mockResolvedValue(respond(article(prose("currents"))));
    const whole = await readPage(
      "https://example.com/short",
      undefined,
      condense,
    );

    expect(condense).not.toHaveBeenCalled();
    expect(focused.markdown).toContain("currents");
    expect(whole.markdown).toContain("currents");
  });

  it("caps an oversized excerpt", async () => {
    mockFetchModel.mockResolvedValue(longArticle());
    const condense = vi.fn(async () => "x".repeat(MAX_EXCERPT_CHARS + 100));

    const page = await readPage(
      "https://example.com/long",
      "everything",
      condense,
    );

    expect(page.markdown.endsWith("[excerpt truncated]")).toBe(true);
    expect(page.markdown).toHaveLength(
      MAX_EXCERPT_CHARS + "\n\n[excerpt truncated]".length,
    );
  });
});
