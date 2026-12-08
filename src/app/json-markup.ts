/** A universal JSON ⇄ XML codec for message fields. Objects become child
 * elements named after their keys; arrays become `<item>` children; strings
 * are text with real newlines; numbers, booleans, null and empty containers
 * carry a `t` attribute so XML's string-only model stays lossless. Unusual
 * keys use `<entry name="…">`. Whitespace inside text is preserved exactly. */

export type MarkupErrorCode =
  | "invalid-xml"
  | "bad-type"
  | "bad-attribute"
  | "unexpected-text"
  | "duplicate-key"
  | "bad-value";

export class MarkupError extends Error {
  readonly code: MarkupErrorCode;

  constructor(code: MarkupErrorCode, message: string) {
    super(message);
    this.name = "MarkupError";
    this.code = code;
  }
}

const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9._-]*$/;
const RESERVED_FIELDS = new Set(["entry", "item"]);
const INVALID_XML_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

const fieldTag = (key: string): boolean =>
  FIELD_NAME.test(key) &&
  !RESERVED_FIELDS.has(key) &&
  !key.toLowerCase().startsWith("xml");

const sanitize = (value: string): string =>
  value.replace(INVALID_XML_TEXT, "\uFFFD");

const escapeText = (value: string): string =>
  sanitize(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll("\r", "&#13;")
    .replaceAll("]]>", "]]&gt;");

const escapeAttribute = (value: string): string =>
  sanitize(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\n", "&#10;")
    .replaceAll("\r", "&#13;")
    .replaceAll("\t", "&#9;");

const attribute = (name: string, value: string): string =>
  ` ${name}="${escapeAttribute(value)}"`;

const serializeValue = (
  tag: string,
  value: unknown,
  indent: string,
  attributes = "",
): string => {
  if (typeof value === "string")
    return value === ""
      ? `${indent}<${tag}${attributes}/>`
      : `${indent}<${tag}${attributes}>${escapeText(value)}</${tag}>`;

  if (typeof value === "number") {
    if (!Number.isFinite(value)) return `${indent}<${tag}${attributes} t="z"/>`;
    return `${indent}<${tag}${attributes} t="n">${value}</${tag}>`;
  }

  if (typeof value === "boolean")
    return `${indent}<${tag}${attributes} t="b">${value}</${tag}>`;

  if (Array.isArray(value)) {
    if (value.length === 0) return `${indent}<${tag}${attributes} t="a"/>`;
    const items = value
      .map((item) => serializeValue("item", item, `${indent}  `))
      .join("\n");
    return `${indent}<${tag}${attributes} t="a">\n${items}\n${indent}</${tag}>`;
  }

  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).filter(
      ([, child]) => child !== undefined,
    );
    if (entries.length === 0) return `${indent}<${tag}${attributes} t="o"/>`;
    const fields = entries
      .map(([key, child]) =>
        fieldTag(key)
          ? serializeValue(key, child, `${indent}  `)
          : serializeValue(
              "entry",
              child,
              `${indent}  `,
              attribute("name", key),
            ),
      )
      .join("\n");
    return `${indent}<${tag}${attributes}>\n${fields}\n${indent}</${tag}>`;
  }

  return `${indent}<${tag}${attributes} t="z"/>`;
};

/** One `<katcpt:type>` block; the type is the root tag and the object's keys
 * are its child elements. */
export const serializeBlock = (
  type: string,
  value: Record<string, unknown>,
): string => {
  const entries = Object.entries(value).filter(
    ([, child]) => child !== undefined,
  );
  if (entries.length === 0) return `<katcpt:${type}/>`;
  const fields = entries
    .map(([key, child]) =>
      fieldTag(key)
        ? serializeValue(key, child, "  ")
        : serializeValue("entry", child, "  ", attribute("name", key)),
    )
    .join("\n");
  return `<katcpt:${type}>\n${fields}\n</katcpt:${type}>`;
};

const elements = (element: Element): Element[] => Array.from(element.children);

const readText = (element: Element): string => element.textContent ?? "";

const rejectText = (element: Element): void => {
  for (const node of Array.from(element.childNodes)) {
    if (node.nodeType === 3 && node.nodeValue?.trim())
      throw new MarkupError(
        "unexpected-text",
        `Text inside <${element.localName}> needs its own element.`,
      );
  }
};

const assertAttributes = (element: Element, allowed: string[]): void => {
  for (const attribute of Array.from(element.attributes))
    if (!allowed.includes(attribute.name))
      throw new MarkupError(
        "bad-attribute",
        `<${element.localName}> cannot carry ${attribute.name}.`,
      );
};

