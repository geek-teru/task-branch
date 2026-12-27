import type { DocumentListItem } from "./types";

// Helpers over a project's documents as listed by listDocuments (in display order).

// The ancestors of a document, outermost first.
export function ancestorsOf(documents: DocumentListItem[], parentId: string | null): DocumentListItem[] {
  const byId = new Map(documents.map((d) => [d.id, d]));
  const path: DocumentListItem[] = [];
  let parent = parentId ? byId.get(parentId) : undefined;
  while (parent && !path.includes(parent)) {
    path.unshift(parent);
    parent = parent.parent_id ? byId.get(parent.parent_id) : undefined;
  }
  return path;
}

// The ids of a document and everything below it.
export function subtreeIds(documents: DocumentListItem[], id: string): Set<string> {
  const ids = new Set([id]);
  // A Set visits what is added while it is being walked, so this reaches every level.
  for (const parent of ids) for (const d of documents) if (d.parent_id === parent) ids.add(d.id);
  return ids;
}

export function siblingsOf(documents: DocumentListItem[], doc: DocumentListItem): DocumentListItem[] {
  return documents.filter((d) => d.parent_id === doc.parent_id);
}

// The sort_order changes that swap a document with the sibling above (-1) or below (1). Empty at the
// edge. Normally the two rows trade values; siblings that share a value (created at the same moment)
// are spread out so the new order holds.
export function reorderChanges(
  documents: DocumentListItem[],
  doc: DocumentListItem,
  step: -1 | 1,
): { id: string; sort_order: number }[] {
  const before = siblingsOf(documents, doc);
  const from = before.findIndex((d) => d.id === doc.id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= before.length) return [];
  const after = [...before];
  [after[from], after[to]] = [after[to], after[from]];
  let last = -Infinity;
  return after.flatMap((d, i) => {
    last = Math.max(before[i].sort_order, last + 1);
    return d.sort_order === last ? [] : [{ id: d.id, sort_order: last }];
  });
}
