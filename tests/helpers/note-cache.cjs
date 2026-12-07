// Derives a `NoteContent` (src/core/ports/note-reader.ts) from Markdown, the way Obsidian's metadata
// cache would, for tests only: ATX headings (indented by up to 3 spaces too), setext headings, fenced
// code, thematic breaks, blank-line blocks and lists, with 0-based lines and offsets (a heading's
// offset is at its line start, a setext heading's end covers its underline). Frontmatter: `key: value`, `[a, b]` lists and `- item` lists.
const fs = require('node:fs');
const path = require('node:path');

const FIXTURES = path.join(__dirname, '../fixtures/vault-index');

/** The text of a fixture note, with LF line endings on every OS. */
const fixtureText = (name) => fs.readFileSync(path.join(FIXTURES, name), 'utf8').replace(/\r\n/g, '\n');

function parseValue(text) {
  if (text.startsWith('[') && text.endsWith(']')) return text.slice(1, -1).split(',').map((item) => item.trim()).filter(Boolean);
  if (text === 'true' || text === 'false') return text === 'true';
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  return text;
}

function parseFrontmatter(lines) {
  const out = {};
  let list = null;
  for (const line of lines) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && list) {
      out[list].push(parseValue(item[1].trim()));
      continue;
    }
    const pair = /^([^:]+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    list = pair[2] === '' ? pair[1] : null;
    out[pair[1]] = pair[2] === '' ? [] : parseValue(pair[2].trim());
  }
  return out;
}

const LIST = /^\s*([-*+]|\d+[.)])\s/;
const ATX = /^ {0,3}(#{1,6})\s+(.*?)\s*$/;
const UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
const BREAK = /^ {0,3}(-{3,}|\*{3,}|_{3,})[ \t]*$/;

function noteContent(filePath, text) {
  const lines = text.split('\n');
  const offsets = [];
  let offset = 0;
  for (const line of lines) {
    offsets.push(offset);
    offset += line.length + 1;
  }
  const end = (line) => offsets[line] + lines[line].length;
  let at = 0;
  let frontmatter = null;
  let bodyStart = 0;
  if (lines[0] === '---') {
    const close = lines.indexOf('---', 1);
    frontmatter = parseFrontmatter(lines.slice(1, close));
    bodyStart = end(close);
    at = close + 1;
  }
  const headings = [];
  const blocks = [];
  const block = (type, first, last) => blocks.push({ type, startLine: first, endLine: last, startOffset: offsets[first], endOffset: end(last) });
  while (at < lines.length) {
    const line = lines[at];
    const heading = ATX.exec(line);
    if (line.trim() === '') {
      at++;
    } else if (heading) {
      headings.push({ text: heading[2], level: heading[1].length, line: at, offset: offsets[at], endOffset: end(at) });
      at++;
    } else if (line.startsWith('```')) {
      let last = at + 1;
      while (last < lines.length - 1 && !lines[last].startsWith('```')) last++;
      block('code', at, last);
      at = last + 1;
    } else if (BREAK.test(line)) {
      // After a blank line (or another block) `---` is a thematic break, not a setext underline.
      block('thematicBreak', at, at);
      at++;
    } else {
      const type = LIST.test(line) ? 'list' : 'paragraph';
      let last = at;
      const underlines = (i) => type === 'paragraph' && UNDERLINE.test(lines[i]);
      while (last + 1 < lines.length && lines[last + 1].trim() !== '' && !/^( {0,3}#{1,6}\s|```)/.test(lines[last + 1]) && !underlines(last + 1)) last++;
      if (last + 1 < lines.length && underlines(last + 1)) {
        const title = lines.slice(at, last + 1).map((l) => l.trim()).join('\n');
        last++;
        const level = lines[last].trim().startsWith('=') ? 1 : 2;
        headings.push({ text: title, level, line: at, offset: offsets[at], endOffset: end(last) });
      } else {
        block(type, at, last);
      }
      at = last + 1;
    }
  }
  const asList = (value) => (value === undefined ? [] : Array.isArray(value) ? value.map(String) : [String(value)]);
  return {
    path: filePath,
    title: filePath.split('/').pop().replace(/\.md$/, ''),
    aliases: asList(frontmatter?.aliases),
    tags: asList(frontmatter?.tags).map((tag) => `#${tag}`),
    frontmatter,
    text,
    headings,
    blocks,
    bodyStart,
  };
}

module.exports = { noteContent, fixtureText };
