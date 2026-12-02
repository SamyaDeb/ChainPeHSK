import { docHref, neighbours, type RenderedDoc } from "@/lib/docs";

export default function DocView({ doc }: { doc: RenderedDoc }) {
  const { prev, next } = neighbours(doc.page.slug);
  const toc = doc.headings.filter((h) => h.depth === 2);
  return (
    <>
      <main className="docs-main">
        <article className="prose" dangerouslySetInnerHTML={{ __html: doc.html }} />
        <nav className="docs-pager" aria-label="Previous and next page">
          {prev ? <a className="prev" href={docHref(prev.slug)}><span>Previous</span>{prev.nav}</a> : <span />}
          {next ? <a className="next" href={docHref(next.slug)}><span>Next</span>{next.nav}</a> : <span />}
        </nav>
        <p className="docs-edit"><a href={doc.sourceUrl} target="_blank" rel="noopener">View this page as Markdown on GitHub</a></p>
      </main>
      {toc.length > 1 ? (
        <aside className="docs-toc" aria-label="On this page">
          <div className="docs-group-title">On this page</div>
          <ul>{toc.map((h) => <li key={h.id}><a href={`#${h.id}`}>{h.text}</a></li>)}</ul>
        </aside>
      ) : null}
    </>
  );
}
