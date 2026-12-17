/**
 * @fileoverview Converts the Markdown subset War Room renders into readable plain text,
 * for places that cannot render Markdown, such as a spreadsheet cell.
 */

// Links, autolinks, code, and emphasis. Underscore emphasis must sit at word boundaries so snake_case survives.
// A backslash-escaped marker is literal text.
const INLINE =
  /\[([^\]]+)\]\(([^\s)]+)\)|<(https?:\/\/[^\s>]+)>|`([^`]+)`|(?<!\\)\*\*(.+?)\*\*|(?<![\\\w])__(.+?)__(?!\w)|(?<!\\)\*(?!\s)(.+?)\*|(?<![\\\w])_(?!\s)(.+?)_(?!\w)/g;
const ESCAPED = /\\([\\`*_{}[\]()#+\-.!>|])/g;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const FENCE = /^\s*(?:```|~~~)/;

/**
 * Rewrites one inline match as text: a link becomes "label (url)", and markers around code or emphasis are dropped.
 * @param {string} match - The whole matched text; unused, but it comes first in a replace callback.
 * @param {string | undefined} label - Link label, when the match is a link.
 * @param {string | undefined} url - Link address, when the match is a link.
 * @param {string | undefined} autolink - Address in angle brackets, when the match is an autolink.
 * @param {string | undefined} code - Code text, when the match is inline code.
 * @param {...(string | undefined)} emphasis - The four emphasis capture groups (only one is set), then the match offset and
 *   the whole string, which are ignored.
 * @returns {string} The text that replaces the match.
 */
function inlineMatch(match, label, url, autolink, code, ...emphasis) {
  if (label !== undefined) return label === url ? url : `${inlineText(label)} (${url})`;
  if (autolink !== undefined) return autolink;
  if (code !== undefined) return code;
  return inlineText(emphasis.slice(0, 4).find((text) => text !== undefined));
}

/**
 * Converts the inline Markdown in a piece of text to plain text.
 * @param {string} text - Text that may hold links, code, emphasis, and escaped markers.
 * @returns {string} The text without its inline markers.
 */
function inlineText(text) {
  return text.replace(INLINE, inlineMatch).replace(ESCAPED, "$1");
}

/**
 * Replaces tabs with two spaces so list indentation reads the same everywhere.
 * @param {string} prefix - The whitespace before a list marker.
 * @returns {string} The prefix with each tab written as two spaces.
 */
function indent(prefix) {
  return prefix.replace(/\t/g, "  ");
}

/**
 * Converts one Markdown line to text.
 * @param {string} line - One line of Markdown.
 * @returns {string} The line as plain text; rules and code fences become empty.
 */
function lineText(line) {
  if (RULE.test(line) || FENCE.test(line)) return "";
  const heading = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
  if (heading) return inlineText(heading[1]);
  const quote = line.match(/^\s*>\s?(.*)$/);
  if (quote) return lineText(quote[1]);
  const bullet = line.match(/^(\s*)[-*+•]\s+(.+)$/);
  if (bullet) return `${indent(bullet[1])}• ${inlineText(bullet[2])}`;
  const numbered = line.match(/^(\s*)(\d+[.)])\s+(.+)$/);
  if (numbered) return `${indent(numbered[1])}${numbered[2]} ${inlineText(numbered[3])}`;
  return inlineText(line.trim());
}

/**
 * Converts Markdown to plain text. Headings, emphasis, and code lose their markers, links read
 * "label (url)", bullets start with "• ", line and paragraph breaks are kept, and runs of blank
 * lines collapse to one.
 *
 * @param {unknown} value - Markdown source; null and undefined become "".
 * @returns {string} The plain text.
 */
export function markdownToText(value) {
  const lines = String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(lineText);
  return lines
    .join("\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
