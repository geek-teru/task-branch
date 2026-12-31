// ドキュメントの箇所へのコメント（document_comments、0051_document_comments.sql）の MCP ツール。
// AI がするのは、読むことと、返信（と解決）だけ。新しいコメントの追加と、編集・削除のツールは作らない。
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as z from "zod";
import { json, restError, selectAll, toolError } from "./common.js";

type CommentRow = {
  id: string;
  parent_id: string | null;
  body: string;
  anchor_quote: string | null;
  anchor_line: number | null;
  author_type: "human" | "ai";
  author_id: string | null;
  created_at: string;
  resolved_at: string | null;
};
const COMMENT_COLUMNS = "id, parent_id, body, anchor_quote, anchor_line, author_type, author_id, created_at, resolved_at";

const FLOW_HINT =
  "対応の手順: list_document_comments で読む → get_document で本文と updated_at を読む → update_document に expected_updated_at を付けて本文を直す → " +
  "reply_document_comment に直した内容と resolve: true を渡す。判断がつかないときは本文を直さず、resolve を付けずに質問を返信する";

// 未解決のコメントの件数（返信は数えない）。get_document の open_comment_count に使う。
export function countOpenComments(db: SupabaseClient, document_id: string) {
  return db
    .from("document_comments")
    .select("id", { count: "exact", head: true })
    .eq("document_id", document_id)
    .is("parent_id", null)
    .is("resolved_at", null);
}

export function registerDocumentCommentTools(server: McpServer, db: SupabaseClient): void {
  server.registerTool(
    "list_document_comments",
    {
      title: "ドキュメントのコメントの一覧",
      description:
        "ドキュメントの箇所に付いたコメントを、付けたときの行の順に返す。既定は未解決だけ。返り値は { document: { id, title }, comments }。" +
        "comments の各要素は id / quote（対象の箇所の、付けたときの Markdown）/ line（付けたときの開始行。1 始まり）/ quote_found（今の本文に quote が残っているか。false なら本文が変わっている）/ " +
        "body / author_type（human / ai）/ author_name（書いた人の表示名。ai ならその AI の持ち主。未設定なら null）/ created_at / resolved_at（null は未解決）/ " +
        "replies（古い順。id / body / author_type / author_name / created_at）。" +
        `最後の返信が ai の質問なら、人の返事を待つ。${FLOW_HINT}`,
      inputSchema: {
        document_id: z.uuid().describe("ドキュメントの id（list_documents で取る。url の末尾の uuid）"),
        include_resolved: z.boolean().optional().describe("true なら解決済みのコメントも返す。既定は false"),
      },
    },
    async ({ document_id, include_resolved }) => {
      // コメントが 0 件のドキュメントと見えないドキュメントを区別するため、先にドキュメントを引く。
      const { data: document, error: documentError } = await db.from("documents").select("id, title, body").eq("id", document_id).maybeSingle();
      if (documentError) return restError(documentError);
      if (!document) return toolError(`ドキュメントが見つかりません: ${document_id}`);

      const { rows, error } = await selectAll<CommentRow>(db, "document_comments", COMMENT_COLUMNS, "created_at", { document_id });
      if (error) return restError(error);

      // profiles は本人と同じ組織のメンバーの行が読める（0042）。author_id には FK が無いので別に引く。
      const authorIds = [...new Set(rows.flatMap((c) => c.author_id ?? []))];
      const { data: profiles, error: profileError } = await db.from("profiles").select("user_id, display_name").in("user_id", authorIds);
      if (profileError) return restError(profileError);
      const nameById = new Map((profiles as { user_id: string; display_name: string | null }[]).map((p) => [p.user_id, p.display_name]));
      const authorOf = (c: CommentRow) => ({
        author_type: c.author_type,
        author_name: (c.author_id && nameById.get(c.author_id)) || null,
      });

      const roots = rows.filter((c) => c.parent_id === null && (include_resolved || c.resolved_at === null));
      // 同じ行の中は古い順のまま（sort は安定）。
      roots.sort((a, b) => (a.anchor_line ?? 1) - (b.anchor_line ?? 1));
      return json({
        document: { id: document.id, title: document.title },
        comments: roots.map((c) => ({
          id: c.id,
          quote: c.anchor_quote,
          line: c.anchor_line,
          quote_found: (document.body as string).includes(c.anchor_quote ?? ""),
          body: c.body,
          ...authorOf(c),
          created_at: c.created_at,
          resolved_at: c.resolved_at,
          replies: rows
            .filter((r) => r.parent_id === c.id)
            .map((r) => ({ id: r.id, body: r.body, ...authorOf(r), created_at: r.created_at })),
        })),
      });
    },
  );

  server.registerTool(
    "reply_document_comment",
    {
      title: "ドキュメントのコメントへの返信・解決",
      description:
        "ドキュメントのコメントに返信し、resolve が true なら続けて解決済みにする。返り値は { comment_id, reply: { id, body, created_at }, resolved_at（null は未解決のまま） }。" +
        "投稿者は AI（author_type: ai）になる。返信できるのは未解決の最初のコメントだけで、返信への返信はできない。直し方が違えば、人が画面で再開する。" +
        FLOW_HINT,
      inputSchema: {
        comment_id: z.uuid().describe("最初のコメントの id（list_document_comments の comments[].id。replies の id は不可）"),
        body: z.string().trim().min(1).describe("返信の本文（Markdown）。何をどう直したか、または質問"),
        resolve: z.boolean().optional().describe("true なら返信のあとに解決済みにする。既定は false"),
      },
    },
    async ({ comment_id, body, resolve }) => {
      const { data: comment, error } = await db
        .from("document_comments")
        .select("document_id, parent_id, resolved_at")
        .eq("id", comment_id)
        .maybeSingle();
      if (error) return restError(error);
      if (!comment) return toolError(`コメントが見つかりません: ${comment_id}`);
      if (comment.parent_id) return toolError(`返信の id です。最初のコメントの id（${comment.parent_id}）を指定してください: ${comment_id}`);
      if (comment.resolved_at) return toolError(`すでに解決済みのコメントです。続けるときは、人が画面で再開してください: ${comment_id}`);

      // 投稿者は送らず、トリガ stamp_document_comment が JWT から入れる（AI になる）。
      const { data: reply, error: replyError } = await db
        .from("document_comments")
        .insert({ document_id: comment.document_id, parent_id: comment_id, body })
        .select("id, body, created_at")
        .single();
      if (replyError) return restError(replyError);
      if (!resolve) return json({ comment_id, reply, resolved_at: null });

      const { data: resolved, error: resolveError } = await db
        .rpc("set_document_comment_resolved", { comment_id, resolved: true })
        .single<{ resolved_at: string }>();
      if (resolveError) {
        return toolError(
          `返信は投稿しましたが（id: ${reply.id}）、解決済みにできませんでした。返信が二重になるので、同じ内容で呼び直さず、解決は人に画面で頼んでください。原因: ${resolveError.message}`,
        );
      }
      return json({ comment_id, reply, resolved_at: resolved.resolved_at });
    },
  );
}
