import { describe, expect, it } from "vitest";
import {
  gmailViewUrl,
  parseGmailCardModel,
  shortMailDate,
} from "./gmail-card-data";

describe("Gmail card data parser", () => {
  it("extracts thread summaries from nested messages and newest date", () => {
    const model = parseGmailCardModel("search_threads", {
      nextPageToken: "tok-2",
      threads: [
        {
          id: "thread-1",
          messageCount: 3,
          viewUrl: "https://mail.google.com/mail/u/0/#inbox/thread-1",
          // Deliberately newest-first to prove date-based latest selection.
          messages: [
            {
              id: "m-new",
              subject: "Quarterly plan update",
              sender: "alice@example.com",
              addressDisplayNames: [
                { emailAddress: "alice@example.com", displayName: "Alice" },
              ],
              snippet: "  Latest   snippet line  ",
              date: "2026-12-31T10:00:00Z",
              labelIds: ["INBOX", "UNREAD"],
            },
            {
              id: "m-old",
              subject: "Quarterly plan",
              sender: "bob@example.com",
              date: "2026-12-30T10:00:00Z",
              labelIds: ["INBOX"],
            },
          ],
        },
      ],
    });

    expect(model.kind).toBe("threads");
    if (model.kind !== "threads") return;
    expect(model.nextPageToken).toBe("tok-2");
    expect(model.items[0]).toMatchObject({
      id: "thread-1",
      subject: "Quarterly plan update",
      sender: "Alice <alice@example.com>",
      snippet: "Latest snippet line",
      date: "2026-12-31T10:00:00Z",
      unread: true,
      messageCount: 3,
      viewUrl: "https://mail.google.com/mail/u/0/#inbox/thread-1",
    });
  });

  it("never renders untrusted non-Gmail URLs as Open in Gmail links", () => {
    expect(gmailViewUrl("javascript:alert(1)", "abc123")).toBe(
      "https://mail.google.com/mail/u/0/#all/abc123",
    );
    expect(gmailViewUrl("https://evil.example/phish")).toBeUndefined();
    expect(
      gmailViewUrl("https://mail.google.com.evil.example/x"),
    ).toBeUndefined();
    expect(gmailViewUrl("https://mail.google.com/mail/u/0/#inbox/1")).toBe(
      "https://mail.google.com/mail/u/0/#inbox/1",
    );
  });

  it("targets Open in Gmail links at the bound account's address, not u/0", () => {
    // A u/0 viewUrl returned by Google for a second account must not open the
    // browser's first signed-in account.
    expect(
      gmailViewUrl(
        "https://mail.google.com/mail/u/0/#inbox/19abc",
        "19abc",
        "work@example.com",
      ),
    ).toBe(
      "https://mail.google.com/mail/?authuser=work%40example.com#all/19abc",
    );
    // Without a safe id, strip the u/<n> prefix and set authuser on the URL.
    const rewritten = gmailViewUrl(
      "https://mail.google.com/mail/u/0/#drafts/r-1",
      undefined,
      "work+tag@example.com",
    );
    const url = new URL(rewritten!);
    expect(url.pathname).toBe("/mail/");
    expect(url.searchParams.get("authuser")).toBe("work+tag@example.com");
    expect(url.hash).toBe("#drafts/r-1");
    // Untrusted origins never become links even with an account email.
    expect(
      gmailViewUrl("https://evil.example/x", undefined, "work@example.com"),
    ).toBeUndefined();
    // Non-email accountEmail strings never reach query strings.
    expect(
      gmailViewUrl(
        "https://mail.google.com/mail/u/0/#inbox/abc",
        "abc",
        "bad email",
      ),
    ).toBe("https://mail.google.com/mail/u/0/#inbox/abc");

    const model = parseGmailCardModel(
      "get_thread",
      {
        id: "t1",
        messages: [{ id: "m1", subject: "Hi" }],
      },
      "work@example.com",
    );
    expect(model.kind).toBe("thread");
    if (model.kind !== "thread") return;
    expect(model.viewUrl).toBe(
      "https://mail.google.com/mail/?authuser=work%40example.com#all/t1",
    );
    expect(model.items[0].viewUrl).toBe(
      "https://mail.google.com/mail/?authuser=work%40example.com#all/m1",
    );
  });

  it("parses messages, drafts, labels and filters shapes", () => {
    const message = parseGmailCardModel("get_message", {
      id: "m1",
      subject: "Invoice",
      sender: "billing@example.com",
      toRecipients: ["me@example.com"],
      date: "2026-12-22T09:12:30Z",
      plaintextBody: "Hello world",
      labelIds: ["INBOX"],
      attachments: [{ filename: "invoice.pdf", mimeType: "application/pdf" }],
      attachmentIds: ["a1"],
    });
    expect(message.kind).toBe("message");
    if (message.kind === "message") {
      expect(message.item.body).toBe("Hello world");
      expect(message.item.attachments).toEqual([
        { filename: "invoice.pdf", mimeType: "application/pdf" },
      ]);
    }

    const labels = parseGmailCardModel("list_labels", {
      labels: [
        {
          labelId: "INBOX",
          name: "INBOX",
          messagesUnread: 4,
          messagesTotal: 20,
        },
        { labelId: "X", name: "" },
      ],
    });
    expect(labels).toEqual({
      kind: "labels",
      items: [{ labelId: "INBOX", name: "INBOX", unread: 4, total: 20 }],
    });

    const filters = parseGmailCardModel("list_filters", {
      filters: [
        {
          id: "f1",
          criteria: { from: "news@example.com", hasAttachment: true },
          action: { addLabelIds: ["Label_1"], removeLabelIds: ["INBOX"] },
        },
      ],
    });
    expect(filters).toEqual({
      kind: "filters",
      items: [
        {
          id: "f1",
          criteria: "from: news@example.com · hasAttachment: true",
          action: "addLabelIds: Label_1 · removeLabelIds: INBOX",
        },
      ],
    });

    expect(parseGmailCardModel("list_drafts", {})).toEqual({
      kind: "drafts",
      items: [],
      nextPageToken: undefined,
    });
    expect(parseGmailCardModel("search_threads", {})).toMatchObject({
      kind: "threads",
      items: [],
    });
  });

  it("accepts legacy stringified results and falls back for plain text", () => {
    const legacy = parseGmailCardModel(
      "get_draft",
      JSON.stringify({
        id: "d1",
        subject: "Hello",
        toRecipients: ["a@b.com"],
        plaintextBody: "Body text",
        viewUrl: "https://mail.google.com/mail/u/0/#drafts/d1",
      }),
    );
    expect(legacy.kind).toBe("draft");
    if (legacy.kind === "draft") {
      expect(legacy.item.subject).toBe("Hello");
      expect(legacy.item.body).toBe("Body text");
    }

    expect(parseGmailCardModel("list_labels", "(no output)")).toEqual({
      kind: "raw",
      text: "(no output)",
    });
    expect(shortMailDate("2026-12-22T09:12:30Z")).toBe("2026-12-22 09:12");
  });
});
