"use client";

import { Handle, type NodeProps, NodeResizer, Position } from "@xyflow/react";
import katex from "katex";
import { BookOpen, FileText, ImageOff, Languages, type LucideIcon, NotebookPen, Sigma } from "lucide-react";
import Link from "next/link";
import { memo, type ReactNode, useContext, useMemo } from "react";
import { MarkdownView } from "@/components/notes/markdown-view";
import { CanvasContext, COLORS, type CNode, sourceHref } from "./types";

const useCanvas = () => useContext(CanvasContext)!;

function Shell({ node, children, minW = 120, minH = 56, keepRatio }: { node: NodeProps<CNode>; children: ReactNode; minW?: number; minH?: number; keepRatio?: boolean }) {
  const { editable, checkpoint } = useCanvas();
  const c = COLORS[node.data.color] ?? COLORS.default;
  return (
    <>
      <NodeResizer isVisible={node.selected && editable} minWidth={minW} minHeight={minH} keepAspectRatio={keepRatio} color="#2563EB" onResizeStart={checkpoint} />
      {[Position.Top, Position.Right, Position.Bottom, Position.Left].map((p) => (
        <Handle key={p} id={p} type="source" position={p} isConnectable={editable} className="canvas-handle" aria-label={`Connect from the ${p}`} />
      ))}
      <div
        className={`flex h-full w-full flex-col overflow-hidden rounded-[10px] border bg-surface shadow-[var(--shadow-card)] ${node.selected ? "ring-2 ring-blue/60" : ""}`}
        style={{ background: c.bg, borderColor: node.selected ? "#2563EB" : c.border }}
      >
        {children}
      </div>
    </>
  );
}

/** The card's title. One click opens the source; dragging it moves the card. */
function SourceTitle({ node, icon: Icon, tint, title, kind, loadedTitle }: { node: NodeProps<CNode>; icon: LucideIcon; tint: string; title: string | undefined; kind: string; loadedTitle: boolean }) {
  const href = sourceHref(node.type, node.data);
  return (
    <div className="flex items-start gap-2 px-3 pt-2.5">
      <Icon className="mt-0.5 size-4 shrink-0" style={{ color: tint }} aria-hidden />
      {loadedTitle && href ? (
        <Link href={href} draggable={false} className="line-clamp-2 min-w-0 text-sm font-medium text-navy hover:text-blue hover:underline" title={`Open ${kind}`}>
          {title}
        </Link>
      ) : (
        <span className="min-w-0 text-sm text-muted">
          <span className="line-through">{node.data.text || kind}</span>
          <span className="block text-xs">The source was deleted.</span>
        </span>
      )}
    </div>
  );
}

const TextNode = memo(function TextNode(node: NodeProps<CNode>) {
  const { editingId, editable, startEditing, stopEditing, setText, titles } = useCanvas();
  const text = node.data.text;
  return (
    <Shell node={node}>
      {editingId === node.id ? (
        <textarea
          className="nodrag nowheel nopan h-full w-full resize-none bg-transparent p-3 text-base text-ink outline-none sm:text-sm"
          value={text}
          placeholder="Write an idea. Markdown and $maths$ work here."
          autoFocus
          maxLength={20000}
          onFocus={(e) => e.currentTarget.setSelectionRange(text.length, text.length)}
          onChange={(e) => setText(node.id, e.target.value)}
          onBlur={stopEditing}
          onKeyDown={(e) => {
            if (e.key === "Escape") stopEditing();
          }}
          aria-label="Card text"
        />
      ) : (
        <div className={`h-full overflow-auto p-3 text-sm ${node.selected ? "nowheel" : ""}`} onDoubleClick={() => editable && startEditing(node.id)}>
          {text.trim() ? <MarkdownView content={text} titles={titles} /> : <p className="text-muted">{editable ? "Double-click to write" : "Empty card"}</p>}
        </div>
      )}
    </Shell>
  );
});

const NoteNode = memo(function NoteNode(node: NodeProps<CNode>) {
  const { sources, titles } = useCanvas();
  const note = sources.note[node.data.refId ?? ""];
  return (
    <Shell node={node}>
      <SourceTitle node={node} icon={NotebookPen} tint="#2563EB" title={note?.title} kind="note" loadedTitle={Boolean(note)} />
      {note?.content.trim() && (
        <div className={`min-h-0 flex-1 overflow-auto px-3 pb-3 pt-1.5 text-[13px] text-ink ${node.selected ? "nowheel" : ""}`}>
          <MarkdownView content={note.content} titles={titles} />
        </div>
      )}
    </Shell>
  );
});

