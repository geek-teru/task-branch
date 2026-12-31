import type { Status } from "./types";
import { isFinished } from "./types";

// ストーリーをクローズすると、DB のトリガ（close_story_tasks）が配下のタスクもすべてクローズにする。
// その前に画面で出す確認の文面。openTasks は未完了（完了・クローズ以外）のタスク数。
export function closeStoryMessage(openTasks: number): string {
  return openTasks > 0
    ? `未完了のタスク ${openTasks} 件も含めて、配下のタスクをすべてクローズします。タスクは元のステータスに戻せません。`
    : "配下のタスクもすべてクローズします。";
}

export const countOpenTasks = (tasks: { status: Status }[]) => tasks.filter((t) => !isFinished(t.status)).length;

// 変更フォームの保存とバックログの確認。ストーリーを新しくクローズにして、未完了のタスクが残っているときだけ文面を返す。
export function closeStoryConfirm(title: string, from: Status, to: Status, openTasks: number): string | null {
  if (to !== "closed" || from === "closed" || openTasks === 0) return null;
  return `「${title}」をクローズします。\n${closeStoryMessage(openTasks)}\nよろしいですか？`;
}
