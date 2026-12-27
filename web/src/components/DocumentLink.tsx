import { useEffect, useState } from "react";
import { cachedDocumentTitle, requestDocumentTitle } from "../lib/documents";
import { DocumentIcon } from "./Icons";

// What a pasted document URL shows inside its link: the document's title, or the URL itself while it
// loads and when there is no title to show. The caller gives it a key per document.
export function DocumentLinkLabel({ id, url }: { id: string; url: string }) {
  const [title, setTitle] = useState(() => cachedDocumentTitle(id) ?? null);

  useEffect(() => {
    let cancelled = false;
    requestDocumentTitle(id).then((t) => {
      if (!cancelled) setTitle(t);
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (title === null) return <>{url}</>;
  return (
    <>
      <span className="mr-1 inline-block align-[-2px] [&>svg]:block">
        <DocumentIcon size={14} />
      </span>
      {title}
    </>
  );
}