const DocumentNode = memo(function DocumentNode(node: NodeProps<CNode>) {
  const { sources } = useCanvas();
  const doc = sources.document[node.data.refId ?? ""];
  const page = node.type === "page" ? (node.data.refPage ?? 1) : null;
  return (
    <Shell node={node}>
      <SourceTitle
        node={node}
        icon={page ? FileText : BookOpen}
        tint="#173253"
        title={doc?.title}
        kind={page ? `page ${page}` : "textbook"}
        loadedTitle={Boolean(doc)}
      />
      {doc && <p className="truncate px-3 pb-2 pl-9 pt-0.5 text-xs text-muted">{page ? `Page ${page}${doc.pages ? ` of ${doc.pages}` : ""}` : [doc.author, doc.pages ? `${doc.pages} pages` : null].filter(Boolean).join(", ") || "Textbook"}</p>}
    </Shell>
  );
});

const FormulaNode = memo(function FormulaNode(node: NodeProps<CNode>) {
  const { sources } = useCanvas();
  const f = sources.formula[node.data.refId ?? ""];
  const html = useMemo(() => (f ? katex.renderToString(f.latex, { throwOnError: false, displayMode: true, strict: "ignore" }) : ""), [f]);
  return (
    <Shell node={node}>
      <SourceTitle node={node} icon={Sigma} tint="#16A34A" title={f?.title} kind="formula" loadedTitle={Boolean(f)} />
      {f && <div className="min-h-0 flex-1 overflow-auto px-3 text-sm [&_.katex-display]:my-2" dangerouslySetInnerHTML={{ __html: html }} />}
    </Shell>
  );
});

const VocabularyNode = memo(function VocabularyNode(node: NodeProps<CNode>) {
  const { sources } = useCanvas();
  const v = sources.vocabulary[node.data.refId ?? ""];
  return (
    <Shell node={node}>
      <div lang={v?.lang ?? undefined}>
        <SourceTitle node={node} icon={Languages} tint="#B45309" title={v?.term} kind="vocabulary entry" loadedTitle={Boolean(v)} />
        {v?.reading && <p className="px-3 pl-9 text-xs text-muted">{v.reading}</p>}
      </div>
      {v?.meaning && <p className="min-h-0 overflow-auto px-3 pb-2 pl-9 text-sm text-ink">{v.meaning}</p>}
    </Shell>
  );
});

const ImageNode = memo(function ImageNode(node: NodeProps<CNode>) {
  const { sources } = useCanvas();
  const path = node.data.style?.image;
  const url = typeof path === "string" ? sources.image[path] : undefined;
  return (
    <Shell node={node} minW={60} minH={60} keepRatio>
      {url ? (
        // A short-lived signed link to a private file, which the image optimizer can't fetch.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={node.data.text || "Canvas image"} draggable={false} className="h-full w-full object-contain" />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-1 p-3 text-center text-xs text-muted">
          <ImageOff className="size-5" aria-hidden /> Image unavailable
        </div>
      )}
    </Shell>
  );
});

const GroupNode = memo(function GroupNode(node: NodeProps<CNode>) {
  const { editable, checkpoint, setText } = useCanvas();
  const c = COLORS[node.data.color] ?? COLORS.default;
  return (
    <>
      <NodeResizer isVisible={node.selected && editable} minWidth={160} minHeight={100} color="#2563EB" onResizeStart={checkpoint} />
      {[Position.Top, Position.Right, Position.Bottom, Position.Left].map((p) => (
        <Handle key={p} id={p} type="source" position={p} isConnectable={editable} className="canvas-handle" aria-label={`Connect from the ${p}`} />
      ))}
      <div className={`h-full w-full rounded-[14px] border-2 ${node.selected ? "ring-2 ring-blue/40" : ""}`} style={{ background: `${c.bg}99`, borderColor: node.selected ? "#2563EB" : c.border }}>
        <input
          className="nodrag m-2 max-w-[calc(100%-1rem)] rounded bg-transparent px-1 text-base font-semibold text-navy outline-none [field-sizing:content] read-only:pointer-events-none focus:bg-surface sm:text-sm"
          value={node.data.text}
          placeholder="Group name"
          readOnly={!editable}
          maxLength={200}
          onFocus={checkpoint}
          onChange={(e) => setText(node.id, e.target.value)}
          aria-label="Group name"
        />
      </div>
    </>
  );
});

export const nodeTypes = {
  text: TextNode,
  note: NoteNode,
  document: DocumentNode,
  page: DocumentNode,
  formula: FormulaNode,
  vocabulary: VocabularyNode,
  image: ImageNode,
  group: GroupNode,
};
