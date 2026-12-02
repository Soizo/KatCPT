// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));

import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { fetchPage } from "./webfetch";

const mockFetch = vi.mocked(tauriFetch);

const respond = (body: string, contentType = "text/html") =>
  new Response(body, {
    status: 200,
    headers: { "content-type": contentType },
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

beforeEach(() => {
  mockFetch.mockReset();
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

  it("rejects a response that is not text", async () => {
    mockFetch.mockResolvedValue(respond("binary", "image/png"));
    await expect(fetchPage("https://example.com/image.png")).rejects.toThrow(
      "content type",
    );
  });

  it("truncates markdown at 24k characters", async () => {
    mockFetch.mockResolvedValue(
      respond(article(prose("sediment").repeat(120))),
    );
    const page = await fetchPage("https://example.com/long");

    expect(page.markdown.endsWith("\n\n[content truncated]")).toBe(true);
    expect(page.markdown).toHaveLength(
      24_000 + "\n\n[content truncated]".length,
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
});
