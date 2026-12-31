import { createContext, useContext, type ComponentProps } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { parseAttachmentWidth, setAttachmentWidth } from "../lib/attachments";
import { cn } from "../lib/cn";
import { ANCHOR_BUTTON_TAG, ANCHOR_ROW_TAG, ANCHOR_SLOT_TAG, rehypeCommentAnchors } from "../lib/documentAnchors";
import { pastedDocumentId } from "../lib/documents";
import type { DocumentComment } from "../lib/types";
import { AttachmentImage } from "./AttachmentImage";
import { CommentButton, CommentRow, CommentSlot } from "./DocumentComments";
import { DocumentLinkLabel } from "./DocumentLink";

// 説明文をマークダウンとして描画する。生の HTML は描画しない（react-markdown の既定）。
// 単独の改行も改行として見せる（pre-wrap で書かれてきた説明が崩れないように）。
// variant="document" is for pages where the body is the main content: h1–h4 are larger than the text.
// With onChange (the preview of an editor), clicking an attached image opens a field for its width, and
// onChange gets the body with that image's ?width= rewritten.
// comments (documents only, inside <DocumentComments>) shows them under the parts they are on, with a button
// on every part to add one.
export function Markdown({
  children,
  variant = "default",
  onChange,
  comments,
}: {
  children: string;
  variant?: "default" | "document";
  onChange?: (markdown: string) => void;
  comments?: DocumentComment[];
}) {
  return (
    <div className="leading-relaxed text-fg [overflow-wrap:anywhere]">
      <EditContext.Provider value={onChange ? { markdown: children, onChange } : null}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={comments ? [[rehypeCommentAnchors, { markdown: children, comments }]] : undefined}
          components={variant === "document" ? documentComponents : components}
          urlTransform={urlTransform}
        >
          {children}
        </ReactMarkdown>
      </EditContext.Provider>
    </div>
  );
}

// Reaches the images through a context: components must stay module constants, since a new function per
// render would remount every image and fetch its signed URL again.
const EditContext = createContext<{ markdown: string; onChange: (markdown: string) => void } | null>(null);

