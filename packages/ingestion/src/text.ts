import type { CheerioAPI } from "cheerio";
import type { AnyNode, Element } from "domhandler";

/** A line of text. Table rows carry the table's header row. */
export interface Line {
  text: string;
  tableHeader?: string;
}

const SUPERSCRIPT: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "-": "⁻",
  "–": "⁻",
  "−": "⁻",
  "+": "⁺",
};

const INLINE = new Set(
  "a abbr b br em i img math small span strong sub sup u".split(" "),
);

function clean(text: string): string {
  return text.replace(/[\s\u00a0]+/g, " ").trim();
}

function isElement(node: AnyNode): node is Element {
  return node.type === "tag";
}

function hasClass(el: Element, name: string): boolean {
  return (el.attribs.class ?? "").split(/\s+/).includes(name);
}

/** Writes MathML as one line, such as "L_EX = (a + b)/(c)". */
function mathText(node: AnyNode): string {
  if (node.type === "text") return node.data.trim();
  if (!isElement(node)) return "";
  const parts = node.children
    .filter((c) => isElement(c) || (c.type === "text" && c.data.trim()))
    .map(mathText);
  const group = (s: string) => (s.length > 1 ? `(${s})` : s);
  const [base = "", second = "", third = ""] = parts;
  switch (node.name) {
    case "mfrac":
      return `(${base})/(${second})`;
    case "msqrt":
      return `√(${parts.join(" ")})`;
    case "msup":
    case "mover":
      return `${base}^${group(second)}`;
    case "msub":
    case "munder":
      return `${base}_${group(second)}`;
    case "msubsup":
    case "munderover":
      return `${base}_${group(second)}^${group(third)}`;
    default:
      return parts.join(" ");
  }
}

function inlineText(node: AnyNode): string {
  if (node.type === "text") return node.data;
  if (!isElement(node)) return "";
  switch (node.name) {
    case "br":
      return " ";
    case "img":
      // In some tables an image is the only thing that says allowed/forbidden
      return clean(node.attribs.alt ?? "")
        ? ` [Bild: ${clean(node.attribs.alt)}] `
        : " [Bild] ";
    case "math":
      return ` ${mathText(node)} `;
    case "sup": {
      const text = node.children.map(inlineText).join("");
      return [...text].every((c) => c in SUPERSCRIPT)
        ? [...text].map((c) => SUPERSCRIPT[c]).join("")
        : text;
    }
    case "button":
      return hasClass(node, "footnote")
        ? ` [${node.attribs["data-footnote"] ?? clean(node.children.map(inlineText).join(""))}]`
        : "";
    default:
      if (hasClass(node, "provision__dialog-wrapper")) return "";
      return node.children.map(inlineText).join("");
  }
}

/** The text of a heading, without its footnotes. */
export function headingText($: CheerioAPI, el: Element): string {
  const copy = $(el).clone();
  copy.find("button, .provision__dialog-wrapper").remove();
  return clean(inlineText(copy[0]));
}