const parseValue = (element: Element): unknown => {
  const marker = element.getAttribute("t");
  const children = elements(element);

  if (marker === "n") {
    assertAttributes(element, ["t"]);
    if (children.length)
      throw new MarkupError("bad-value", "A number cannot contain elements.");
    const value = Number(readText(element).trim());
    if (!Number.isFinite(value))
      throw new MarkupError("bad-value", "That number is not valid.");
    return value;
  }

  if (marker === "b") {
    assertAttributes(element, ["t"]);
    if (children.length)
      throw new MarkupError("bad-value", "A boolean cannot contain elements.");
    const text = readText(element).trim();
    if (text !== "true" && text !== "false")
      throw new MarkupError("bad-value", "A boolean must be true or false.");
    return text === "true";
  }

  if (marker === "z") {
    assertAttributes(element, ["t"]);
    if (children.length || readText(element).trim())
      throw new MarkupError("bad-value", "null cannot contain a value.");
    return null;
  }

  if (marker === "a") {
    assertAttributes(element, ["t"]);
    rejectText(element);
    return children.map((child) => {
      if (child.localName !== "item")
        throw new MarkupError(
          "bad-value",
          "An array may only contain <item> elements.",
        );
      if (child.hasAttribute("name"))
        throw new MarkupError("bad-attribute", "<item> cannot carry a name.");
      return parseValue(child);
    });
  }

  if (marker === "o") {
    assertAttributes(element, ["t"]);
    if (children.length || readText(element).trim())
      throw new MarkupError("bad-value", "An empty object cannot hold values.");
    return {};
  }

  if (marker === "s") {
    assertAttributes(element, ["t"]);
    if (children.length)
      throw new MarkupError("bad-value", "A string cannot contain elements.");
    return readText(element);
  }

  if (marker !== null)
    throw new MarkupError("bad-type", `Unknown value type "${marker}".`);

  if (children.length === 0) return readText(element);

  rejectText(element);
  const value: Record<string, unknown> = {};
  for (const child of children) {
    const entry = child.localName === "entry";
    if (!entry && child.hasAttribute("name"))
      throw new MarkupError(
        "bad-attribute",
        `<${child.localName}> cannot carry a name.`,
      );
    const key = entry ? child.getAttribute("name") : child.localName;
    if (key === null)
      throw new MarkupError("bad-attribute", "An entry is missing its name.");
    assertAttributes(child, entry ? ["name", "t"] : ["t"]);
    if (Object.prototype.hasOwnProperty.call(value, key))
      throw new MarkupError(
        "duplicate-key",
        `"${key}" appears more than once.`,
      );
    // The parent already consumed the key; leave only the value's marker.
    if (entry) child.removeAttribute("name");
    value[key] = parseValue(child);
  }
  return value;
};

/** Parse one `<katcpt:type>` block and return its object fields. The wrapper
 * gives the fragment a namespace; DOMParser then owns entities, whitespace and
 * error reporting. */
export const parseBlock = (
  type: string,
  body: string,
): Record<string, unknown> => {
  if (/<!DOCTYPE|<!ENTITY/i.test(body))
    throw new MarkupError(
      "invalid-xml",
      "DOCTYPE and ENTITY declarations are not allowed.",
    );
  const source = `<root xmlns:katcpt="urn:katcpt"><katcpt:${type}>${body}</katcpt:${type}></root>`;
  const document = new DOMParser().parseFromString(source, "application/xml");
  const failure =
    document.getElementsByTagName("parsererror")[0] ??
    document.getElementsByTagNameNS("*", "parsererror")[0];
  if (failure)
    throw new MarkupError(
      "invalid-xml",
      failure.textContent?.trim() || "The markup is not valid XML.",
    );
  const root = document.documentElement.firstElementChild;
  if (!root || root.localName !== type)
    throw new MarkupError("invalid-xml", "The part tag is not closed.");
  assertAttributes(root, []);
  if (root.getAttribute("t") !== null)
    throw new MarkupError("bad-type", "A part must be an object.");
  rejectText(root);
  const value: Record<string, unknown> = {};
  const children = elements(root);
  for (const child of children) {
    const entry = child.localName === "entry";
    if (!entry && child.hasAttribute("name"))
      throw new MarkupError(
        "bad-attribute",
        `<${child.localName}> cannot carry a name.`,
      );
    const key = entry ? child.getAttribute("name") : child.localName;
    if (key === null)
      throw new MarkupError("bad-attribute", "An entry is missing its name.");
    assertAttributes(child, entry ? ["name", "t"] : ["t"]);
    if (Object.prototype.hasOwnProperty.call(value, key))
      throw new MarkupError(
        "duplicate-key",
        `"${key}" appears more than once.`,
      );
    if (entry) child.removeAttribute("name");
    value[key] = parseValue(child);
  }
  return value;
};

export const markupLine = (error: unknown): number | undefined => {
  if (!(error instanceof MarkupError) || error.code !== "invalid-xml")
    return undefined;
  const match = /line (\d+)/i.exec(error.message);
  return match ? Number(match[1]) : undefined;
};
