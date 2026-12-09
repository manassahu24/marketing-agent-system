/**
 * Dependency-free, escape-first Markdown renderer.
 *
 * Security posture (docs/SECURITY.md §7): every byte of source content is HTML-escaped *before*
 * any inline formatting is applied, so provider output, AI-generated docs or user-supplied markdown
 * can never inject markup. Links are restricted to http/https/mailto and relative anchors, and
 * attribute values are rendered from escaped text only. No `dangerouslySetInnerHTML` on raw input
 * anywhere else in the app.
 */

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(input: string): string {
  return input.replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 80);
}

type InlineOptions = { headings?: Set<string> };

/** Inline formatting: code, bold, italic, strikethrough, links. Input must already be escaped. */
function inline(escaped: string, options: InlineOptions = {}): string {
  let out = escaped;
  // Inline code first so other markers inside code spans stay literal.
  out = out.replace(/`([^`]+)`/g, (_m, code: string) => `<code class="md-code">${code}</code>`);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong class="md-strong">$1</strong>');
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em class="md-em">$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del class="md-del">$1</del>');
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
    const decoded = href
      .replace(/&amp;/g, "&")
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">");
    const allowed = /^(https?:\/\/|mailto:|\/|#)/i.test(decoded);
    if (!allowed) return label;
    const attr = escapeHtml(decoded);
    const external = /^https?:\/\//i.test(decoded);
    const rel = external ? ' rel="noopener noreferrer nofollow" target="_blank"' : "";
    return `<a class="md-link" href="${attr}"${rel}>${label}</a>`;
  });
  // Long technical tokens (routes, flags, ADR ids) wrap instead of overflowing.
  out = out.replace(/(<code class="md-code">)([^<]{28,})(<\/code>)/g, (_m, a: string, b: string, c: string) => {
    const wrapped = b.replace(/([._/\\-])/g, "$1&#8203;");
    return `${a}${wrapped}${c}`;
  });
  void options;
  return out;
}

export type Heading = { id: string; text: string; level: 2 | 3 };

/**
 * Renders markdown to HTML. Supports headings, paragraphs, fenced code, tables, ordered/unordered
 * lists, blockquotes and horizontal rules — the subset this documentation set actually uses.
 */
export function renderMarkdown(markdown: string): { html: string; headings: Heading[] } {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const html: string[] = [];
  const headings: Heading[] = [];
  const usedIds = new Set<string>();
  const knownIds = new Set<string>();

  // Pre-scan headings so we can reserve ids before rendering.
  for (const raw of lines) {
    const m = /^(#{2,3})\s+(.*)$/.exec(raw.trim());
    if (m) {
      let id = slugify(m[2]);
      let n = 2;
      while (usedIds.has(id)) id = `${slugify(m[2])}-${n++}`;
      usedIds.add(id);
      knownIds.add(id);
      headings.push({ id, text: m[2], level: m[1].length === 2 ? 2 : 3 });
    }
  }

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fence = /^```(\w+)?\s*$/.exec(line.trim());
    if (fence) {
      const lang = fence[1] ?? "";
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1;
      const escaped = escapeHtml(body.join("\n"));
      html.push(
        `<figure class="md-figure"><figcaption class="md-figcaption">${
          escapeHtml(lang || "code")
        }</figcaption><pre class="md-pre"><code>${escaped}</code></pre></figure>`,
      );
      continue;
    }

    // Headings
    const h = /^(#{1,6})\s+(.*)$/.exec(line.trim());
    if (h) {
      const level = h[1].length;
      const text = h[2].trim();
      const heading = headings.find((cand) => cand.text === text);
      const id = heading ? ` id="${heading.id}"` : "";
      const cls =
        level === 1
          ? "md-h1"
          : level === 2
            ? "md-h2"
            : level === 3
              ? "md-h3"
              : "md-h4";
      html.push(`<h${level} class="${cls}"${id}>${inline(escapeHtml(text), { headings: knownIds })}</h${level}>`);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      html.push('<hr class="md-hr" />');
      i += 1;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line.trim())) {
      const body: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        body.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      html.push(
        `<blockquote class="md-quote">${body
          .map((b) => `<p>${inline(escapeHtml(b))}</p>`)
          .join("")}</blockquote>`,
      );
      continue;
    }

    // Table
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? "")) {
      const rows: string[][] = [];
      const parseRow = (l: string) =>
        l
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const header = parseRow(line);
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      const cell = (value: string, tag: "th" | "td") =>
        `<${tag} class="md-cell">${inline(escapeHtml(value))}</${tag}>`;
      html.push(
        `<div class="md-table-wrap"><table class="md-table"><thead><tr>${header
          .map((c) => cell(c, "th"))
          .join("")}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => cell(c, "td")).join("")}</tr>`)
          .join("")}</tbody></table></div>`,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      html.push(
        `<ol class="md-ol">${items
          .map((it) => `<li class="md-li">${inline(escapeHtml(it))}</li>`)
          .join("")}</ol>`,
      );
      continue;
    }

    // Unordered list (incl. task checkboxes)
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        let item = lines[i].trim().replace(/^[-*]\s+/, "");
        if (/^\[[ xX]\]\s*/.test(item)) {
          const done = /^\[[xX]\]/.test(item);
          item = item.replace(/^\[[ xX]\]\s*/, "");
          item = `<span class="md-check">${done ? "✓" : "○"}</span> ${item}`;
        }
        items.push(item);
        i += 1;
      }
      html.push(
        `<ul class="md-ul">${items
          .map((it) => `<li class="md-li">${inline(escapeHtml(it))}</li>`)
          .join("")}</ul>`,
      );
      continue;
    }

    // Blank line
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // Paragraph (consecutive non-special lines)
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i].trim()) &&
      !/^>\s?/.test(lines[i].trim()) &&
      !/^\s*\|.*\|\s*$/.test(lines[i]) &&
      !/^```/.test(lines[i].trim())
    ) {
      para.push(lines[i].trim());
      i += 1;
    }
    if (para.length) {
      html.push(`<p class="md-p">${inline(escapeHtml(para.join(" ")))}</p>`);
    }
  }

  return { html: html.join("\n"), headings };
}