const ATTACHMENT_PREFIX = "attachment:";
const ATTACHMENT_URL_RE = /^attachment:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\?width=([^&#]*))?$/i;

// Besides the default safe protocols, only attachment:<uuid> with an optional ?width= is let
// through (anything else that starts with attachment: becomes empty).
function urlTransform(url: string): string {
  if (url.toLowerCase().startsWith(ATTACHMENT_PREFIX)) return ATTACHMENT_URL_RE.test(url) ? url : "";
  return defaultUrlTransform(url);
}

// Only attached images are drawn as <img>. External images (http(s) etc.) become a link, so viewing
// a body does not leak the viewer's IP to, or let them be tracked by, a third-party host.
function MarkdownImage({ src, alt, node }: { src?: string; alt?: string } & ExtraProps) {
  const edit = useContext(EditContext);
  const label = alt ?? "";
  const attachment = typeof src === "string" ? ATTACHMENT_URL_RE.exec(src) : null;
  if (attachment) {
    const id = attachment[1].toLowerCase();
    const start = node?.position?.start.offset;
    const end = node?.position?.end.offset;
    const withWidth = (width: number | undefined) =>
      edit && start !== undefined && end !== undefined ? setAttachmentWidth(edit.markdown, { start, end, id }, width) : null;
    const changeWidth = (width: number | undefined) => {
      const next = withWidth(width);
      if (next !== null) edit?.onChange(next);
    };
    return (
      <AttachmentImage
        id={id}
        alt={label}
        width={parseAttachmentWidth(attachment[2])}
        // Not offered where the width cannot be written back (reference images).
        onChangeWidth={withWidth(undefined) !== null ? changeWidth : undefined}
      />
    );
  }
  if (!src) return <span className="text-fg-muted">{label || "画像を表示できません"}</span>;
  return (
    <a href={src} className="text-brand-fg no-underline hover:underline" target="_blank" rel="noopener noreferrer">
      {label ? `${label}（${src}）` : src}
    </a>
  );
}

// A document URL pasted as is shows the document's title. A link with its own text keeps it.
function MarkdownLink({ href, children, ...props }: ComponentProps<"a">) {
  const documentId = pastedDocumentId(href, children);
  return (
    <a className="text-brand-fg no-underline hover:underline" target="_blank" rel="noopener noreferrer" href={href} {...props}>
      {documentId ? <DocumentLinkLabel key={documentId} id={documentId} url={String(children)} /> : children}
    </a>
  );
}

// Preflight resets margins and list markers, so every block sets its own.
const block = "m-0 mb-2";
const heading = "m-0 mb-1.5 mt-4 font-medium leading-snug text-fg first:mt-0";
// min-w keeps columns readable on a phone: the table grows wider than the body and scrolls inside
// its own wrapper, instead of every cell being squeezed to a character per line (overflow-wrap: anywhere).
const cell = "min-w-32 border border-border px-2 py-1 text-left align-top";

const components: Components = {
  p: ({ node: _node, ...props }) => <p className={cn(block, "whitespace-pre-line")} {...props} />,
  h1: ({ node: _node, ...props }) => <h1 className={cn(heading, "text-[15px]")} {...props} />,
  h2: ({ node: _node, ...props }) => <h2 className={cn(heading, "text-sm")} {...props} />,
  h3: ({ node: _node, ...props }) => <h3 className={cn(heading, "text-[13px]")} {...props} />,
  h4: ({ node: _node, ...props }) => <h4 className={cn(heading, "text-xs")} {...props} />,
  ul: ({ node: _node, ...props }) => <ul className={cn(block, "list-disc pl-5")} {...props} />,
  ol: ({ node: _node, ...props }) => <ol className={cn(block, "list-decimal pl-5")} {...props} />,
  // チェックリストの項目は、チェックボックスがあるので黒丸を出さない。
  li: ({ node: _node, className, ...props }) => (
    <li className={cn(className, "my-0.5", className?.includes("task-list-item") && "list-none")} {...props} />
  ),
  a: ({ node: _node, ...props }) => <MarkdownLink {...props} />,
  blockquote: ({ node: _node, ...props }) => (
    <blockquote className={cn(block, "border-0 border-l-[3px] border-solid border-border-strong px-2.5 text-fg-muted")} {...props} />
  ),
  // The code inside a block drops the inline-code background.
  pre: ({ node: _node, ...props }) => (
    <pre
      className={cn(
        block,
        "overflow-x-auto rounded-md border border-border bg-surface-muted p-2.5 font-mono text-xs leading-relaxed",
        "[&>code]:bg-transparent [&>code]:p-0",
      )}
      {...props}
    />
  ),
  code: ({ node: _node, className, ...props }) =>
    className ? (
      <code className={className} {...props} />
    ) : (
      <code className="rounded bg-surface-muted px-1 py-px font-mono text-xs" {...props} />
    ),
  table: ({ node: _node, ...props }) => (
    <div className={cn(block, "overflow-x-auto")}>
      <table className="border-collapse text-[13px]" {...props} />
    </div>
  ),
  th: ({ node: _node, ...props }) => <th className={cn(cell, "bg-surface-muted text-xs font-medium")} {...props} />,
  td: ({ node: _node, ...props }) => <td className={cell} {...props} />,
  img: ({ node, src, alt }) => <MarkdownImage node={node} src={typeof src === "string" ? src : undefined} alt={alt} />,
  hr: ({ node: _node, ...props }) => <hr className="my-2.5 border-0 border-t border-solid border-border" {...props} />,
};

const documentHeading = "m-0 mb-2 mt-6 font-medium leading-snug text-fg first:mt-0";
const documentComponents: Components = {
  ...components,
  h1: ({ node: _node, ...props }) => <h1 className={cn(documentHeading, "text-2xl")} {...props} />,
  h2: ({ node: _node, ...props }) => (
    <h2 className={cn(documentHeading, "border-0 border-b border-solid border-border pb-1 text-xl")} {...props} />
  ),
  h3: ({ node: _node, ...props }) => <h3 className={cn(documentHeading, "text-[17px]")} {...props} />,
  h4: ({ node: _node, ...props }) => <h4 className={cn(documentHeading, "text-[15px]")} {...props} />,
  // Added by rehypeCommentAnchors. Not HTML tags, so the type does not know them.
  ...({ [ANCHOR_BUTTON_TAG]: CommentButton, [ANCHOR_SLOT_TAG]: CommentSlot, [ANCHOR_ROW_TAG]: CommentRow } as Components),
};
