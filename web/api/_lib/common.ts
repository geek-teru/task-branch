// MCP ツールに共通の、結果の作り方と REST の読み方。
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { SupabaseClient } from "@supabase/supabase-js";

export function json(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

export function toolError(text: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

// ゲストの件数上限（0031_guest_limits.sql）の拒否を日本語にする。message は 'guest_limit_exceeded'、
// details は '<projects|stories|tasks|comments|documents>:<上限>'。文言は web/src/lib/api.ts の guestLimitMessage と揃える。
const GUEST_LIMIT_LABELS: Record<string, string> = {
  projects: "プロジェクト",
  stories: "ストーリー",
  tasks: "タスク",
  comments: "コメント",
  documents: "ドキュメント",
};

function guestLimitMessage(error: { message?: string; details?: string | null }): string | null {
  if (error.message !== "guest_limit_exceeded") return null;
  const [kind, limit] = (error.details ?? "").split(":");
  const label = GUEST_LIMIT_LABELS[kind] ?? "データ";
  const head = limit ? `ゲストでは${label}は ${limit} 件までです` : `ゲストでは${label}の件数に上限があります`;
  return `${head}。Google で本登録すると制限がなくなります`;
}

// REST のエラーは例外にせず、ツールの結果（isError）として AI に返す。
export function restError(error: { message: string; code?: string; details?: string | null }): CallToolResult {
  const guest = guestLimitMessage(error);
  if (guest) return toolError(`${guest} (guest_limit_exceeded: ${error.details})`);
  return toolError(`Supabase のエラー: ${error.message}${error.code ? ` (${error.code})` : ""}`);
}

// REST は1回に返す行数に上限（Supabase の max_rows、既定 1000）があるので、range で分けて全部取る。
const PAGE_SIZE = 1000;

// eq は等価条件（列 → 値）で、全部を満たす行だけ取る。
export async function selectAll<T>(db: SupabaseClient, table: string, columns: string, order: string, eq: Record<string, string> = {}) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = db.from(table).select(columns);
    for (const [column, value] of Object.entries(eq)) query = query.eq(column, value);
    const { data, error } = await query.order(order, { ascending: true }).order("id").range(from, from + PAGE_SIZE - 1);
    if (error) return { rows, error };
    rows.push(...(data as T[]));
    if (data.length < PAGE_SIZE) return { rows, error: null };
  }
}
