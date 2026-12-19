"use client";

import "katex/dist/katex.min.css";

import Link from "next/link";
import { useMemo } from "react";
import Markdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { normalizeTitle, wikiLinksToMarkdown } from "@/lib/notes/wiki-links";

/**
 * Renders a note: GitHub-flavoured Markdown, $inline$ and $$block$$ maths via
 * KaTeX, and [[wiki links]]. Raw HTML in notes is never rendered.
 */
export function MarkdownView({ content, titles }: { content: string; titles: readonly { id: string; title: string }[] }) {
  const md = useMemo(() => {
    const byTitle = new Map(titles.map((t) => [normalizeTitle(t.title), t.id]));
    return wikiLinksToMarkdown(content, (title) => byTitle.get(normalizeTitle(title)) ?? null);
  }, [content, titles]);

  if (!content.trim()) return <p className="text-sm text-muted">Nothing written yet.</p>;
  return (
    <div className="note-prose">
      <Markdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }]]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: "ignore" }]]}
        components={{
          a({ href, title, children }) {
            if (href?.startsWith("/")) {
              const missing = title === "missing";
              return (
                <Link
                  href={href}
                  className={missing ? "text-danger underline decoration-dashed underline-offset-2" : "text-blue underline-offset-2 hover:underline"}
                  title={missing ? "No note with this title yet. Click to create it." : undefined}
                >
                  {children}
                </Link>
              );
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer" className="text-blue underline underline-offset-2">
                {children}
              </a>
            );
          },
        }}
      >
        {md}
      </Markdown>
    </div>
  );
}
