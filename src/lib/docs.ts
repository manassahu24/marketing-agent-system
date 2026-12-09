import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const DOCS_DIR = path.join(process.cwd(), "docs");

export type DocMeta = {
  slug: string;
  title: string;
  status: string;
  owner: string;
  summary: string;
  phase: string;
  wordCount: number;
  group: string;
};

export type Doc = DocMeta & { content: string; headings: { id: string; text: string; level: number }[]; html: string };

const GROUPS: Record<string, string> = {
  ENVIRONMENT_AUDIT: "Foundations",
  PRD: "Product",
  SYSTEM_ARCHITECTURE: "Architecture",
  DATABASE_SCHEMA: "Architecture",
  AGENT_SPECIFICATIONS: "Agents",
  AGENT_WORKFLOWS: "Agents",
  API_CONTRACTS: "Architecture",
  SECURITY: "Governance",
  INTEGRATIONS: "Governance",
  TESTING: "Governance",
  IMPLEMENTATION_ROADMAP: "Delivery",
  DECISIONS: "Delivery",
  README: "Delivery",
};

function fallbackTitle(slug: string): string {
  return slug
    .replace(/\.md$/, "")
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

/** Strips the `>`-prefixed metadata block so the body starts at the first heading. */
function parseFrontmatter(content: string, slug: string) {
  const lines = content.split("\n");
  let idx = 0;
  let status = "Designed";
  let owner = "Principal Architect";
  while (idx < lines.length) {
    const line = lines[idx].trim();
    if (!line.startsWith(">")) break;
    const statusMatch = /Status:\s*\*\*?([^*>]+)\*?/.exec(line);
    if (statusMatch) status = statusMatch[1].trim();
    const ownerMatch = /Owner:\s*([^·*>]+)/.exec(line);
    if (ownerMatch) owner = ownerMatch[1].trim();
    idx += 1;
  }
  const body = lines.slice(idx);
  const titleMatch = /^#\s+(.+)$/m.exec(content);
  const summaryMatch = /^>\s*(?!Status:|Owner:)(.+)$/m.exec(content);
  const wordCount = content.split(/\s+/).filter(Boolean).length;
  return {
    title: titleMatch ? titleMatch[1].trim() : fallbackTitle(slug),
    status,
    owner,
    summary: summaryMatch ? summaryMatch[1].trim() : "",
    phase: /\(Phase\s*(\d+)\)/i.exec(status)?.[1] ?? "0",
    body: body.join("\n"),
    wordCount,
  };
}

export async function listDocs(): Promise<DocMeta[]> {
  let files: string[] = [];
  try {
    files = (await readdir(DOCS_DIR)).filter((f) => f.endsWith(".md")).sort();
  } catch {
    return [];
  }

  const docs: DocMeta[] = [];
  for (const file of files) {
    const raw = await readFile(path.join(DOCS_DIR, file), "utf8");
    const slug = file.replace(/\.md$/, "");
    const parsed = parseFrontmatter(raw, slug);
    const key = slug.toUpperCase();
    docs.push({
      slug,
      title: parsed.title,
      status: parsed.status,
      owner: parsed.owner,
      summary: parsed.summary,
      phase: parsed.phase,
      wordCount: parsed.wordCount,
      group: GROUPS[key] ?? "Reference",
    });
  }
  return docs;
}

export async function getDoc(slugParam: string): Promise<Doc | null> {
  const slug = decodeURIComponent(slugParam).replace(/\.md$/, "");
  if (!/^[A-Za-z0-9_-]+$/.test(slug)) return null;
  let raw: string;
  try {
    raw = await readFile(path.join(DOCS_DIR, `${slug}.md`), "utf8");
  } catch {
    return null;
  }
  const parsed = parseFrontmatter(raw, slug);
  const { renderMarkdown } = await import("@/lib/markdown");
  const { html, headings } = renderMarkdown(parsed.body);
  const key = slug.toUpperCase();
  return {
    slug,
    title: parsed.title,
    status: parsed.status,
    owner: parsed.owner,
    summary: parsed.summary,
    phase: parsed.phase,
    wordCount: parsed.wordCount,
    group: GROUPS[key] ?? "Reference",
    content: raw,
    html,
    headings: headings.map((h) => ({ id: h.id, text: h.text, level: h.level })),
  };
}
