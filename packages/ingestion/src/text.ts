import type { CheerioAPI } from "cheerio";
import type { AnyNode, Element } from "domhandler";

/** A line of text. Table rows carry the table's header row. */
export interface Line {
  text: string;
  tableHeader?: string;
  /** Set on rows of long tables: the row with its caption and column names, to be a text of its own */
  standalone?: string;
  /** A caption or group name that is already part of the standalone rows */
  repeated?: boolean;
}

/**
 * Tables with more text than this are split into one text per row. In a long
 * list, such as the one with exposure limits, a single substance is otherwise
 * hard to find by meaning.
 */
const MAX_WHOLE_TABLE_LENGTH = 400;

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
  // A CSS counter that is increased before each item, so 2 means that 3 is first
  const start = Number(/--start:\s*(\d+)/.exec(list.attribs.style ?? "")?.[1]);
  const suffix = cls.includes("listsuffix-)") ? ")" : ".";
  let index = (start || 0) + 1;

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

interface Cell {
  text: string;
  /** The first column, and the number of columns it covers */
  column: number;
  span: number;
}

/** One text per column. A cell that covers several columns applies to them all. */
function columnTexts(cells: Cell[]): string[] {
  return cells.flatMap(({ text, span }) => Array<string>(span).fill(text));
}

function tableLines(table: Element): Line[] {
  const captions: Line[] = [];
  const rows: Element[] = [];
  const collect = (el: Element) => {
    for (const child of el.children) {
      if (!isElement(child)) continue;
      if (child.name === "tr") rows.push(child);
      else if (child.name === "caption") captions.push(...blockLines(child));
      else collect(child);
    }
  };
  collect(table);

  // Cells that span several rows are repeated, so every row reads on its own
  const spanning: { cell: Cell; rows: number }[] = [];
  const header: string[][] = [];
  const body: Cell[][] = [];
  let inHeader = true;
  for (const row of rows) {
    const cells = row.children
      .filter(isElement)
      .filter((c) => c.name === "td" || c.name === "th");
    const isHeaderRow =
      inHeader && cells.length > 0 && cells.every((c) => c.name === "th");
    const found: Cell[] = [];
    let column = 0;
    const takeSpanning = () => {
      while (spanning[column]?.rows > 0) {
        const { cell } = spanning[column];
        spanning[column].rows--;
        found.push(cell);
        column += cell.span;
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
      const span = Number(cell.attribs.colspan) || 1;
      found.push({ text, column, span });
      spanning[column] = { cell: { text, column, span }, rows: rowspan - 1 };
      column += span;
    }
    takeSpanning();

    if (found.every((cell) => !cell.text)) continue;
    if (isHeaderRow) {
      header.push(columnTexts(found));
    } else {
      inHeader = false;
      body.push(found);
    }
  }
  const write = (texts: string[]) => texts.join(" | ");
  if (body.length === 0) {
    return [...captions, ...header.map((row) => ({ text: write(row) }))];
  }

  const rowTexts = body.map((cells) => write(columnTexts(cells)));
  // Rows of only numbers say nothing on their own
  const withWords = rowTexts.filter((row) => /\p{L}{3}/u.test(row));
  const split =
    header.length > 0 &&
    rowTexts.join("\n").length > MAX_WHOLE_TABLE_LENGTH &&
    withWords.length >= rowTexts.length / 2;
  const tableHeader = header.map(write).join("\n") || undefined;
  if (!split) {
    return [...captions, ...rowTexts.map((text) => ({ text, tableHeader }))];
  }

  const { rows: named, groups } = nameGroups(body);
  return [
    ...captions.map((line) => ({ ...line, repeated: true })),
    ...rowTexts.map((text, i) =>
      groups.has(i)
        ? { text, repeated: true }
        : {
            text,
            tableHeader,
            standalone: [
              ...captions.map((line) => line.text),
              ...labelCells(header, named[i]),
            ].join("\n"),
          },
    ),
  ];
}

/**
 * A row such as "Fibrer:" names the group that the rows "- Asbest" and "- Övriga"
 * below it belong to. Adds the group to those rows, which mean nothing without it.
 */
function nameGroups(body: Cell[][]): { rows: Cell[][]; groups: Set<number> } {
  const groups = new Set<number>();
  let group: { text: string; column: number; row: number } | undefined;
  const rows = body.map((cells, row) => {
    const member = cells.find((c) => /^[-–] /.test(c.text));
    if (group && member?.column === group.column) {
      const { text } = group;
      groups.add(group.row);
      return cells.map((c) =>
        c === member ? { ...c, text: `${text} ${c.text}` } : c,
      );
    }
    const last = cells.filter((c) => c.text).at(-1);
    group = last?.text.endsWith(":")
      ? { text: last.text, column: last.column, row }
      : undefined;
    return cells;
  });
  return { rows, groups };
}

/** Names each value with its column, such as "Ämne: Aceton", and skips empty ones. */
function labelCells(header: string[][], cells: Cell[]): string[] {
  return cells.flatMap((cell) => {
    if (!cell.text) return [];
    const name = columnName(header, cell).replace(/\.$/, "");
    return name ? `${name}: ${cell.text}` : cell.text;
  });
}

function columnName(header: string[][], { column, span }: Cell): string {
  const covered = header.map((row) => row.slice(column, column + span));
  if (span > 1) {
    // A cell below all of "Gräns, ppm" and "Gräns, mg/m³" is just "Gräns": its
    // unit is often neither of the two
    const shared = covered.findIndex(
      ([name, ...rest], i) =>
        name &&
        rest.every((other) => other === name) &&
        header[i].filter((other) => other === name).length === span,
    );
    if (shared !== -1) return covered[shared][0];
  }
  return [...new Set(covered.flat().filter(Boolean))].join(", ");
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
 * A table that continues in the next text gets its header row again, and each
 * row of a long table becomes a text of its own.
 */
export function splitLines(lines: Line[], maxLength: number): string[] {
  const texts: string[] = [];
  let current: string[] = [];
  let length = 0;
  let header: string | undefined;

  const push = () => {
    if (current.length > 0) texts.push(current.join("\n"));
    current = [];
    length = 0;
    header = undefined;
  };

  for (const line of lines) {
    if (line.repeated) continue;
    if (line.standalone) {
      push();
      texts.push(line.standalone);
      continue;
    }
    if (current.length > 0 && length + line.text.length + 1 > maxLength) {
      push();
    }
    if (line.tableHeader && line.tableHeader !== header) {
      current.push(line.tableHeader);
      length += line.tableHeader.length + 1;
    }
    header = line.tableHeader;
    current.push(line.text);
    length += line.text.length + 1;
  }
  push();
  return texts;
}