function toRoman(n: number): string {
  const units = ["", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix"];
  const tens = ["", "x", "xx", "xxx"];
  return (tens[Math.floor(n / 10)] ?? "") + units[n % 10];
}

function toAlpha(n: number): string {
  const letter = String.fromCharCode(97 + ((n - 1) % 26));
  return n > 26 ? toAlpha(Math.floor((n - 1) / 26)) + letter : letter;
}

function listLines(list: Element, parentMarker: string): Line[] {
  const cls = list.attribs.class ?? "";
  const start = Number(/--start:\s*(\d+)/.exec(list.attribs.style ?? "")?.[1]);
  const suffix = cls.includes("listsuffix-)") ? ")" : ".";
  let index = start || 1;

  const lines: Line[] = [];
  for (const item of list.children) {
    if (!isElement(item) || item.name !== "li") continue;
    let marker = "-";
    if (list.name === "ol") {
      const number = cls.includes("lower-alpha")
        ? toAlpha(index)
        : cls.includes("lower-roman")
          ? toRoman(index)
          : String(index);
      marker =
        (hasClass(list, "nestedcounter") ? parentMarker : "") + number + suffix;
      index++;
    }
    blockLines(item, marker).forEach((line, i) => {
      lines.push({
        ...line,
        text:
          i === 0 && !line.tableHeader
            ? `${marker} ${line.text}`
            : `  ${line.text}`,
      });
    });
  }
  return lines;
}

function tableLines(table: Element): Line[] {
  const lines: Line[] = [];
  const rows: Element[] = [];
  const collect = (el: Element) => {
    for (const child of el.children) {
      if (!isElement(child)) continue;
      if (child.name === "tr") rows.push(child);
      else if (child.name === "caption") lines.push(...blockLines(child));
      else collect(child);
    }
  };
  collect(table);

  // Cells that span several rows are repeated, so every row reads on its own
  const spanning: { text: string; rows: number }[] = [];
  const header: string[] = [];
  let inHeader = true;
  for (const row of rows) {
    const cells = row.children
      .filter(isElement)
      .filter((c) => c.name === "td" || c.name === "th");
    const isHeaderRow =
      inHeader && cells.length > 0 && cells.every((c) => c.name === "th");
    const texts: string[] = [];
    let column = 0;
    const takeSpanning = () => {
      while (spanning[column]?.rows > 0) {
        spanning[column].rows--;
        texts.push(spanning[column].text);
        column++;
      }
    };
    for (const cell of cells) {
      takeSpanning();
      const text = clean(
        blockLines(cell)
          .map((l) => l.text)
          .join(" "),
      );
      const rowspan = Number(cell.attribs.rowspan) || 1;
      const colspan = Number(cell.attribs.colspan) || 1;
      for (let i = 0; i < colspan; i++) {
        const value = i === 0 || isHeaderRow ? text : "";
        spanning[column] = { text: value, rows: rowspan - 1 };
        texts.push(value);
        column++;
      }
    }
    takeSpanning();

    if (texts.every((t) => !t)) continue;
    const text = texts.join(" | ");
    if (isHeaderRow) {
      header.push(text);
    } else {
      inHeader = false;
      lines.push({ text, tableHeader: header.join("\n") || undefined });
    }
  }
  if (inHeader) lines.push(...header.map((text) => ({ text })));
  return lines;
}

/** Turns an element into lines of plain text, one per paragraph, list item or table row. */
export function blockLines(root: Element, marker = ""): Line[] {
  const lines: Line[] = [];
  let run = "";
  let footnote = "";
  const flush = () => {
    const text = clean(run);
    if (text) lines.push({ text });
    run = "";
  };

  const visit = (node: AnyNode) => {
    if (node.type === "text") {
      run += node.data;
      return;
    }
    if (!isElement(node)) return;
    if (node.name === "button") {
      if (hasClass(node, "footnote")) footnote = inlineText(node).trim();
      run += inlineText(node);
    } else if (INLINE.has(node.name)) {
      // Links to guidance on the site are not part of the regulation
      if (!hasClass(node, "provisioncmsurl")) {
        const inner = node.children.find(
          (c) => isElement(c) && c.name === "button",
        );
        if (inner) node.children.forEach(visit);
        else run += inlineText(node);
      }
    } else if (node.name === "ol" || node.name === "ul") {
      flush();
      lines.push(...listLines(node, marker));
    } else if (node.name === "table") {
      flush();
      lines.push(...tableLines(node));
    } else if (hasClass(node, "footnote")) {
      flush();
      const text = blockLines({ ...node, attribs: {} } as Element)
        .map((l) => l.text)
        .join(" ");
      if (text) lines.push({ text: `${footnote} ${text}`.trim() });
    } else {
      flush();
      node.children.forEach(visit);
      flush();
    }
  };
  root.children.forEach(visit);
  flush();
  return lines;
}

/**
 * Joins lines into texts of at most maxLength characters where possible.
 * A table that continues in the next text gets its header row again.
 */
export function splitLines(lines: Line[], maxLength: number): string[] {
  const texts: string[] = [];
  let current: string[] = [];
  let length = 0;
  let header: string | undefined;

  for (const line of lines) {
    if (current.length > 0 && length + line.text.length + 1 > maxLength) {
      texts.push(current.join("\n"));
      current = [];
      length = 0;
      header = undefined;
    }
    if (line.tableHeader && line.tableHeader !== header) {
      current.push(line.tableHeader);
      length += line.tableHeader.length + 1;
    }
    header = line.tableHeader;
    current.push(line.text);
    length += line.text.length + 1;
  }
  if (current.length > 0) texts.push(current.join("\n"));
  return texts;
}
