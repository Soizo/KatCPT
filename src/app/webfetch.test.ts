// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("./exa-search", () => ({ fetchPageViaExa: vi.fn() }));

import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { fetchPageViaExa } from "./exa-search";
import {
  fetchPage,
  isChallengePage,
  MAX_EXCERPT_CHARS,
  readPage,
} from "./webfetch";

const mockFetch = vi.mocked(tauriFetch);
const mockExa = vi.mocked(fetchPageViaExa);

const respond = (body: string, contentType = "text/html") =>
  new Response(body, {
    status: 200,
    headers: { "content-type": contentType },
  });

const readerRespond = (body: string) =>
  respond(body, "text/plain; charset=utf-8");

const readerPage = (markdown: string, title = "Example Domain") => {
  const lines = [
    `Title: ${title}`,
    "",
    "URL Source: https://example.com/notes",
    "",
    "Published Time: Tue, 01 Dec 2026 18:03:11 GMT",
    "",
    "Warning: This is a warning",
    "",
    "Markdown Content:",
    markdown,
  ];
  return readerRespond(lines.join("\n"));
};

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
  new Response(
    `<html><head><title>Just a moment...</title></head><body>Performing security verification</body></html>`,
    { status, headers: { "content-type": "text/html" } },
  );

const exaPage = (markdown = "Thread body.") => ({
  url: "https://example.com/forum",
  title: "Forum thread",
  domain: "example.com",
  markdown,
});

beforeEach(() => {
  mockFetch.mockReset();
  mockExa.mockReset();
  // The crawler is the last resort; tests that exercise it opt in.
  mockExa.mockRejectedValue(new Error("exa down"));
});

describe("fetchPage", () => {
  it("extracts the article and drops the surrounding navigation", async () => {
    mockFetch.mockResolvedValue(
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
  });

  it("resolves a relative link against the page URL", async () => {
    mockFetch.mockResolvedValue(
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
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects a response that is not text when the reader also fails", async () => {
    mockFetch
      .mockResolvedValueOnce(respond("binary", "image/png"))
      .mockRejectedValueOnce(new Error("reader down"));
    await expect(fetchPage("https://example.com/image.png")).rejects.toThrow(
      "content type",
    );
  });

  it("truncates markdown at 8k characters", async () => {
    mockFetch.mockResolvedValue(
      respond(article(prose("sediment").repeat(120))),
    );
    const page = await fetchPage("https://example.com/long");

    expect(page.markdown.endsWith("\n\n[content truncated]")).toBe(true);
    expect(page.markdown).toHaveLength(
      8_000 + "\n\n[content truncated]".length,
    );
  });

  it("falls back to the body text when Readability finds no article", async () => {
    mockFetch.mockResolvedValue(
      respond(
        `<html><head><title>Bare page</title></head><body><div>Just a short note.</div></body></html>`,
      ),
    );
    const page = await fetchPage("https://example.com/bare");

    expect(page.title).toBe("Bare page");
    expect(page.markdown).toContain("Just a short note.");
  });

  it("falls back to Jina Reader when the direct fetch fails", async () => {
    const url = "https://example.com/notes";
    mockFetch
      .mockRejectedValueOnce(new Error("direct down"))
      .mockResolvedValueOnce(
        readerPage("This domain is for use in documentation examples."),
      );
    const page = await fetchPage(url);

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[1]?.[0]).toBe(`https://r.jina.ai/${url}`);
    expect(mockFetch.mock.calls[1]?.[1]).toMatchObject({
      headers: { Accept: "text/plain" },
    });
    expect(page).toEqual({
      url,
      title: "Example Domain",
      domain: "example.com",
      markdown: "This domain is for use in documentation examples.",
    });
  });

  it("falls back to Jina Reader when extraction comes back empty", async () => {
    mockFetch
      .mockResolvedValueOnce(respond("<html><body></body></html>"))
      .mockResolvedValueOnce(readerPage("Reader content."));
    const page = await fetchPage("https://example.com/empty");

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(page.markdown).toBe("Reader content.");
  });

  it("drops the reader preamble from the returned markdown", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("direct down"))
      .mockResolvedValueOnce(
        readerRespond(
          [
            "Title: Clean page",
            "URL Source: https://example.com/page",
            "Published Time: Tue, 01 Dec 2026 18:03:11 GMT",
            "Warning: Something went wrong",
            "",
            "Only the page body.",
          ].join("\n"),
        ),
      );
    const page = await fetchPage("https://example.com/page");

    expect(page.title).toBe("Clean page");
    expect(page.markdown).toBe("Only the page body.");
    expect(page.markdown).not.toMatch(
      /Title:|URL Source:|Published Time:|Warning:/,
    );
  });

  it("names both failures when direct and reader attempts fail", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("direct down"))
      .mockRejectedValueOnce(new Error("HTTP 429"));
    await expect(fetchPage("https://example.com/page")).rejects.toThrow(
      "Couldn't read the page (direct: direct down; reader: HTTP 429; exa: exa down)",
    );
  });

  it("rejects a reader rate limit with the reader reason", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("direct down"))
      .mockResolvedValueOnce(new Response("slow down", { status: 429 }));
    await expect(fetchPage("https://example.com/page")).rejects.toThrow(
      /reader: HTTP 429/,
    );
  });

  it("skips Jina and reads through Exa when the page is a challenge", async () => {
    mockFetch.mockResolvedValueOnce(challenge());
    mockExa.mockResolvedValueOnce(exaPage());

    const page = await fetchPage("https://example.com/forum");

    expect(page.markdown).toBe("Thread body.");
    // The direct read saw the challenge; the browser reader would only hit
    // the same wall, so the crawler is next.
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockExa).toHaveBeenCalledWith("https://example.com/forum");
  });

  it("treats a cf-mitigated response as a bot check", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response("<html></html>", {
        status: 403,
        headers: {
          "content-type": "text/html",
          "cf-mitigated": "challenge",
        },
      }),
    );
    mockExa.mockResolvedValueOnce(exaPage());

    const page = await fetchPage("https://example.com/forum");

    expect(page.markdown).toBe("Thread body.");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("does not return the reader's CAPTCHA page", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("direct down"))
      .mockResolvedValueOnce(
        readerRespond(
          [
            "Title: Just a moment...",
            "URL Source: https://example.com/forum",
            "Warning: This page maybe requiring CAPTCHA, please make sure you are authorized to access this page.",
            "",
            "Markdown Content:",
            "## Performing security verification",
          ].join("\n"),
        ),
      );
    mockExa.mockResolvedValueOnce(exaPage());

    const page = await fetchPage("https://example.com/forum");

    expect(page.markdown).toBe("Thread body.");
  });

  it("names the bot check when the crawler also fails", async () => {
    mockFetch.mockResolvedValueOnce(challenge());
    mockExa.mockRejectedValueOnce(new Error("exa down"));

    await expect(fetchPage("https://example.com/forum")).rejects.toThrow(
      "Couldn't read the page (direct: bot check; exa: exa down)",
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
    mockFetch.mockResolvedValue(longArticle());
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
    mockFetch.mockResolvedValue(longArticle());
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
    mockFetch.mockResolvedValue(respond(article(prose("currents"))));
    const condense = vi.fn(async () => "unused");

    const focused = await readPage(
      "https://example.com/short",
      "currents",
      condense,
    );
    mockFetch.mockResolvedValue(respond(article(prose("currents"))));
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
    mockFetch.mockResolvedValue(longArticle());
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
