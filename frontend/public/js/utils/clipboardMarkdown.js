/**
 * @fileoverview Converts HTML copied from the clipboard, such as a pasted job description, into the Markdown subset that
 * the job overview renders. Anything the overview cannot show is dropped.
 */

const SKIPPED_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "IFRAME", "SVG", "IMG", "FORM", "BUTTON", "TEMPLATE"]);
const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "SECTION",
  "ARTICLE",
  "MAIN",
  "HEADER",
  "FOOTER",
  "TABLE",
  "TBODY",
  "THEAD",
  "TR",
  "DL",
  "DT",
  "DD",
  "PRE",
  "HR",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
]);
const HEADING_TAG = /^H([1-6])$/;
const SAFE_LINK = /^https?:\/\/[^\s()]+$/i;

/**
 * Converts copied HTML into the Markdown subset the overview renders.
 * DOMParser builds an inert document, so copied scripts and images never run or load.
 *
 * @param {string} html - Untrusted clipboard HTML.
 * @returns {string} Markdown text.
 */
export function htmlToMarkdown(html) {
  const page = new DOMParser().parseFromString(String(html || ""), "text/html");
  const blocks = [];
  collectBlocks(page.body, blocks);
  return blocks.join("\n\n");
}

/**
 * Appends the Markdown blocks of one container, keeping loose text as paragraphs.
 * @param {Node} parent - The element whose children are converted.
 * @param {string[]} blocks - Receives one Markdown block per paragraph, heading, list, or quote.
 */
function collectBlocks(parent, blocks) {
  let line = "";
  const flush = () => {
    const text = collapseSpace(line);
    if (text) blocks.push(text);
    line = "";
  };
  for (const node of parent.childNodes) {
    if (isBlock(node)) {
      flush();
      appendBlock(node, blocks);
    } else {
      line += inlineMarkdown(node);
    }
  }
  flush();
}

/**
 * Tells whether a node is an element that starts its own block.
 * @param {Node} node - A child node of a container.
 * @returns {node is Element} True for block-level elements such as paragraphs, headings, and lists.
 */
function isBlock(node) {
  return node.nodeType === 1 && BLOCK_TAGS.has(/** @type {Element} */ (node).tagName);
}

/**
 * Renders one block element by its kind.
 * @param {Element} element - A block-level element.
 * @param {string[]} blocks - Receives the Markdown blocks for the element; thematic breaks add none.
 */
function appendBlock(element, blocks) {
  const heading = element.tagName.match(HEADING_TAG);
  if (heading) {
    const text = collapseSpace(element.textContent);
    if (text) blocks.push(`${"#".repeat(Number(heading[1]))} ${text}`);
  } else if (element.tagName === "UL" || element.tagName === "OL") {
    const items = listLines(element);
    if (items.length) blocks.push(items.join("\n"));
  } else if (element.tagName === "BLOCKQUOTE") {
    const inner = [];
    collectBlocks(element, inner);
    inner.forEach((block) => blocks.push(`> ${block.replace(/\n/g, " ")}`));
  } else if (element.tagName !== "HR") {
    collectBlocks(element, blocks);
  }
}

/**
 * Flattens a list, since the Markdown renderer has no nested lists.
 * @param {Element} list - An ordered or unordered list element.
 * @returns {string[]} One Markdown line per item, with nested items following their parent.
 */
function listLines(list) {
  const lines = [];
  [...list.children]
    .filter((item) => item.tagName === "LI")
    .forEach((item, index) => {
      const marker = list.tagName === "OL" ? `${index + 1}. ` : "- ";
      const nested = [...item.children].filter((child) => child.tagName === "UL" || child.tagName === "OL");
      const text = collapseSpace(
        [...item.childNodes]
          .filter((child) => !nested.includes(/** @type {Element} */ (child)))
          .map(inlineMarkdown)
          .join(" "),
      );
      if (text) lines.push(marker + text);
      nested.forEach((child) => lines.push(...listLines(child)));
    });
  return lines;
}

/**
 * Renders text, emphasis, and safe links inside a block.
 * @param {ChildNode} node - A text node or inline element.
 * @returns {string} Markdown for the node and its descendants; ignored elements give "".
 */
function inlineMarkdown(node) {
  if (node.nodeType === 3) return node.textContent;
  if (node.nodeType !== 1) return "";
  const element = /** @type {Element} */ (node);
  if (SKIPPED_TAGS.has(element.tagName.toUpperCase())) return "";
  if (element.tagName === "BR") return " ";
  const inner = [...element.childNodes].map(inlineMarkdown).join("");
  if (element.tagName === "STRONG" || element.tagName === "B") return wrapInline(inner, "**");
  if (element.tagName === "EM" || element.tagName === "I") return wrapInline(inner, "*");
  if (element.tagName === "A") return linkMarkdown(element, inner);
  return inner;
}

/**
 * Keeps surrounding spaces outside the markers so emphasis still renders.
 * @param {string} text - The emphasised text, which may start or end with spaces.
 * @param {string} marker - The Markdown emphasis marker, "**" or "*".
 * @returns {string} The text with the marker around its trimmed content; blank text is returned unchanged.
 */
function wrapInline(text, marker) {
  const trimmed = text.trim();
  if (!trimmed) return text;
  const start = text.indexOf(trimmed);
  return `${text.slice(0, start)}${marker}${trimmed}${marker}${text.slice(start + trimmed.length)}`;
}

/**
 * Renders a link as Markdown when its address is a safe http(s) URL and its label can be written as one.
 * @param {Element} node - The anchor element.
 * @param {string} text - The Markdown already rendered for the anchor's content.
 * @returns {string} A Markdown link, or the plain text when the link cannot be kept.
 */
function linkMarkdown(node, text) {
  const href = node.getAttribute("href") || "";
  const label = collapseSpace(text);
  return label && SAFE_LINK.test(href) && !/[[\]]/.test(label) ? `[${label}](${href})` : text;
}

/**
 * Collapses every run of whitespace to one space and trims the ends.
 * @param {unknown} value - The text to tidy.
 * @returns {string} The text on one line, with single spaces and no leading or trailing space.
 */
function collapseSpace(value) {
  return String(value).replace(/\s+/g, " ").trim();
}
