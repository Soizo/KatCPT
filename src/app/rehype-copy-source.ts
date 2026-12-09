/* Rehype pass: keep the original source on copyable blocks that KaTeX or the
   table renderer would otherwise replace with presentation markup. */

type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

const classesOf = (node: HastNode): string[] => {
  const value = node.properties?.className;
  return Array.isArray(value)
    ? value.filter((c): c is string => typeof c === "string")
    : [];
};

const textOf = (node: HastNode): string => {
  if (node.type === "text") return node.value ?? "";
  if (node.type === "element" && node.tagName === "br") return " ";
  return node.children?.map(textOf).join("") ?? "";
};

const cell = (value: string): string =>
  value.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();

const rowOf = (row: HastNode): string[] =>
  (row.children ?? [])
    .filter((child) => child.type === "element" && child.tagName === "td")
    .map((cellNode) => cell(textOf(cellNode)));

const headerOf = (row: HastNode): string[] =>
  (row.children ?? [])
    .filter((child) => child.type === "element" && child.tagName === "th")
    .map((cellNode) => cell(textOf(cellNode)));

/** GFM tables always carry a header row; the delimiter row keeps them valid
 * markdown even when a cell is empty. */
export const tableToMarkdown = (table: HastNode): string => {
  const sections = (table.children ?? []).filter(
    (child) =>
      child.type === "element" &&
      (child.tagName === "thead" ||
        child.tagName === "tbody" ||
        child.tagName === "tfoot"),
  );
  const rows = sections.flatMap((section) =>
    (section.children ?? []).filter(
      (child) => child.type === "element" && child.tagName === "tr",
    ),
  );
  const directRows = (table.children ?? []).filter(
    (child) => child.type === "element" && child.tagName === "tr",
  );
  const allRows = rows.length > 0 ? rows : directRows;
  if (allRows.length === 0) return "";

  const header = headerOf(allRows[0]);
  const columns = header.length || rowOf(allRows[0]).length;
  const heading = header.length > 0 ? header : rowOf(allRows[0]);
  const body = allRows.slice(1).map(rowOf);
  const line = (values: string[]) =>
    `| ${Array.from(
      { length: columns },
      (_, index) => values[index] ?? "",
    ).join(" | ")} |`;

  return [
    line(heading),
    line(Array.from({ length: columns }, () => "---")),
    ...body.map(line),
  ].join("\n");
};

const isMathBlock = (node: HastNode): boolean => {
  if (node.type !== "element" || node.tagName !== "pre") return false;
  const code = (node.children ?? []).find(
    (child) => child.type === "element" && child.tagName === "code",
  );
  if (!code) return false;
  const classes = classesOf(code);
  return classes.includes("language-math") && !classes.includes("math-inline");
};

const walk = (node: HastNode): HastNode => {
  if (!node.children) return node;
  if (node.type === "element" && node.tagName === "table") {
    const markdown = tableToMarkdown(node);
    if (markdown)
      node.properties = { ...node.properties, dataMarkdown: markdown };
  }
  node.children = node.children.map((child) => {
    if (isMathBlock(child)) {
      const source = textOf(child).trim();
      return {
        type: "element",
        tagName: "span",
        properties: {
          className: ["aui-latex-block"],
          ...(source ? { dataLatex: source } : {}),
        },
        children: [child],
      };
    }
    return walk(child);
  });
  return node;
};

/** Rehype plugin: attach markdown to tables and wrap display math with its
 * source, so the React renderers can offer a copy action. */
export const rehypeCopySource =
  () =>
  (tree: HastNode): void => {
    walk(tree);
  };
