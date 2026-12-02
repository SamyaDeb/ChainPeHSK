// The web version of docs/developers/*.md, rendered at build time (static export). The markdown files stay the single
// source: the same text is on GitHub and on chainpe.tech/docs. Server-only (reads the repo at build time).
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { Marked, type Tokens } from "marked";

export const REPO = "https://github.com/SamyaDeb/ChainPeHSK";
const DOCS_DIR = "docs/developers";
const ROOT = join(process.cwd(), "..", ".."); // `next build` runs in apps/landing

export interface DocPage {
  slug: string; // "" = the overview
  file: string;
  nav: string;
  group: "Start" | "Guides" | "Look up";
}

/** Sidebar order. Every file in docs/developers must be listed here. */
export const PAGES: DocPage[] = [
  { slug: "", file: "README.md", nav: "Overview", group: "Start" },
  { slug: "quickstart-local", file: "quickstart-local.md", nav: "Local quickstart", group: "Start" },
  { slug: "sell-your-api", file: "sell-your-api.md", nav: "Sell your API", group: "Guides" },
  { slug: "buy-with-the-sdk", file: "buy-with-the-sdk.md", nav: "Buy with the SDK", group: "Guides" },
  { slug: "claude-desktop-mcp", file: "claude-desktop-mcp.md", nav: "Claude Desktop (MCP)", group: "Guides" },
  { slug: "a2a", file: "a2a.md", nav: "A2A integration", group: "Guides" },
  { slug: "reference", file: "reference.md", nav: "Reference", group: "Look up" },
  { slug: "troubleshooting", file: "troubleshooting.md", nav: "Troubleshooting", group: "Look up" },
];

export const docHref = (slug: string) => (slug ? `/docs/${slug}` : "/docs");

/** GitHub's heading anchor rule, so links written for GitHub (`#step-1-register-a-mandate`) work here too. */
export function slugify(text: string): string {
  return text.trim().toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A link as written in a markdown file under docs/developers → where it should point on the website. */
export function resolveHref(href: string): string {
  if (/^([a-z]+:|#)/i.test(href)) return href;
  const [path, hash] = href.split("#") as [string, string | undefined];
  const frag = hash ? `#${hash}` : "";
  const target = posix.normalize(posix.join(DOCS_DIR, path));
  const page = PAGES.find((p) => posix.join(DOCS_DIR, p.file) === target);
  if (page) return `${docHref(page.slug)}${frag}`;
  // anything else in the repo: on GitHub (folders → tree, files → blob)
  const kind = /\.[a-z0-9]+$/i.test(target) ? "blob" : "tree";
  return `${REPO}/${kind}/main/${target.replace(/\/$/, "")}${frag}`;
}

export interface Heading {
  depth: number;
  text: string;
  id: string;
}

export interface RenderedDoc {
  page: DocPage;
  title: string;
  description: string;
  html: string;
  headings: Heading[];
  sourceUrl: string;
}

const plain = (md: string) => md.replace(/`([^`]*)`/g, "$1").replace(/\*\*?([^*]+)\*\*?/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

export function renderDoc(page: DocPage): RenderedDoc {
  const src = readFileSync(join(ROOT, DOCS_DIR, page.file), "utf8");
  const headings: Heading[] = [];
  const used = new Map<string, number>();
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, t: Tokens.Heading) {
        const inner = this.parser.parseInline(t.tokens);
        let id = slugify(plain(t.text));
        const n = used.get(id) ?? 0;
        used.set(id, n + 1);
        if (n) id = `${id}-${n}`;
        if (t.depth > 1) headings.push({ depth: t.depth, text: plain(t.text), id });
        if (t.depth === 1) return `<h1 id="${id}">${inner}</h1>\n`;
        return `<h${t.depth} id="${id}"><a class="anchor" href="#${id}" aria-label="Link to this section">#</a>${inner}</h${t.depth}>\n`;
      },
      link(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, t: Tokens.Link) {
        const href = resolveHref(t.href);
        const external = /^https?:/i.test(href) && !href.startsWith("https://chainpe.tech/docs");
        return `<a href="${escapeHtml(href)}"${external ? ' target="_blank" rel="noopener"' : ""}>${this.parser.parseInline(t.tokens)}</a>`;
      },
      code(t: Tokens.Code) {
        const lang = (t.lang ?? "").split(/\s/)[0] ?? "";
        return `<div class="code"><div class="code-bar"><span>${escapeHtml(lang || "text")}</span><button type="button" class="copy" data-copy>Copy</button></div><pre><code>${escapeHtml(t.text)}</code></pre></div>\n`;
      },
      table(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, t: Tokens.Table) {
        const cell = (c: Tokens.TableCell, tag: "th" | "td") => `<${tag}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        const head = `<tr>${t.header.map((c) => cell(c, "th")).join("")}</tr>`;
        const rows = t.rows.map((r) => `<tr>${r.map((c) => cell(c, "td")).join("")}</tr>`).join("");
        return `<div class="table"><table><thead>${head}</thead><tbody>${rows}</tbody></table></div>\n`;
      },
    },
  });
  const html = marked.parse(src, { async: false }) as string;
  const title = plain(/^# (.+)$/m.exec(src)?.[1] ?? page.nav);
  // first paragraph after the title, as the page description
  const para = src.split(/\n\s*\n/).find((b) => b.trim() && !b.startsWith("#") && !b.startsWith("|") && !b.startsWith("```") && !b.startsWith(">") && !b.startsWith("-"));
  const description = plain((para ?? "").replace(/\s+/g, " ")).slice(0, 200);
  return { page, title, description, html, headings, sourceUrl: `${REPO}/blob/main/${DOCS_DIR}/${page.file}` };
}

export function neighbours(slug: string): { prev?: DocPage; next?: DocPage } {
  const i = PAGES.findIndex((p) => p.slug === slug);
  return { ...(i > 0 ? { prev: PAGES[i - 1] } : {}), ...(i < PAGES.length - 1 ? { next: PAGES[i + 1] } : {}) };
}
