"use client";

import "katex/dist/katex.min.css";

import Link from "next/link";
import { createContext, use, useMemo } from "react";
import Markdown, { defaultUrlTransform } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { CardMedia } from "@/components/review/card-media";
import { parseMediaRef } from "@/lib/anki/media";
import { normalizeTitle, wikiLinksToMarkdown } from "@/lib/notes/wiki-links";

/** The line, counted from 1, of the list item being rendered. */
const TaskLine = createContext(0);

function TaskBox({ checked, onToggle }: { checked?: boolean; onToggle: (line: number) => void }) {
  const line = use(TaskLine);
  return <input type="checkbox" checked={Boolean(checked)} onChange={() => onToggle(line)} aria-label="Done" className="mr-1.5 size-3.5 cursor-pointer align-middle pointer-coarse:size-5" />;
}

/**
 * Renders a note: GitHub-flavoured Markdown, $inline$ and $$block$$ maths via
 * KaTeX, [[wiki links]] and media of imported cards (![](media:…)). Raw HTML
 * in notes is never rendered. With
 * `onToggleTask`, checklist items can be ticked; it gets the item's line.
 */
export function MarkdownView({ content, titles, onToggleTask }: { content: string; titles: readonly { id: string; title: string }[]; onToggleTask?: (line: number) => void }) {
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
        urlTransform={(url, key) => (key === "src" && parseMediaRef(url) ? url : defaultUrlTransform(url))}
        components={{
          img({ src, alt, title }) {
            const media = parseMediaRef(typeof src === "string" ? src : undefined);
            if (media) return <CardMedia {...media} alt={alt ?? ""} />;
            // eslint-disable-next-line @next/next/no-img-element -- any address a note may name
            return <img src={src} alt={alt} title={title} />;
          },
          // Replacing [[links]] never adds or removes lines, so line numbers match the note's own text.
          ...(onToggleTask && {
            li: ({ node, children, className }) => (
              <li className={className}>
                <TaskLine value={node?.position?.start.line ?? 0}>{children}</TaskLine>
              </li>
            ),
            input: ({ checked }) => <TaskBox checked={checked} onToggle={onToggleTask} />,
          }),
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
