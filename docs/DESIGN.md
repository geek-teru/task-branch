# task-branch 設計書 (DD)

AI がプランニングしたタスクを **粒度の異なる2階層のツリー** で管理し、タスクの **依存関係を DAG（ブランチ図）** として可視化するタスク管理アプリ。

- ステータス: Draft v0.3
- 作成日: 2026-09-15
- 対象: 個人利用（メンバーアサインなし）

## 目次

- [1. 目的とスコープ](#1-目的とスコープ)
  - [1.1 背景・狙い](#11-背景狙い)
  - [1.2 中核となる2つの関係（重要）](#12-中核となる2つの関係重要)
  - [1.3 2つの粒度（level）](#13-2つの粒度level)
  - [1.4 満たすべき要件](#14-満たすべき要件)
  - [1.5 スコープの段階（初期 / 将来）](#15-スコープの段階初期--将来)
- [2. アーキテクチャ](#2-アーキテクチャ)
  - [2.1 技術スタック（推奨）](#21-技術スタック推奨)
- [3. データモデル](#3-データモデル)
  - [3.1 ER 概要](#31-er-概要)
  - [3.2 テーブル定義](#32-テーブル定義)
  - [3.3 派生概念（計算で導出）](#33-派生概念計算で導出)
  - [3.4 進捗の集約（ロールアップ）](#34-進捗の集約ロールアップ)
  - [3.5 RLS ポリシー](#35-rls-ポリシー)
- [4. API 設計（AI / フロント共通）](#4-api-設計ai--フロント共通)
  - [4.1 CRUD（PostgREST 自動生成）](#41-crudpostgrest-自動生成)
  - [4.2 RPC 関数（ロジックを DB に集約）](#42-rpc-関数ロジックを-db-に集約)
  - [4.3 `planning` / `do` スキルの動作イメージ](#43-planning--do-スキルの動作イメージ)
- [5. 可視化 UI 設計](#5-可視化-ui-設計)
  - [5.1 画面構成](#51-画面構成)
  - [5.2 表現](#52-表現)
  - [5.3 レイアウト](#53-レイアウト)
  - [5.4 ビュー層のアーキテクチャ（拡張性の要）](#54-ビュー層のアーキテクチャ拡張性の要)
- [6. ローカル開発 → 本番](#6-ローカル開発--本番)
  - [6.1 ローカル（初期）](#61-ローカル初期)
  - [6.2 本番（将来）](#62-本番将来)
  - [6.3 リポジトリ構成（予定）](#63-リポジトリ構成予定)
- [7. セキュリティ（個人用の割り切り）](#7-セキュリティ個人用の割り切り)
  - [7.1 AI のトークン](#71-ai-のトークン)
  - [7.2 MCP の OAuth 2.1 認可（動的クライアント登録）](#72-mcp-の-oauth-21-認可動的クライアント登録)
  - [7.3 MCP サーバー](#73-mcp-サーバー)
- [8. 拡張性設計（将来ビュー: ガント / カレンダー / カンバン）](#8-拡張性設計将来ビュー-ガント--カレンダー--カンバン)
  - [8.1 各ビューが必要とするもの](#81-各ビューが必要とするもの)
  - [8.2 拡張ポイントと方針](#82-拡張ポイントと方針)
  - [8.3 破壊的変更を避ける原則](#83-破壊的変更を避ける原則)
- [9. 未決事項 / 要確認](#9-未決事項--要確認)
- [10. 次のステップ](#10-次のステップ)

---

## 1. 目的とスコープ

### 1.1 背景・狙い

AI（Claude Code の `planning` スキル）が今後のタスクを洗い出し・優先順位付けし、その結果を構造化データとして蓄積・可視化する。実装と進捗の更新は `do` スキルが行う。どちらのスキルもリポジトリの外（`~/.claude/skills/`）に置き、今は task-branch の画面を操作して読み書きする（§4.3）。人間はブラウザで進捗・階層構造・依存関係（枝分かれ）・クリティカルパスを確認する。

### 1.2 中核となる2つの関係（重要）

本アプリのデータは **直交する2種類の関係** を同時に持つ。

| 関係             | 形     | 何を表すか                         | 例                                                                               |
| ---------------- | ------ | ---------------------------------- | -------------------------------------------------------------------------------- |
| **階層（分解）** | ツリー | 粒度の粗いオブジェクトを細かく分解 | 「認証移行(story/1週)」→「テストケース作成(task)」                             |
| **依存（順序）** | DAG    | 「Aが終わってからB」という実行順序 | 「OAuth クライアント作成」→「Supabase 設定」→「ログイン画面作成」                |

- 階層は **`parent_id` によるツリー**。
- 依存のデータの持ち方（テーブル・検証・RPC）は未設計。クリティカルパス・並列レーン・着手可能の判定を実装するときに設計する。

### 1.3 2つの粒度（level）

`story > task` の順にネストする（2段）。以前は `epic > story > task` の3段だったが、個人の開発では段が多いため2段にした（§9 Q4。移行の記録は §1.3.1）。

| 観点                       | ストーリー（`story`）                                                                                                                                         | タスク（`task`）                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 粒度                       | 1つのコンテキスト。1〜2週間（1スプリント）で完了させる                                                                                                       | 数時間                                                                                                        |
| 役割                       | 課題・問題点・改善点などの**コンテキスト（要件）**を持ち、タスクを洗い出す元になる                                                                           | ストーリーをさらに細分化した作業                                                                              |
| 作り方                     | 人が作るか、AI と壁打ちしながら作る。壁打ちの結論はドキュメント（`context`）に書く                                                                           | ストーリーから洗い出す                                                                                        |
| 状態                       | `planning` / `todo` / `in_progress` / `done` / `closed`（`status`）の1つの軸で表す。着手前（バックログ）は `planning`（計画中）。完了は `status` を手で動かす（§9 Q11） | `todo` / `in_progress` / `done` / `closed` を手で動かす                                                       |
| 管理のしかた               | スプリントごとの振り返り、日々の進捗確認                                                                                                                      | 日々の進捗確認                                                                                                |
| 情報の持ち方               | **短い説明**（`description`）＋ **ドキュメント**（`context`、Markdown。正の情報）。ドキュメントは更新履歴を持つ                                               | 短い説明（`description`）＋ コメント                                                                          |
| 依存関係・クリティカルパス | 持たない（ストーリー間の順序は §9 Q2）                                                                                                                        | 前提タスク → 後続タスク。張れるのは**同じストーリー内のタスク間**だけ。クリティカルパスはストーリー内で求める |
| 担当                       | 持たない                                                                                                                                                      | 人か AI か。人の場合は誰か                                                                                    |
| 見える場所                 | バックログ：バックログの一覧だけ／着手後：ガントチャート・カンバン・マップ。カンバンには `status` が `in_progress` のものを出す（§9 Q11）                     | 親のストーリーと同じ                                                                                          |

- 着手してからタスクへ分解する。細分化を着手の直前まで遅らせることで、計画が古くなるのを防ぐ。

#### 1.3.1 2段への移行（3段階。完了）

main へのマージでマイグレーションと画面が同時に本番へデプロイされるため、旧画面を壊さない順に3段階で入れる。

| 段階 | 入れるもの                                                                                                                                          | 旧画面                       |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| ①    | ストーリーにコンテキスト・着手日時（`activated_at`）・更新履歴を持てるようにする（`0015_story_context.sql`）                                       | そのまま動く                 |
| ②    | エピックのデータをストーリーへ複製するマイグレーションと、画面（バックログ・ストーリー詳細・ガント・カンバン・詳細パネル）の切り替えを同じリリースで入れる | 2段の画面に切り替わる        |
| ③    | ストーリーがないエピックをストーリーに変換し、残りのエピックを削除する。`level`・制約・トリガ・RPC・履歴テーブル名・サンプルデータを2段に揃える（`0019_drop_epic_level.sql`） | —                            |

- エピックのコンテキストは配下の全ストーリーに複製する。更新履歴は最新版だけを各ストーリーの v1 として持ち越す。
- エピック名は捨てる（ストーリー名に付けない、ラベル列も作らない）。
- 配下にストーリーがないエピックは、そのままストーリーに変換する（名前・説明・コンテキスト・`activated_at` を残す）。
- 複製を②に置くのは、①と②の間に旧画面でエピックのコンテキストを編集すると複製とずれるため。
- 更新履歴のテーブルは、①②の間は既存の `epic_context_revisions` をそのまま使い、③で `story_context_revisions`（列 `story_id`）に付け替えた。
- ③では、ストーリーの `sort_order` をプロジェクトごとに、エピックがあったときの並び（エピック順 → エピック内の順、親なしは最後）で 1 から振り直した。

### 1.4 満たすべき要件

| #   | 要件                                    | 対応方針                                                                                                     |
| --- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| R1  | AI がプランニングしたタスクを管理       | `planning` スキルが画面を操作して登録（MCP サーバー（§7.3）に起票のツールを足したら、そちら経由に切り替える） |
| R2  | 並列度を上げたい                        | 依存のない `task` を並列レーンに。着手可能かどうか（前提タスクがすべて `done` か `closed` か）は依存から導出 |
| R3  | 終わった / これから進めるタスクを見れる | status フィルタ・ビュー                                                                                      |
| R4  | マインドマップ / Git ブランチ状に可視化 | 階層ツリー + タスクの依存DAG（ブランチ図）                                                                   |
| R5  | 依存は直列、非依存は並列で配置          | トポロジカル順で rank 配置。前後関係は横、同 rank（並列）は縦に並べる                                        |
| R6  | クリティカルパスがわかる                | タスクの依存チェーンの **最長経路（ホップ数, 重み1）** を強調                                                |
| R7  | プロジェクト単位で管理                  | `projects` でスコープ分離                                                                                    |
| R8  | 誰がやるかを管理                        | タスクに担当（人 / AI、人の場合は誰か）を持たせる                                                            |
| R9  | 安価・最速                              | Supabase（無料枠）+ 自動生成 API。専用バックエンドを作らない                                                 |
| R10 | どこからでも編集可能                    | Supabase Cloud にホスト（初期はローカル Supabase で開発）                                                    |

### 1.5 スコープの段階（初期 / 将来）

**初期（Phase 1）で作るビュー**: 階層ツリー / ブランチ図(DAG) / リスト / クリティカルパス。

**将来ビュー（設計上あらかじめ拡張可能にしておく）**: ガントチャート / カレンダー / カンバン（§10 参照）。
これらは **コアモデルへの読み取りビュー（射影）として追加**でき、スキーマの破壊的変更を伴わない。

**当面の非スコープ**:

- 見積り時間 / 工数（`estimate` は将来拡張。初期は持たない → CP はホップ数で算出）
- 権限・コラボ機能の詳細（担当として人を割り当てることは行う。ユーザー登録・共有の範囲は §9）
- 外部カレンダー（Google Calendar 等）双方向同期

---

## 2. アーキテクチャ

![task-branch の構成（画面・MCP サーバー・バックエンド・リリース）](architecture.drawio.png)

- **バックエンドは自作しない**。Supabase が REST API・認証・ホスティングを提供。自前のコードは MCP サーバー（Vercel の関数）だけで、利用者の JWT をそのまま Supabase の REST に渡す薄い層にとどめる（§7.3）。
- 経路は2つ。画面は supabase-js で Supabase を直接呼ぶ。Claude Code は MCP サーバー（`/api/mcp`）を呼び、MCP サーバーが同じ JWT で Supabase の REST を呼ぶ。認可はどちらも Supabase Auth が行い、データは RLS で本人の範囲に絞る。
- 複雑なロジック（循環検出・クリティカルパス・進捗集約）は **Postgres 関数（RPC）** に集約し、AI・フロント双方から同じ関数を呼ぶ。
- ローカル開発は `supabase start`（Docker）。本番は同一マイグレーションを Supabase Cloud に `db push`。

### 2.1 技術スタック（推奨）

| 層               | 技術                                        | 理由                                         |
| ---------------- | ------------------------------------------- | -------------------------------------------- |
| DB / API / 認証  | Supabase (Postgres 15 + PostgREST + GoTrue) | 無料枠、自動 REST、ローカル↔クラウド同一構成 |
| マイグレーション | Supabase CLI (`supabase/migrations`)        | 再現可能なスキーマ管理                       |
| フロント         | React 18 + TypeScript + Vite                | 軽量・高速・無料デプロイ可                   |
| グラフ描画       | React Flow + dagre                          | 階層ツリー / DAG / CP 強調に最適             |
| Supabase 接続    | `@supabase/supabase-js`                     | 標準クライアント                             |
| MCP サーバー     | Vercel Functions + `@modelcontextprotocol/sdk` + `jose` | 画面と同じ Vercel のプロジェクトに置ける。SDK のステートレスな Streamable HTTP、JWKS での JWT 検証（§7.3） |
| デプロイ         | Vercel + Supabase Cloud                     | 無料枠（§9 Q5）                              |

---

## 3. データモデル

### 3.1 ER 概要

```
所有者（ユーザー） 1 ──< projects（個人所有。owner_id）
organizations 1 ──< projects（組織所有。org_id。owner_id とどちらか一方）
organizations 1 ──< organization_members >── 1 ユーザー（role: owner / member）
ユーザー 1 ── 0..1 profiles (表示名・アイコン画像のパス。画像は Storage の avatars バケット)
projects 1 ──< documents(自己参照ツリー parent_id) 1 ──< document_revisions (更新履歴。トリガだけが書く)
                 ├──< document_comments (箇所へのコメントと返信。parent_id は1段だけ)
                 ├──< task_attachments (ドキュメントの添付画像)
                 └──< task_events (ドキュメントの操作履歴。トリガだけが書く)
projects 1 ──< tasks(自己参照ツリー parent_id)
projects 1 ──< story_groups 1 ──< tasks(story のみ。group_id)
                 ├──< story_context_revisions (story のドキュメントの更新履歴)
                 ├──< task_comments (task へのコメント。本文は編集できる)
                 ├──< task_events (操作履歴。トリガだけが書く)
                 ├──< task_attachments (添付画像。ファイルは Storage の attachments バケット)
                 └──> 担当者（人の場合。ユーザー）
```

- `tasks` 1テーブルで2階層すべてを表現し、`level` と `parent_id` で区別する。

### 3.2 テーブル定義

#### projects

| カラム      | 型          | 制約                                                   | 説明                                                                              |
| ----------- | ----------- | ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| id          | uuid        | PK, default gen_random_uuid()                          |                                                                                   |
| name        | text        | not null                                               | プロジェクト名                                                                    |
| description | text        |                                                        | 概要                                                                              |
| owner_id    | uuid        | FK→auth.users.id, default current_owner_id()           | 個人所有のときの所有者（人のユーザー）。AI が作っても持ち主の人になる。組織所有なら null。付け替えはできない（§3.5） |
| org_id      | uuid        | FK→organizations.id, on delete restrict                | 組織所有のときの組織。個人所有なら null。付け替えはできない                       |
| created_at  | timestamptz | default now()                                          |                                                                                   |
| updated_at  | timestamptz | default now()                                          |                                                                                   |

- インデックス：(owner_id)、(org_id)。
- check (num_nonnulls(owner_id, org_id) = 1)：個人所有（owner_id）か組織所有（org_id）のちょうど一方（`0043_projects_org.sql`）。既存のプロジェクトはすべて個人所有。
- insert で org_id を渡すと、before insert トリガ `trg_00_projects_org_owner` が owner_id（既定値で入る）を null にする。画面・MCP は owner_id を意識せず org_id だけ渡せばよい。ゲストの件数上限のトリガより先に動くよう、名前を `trg_00_` で始める（同じタイミングのトリガは名前順）。
- owner_id / org_id の update は before update トリガ `trg_projects_owner_immutable` が拒否する（`errcode = 'P0001'`・`message = 'project_owner_immutable'`）。個人→組織の移管は後続で扱う。
- 組織にプロジェクトが残っていると、organizations の delete は FK（on delete restrict）で失敗する。
- 所有者の列を持つのは projects だけ。tasks・task_comments・story_context_revisions は、属するプロジェクトの所有者をたどって判定する（§3.5）。

#### organizations

| カラム     | 型          | 制約                                                     | 説明                                                         |
| ---------- | ----------- | -------------------------------------------------------- | ------------------------------------------------------------ |
| id         | uuid        | PK, default gen_random_uuid()                            |                                                              |
| slug       | text        | not null, UNIQUE, check `^[a-z0-9][a-z0-9-]{1,38}$`      | URL に使う識別子（`/orgs/<slug>/settings`）                  |
| name       | text        | not null, 1〜100 文字                                    | 表示名                                                       |
| created_by | uuid        | FK→auth.users.id, default auth.uid(), on delete set null | 作った人。作成時に owner として organization_members に入る  |
| created_at | timestamptz | default now()                                            |                                                              |
| updated_at | timestamptz | default now()                                            |                                                              |

#### organization_members

| カラム     | 型          | 制約                                   | 説明           |
| ---------- | ----------- | -------------------------------------- | -------------- |
| org_id     | uuid        | FK→organizations.id, on delete cascade |                |
| user_id    | uuid        | FK→auth.users.id, on delete cascade    | メンバー（人） |
| role       | text        | not null, check in ('owner','member')  |                |
| created_at | timestamptz | default now()                          |                |

- PK (org_id, user_id)、インデックス (user_id)（`0041_organizations.sql`）。
- 最後の owner の脱退・降格はトリガで拒否する（`message = 'org_last_owner'`）。組織ごとの削除（cascade）は通す。
- 判定関数 `is_org_member(org)` / `is_org_owner(org)`（security definer）は `current_owner_id()`（AI なら持ち主の人）で判定する。
- メンバーの行が消えると（脱退・削除・ユーザーの削除）、after delete トリガ `trg_organization_members_unassign`（security definer）が、その組織のプロジェクトでその人が担当のタスクを未割り当て（`assignee_type` / `assignee_id` を null）に戻す（`0045_org_project_functions.sql`）。

#### tasks

| カラム        | 型          | 制約                          | 説明                                                                                                                                                                                                                                                                                                                 |
| ------------- | ----------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id            | uuid        | PK, default gen_random_uuid() |                                                                                                                                                                                                                                                                                                                      |
| project_id    | uuid        | FK→projects.id, not null      |                                                                                                                                                                                                                                                                                                                      |
| parent_id     | uuid        | FK→tasks.id, null可           | 親（階層）。story は null（ルート）、task は親の story                                                                                                                                                                                                                                                                                |
| group_id      | uuid        | FK→story_groups.id, null可, on delete set null | **story のみ**。属するグループ（ガントチャートでまとめて見せる単位）。null はグループなし。グループを消すとグループなしに戻る                                                                                                                                                                                |
| level         | text        | not null                      | `story` / `task`                                                                                                                                                                                                                                                                                                     |
| title         | text        | not null                      | 名称                                                                                                                                                                                                                                                                                                                 |
| description   | text        |                               | 短い説明（一覧やカードに出す 1〜2 行）                                                                                                                                                                                                                                                                               |
| context       | text        | null可                        | **story のみ**。ドキュメント（Markdown）。壁打ちの結論をまとめた**正の情報**。見出しの型：背景・課題／ゴール／スコープと非スコープ／方針／決定事項／未決事項。保存のたびにその版を `story_context_revisions` に残す（最新版も含む）                                                                                    |
| status        | text        | not null, default 'todo'      | `planning` / `todo` / `in_progress` / `in_review` / `done` / `closed`（作業の進み具合）。`planning`（計画中）はバックログに置いていて、まだ着手の予定に入れていない状態で、**story のみ**（タスクには入れない。CHECK `tasks_planning_story_only`）。バックログ画面から足したストーリーは `planning` で作る。未完了として扱う。`in_review` は PR を出して人のレビューを待っている状態で、**task のみ**（ストーリーには入れない。CHECK `tasks_in_review_task_only`）。未完了として扱う。`done` は終わったが未承認（カンバンに残し、デイリースクラムで報告する）、`closed` は承認を得て管理から外したもの（カンバンの列には出さず、トグルでのみ表示）。進捗では `done` と `closed` をどちらも完了として数える |
| activated_at  | timestamptz | null可                        | **story のみ**。旧 Active / InActive（null ＝ バックログ、日時あり ＝ 着手済み）。画面は読まない・書かない（着手前はステータスの `planning` で表す）。過去の `activated` / `deactivated` の操作履歴のために列と記録トリガは残す                                                                                                     |
| assignee_type | text        | null可                        | **task のみ**。`human`（人）/ `ai`（AI）。既定値は §9                                                                                                                                                                                                                                                                |
| assignee_id   | uuid        | null可                        | **task のみ**。人が担当する場合の担当者（ユーザー）                                                                                                                                                                                                                                                                  |
| assignee_client_id | text    | null可                        | **task のみ**。AI が担当する場合のエージェント（OAuth の `client_id`）。`assignee_type = 'ai'` のときだけ値を持てる。接続を解除しても担当を残すので FK は付けない。null は AI（未指定） |
| sort_order    | int         | not null, default 0           | 同階層内 / カンバン列内の表示順                                                                                                                                                                                                                                                                                      |
| start_date    | date        | null可                        | 開始予定日（**ガント/カレンダー用**。初期は未使用）                                                                                                                                                                                                                                                                  |
| due_date      | date        | null可                        | 期限日（**ガント/カレンダー用**。初期は未使用）                                                                                                                                                                                                                                                                      |
| metadata      | jsonb       | not null, default '{}'        | 将来拡張用の自由属性（色・タグ・外部ID等）。スキーマ変更なしで拡張                                                                                                                                                                                                                                                   |
| created_at    | timestamptz | default now()                 |                                                                                                                                                                                                                                                                                                                      |
| updated_at    | timestamptz | default now()                 |                                                                                                                                                                                                                                                                                                                      |
| completed_at  | timestamptz |                               | done 遷移時刻。`done` / `closed` の間は保持する                                                                                                                                                                                                                                                                      |
| closed_at     | timestamptz |                               | closed 遷移時刻（承認した日時）。`closed` 以外では null                                                                                                                                                                                                                                                              |

制約・ルール:

- `level` は CHECK で2値に固定。
- 階層整合性は **トリガ**（`check_task_hierarchy()`）で担保。`story` はルート（親なし）だけに置ける。`task` の親は同じプロジェクトの `story` だけ。
- `task` は葉。子を持たない。
- 親の進捗は子から集約（§3.4）。
- **拡張フィールド（`start_date` / `due_date` / `metadata`）は nullable で初期は未使用**。ガント/カレンダー等のビュー追加時にそのまま利用でき、既存機能に影響しない。
- ストーリーを `closed` にすると、配下のタスクもステータスによらずすべて `closed` にする（トリガ `close_story_tasks()`。`0052_close_story_tasks.sql`）。画面・MCP のどこから変えても同じ。ストーリーを開き直しても、タスクは元のステータスに戻さない。`done` にしたときは配下を変えない。タスクごとの変更は操作履歴に残る。
- 見積り（`estimate`）は未導入。導入時は `estimate_value numeric` + `estimate_unit text` を追加する想定（§10）。
- `context` は長文になるため、一覧系の取得（カンバン・ガントチャート・`get_task_graph` など）では読み込まない。詳細・バックログの画面と、AI にストーリーの文脈を渡すときだけ取得する。
- `group_id` を持てるのは `level = 'story'` の行だけで、グループはストーリーと同じプロジェクトに属すること（トリガ `check_task_group()`）。
- `assignee_id` は、個人プロジェクトなら持ち主、組織プロジェクトならその組織のメンバーだけ（トリガ `check_task_assignee()`、security definer。`0045_org_project_functions.sql`）。違反は `the assignee must be the owner of the project` / `the assignee must be a member of the organization`。

#### story_groups

ストーリーのグループ。ガントチャートでストーリーをまとめて見せるための入れ物。

| カラム     | 型          | 制約                                                | 説明                     |
| ---------- | ----------- | --------------------------------------------------- | ------------------------ |
| id         | uuid        | PK, default gen_random_uuid()                       |                          |
| project_id | uuid        | FK→projects.id, not null, on delete cascade         | 属するプロジェクト       |
| name       | text        | not null, check (length(btrim(name)) > 0)           | グループ名               |
| sort_order | int         | not null, default 0                                 | プロジェクト内の表示順   |
| created_at | timestamptz | not null, default now()                             |                          |
| updated_at | timestamptz | not null, default now()                             | 更新時に now()（トリガ） |

- インデックス：(project_id, sort_order)。
- 状態・期間・コンテキストは持たない。期間は中のストーリーから画面で算出する。
- `project_id` は付け替えられない（トリガ `check_story_group()`。中のストーリーとプロジェクトがずれるため）。
- `get_task_graph` は nodes に `group_id` を含め、`groups`（id / name / sort_order）を返す。
- RLS は §3.5。

#### task_comments

タスクへのコメント。作業メモ・確認したこと・やりとりを残す。

| カラム      | 型          | 制約                                      | 説明                       |
| ----------- | ----------- | ----------------------------------------- | -------------------------- |
| id          | uuid        | PK, default gen_random_uuid()             |                            |
| task_id     | uuid        | FK→tasks.id, not null, on delete cascade  | 対象のタスク（level=task） |
| author_type | text        | not null, default current_actor_type()    | `human` / `ai`             |
| author_id   | uuid        | null可, default current_actor_id()        | 投稿者（ユーザー）         |
| author_client_id | text   | null可, default current_actor_client_id(), check (null or author_type = 'ai') | AI の投稿のとき、投稿したエージェント（OAuth の client_id）。FK なし。記録前の AI の投稿は null |
| body        | text        | not null, check (length(btrim(body)) > 0) | 本文（プレーンテキスト）   |
| created_at  | timestamptz | not null, default now()                   |                            |
| updated_at  | timestamptz | not null, default now()                   |                            |

- インデックス：(task_id, created_at)。
- 対象は `level = 'task'` のみ。ストーリーには付けられない（トリガ `check_task_comment()` で弾く）。
- 編集・削除できるのは、書いた本人だけ（§3.5）。人と AI は別の投稿者として扱い、人も AI のコメントは編集・削除できない。変えられるのは本文だけで、`task_id` / `author_type` / `author_id` / `author_client_id` / `created_at` は変えさせない。更新時に `updated_at` を now() にする。
- 削除は物理削除。編集履歴は持たない。
- 本文はプレーンテキスト（Markdown は解釈しない）。
- RLS は §3.5。

#### story_context_revisions

ストーリーのドキュメント（`context`）の更新履歴。差分の確認と巻き戻しに使う。移行の段階③で `epic_context_revisions` から名前を付け替えた（§1.3.1）。

| カラム         | 型          | 制約                          | 説明                            |
| -------------- | ----------- | ----------------------------- | ------------------------------- |
| id             | uuid        | PK, default gen_random_uuid() |                                 |
| story_id       | uuid        | FK→tasks.id, not null         | 対象のストーリー                |
| version        | int         | not null                      | 版番号（対象ごとに 1 から）     |
| context        | text        | not null                      | その版の本文                    |
| edited_by_type | text        | not null                      | `human` / `ai`                  |
| edited_by_id   | uuid        | null可                        | 人の場合の更新者                |
| created_at     | timestamptz | default now()                 |                                 |

- UNIQUE(story_id, version)。
- `tasks.context` を保存するたびに、トリガでその版を保存する（最新版も含む。人・AI どちらの更新でも漏れなく残す）。
- 人か AI かは、リクエストの JWT の `client_id`（あれば AI）で判定する（`current_actor_type()`、§3.5）。認証が無い場合や psql からの更新は人として扱う。コメントの `author_type` / `author_id` も同じ関数を既定値にする。

#### task_events

操作履歴。タイムライン（操作を時系列で見る）とパフォーマンス（件数の集計）の土台。ストーリーもタスクも `tasks` の行なので `task_id` で指し、ドキュメントは `document_id` で指す。どちらか一方だけを必ず入れる（`num_nonnulls(task_id, document_id) = 1`）。

| カラム      | 型          | 制約                                            | 説明                                                                                         |
| ----------- | ----------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------- |
| id          | uuid        | PK, default gen_random_uuid()                   |                                                                                              |
| project_id  | uuid        | FK→projects.id, not null, on delete cascade     | 属するプロジェクト                                                                           |
| task_id     | uuid        | FK→tasks.id, null可, on delete cascade          | 対象のストーリー / タスク                                                                    |
| document_id | uuid        | FK→documents.id, null可, on delete cascade      | 対象のドキュメント（`0050_document_events.sql`）                                             |
| level       | text        | not null, check in ('story','task','document')  | 記録した時点の level。`document_id` があるときだけ `document`（check）                       |
| event_type  | text        | not null                                        | `created` / `status_changed` / `activated` / `deactivated` / `commented` / `context_updated` / `moved`（`0040_task_moved_events.sql`）/ `updated`（ドキュメントだけ。`0050_document_events.sql`） |
| from_status | text        | null可                                          | `status_changed` のときだけ                                                                  |
| to_status   | text        | null可                                          | `status_changed` のときだけ                                                                  |
| comment_id  | uuid        | FK→task_comments.id, null可, on delete set null | `commented` のときだけ                                                                       |
| from_story_id | uuid      | FK→tasks.id, null可, on delete set null         | `moved` のときだけ。移動元のストーリー（消えたら null）                                       |
| to_story_id | uuid        | FK→tasks.id, null可, on delete set null         | `moved` のときだけ。移動先のストーリー（消えたら null）                                       |
| actor_type  | text        | null可, check in ('human','ai')                 | 操作者の種別。補完分で不明なものは null                                                      |
| actor_id    | uuid        | null可                                          | 操作者（ユーザー）                                                                           |
| actor_client_id | text    | null可, default current_actor_client_id(), check (null or actor_type = 'ai') | AI の操作のとき、操作したエージェント（OAuth の client_id）。FK なし。人の操作と記録前の AI の操作は null（コメントのイベントだけ `task_comments.author_client_id` から補完済み） |
| occurred_at | timestamptz | not null, default now()                         | 操作した日時                                                                                 |

- インデックス：(project_id, occurred_at desc)、(task_id, occurred_at desc)、(document_id, occurred_at desc)。
- 記録はトリガ（security definer、`0024_task_events.sql`）だけで行い、画面・MCP は書かない（記録漏れを防ぐ）。
    - `tasks` after insert → `created`（日時は `created_at`）
    - `tasks` after update of status → `status_changed`（from / to を残す）
    - `tasks` after update of activated_at（story のみ。null ↔ 非 null の変化だけ）→ `activated` / `deactivated`
    - `task_comments` after insert → `commented`（操作者はコメントの `author_*`。エージェントも `author_client_id` から取る）
    - それ以外のイベントの `actor_client_id` は既定値（JWT の `client_id`）で入る（`0030_task_events_actor_client.sql`）
    - `story_context_revisions` after insert → `context_updated`（操作者は `edited_by_*`）
    - `tasks` after update of parent_id（task のみ。親が変わったときだけ）→ `moved`（from_story_id / to_story_id に移動元・移動先。`0040_task_moved_events.sql`）
    - `document_revisions` after insert → 版 1 は `created`、版 2 以降は `updated`（操作者は `edited_by_*`、日時は版の `created_at`。並べ替え・親の移動では版が増えないので記録しない。`0050_document_events.sql`）
- 操作者は `current_actor_type()` / `current_actor_id()`（§3.5）。
- コメントの編集・削除、タスク・ストーリーのタイトル・期間の変更は記録しない。ドキュメントの移動・削除も記録しない（削除すると、そのドキュメントの履歴も消える）。
- RLS は所有者の select だけ（§3.5）。insert / update / delete のポリシーは作らない。

#### profiles

ユーザーのプロフィール（表示名とアイコン画像）。設定画面の「プロフィール」で変える。

| カラム       | 型          | 制約                                                      | 説明                                                                    |
| ------------ | ----------- | --------------------------------------------------------- | ----------------------------------------------------------------------- |
| user_id      | uuid        | PK, FK→auth.users.id, on delete cascade                   | 本人                                                                    |
| display_name | text        | null可, check (char_length(display_name) between 1 and 50) | 表示名。null なら Google の `full_name`、それも無ければ email を使う    |
| avatar_path  | text        | null可                                                    | avatars バケット内のパス。null なら Google の `avatar_url` を使う        |
| created_at   | timestamptz | not null, default now()                                   |                                                                         |
| updated_at   | timestamptz | not null, default now()                                   | 更新時に now()（トリガ）                                                |

- 行は画面からの初回保存で upsert する。`auth.users` のトリガでは作らない（行が無いユーザーは Google の値で表示する）。
- 書き込みは本人の人だけ。AI は書けない（§3.5）。
- アイコン画像は Supabase Storage の公開バケット `avatars` に `<uid>/<ランダム>.<拡張子>` で置く（2MB まで、png / jpeg / webp）。公開にするのは `<img>` で署名付き URL を作らずに出すため（アイコンは秘密ではない）。
- `0020_profiles.sql` で入れた。

#### usage_events

AI エージェントの使用量（トークン・費用）。API 応答 1 件 = 1 行。集め方は [usage-collection.md](usage-collection.md)（Claude Code のフック＋transcript）。

| カラム                      | 型            | 制約                                                        | 説明                                                                                   |
| --------------------------- | ------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| id                          | uuid          | PK, default gen_random_uuid()                               |                                                                                        |
| owner_id                    | uuid          | FK→auth.users.id, not null, default current_owner_id(), on delete cascade | 持ち主（人）。AI が送っても持ち主の人                                    |
| project_id                  | uuid          | FK→projects.id, null可, on delete cascade                   | ひも付けたタスクのプロジェクト（タスクから埋める）                                     |
| task_id                     | uuid          | FK→tasks.id, null可, on delete set null                     | ひも付けたタスク。区間の外・見えないタスクは null                                      |
| client_id                   | text          | null可, default current_actor_client_id()                  | 送ったエージェント（OAuth の client_id）。人の JWT で送ったら null                     |
| source                      | text          | not null, check in ('claude_code_transcript','otel')        | 取り方                                                                                 |
| session_id                  | text          | not null                                                    | Claude Code のセッション                                                               |
| request_key                 | text          | not null, UNIQUE(owner_id, request_key)                     | 応答の一意キー（transcript の message.id、OTel の request_id）                         |
| model                       | text          | not null                                                    |                                                                                        |
| is_subagent                 | boolean       | not null, default false                                     | サブエージェントの応答か                                                               |
| input_tokens ほか 3 列      | bigint        | not null, default 0, check >= 0                             | input / output / cache_read_input / cache_creation_input                               |
| cost_usd                    | numeric(14,8) | null可, check >= 0                                          | 応答ごとの費用。transcript ではセッションの費用を按分した値。分からなければ null       |
| occurred_at                 | timestamptz   | not null                                                    | 応答の日時                                                                             |
| created_at                  | timestamptz   | not null, default now()                                     | 記録した日時                                                                           |

- check (task_id is null or project_id is not null)。インデックス：(owner_id, occurred_at desc)、(project_id, occurred_at desc)、(task_id)。
- 書き込みは RPC `record_usage_events()`（§4.2）だけ。同じ応答を何度送っても 1 行（Stop と SessionEnd の両方から送れる）。先に費用なしで入った行は、あとで費用付きで送ると cost_usd だけ埋まる。
- タスクへのひも付けは送り手が決める（MCP の `start_task` 〜 `request_task_review` / `complete_task` の区間）。DB は持ち主のプロジェクトのタスクだけを受け付け、それ以外は task_id を null にして記録する（使用量は落とさない）。
- 費用の按分: transcript には応答ごとの費用が無いので、送り手が `cost-state` のモデルごとの `costUSD` を、そのモデルの応答にトークンの重み（入力 1・出力 5・キャッシュ読み 0.1・キャッシュ作成 1.25）で按分する。単価表は持たない。
- ゲストは記録できない。`0035_usage_events.sql` で入れた。

#### task_attachments

タスク（ストーリーを含む tasks の行）かドキュメントのどちらか一方にひも付く添付画像。コメント・ストーリーのコンテキスト・タスクの説明・ドキュメントの本文に `![名前](attachment:<添付の id>)` で差し込む。ファイルは Supabase Storage の非公開バケット `attachments` に置く。

表示する幅は `![名前](attachment:<id>?width=480)` のように本文で指定できる（DB には持たない）。幅は px の整数で 16〜4096。高さは指定できず、縦横比のまま自動で決まる。元の画像より大きい幅なら拡大し、表示欄より広い幅は欄の幅まで縮める。範囲外や数字でない幅は無視し、指定が無いとき（元の大きさ。高さは 320px まで）と同じ表示にする。`width` 以外のパラメータが付いた URL は画像として出さない。

幅は本文を直接書くほか、編集中のプレビューで添付画像を押して変えられる（ドキュメントの操作は §5.1 の「ドキュメントの1件」）。タスクの説明・コメント（投稿と編集）・ストーリーのコンテキストでは、入力欄（`AttachmentTextarea`）の下の「編集 / プレビュー」で切り替える。変わるのは入力中の本文までで、保存・投稿は今までのボタンで行う。コメントを投稿したら編集に戻る。添付できない場面（ゲスト、まだ id の無い新規作成）では切り替えを出さない。

| カラム        | 型          | 制約                                                                 | 説明                                                         |
| ------------- | ----------- | -------------------------------------------------------------------- | ------------------------------------------------------------ |
| id            | uuid        | PK, default gen_random_uuid()                                        | 画面で `crypto.randomUUID()` を作って渡す（パスに使うため）  |
| project_id    | uuid        | FK→projects.id, not null, on delete cascade                          | ひも付け先の行の project_id と一致すること（トリガ）         |
| task_id       | uuid        | FK→tasks.id, null可, on delete cascade                               | ひも付けるタスク・ストーリー                                 |
| document_id   | uuid        | FK→documents.id, null可, on delete cascade                           | ひも付けるドキュメント                                       |
| storage_path  | text        | not null, UNIQUE, check（下記）                                      | attachments バケット内のパス `<project_id>/<id>.<拡張子>`    |
| mime_type     | text        | not null, check in ('image/png','image/jpeg','image/webp','image/gif') | SVG は許さない（スクリプトを含められるため）               |
| size_bytes    | integer     | not null, check between 1 and 5242880                                | 5MB まで                                                     |
| original_name | text        | null可, check (char_length <= 255)                                   | 元のファイル名（表示用。パスには使わない）                   |
| created_by    | uuid        | not null, default auth.uid()                                         | アップロードした人（AI のときも持ち主の人の uid）            |
| created_at    | timestamptz | not null, default now()                                              |                                                              |

- check `task_attachments_target`: `num_nonnulls(task_id, document_id) = 1`。両方・どちらも無しは入らない。
- check `task_attachments_storage_path`: `storage_path = project_id || '/' || id || '.' || <拡張子>`。拡張子は mime_type から決まる（png / jpg / webp / gif）。別のプロジェクトのパス、`../` を含むパス、mime と違う拡張子は入らない。
- トリガ `check_task_attachment()`（before insert、security invoker）: task_id / document_id の行が同じ project_id にあることを確かめる。tasks / documents は RLS の下で読むので、見えないタスク・ドキュメントには付けられない。
- インデックス：(task_id)、(document_id)。update はポリシーを作らない（変えられない）。
- 手順: 先に行を作り、その storage_path と同じ名前でだけ Storage にアップロードできる（§3.5）。削除は Storage のファイル → 行の順（行を先に消すと、Storage の delete のポリシーが通らない）。
- 行が消えると Storage の select が通らなくなり、署名付き URL を作れない（ファイルが残っても読めない）。タスク・ドキュメント・プロジェクト・ゲストの削除で Storage に残るファイルの掃除は今はしない。
- AI（MCP）も、呼び出した人の JWT のまま行の作成とアップロードができる（署名付きアップロード URL を使う。§3.5）。ツールは `create_attachment_upload` / `list_attachments`（§7.3「添付のツール」）。削除は人だけ。
- `0036_task_attachments.sql` で入れ、`0039_ai_attachments.sql` で AI の作成を許し、`0049_document_attachments.sql` でドキュメントにも付けられるようにした。テーブル名は画面・MCP・Storage のポリシーが参照しているので変えていない。

#### documents

プロジェクトの運用手順や設計資料（Markdown）。ページの下にページを置く親子の階層にし、フォルダ専用の行は作らない。

| カラム          | 型          | 制約                                             | 説明                                                     |
| --------------- | ----------- | ------------------------------------------------ | -------------------------------------------------------- |
| id              | uuid        | PK, default gen_random_uuid()                    |                                                          |
| project_id      | uuid        | FK→projects.id, not null, on delete cascade      | 付け替えはできない（トリガ）                             |
| parent_id       | uuid        | FK→documents.id, null可, on delete cascade       | 親のドキュメント。null は最上位。親を消すと子孫も消える  |
| title           | text        | not null, 空白だけは不可, 200 文字まで           |                                                          |
| body            | text        | not null, default ''                             | 本文（Markdown）                                         |
| sort_order      | int         | not null, default 0                              | 同じ親の中の並び                                         |
| created_by      | uuid        | null可                                           | 作った人（AI のときも持ち主の人の uid）                  |
| created_by_type | text        | not null, check in ('human','ai')                |                                                          |
| updated_by      | uuid        | null可                                           | 最後に更新した人（並び順・親だけの変更も含む）           |
| updated_by_type | text        | not null, check in ('human','ai')                |                                                          |
| created_at      | timestamptz | not null, default now()                          |                                                          |
| updated_at      | timestamptz | not null, default now()                          |                                                          |

- インデックス：(project_id, parent_id, sort_order)、(parent_id)。
- トリガ `stamp_document()`: created_by / updated_by とその種別は JWT から入れ、クライアントが渡した値は使わない。project_id の変更は拒否する（`message = 'document_project_immutable'`）。
- トリガ `check_document_parent()`: 親は同じプロジェクトのドキュメントだけ（`document_parent_invalid`）。自分自身と子孫は親にできない（`document_parent_cycle`）。並行する移動で循環ができないよう、移動はプロジェクトごとの advisory lock で直列にする。どれも `errcode = 'P0001'`。
- タスク・ストーリーとのひも付けのテーブルは持たない。
- 作成と、title か body が変わった更新は、`document_revisions` のトリガでタイムライン（task_events）に記録する（`0050_document_events.sql`）。画面のタイムラインは `include_documents = true` で読み、「ドキュメントを作成」「ドキュメントを更新」の投稿として出す（本文は出さない）。投稿を押すと `/documents/<id>` を開く。ストーリーで絞り込んだときは出ない。
- `0048_documents.sql` で追加した。RLS は §3.5。

#### document_revisions

ドキュメントの更新履歴。`story_context_revisions` と同じく最新版も含む。

| カラム         | 型          | 制約                                          | 説明                             |
| -------------- | ----------- | --------------------------------------------- | -------------------------------- |
| id             | uuid        | PK, default gen_random_uuid()                 |                                  |
| document_id    | uuid        | FK→documents.id, not null, on delete cascade  |                                  |
| version        | int         | not null                                      | 版番号（ドキュメントごとに 1 から） |
| title          | text        | not null                                      | その版のタイトル                 |
| body           | text        | not null                                      | その版の本文                     |
| edited_by_type | text        | not null, check in ('human','ai')             |                                  |
| edited_by_id   | uuid        | null可                                        |                                  |
| created_at     | timestamptz | not null, default now()                       |                                  |

- UNIQUE(document_id, version)。
- 作成時と、title か body が変わった更新時に、トリガ `save_document_revision()`（security definer）が1版残す。並び順・親だけの変更では残さない。

#### document_comments

ドキュメントの箇所（段落・見出し・箇条書きの1項目・表の1行・コードブロック）へのコメントと、その返信。返信は1段だけで、返信への返信は無い。

| カラム           | 型          | 制約                                                                          | 説明 |
| ---------------- | ----------- | ----------------------------------------------------------------------------- | ---- |
| id               | uuid        | PK, default gen_random_uuid()                                                 |      |
| document_id      | uuid        | FK→documents.id, not null, on delete cascade                                  |      |
| parent_id        | uuid        | FK→document_comments.id, null可, on delete cascade                            | 返信先の最初のコメント。null は最初のコメント |
| body             | text        | not null, 空白だけは不可                                                      | 本文（Markdown） |
| anchor_quote     | text        | null可, 10000 文字まで                                                        | 対象の箇所の元の Markdown（付けたときの引用）。最初のコメントは必須、返信は null |
| anchor_line      | int         | null可, 1 以上                                                                | 付けたときの開始行（1 始まり）。最初のコメントは必須、返信は null |
| author_type      | text        | not null, default current_actor_type(), check in ('human','ai')               |      |
| author_id        | uuid        | null可, default current_actor_id()                                            | 投稿者（AI のときも持ち主の人の uid） |
| author_client_id | text        | null可, default current_actor_client_id(), check (null or author_type = 'ai') | AI の投稿のとき、投稿したエージェント（OAuth の client_id）。FK なし |
| resolved_at      | timestamptz | null可                                                                        | 解決した日時。null は未解決。返信は常に null |
| resolved_by      | uuid        | null可                                                                        | 解決した人（AI のときも持ち主の人の uid） |
| resolved_by_type | text        | null可, check in ('human','ai')                                               |      |
| created_at       | timestamptz | not null, default now()                                                       |      |
| updated_at       | timestamptz | not null, default now()                                                       | 本文を変えたときだけ進む（解決・再開では変えない） |

- インデックス：(document_id, created_at)、(parent_id)。
- 場所は引用と開始行だけで持ち、ドキュメントの本文には目印を書き込まない。コメントを付けても documents の行は変えない（`documents.updated_at` は編集の競合検知に使っているため）。
- トリガ `stamp_document_comment()`: 投稿者と日時は JWT と now() から入れ、解決の値は null にする（クライアントが渡した値は使わない）。更新で変えられるのは本文と解決だけで、ほかの列は元の値に戻す。返信先が同じドキュメントの最初のコメントでなければ `errcode = 'P0001'`・`message = 'document_comment_parent_invalid'`。
- 解決・再開は `set_document_comment_resolved()`（§4.2）だけで行う。authenticated が直接 update できる列は `body` だけ（列の grant）。
- 削除は物理削除。最初のコメントを消すと返信も消える（ほかの人の返信も含む）。
- タイムライン（task_events）には記録しない。
- `0051_document_comments.sql` で追加した。RLS は §3.5。

### 3.3 派生概念（計算で導出）

いずれも依存から導出する。依存のデータの持ち方は未設計で、実装時に設計する（§1.2）。

- **rank（列／並列レーン）**: ストーリー内で前提タスクのない task を rank 0 とし、`rank(t)=max(rank(前提))+1`。同 rank のタスクは並列に進められる（R5）。
- **クリティカルパス**: ストーリー内のタスク依存 DAG の **最長経路（各 task の重み=1、ホップ数）**（R6）。将来 `estimate` 追加時は重み付き最長経路へ拡張。
- **着手可能**: 前提タスクがすべて `done` か `closed` の task。status としては持たず、依存から導出する（R2）。

### 3.4 進捗の集約（ロールアップ）

- `task` の完了数 / 総数 → 親 `story` の進捗率。完了数は `done` と `closed` の合計（クローズしても進捗が下がらないように）。
- task が1件もない `story` は、自身の status が `done` か `closed` なら 1、それ以外は 0。
- 集約は RPC / ビューで計算し、UI に返す。ストーリー・タスクの手動 status 変更は許容。
- ストーリーを `closed` にすると配下のタスクもすべて `closed` になるので、task が1件以上あれば進捗は 1 になる（§3.2 tasks）。

### 3.5 RLS ポリシー

本人と本人の AI だけがデータに触れるようにする。人か AI か・誰のデータかは、リクエストの JWT から判定する。

#### JWT 形式

`app_metadata` は Supabase Auth が JWT に自動で入れる項目（実体は `auth.users.raw_app_meta_data`）。`provider` / `providers` は Supabase が入れる。こちらからは何も足さない。
本人が書き換えられる `user_metadata` は権限の判定に使わない。

AI は AI 専用アカウントを持たず、人が自分のアカウントで OAuth 2.1 の同意をして得たトークンを使う（§7.1）。そのため `sub` は人と同じで、AI のトークンにだけ `client_id`（Supabase が動的登録で発行したクライアントの id）が入る。

人（Google でログイン。uid = `aaaa`）:

```json
{
  "sub": "aaaa",
  "role": "authenticated",
  "app_metadata": { "provider": "google", "providers": ["google"] }
}
```

AI（`aaaa` が Claude Code に同意して得た OAuth のトークン。client_id = `kkkk`）:

```json
{
  "sub": "aaaa",
  "role": "authenticated",
  "aud": "authenticated",
  "client_id": "kkkk",
  "app_metadata": { "provider": "google", "providers": ["google"] }
}
```

- ヘッダの `alg` はどちらも `ES256`（§7.1）。
- AI のトークンの `app_metadata` は人と同じ。`actor_type` / `owner_id` は入らない。

#### 関数

PostgREST は、リクエストの JWT の中身を `request.jwt.claims` にセットしてから SQL を実行する。下の関数とポリシーはこれを読む。

列の既定値とポリシーから呼ぶ。どれも JWT を読むだけで、表は読まない。アプリからは呼ばない。

| 関数                   | 返すもの                                                                                                          | 使う場所                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `current_actor_type()` | `ai`（JWT に `client_id` がある）／ それ以外は `human`                                                            | `task_comments.author_type`・`story_context_revisions.edited_by_type` の既定値 |
| `current_actor_id()`   | JWT の `sub`（`auth.uid()` と同じ）。JWT が無ければ null                                                          | `task_comments.author_id`・`story_context_revisions.edited_by_id` の既定値     |
| `current_actor_client_id()` | JWT の `client_id`。無ければ null | `task_comments.author_client_id`・`task_events.actor_client_id` の既定値 |
| `current_owner_id()`   | 実効の所有者。JWT の `app_metadata.owner_id` があればそれ、無ければ `auth.uid()`。人も AI も本人になる           | `projects.owner_id` の既定値、ポリシー                                        |

```sql
create or replace function current_actor_type() returns text as $$
  select case
    when nullif(
           coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'client_id', ''
         ) is not null then 'ai'
    else 'human'
  end;
$$ language sql stable;

create or replace function current_owner_id() returns uuid as $$
  select coalesce(
    (auth.jwt() -> 'app_metadata' ->> 'owner_id')::uuid,  -- 今は使わない（入れる経路が無い）
    auth.uid()                                              -- 人も AI も自分の id
  );
$$ language sql stable;
```

上の JWT での結果:

| 関数                   | 人                                           | AI                                           | JWT なし（psql・シード） |
| ---------------------- | -------------------------------------------- | -------------------------------------------- | ------------------------ |
| `current_actor_type()` | `human`                                      | `ai`（`client_id` がある）                   | `human`                  |
| `current_actor_id()`   | `aaaa`                                       | `aaaa`                                       | null                     |
| `auth.uid()`           | `aaaa`                                       | `aaaa`                                       | null                     |
| `current_owner_id()`   | `aaaa`（`owner_id` が無いので `auth.uid()`） | `aaaa`（`owner_id` が無いので `auth.uid()`） | null                     |

- 所有者の決め方は `current_owner_id()` 1か所にまとめる。ポリシーには同じ式を書かない。
- `current_owner_id()` は人と AI で同じ値になる。所有者の判定に使う。
- `auth.uid()` / `current_actor_id()` も人と AI で同じ値になる。投稿者の判定は `author_id`（`edited_by_id`）と `author_type`（`edited_by_type`）の組で行う。
- `current_owner_id()` の `app_metadata.owner_id` の分岐は今は使わない（AI 専用アカウントを作らないため、入れる経路が無い）。`app_metadata` は service_role でしか書けないため、利用者が `owner_id` を書き換えて他人のデータに入ることはできない。
- どれも security invoker（既定）。security definer にはしない。
- JWT なしは postgres ロールでの接続で、RLS を受けない。`projects.owner_id` の既定値が null になるため、psql やシードでプロジェクトを作るときは `owner_id` を明示する。

#### RLS ポリシー

全テーブルで RLS を有効にする。ポリシーはすべて `to authenticated` に対して作り、`anon` 向けは作らない（未ログインでは何もできない）。
ポリシーを作らない操作は RLS で拒否される。画面に機能が無くても API（PostgREST）から直接呼べるため、させない操作はポリシーを作らないことで止める。

| テーブル               | insert                                          | select | update                              | delete     |
| ---------------------- | ----------------------------------------------- | ------ | ----------------------------------- | ---------- |
| projects               | 個人は自分名義（`owner_id` は自分に固定）。組織はその組織のメンバー | 所有者 | 所有者。`owner_id` / `org_id` の付け替えは不可 | 所有者（組織プロジェクトは組織の owner） |
| tasks                  | 所有者                                          | 所有者 | 所有者                              | 所有者     |
| story_groups           | 所有者                                          | 所有者 | 所有者                              | 所有者     |
| story_context_revisions | 所有者                                         | 所有者 | 不可                                | 不可       |
| task_comments          | 所有者                                          | 所有者 | 書いた本人                          | 書いた本人 |
| task_events            | 不可（トリガだけ）                              | 所有者 | 不可                                | 不可       |
| profiles               | 本人の人                                        | 本人   | 本人の人                            | 不可       |
| storage.objects（avatars） | 本人の人（自分の uid のフォルダ。ゲスト不可） | 本人（自分の uid のフォルダ） | 本人の人（自分の uid のフォルダ。ゲスト不可） | 本人の人（自分の uid のフォルダ） |
| task_attachments       | 所有者（人・AI。ゲスト不可。`created_by` は自分） | 所有者 | 不可                                | 所有者の人 |
| documents              | 所有者                                          | 所有者 | 所有者（`project_id` の付け替えは不可） | 所有者の人 |
| document_revisions     | 不可（トリガだけ）                              | 所有者 | 不可                                | 不可       |
| document_comments      | 所有者                                          | 所有者 | 書いた本人（`body` だけ。解決・再開は所有者が RPC で） | 書いた本人 |
| storage.objects（attachments） | 所有者（人・AI。task_attachments に行のあるパスだけ。ゲスト不可） | 所有者（行のあるパスだけ） | 不可（上書き不可） | 所有者の人（行のあるパスだけ） |

- 「所有者」は、行が属するプロジェクトに `can_access_project(project_id)` で触れる人。個人プロジェクトなら `owner_id = current_owner_id()`、組織プロジェクトならその組織のメンバー（`is_org_member(org_id)`）。人なら本人、AI なら持ち主の人が対象になる（本人と本人の AI が同じ範囲を触れる）。
- 「書いた本人」は `author_id = auth.uid() and author_type = current_actor_type()`。人と AI は uid が同じなので、種別も合わせて別の投稿者として扱う（AI は人のコメントを、人は AI のコメントを編集・削除できない）。
- 「本人」は `user_id = auth.uid()`（avatars はパスの先頭のフォルダが `auth.uid()`）。人と AI のどちらも含む。「本人の人」はそれに加えて `current_actor_type() = 'human'`（AI は書けない）。
- 「所有者の人」は「所有者」に加えて `current_actor_type() = 'human'`（AI は書けない）。
- 「不可」はポリシーを作らない。

#### 組織所有のプロジェクト

- projects は個人所有（`owner_id`）か組織所有（`org_id`）のどちらか一方（§3.2 projects）。
- プロジェクトに触れるかの判定は `can_access_project(project uuid)`（security definer、stable。`0044_org_project_rls.sql`）に集約する: 個人プロジェクトは `owner_id = current_owner_id()`、組織プロジェクトは `is_org_member(org_id)`。tasks / story_groups / story_context_revisions / task_comments（select・insert）/ task_events / task_attachments / documents / document_revisions / document_comments（select・insert）の各ポリシーと `set_document_comment_resolved()` はこれを呼ぶ。
- 組織のメンバーの AI は、`current_owner_id()` がメンバー本人になるので本人と同じ範囲を触れる。
- projects の削除は、個人プロジェクトなら持ち主、組織プロジェクトなら組織の owner（`is_org_owner(org_id)`）だけ。
- task_comments・document_comments の編集・削除は組織でも書いた本人だけ（組織の owner でも他人のコメントは消せない）。
- storage.objects（attachments）は task_attachments の行の存在で判定するので、task_attachments のポリシーに追従する。
- organizations / organization_members のポリシーは `0042_organizations_rls.sql`。
- 組織所有のプロジェクトは owner_id が null なので、ゲストの件数上限（下記）には数えない。

#### ゲストの件数上限

匿名サインインのユーザー（ゲスト、`auth.users.is_anonymous = true`）には、作れる件数の上限をかける（`0031_guest_limits.sql`、ドキュメントは `0048_documents.sql`、ドキュメントのコメントは `0051_document_comments.sql`）。本登録（Google 連携）すると `is_anonymous` が false になり、上限の対象から自動で外れる。

- 判定は JWT ではなくデータの持ち主（`projects.owner_id`）で行う。OAuth でつないだ AI（MCP）の作成も、持ち主がゲストなら同じ上限にかかる。
- 上限は持ち主 1 人あたりの合計: プロジェクト 2・ストーリー 20・タスク 100・コメント 200（タスクとドキュメントのコメントの合計。返信も数える）・ドキュメント 50。値は `guest_limit(kind)` の 1 か所で定義する。
- `projects` / `tasks` / `task_comments` / `documents` / `document_comments` の before insert トリガ（`enforce_guest_limit()`、security definer）が数え、超えるときは `errcode = 'P0001'`・`message = 'guest_limit_exceeded'`・`detail = '<projects|stories|tasks|comments|documents>:<上限>'` の例外にする。
- `is_guest_owner(uuid)` と `enforce_guest_limit()` の execute は public / anon / authenticated から revoke（アプリからは呼ばない）。
- 並行の作成で上限を少し超えることは許容する（ロックは取らない）。

#### ゲストの自動削除

作成から 7 日を過ぎたゲスト（`auth.users.is_anonymous = true`）を、データごと毎日自動で削除する（`0032_guest_cleanup.sql`）。本登録したユーザーは `is_anonymous` が false なので対象にならない。

- `delete_expired_guests()`（security definer、消したユーザー数を返す）: 対象の `auth.users` を `for update` でロックして id を確定し、`projects` → `auth.users` の順に消す。`projects.owner_id` は auth.users へのカスケードが無いので先にプロジェクトを消す。配下の tasks / task_comments / story_groups / story_context_revisions / task_events / documents / document_comments は on delete cascade、profiles は cascade、tasks.assignee_id は set null。author_id / edited_by_id / actor_id には FK が無いので削除を妨げない。
- 期限は `guest_retention()`（7 日）の 1 か所で定義する。画面のバナーの削除日（作成日 + 7 日）と揃える。
- pg_cron のジョブ `delete-expired-guests` が毎日 18:00 UTC（JST 3:00）に実行する。実行結果は `cron.job_run_details` で見る。
- `delete_expired_guests()` / `guest_retention()` の execute は public / anon / authenticated から revoke（RPC で呼ばせない）。
- ゲストのアイコン画像は SQL から消せない（storage.objects は Storage API で消す）ため、avatars の insert / update ポリシーで JWT の `is_anonymous` が true のときは拒否し、ゲストにはアップロードさせない。
- 添付画像（attachments バケット）も同じ理由で、task_attachments と storage.objects の insert ポリシーでゲストを拒否する（`0036_task_attachments.sql`）。task_attachments の行はプロジェクトの on delete cascade で消える。

ポリシー定義:

##### projects

持ち主か組織のメンバーが読み書きできる。削除だけ条件が違うので操作ごとに分ける（`0044_org_project_rls.sql`。それまでは `for all` の `projects_owner` 1本）。insert の with check は before insert トリガ（org_id があれば owner_id を null にする）のあとに検査される。所有者の付け替えはトリガ（`project_owner_immutable`）で止める。

```sql
alter table projects enable row level security;

create policy projects_select on projects
  for select to authenticated
  using (owner_id = current_owner_id() or is_org_member(org_id));

create policy projects_insert on projects
  for insert to authenticated
  with check (
    (org_id is null and owner_id = current_owner_id())
    or (org_id is not null and is_org_member(org_id))
  );

create policy projects_update on projects
  for update to authenticated
  using      (owner_id = current_owner_id() or is_org_member(org_id))
  with check (owner_id = current_owner_id() or is_org_member(org_id));

create policy projects_delete on projects
  for delete to authenticated
  using (owner_id = current_owner_id() or is_org_owner(org_id));

-- ほかのテーブルが呼ぶ判定（security definer。projects の RLS に左右されない）
create function can_access_project(project uuid) returns boolean as $$
  select exists (
    select 1 from projects p
     where p.id = project
       and (p.owner_id = current_owner_id() or (p.org_id is not null and is_org_member(p.org_id)))
  );
$$ language sql stable security definer set search_path = public;
```

##### tasks

属するプロジェクトの所有者だけが読み書きできる。`with check` にも書き、他人のプロジェクトへの作成・移動を弾く。

```sql
alter table tasks enable row level security;

create policy tasks_owner on tasks
  for all to authenticated
  using (can_access_project(tasks.project_id))
  with check (can_access_project(tasks.project_id));
```

##### story_groups

tasks と同じく、属するプロジェクトの所有者だけが読み書きできる。

```sql
alter table story_groups enable row level security;

create policy story_groups_owner on story_groups
  for all to authenticated
  using (can_access_project(story_groups.project_id))
  with check (can_access_project(story_groups.project_id));
```

##### story_context_revisions

ストーリー → プロジェクトをたどって所有者だけが読み、足せる。足すときは更新者が自分であることも確かめる（トリガが入れる値と一致する）。update / delete はポリシーを作らない。

```sql
alter table story_context_revisions enable row level security;

create policy story_context_revisions_select on story_context_revisions
  for select to authenticated
  using (exists (
    select 1 from tasks t
     where t.id = story_context_revisions.story_id
       and can_access_project(t.project_id)
  ));

create policy story_context_revisions_insert on story_context_revisions
  for insert to authenticated
  with check (
    edited_by_id = auth.uid()
    and edited_by_type = current_actor_type()
    and exists (
      select 1 from tasks t
       where t.id = story_context_revisions.story_id
         and can_access_project(t.project_id)
    )
  );
```

##### task_comments

タスク → プロジェクトをたどって所有者だけが読み、投稿できる。投稿は投稿者が自分であることも確かめ、なりすましを弾く。編集・削除は書いた本人（uid と種別が一致する）だけ。

```sql
alter table task_comments enable row level security;

create policy task_comments_select on task_comments
  for select to authenticated
  using (exists (
    select 1 from tasks t
     where t.id = task_comments.task_id
       and can_access_project(t.project_id)
  ));

create policy task_comments_insert on task_comments
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and author_type = current_actor_type()
    and exists (
      select 1 from tasks t
       where t.id = task_comments.task_id
         and can_access_project(t.project_id)
    )
  );

create policy task_comments_update on task_comments
  for update to authenticated
  using      (author_id = auth.uid() and author_type = current_actor_type())
  with check (author_id = auth.uid() and author_type = current_actor_type());

create policy task_comments_delete on task_comments
  for delete to authenticated
  using (author_id = auth.uid() and author_type = current_actor_type());
```

##### task_events

所有者（`can_access_project(project_id)`）だけが読める。insert / update / delete のポリシーは作らない。書き込みは記録トリガ（security definer）だけが行う。

```sql
alter table task_events enable row level security;

create policy task_events_select on task_events
  for select to authenticated
  using (can_access_project(task_events.project_id));
```

##### profiles

本人だけが読める。書けるのは本人の人だけで、AI は書けない。delete はポリシーを作らない。

```sql
alter table profiles enable row level security;

create policy profiles_select on profiles
  for select to authenticated
  using (user_id = auth.uid());

create policy profiles_insert on profiles
  for insert to authenticated
  with check (user_id = auth.uid() and current_actor_type() = 'human');

create policy profiles_update on profiles
  for update to authenticated
  using      (user_id = auth.uid() and current_actor_type() = 'human')
  with check (user_id = auth.uid() and current_actor_type() = 'human');
```

##### usage_events

持ち主（`owner_id = current_owner_id()`）だけが読める。insert / update / delete のポリシーは作らない。書き込みは `record_usage_events()`（security definer）だけが行う。

```sql
alter table usage_events enable row level security;

create policy usage_events_select on usage_events
  for select to authenticated
  using (owner_id = current_owner_id());
```

##### storage.objects（avatars バケット）

自分の uid のフォルダにだけ、人だけが置ける・差し替えられる・消せる。公開バケットなので画像の取得（公開 URL）はポリシーに依らない。select は Storage の削除・差し替えが対象の行を読むために要るので、自分のフォルダだけ読めるようにする。

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/png', 'image/jpeg', 'image/webp']);

create policy avatars_select on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- insert は with check、update は using と with check、delete は using に同じ条件を書く
create policy avatars_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and current_actor_type() = 'human'
  );
```

##### task_attachments

所有者（人・AI）が読める。作れるのも所有者（人・AI）で、ゲスト（JWT の `is_anonymous` が true）は作れない（AI は `0039_ai_attachments.sql` から。MCP のツールが呼び出した人の JWT で行を作るため）。消せるのは所有者の人だけ。update はポリシーを作らない。判定は project_id だけで行うので、タスクの添付もドキュメントの添付も同じポリシーで扱う。

```sql
alter table task_attachments enable row level security;

create policy task_attachments_select on task_attachments
  for select to authenticated
  using (can_access_project(task_attachments.project_id));

create policy task_attachments_insert on task_attachments
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and current_actor_type() in ('human', 'ai')
    and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is not true
    and can_access_project(task_attachments.project_id)
  );

create policy task_attachments_delete on task_attachments
  for delete to authenticated
  using (current_actor_type() = 'human'
         and can_access_project(task_attachments.project_id));
```

##### documents / document_revisions

所有者（人・AI）が読み書きでき、消せるのは所有者の人だけ。履歴は読むだけで、書くのは security definer のトリガ。親の削除に伴う子孫と履歴の削除は FK の cascade なので、ポリシーを受けない。

```sql
alter table documents enable row level security;
alter table document_revisions enable row level security;

create policy documents_select on documents
  for select to authenticated using (can_access_project(project_id));

create policy documents_insert on documents
  for insert to authenticated with check (can_access_project(project_id));

create policy documents_update on documents
  for update to authenticated
  using (can_access_project(project_id)) with check (can_access_project(project_id));

create policy documents_delete on documents
  for delete to authenticated
  using (current_actor_type() = 'human' and can_access_project(project_id));

create policy document_revisions_select on document_revisions
  for select to authenticated
  using (exists (
    select 1 from documents d
     where d.id = document_revisions.document_id
       and can_access_project(d.project_id)
  ));
```

##### document_comments

ドキュメント → プロジェクトをたどって所有者だけが読み、投稿できる。編集・削除は書いた本人（uid と種別が一致する）だけ。update は列の grant で `body` だけに絞る。

```sql
alter table document_comments enable row level security;

create policy document_comments_select on document_comments
  for select to authenticated
  using (exists (
    select 1 from documents d
     where d.id = document_comments.document_id
       and can_access_project(d.project_id)
  ));

create policy document_comments_insert on document_comments
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and author_type = current_actor_type()
    and exists (
      select 1 from documents d
       where d.id = document_comments.document_id
         and can_access_project(d.project_id)
    )
  );

create policy document_comments_update on document_comments
  for update to authenticated
  using      (author_id = auth.uid() and author_type = current_actor_type())
  with check (author_id = auth.uid() and author_type = current_actor_type());

create policy document_comments_delete on document_comments
  for delete to authenticated
  using (author_id = auth.uid() and author_type = current_actor_type());

revoke all on document_comments from anon;
revoke update, truncate on document_comments from authenticated;
grant select, insert, delete on document_comments to authenticated;
grant update (body) on document_comments to authenticated;
```

##### storage.objects（attachments バケット）

非公開バケット（5MB まで、png / jpeg / webp / gif）。task_attachments に行のあるパスだけを扱える。exists は task_attachments の RLS の下で評価されるので、所有者の行しか見えない。表示は署名付き URL（有効期限 10 分）で、公開 URL は使わない。update はポリシーを作らない（upsert での上書き不可。差し替えは削除して作り直す）。

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments', 'attachments', false, 5242880,
        array['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

create policy attachments_select on storage.objects
  for select to authenticated
  using (bucket_id = 'attachments'
         and exists (select 1 from public.task_attachments a where a.storage_path = objects.name));

create policy attachments_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'attachments'
              and current_actor_type() in ('human', 'ai')
              and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is not true
              and exists (select 1 from public.task_attachments a where a.storage_path = objects.name));

-- delete は select と同じ exists に current_actor_type() = 'human' を足す
```

- 行の無いパス、行と違うパス（別のプロジェクト・拡張子違い）、ゲスト・他人のアップロードは insert のポリシーで止まる。種類とサイズはバケットの設定と task_attachments の check の両方で止まる。
- 署名付きアップロード URL（`createSignedUploadUrl`。MCP のツールが使う）では、insert のポリシーは **URL の発行時** に発行した人の JWT で評価される。PUT は URL のトークンだけで行い、ポリシーは見直されない（発行後に行を消しても PUT は通る。そのファイルは行が無いので読めない）。バケットの種類・サイズの制限は PUT のときに効く。

##### 添付のアクセス制御の検証

画面を通さず REST / Storage API を直接たたき、画面の検査を迂回されてもバケットの設定と RLS で止まることを確かめた（ローカル、Supabase CLI 2.117.0。AI の作成と署名付きアップロード URL の行は `0039` のあと Supabase CLI 3.2.0 で、ドキュメントの添付の行は `0049` のあと Supabase CLI 3.8.0 で確かめた）。
スクリプトは `scripts/attachments-access-check.mjs`（依存なし。毎回ユーザー・プロジェクトを作り、終わったら消すので繰り返し実行できる。ローカル専用）。

```bash
set -a; eval "$(supabase status -o env)"; set +a
node scripts/attachments-access-check.mjs   # 期待と違う結果が1つでもあれば終了コード 1
```

使う JWT: A（所有者の人）/ B（別のユーザー）/ AI（A のトークンに `client_id` を足してローカルの署名鍵で署名し直したもの。OAuth の MCP と同じく `sub` は A）/ ゲスト（匿名サインイン）。

| 主体 | 操作 | 期待 | 結果 |
| --- | --- | --- | --- |
| A | 行の作成 → アップロード → 署名付き URL の作成・取得 → 一覧 → Storage のファイル → 行の順に削除 | 許可 | 201 / 200（取得した中身が一致）/ 一覧に 1 件 / 削除で 1 件ずつ返る |
| AI | A の添付の署名付き URL の作成 | 許可（読むのは所有者の人・AI） | 200 |
| B | A のプロジェクトに行を作る | 拒否 | 400 `attachment project_id must match its task`（A のタスクが見えないためトリガで止まる） |
| B | A の行のあるパスへアップロード | 拒否 | 400 `new row violates row-level security policy` |
| B | A の添付の署名付き URL の作成 | 拒否 | 400 `Object not found` |
| B | A のプロジェクトの一覧（list）・task_attachments の読み取り | 拒否 | 200 `[]`（何も見えない） |
| B | A の添付の Storage・行の削除 | 拒否 | 200 `[]`（消えない） |
| A | 行の無いパス、別の project_id のパス、`../` / `%2E%2E` を含むパス、拡張子違い（行は .png、.jpg へ）へのアップロード | 拒否 | 400 `new row violates row-level security policy` |
| A | storage_path が形に合わない行、別のプロジェクトのタスクを指す行、mime_type が image/svg+xml の行、created_by が他人の行 | 拒否 | 400（check / トリガ）・403（RLS） |
| A | Content-Type が image/svg+xml・text/html・application/octet-stream のアップロード | 拒否 | 400 `mime type ... is not supported` |
| A | 5MB を超える（5242881 バイト）アップロード | 拒否 | 400 `The object exceeded the maximum allowed size` |
| A | 既存のパスへの `x-upsert: true`・PUT での上書き | 拒否 | 400 `new row violates row-level security policy`（update のポリシーが無い） |
| A | 既存のパスへ同じ名前で再アップロード | 拒否 | 400 `The resource already exists` |
| AI | A のプロジェクトに行の作成 → アップロード → 署名付き URL の作成・取得 | 許可（`0039`） | 201 / 200（取得した中身が一致） |
| AI | 行の作成 → 署名付きアップロード URL の作成 → トークンだけで PUT → 取得 | 許可 | 201 / 200 / 200 / 200 |
| AI | 署名付きアップロード URL へ image/svg+xml・5MB 超を PUT | 拒否 | 400 `mime type ... is not supported` / `The object exceeded the maximum allowed size` |
| AI | 行の無いパス・B の行のあるパスの署名付きアップロード URL の作成、B のパスへのアップロード | 拒否 | 400 `new row violates row-level security policy` |
| AI | B のプロジェクトに行を作る、created_by を他人にした行を作る | 拒否 | 400 `attachment project_id must match its task` / 403（RLS） |
| AI | 既存のパスへ `x-upsert: true` で上書き | 拒否 | 400（RLS） |
| AI | 自分で上げた添付・A の添付の Storage・行の削除 | 拒否 | 200 `[]`（消えない） |
| ゲスト | 自分のプロジェクトに行を作る | 拒否 | 403（RLS） |
| ゲスト | 自分の行のあるパスへアップロード・署名付きアップロード URL の作成（行は service role で用意） | 拒否 | 400（RLS） |
| A・AI | ドキュメントに行の作成 → アップロード → 署名付き URL で取得 | 許可（`0049`） | 201 / 200（取得した中身が一致） |
| B | A のドキュメントに行を作る、その行のあるパスへのアップロード、署名付き URL の作成 | 拒否 | 400 `attachment project_id must match its document` / 400（RLS） / 400 `Object not found` |
| B | A のドキュメントの添付の行の読み取り・削除 | 拒否 | 200 `[]` |
| AI | B のドキュメントに行を作る | 拒否 | 400 `attachment project_id must match its document` |
| AI | 自分で上げたドキュメントの添付の Storage・行の削除 | 拒否 | 200 `[]`（消えない） |
| ゲスト | 自分のドキュメントに行を作る | 拒否 | 403（RLS） |
| A | 自分の別のプロジェクトのドキュメントを指す行、`task_id` と `document_id` の両方 / どちらも無い行 | 拒否 | 400（トリガ）/ 400（check `task_attachments_target`） |
| A | ドキュメントの添付を Storage のファイル → 行の順に削除 | 許可 | 削除で 1 件ずつ返る |
| A | 親のドキュメントを消したあとの、配下も含む添付の行と署名付き URL の作成 | 行は消え、URL は拒否 | `[]` / 400 `Object not found` |
| トークン無し | 公開 URL（`/object/public/attachments/...`）・認証付きの取得（`/object/attachments/...`） | 拒否 | 400 `Bucket not found` / `Object not found` |
| A | 行だけ消したあと（ファイルは残る）の署名付き URL の作成 | 拒否 | 400 `Object not found`（一覧にも出ない） |

- Storage はパスの `..`（`%2E%2E` を含む）を正規化してから名前にする。`<project_id>/../<別の project_id>/<id>.png` は `<別の project_id>/<id>.png` になり、行が無いので止まる。正規化した結果が行のあるパスなら、そのパスへの普通のアップロードと同じ扱いになる（逃げ道にはならない）。
- 中身が HTML のファイルを Content-Type image/png で上げると、受け付けられる（Storage は中身を見ず、Content-Type と拡張子だけを見る）。署名付き URL で取ると `Content-Type: image/png` のまま返り、`X-Content-Type-Options` と `Content-Disposition` は付かない（ローカル）。画面は `<img>` で表示するので、HTML として解釈されることはない。

- `story_context_revisions` の insert は、ストーリーの `context` の保存時にトリガ（`save_story_context_revision()`）が利用者の権限で行う。そのため insert のポリシーが要る。
- RPC（`get_progress` / `get_task_graph` / `export_project`）とトリガは security invoker のままにし、RLS の下で動かす。ビューを作るときは `security_invoker = true` にする。
- `current_actor_type()` の `client_id` 判定と、task_comments の update / delete で種別も見る条件は `0014_actor_type_oauth_client.sql` で入れた（それまでは `app_metadata.actor_type` で判定し、update / delete は `author_id` だけを見ていた）。
- `parent_id` に他人のタスクを指定することは、トリガ `check_task_hierarchy()` が「親は同じプロジェクト」を確かめるため起きない。
- 既存の projects の `owner_id` はマイグレーションでは埋めず、本番で手動の update で埋める（利用者の uid をリポジトリに残さないため）。埋めたあと、`0013_projects_owner_not_null.sql` で `not null` を付けた。

---

## 4. API 設計（AI / フロント共通）

### 4.1 CRUD（PostgREST 自動生成）

| 操作                            | メソッド / エンドポイント                                |
| ------------------------------- | -------------------------------------------------------- |
| プロジェクト作成                | `POST /rest/v1/projects`                                 |
| オブジェクト作成（全level共通） | `POST /rest/v1/tasks`（level と parent_id を指定）       |
| ツリー取得                      | `GET /rest/v1/tasks?project_id=eq.<id>&order=sort_order` |
| 状態更新                        | `PATCH /rest/v1/tasks?id=eq.<id>`                        |

ヘッダ: `apikey: <key>`, `Authorization: Bearer <key>`。

### 4.2 RPC 関数（ロジックを DB に集約）

| 関数                            | 用途     | 概要                                                                                                             |
| ------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------- |
| `get_task_graph(project uuid)`  | 可視化用 | tasks（階層・担当・進捗込）を `{nodes}` で返す。依存（edges）と rank は依存の設計時に足す（R4/R5）               |
| `get_critical_path(story uuid)` | CP 抽出  | ストーリー内のタスク依存 DAG の最長経路（ホップ数）のタスク列を返す（R6）                                        |
| `get_progress(project uuid)`    | 進捗集約 | story の進捗率（0〜1）を `table(id, level, progress)` で返す。`done` と `closed` を完了として数える（§3.4） |
| `shift_story_dates(story uuid, days int)` | 日付移動 | ストーリーと配下のタスクの開始日・期限を同じ日数ずらす（null は null のまま）。1 トランザクションで更新し、ストーリー以外を渡すと例外。ガントのバー移動で使う |
| `create_guest_sample_project()` | ゲスト | 匿名ユーザー（JWT の `is_anonymous` が true）だけが呼べる。ゲストの初回ログイン時にサンプルのプロジェクト（ストーリー 4・タスク 11）を作り、その id を返す。日付は呼び出した日を起点にずらす。すでにプロジェクトを持っていれば作らず最古のプロジェクトの id を返す（冪等）。security invoker、execute は authenticated のみ（`0029_guest_sample_project.sql`） |
| `list_project_events(project uuid, before timestamptz, story uuid, types text[], max_rows int, actor text, include_documents boolean)` | タイムライン | task_events を `occurred_at` の新しい順に `max_rows`（既定 50）件、jsonb の配列で返す。`before` 未満がカーソル。`story` を渡すとそのストーリーと配下タスクだけ、`types` で event_type を、`actor`（`human` / `ai`。それ以外は例外）で actor_type を絞る。task_title / story_title / actor_id / actor_client_id / comment_excerpt（本文の先頭 80 文字）/ comment_body（本文の全文。コメントが消えていたらどちらも null）/ from_story_id・from_story_title・to_story_id・to_story_title（`moved` のときの移動元・移動先。他は null）込み。`story` で絞ると、移動元・移動先がそのストーリーの `moved` も出る。`include_documents`（既定 false）が true のときだけドキュメントのイベントも返し、document_id / document_title（今のタイトル）を入れる（タスク・ストーリーのイベントでは null。ドキュメントのイベントでは task_id / task_title などが null）。`story` で絞るとドキュメントのイベントは出ない。security invoker（`0026_task_events_rpc.sql`、`0030_task_events_actor_client.sql`、`0040_task_moved_events.sql`、`0050_document_events.sql`） |
| `project_activity_counts(project uuid, bucket text, from_date date, to_date date)` | パフォーマンス | `bucket`（`day` / `week`＝月曜始まり、Asia/Tokyo）ごとに stories_created / tasks_created / tasks_done / documents_created を返す。空の区間も 0。画面は4つを数値パネル・積み上げ棒グラフ・表に「ストーリー作成」「タスク作成」「タスク完了」「ドキュメント作成」として出す（ドキュメントは作成だけを数え、更新は含めない）。`project` が null なら、呼び出したユーザーが見えるすべてのプロジェクト（RLS の範囲。アーカイブ済みも含む。カンバンの「すべてのプロジェクト」と同じ）を合わせて数える（画面は `?project=all`）。security invoker（`0026_task_events_rpc.sql`、`0033_activity_counts_all_projects.sql`、`0050_document_events.sql`） |

| `set_document_comment_resolved(comment_id uuid, resolved boolean)` | ドキュメントのコメント | 最初のコメントを解決（true）・再開（false）し、更新後の行を返す。書いた本人でなくても、ドキュメントに触れる人（`can_access_project()`）とその AI なら呼べる。解決した人・種別は JWT から入れ、再開で null に戻す。すでにその状態なら何も変えない。見えない・存在しない id は `document_comment_not_found`、返信の id は `document_comment_not_root`、resolved が null なら `document_comment_resolved_required`（どれも P0001）。security definer、execute は authenticated のみ（`0051_document_comments.sql`） |
| `record_usage_events(events jsonb)` | 使用量 | API 応答ごとの使用量（配列。1 回 500 件まで）を usage_events に記録し `{inserted, updated, skipped}` を返す。必須は session_id / request_key / model / occurred_at。持ち主は `current_owner_id()`、task_id は自分が触れるプロジェクト（`can_access_project()`。組織プロジェクトはメンバーなら可）のタスクだけ受け付け（それ以外は null。`0045_org_project_functions.sql`）、project_id はタスクから埋める。同じ (owner_id, request_key) は、cost_usd が null で新しい値があるときだけ埋め（updated）、ほかは skipped。呼び出し内の重複は先頭だけ使う。JWT が無い・ゲストは例外。security definer、execute は authenticated のみ（`0035_usage_events.sql`） |
| `usage_totals(project uuid, story uuid)` | 使用量 | usage_events の累計を 1 行で返す（responses / input_tokens / output_tokens / cache_read_input_tokens / cache_creation_input_tokens / cost_usd / uncosted_responses / first_at / last_at）。`story` が null ならプロジェクト（`usage_events.project_id`）の合計、渡せばそのストーリーと配下タスク（`parent_id`）にひも付いた分の合計。cost_usd は費用の分かる応答だけの合計（無ければ null）、uncosted_responses は費用が null の応答数。画面のプロジェクト詳細・ストーリー詳細の「AI の使用量」カードが使う。security invoker（usage_events の RLS＝持ち主だけ）、execute は authenticated のみ（`0037_usage_totals.sql`） |
| `create_plan(project uuid, stories jsonb)` | 計画の登録 | ストーリーと配下のタスクを一括で登録し `{project_id, stories}` を返す（入力・返り値は MCP の `create_plan` と同じ）。1 トランザクションで、途中で失敗（ゲストの件数上限など）しても半端に作られない。`external_id` が既存の行と一致したら作らず `created: false`。入力の誤り（external_id の重複、level の食い違い、他プロジェクトのストーリー、status・assignee の値）は何も作らずに errcode 22023 の例外。ストーリーはプロジェクトの末尾（無ければ 1 から）、タスクはストーリーの末尾（無ければ 0 から）に並ぶ。`assignee` の `ai` は JWT の `client_id` のエージェント（画面の人のセッションからは AI（未指定））、`user` は呼び出した人（`current_owner_id()`。AI なら持ち主の人）。`tasks[].assignee_user_id`（uuid）を渡すとその人を担当にする（`assignee` と同時指定は不可。個人プロジェクトは持ち主、組織プロジェクトは組織のメンバーだけで、違えば何も作らずに 22023）。MCP の `create_plan` はこの RPC を呼ぶだけ。security invoker（RLS の範囲。他人のプロジェクトは「見つかりません」）、execute は authenticated のみ（`0038_create_plan.sql`、担当者の扱いは `0047_create_plan_org.sql`） |
- 循環検出・最長経路・集約は Postgres の再帰 CTE（`WITH RECURSIVE`）で実装。
- AI・UI が同じ RPC を使い、計算結果を一致させる。

### 4.3 `planning` / `do` スキルの動作イメージ

スキルはリポジトリの外（`~/.claude/skills/planning`、`~/.claude/skills/do`）に置く。今は API を直接呼ばず、Playwright MCP で task-branch の画面（<https://task-branch.vercel.app>）を操作して読み書きする。MCP サーバー（§7.3）は Claude Code からの接続と、確認用のツール（`list_projects`）・コメントのツール（一覧・投稿・編集・削除）まで動いている。起票・参照などのツールを足したら、スキルを MCP のツール経由に切り替える。

**`planning` スキル（計画の登録）**

1. 作りたいものを壁打ちし、目的・スコープ・技術スタックを決める。
2. プロジェクトを作成（`/projects`）or 選択。既存なら、バックログ・ガント・カンバンで現状を把握してから足す。
3. ストーリーを登録し（`/backlog`）、決めた内容をストーリーのコンテキストに書く（開始日・期限つき）。
4. カンバン（`/kanban`）の進行中ストーリーの行からタスクを登録する。

**`do` スキル（実装と進捗の更新）**

1. カンバンでタスクを選び、`in_progress` にして着手する。
2. 決まった仕様はタスクの詳細に、進捗・課題・PR のリンクはタスクのコメントに残す。
3. PR を作ったらタスクを `done` にする（親ストーリーの進捗が上がる）。承認を得たら `closed` にする（進捗は下がらない）。

- タスク間の依存は未設計のため、今はどちらのスキルも登録しない。

---

## 5. 可視化 UI 設計

### 5.1 画面構成

- **プロジェクト選択** → **ボード**（メイン）
- **バックログ**: プロジェクトのストーリーの一覧（名前・期間・ステータス）。並び順（`sort_order`）＝優先順位。既定では完了・クローズを隠す（「完了・クローズも表示」で出す）。ここから足したストーリーは計画中で作り、ステータスを進行中にすると着手する。ステータスはメニューで選ぶとすぐ変わる。未完了のタスクが残るストーリーをクローズにするときだけ、配下のタスクもすべてクローズされることを確認する。
- ストーリーのクローズの確認（`web/src/lib/closeStory.ts` の文面）: カンバンとガントの詳細パネルでは常に出し、未完了があればその件数を添える。バックログと、カンバン・ガントの変更フォームの保存では、未完了が1件以上のときだけ出す。フォームの確認をキャンセルすると、入力を残したままフォームに戻る。
- カンバンには `status` が `in_progress` のストーリーを出す（§9 Q11）。ガントチャートはプロジェクトのストーリーとその配下のタスクを出す。
- **ドキュメント**（`/documents?project=<projectId>`、サイドナビは Documents。スマホは下部タブバーの「その他」）: プロジェクトの documents（§3.2）を親子のツリーで出す。一覧は本文を取らず、画面でツリーに組む（`sort_order`、同じなら `created_at` の順）。行の開閉、タイトルの部分一致での絞り込み（一致した行の祖先も出す）、最上位と子ページの作成ができる。作成はタイトルだけで行を作り、兄弟の末尾に入れて `/documents/<documentId>`（1件の画面）を開く。行の ⋮ メニュー（1件の画面の見出しにも同じものを出す。`useDocumentActions`）から、子ページの追加・移動・並べ替え・削除ができる。移動は親（同じプロジェクトのドキュメントか最上位。自分と子孫は出さない）をダイアログで選び、移動先の兄弟の末尾に入れる。並べ替えは「上へ / 下へ」で隣と `sort_order` を入れ替え、端と絞り込み中は押せない。失敗したら元の並びに戻す。削除は一覧を読み直してから、一緒に消える子孫の件数を確認ダイアログに出す。開いているドキュメントかその祖先を消したら一覧に移る。
- **ドキュメントの1件**（`/documents/<documentId>`）: 768px 以上は左にツリー、右に本文。768px 未満は本文だけ。本文は Markdown の `variant="document"`（h1〜h4 を本文より大きくする）で表示し、生の HTML は描画しない。編集はタイトルと本文で、プレビューに切り替えられる。保存は読み込んだときの `updated_at` と一致する行だけを更新し、0 件なら入力を残したまま、最新を読み込むかを選ばせる（移動・並べ替えでも `updated_at` は変わるので、タイトルと本文が読み込んだときのままなら競合とせず保存する）。未保存で画面を離れるときは確認する（`useBlocker` を使うため、`main.tsx` のルーターは data router）。画像は本文の入力欄（`AttachmentTextarea`）のボタン・貼り付け・ドロップで添付し、`![名前](attachment:<id>)` を差し込む。アップロード中は保存できない。編集中のプレビューで添付画像を押すと幅の入力欄（`ImageWidthPopover`）が出て、本文のその画像だけの `?width=` を書き換える（「元のサイズに戻す」で消す）。反映するのは編集中の本文までで、保存は「保存」ボタンで行う。参照形式（`![名前][ref]`）の画像では出さない。本文の下に添付の一覧を出し、削除できる。1280px 以上では、閲覧中と編集中のプレビューで本文の右に目次を出す（`DocumentToc`。本文とは別にスクロールする）。描画済みの本文の h1〜h3 から作り（空の見出しは除く）、2つ未満なら出さない。項目を押すとその見出しへスクロールしてフォーカスを移し、今読んでいる見出しを強調する。URL は変えない。1280px 未満では、右の目次の代わりに本文の先頭へ折りたたみの目次を出す（`CollapsibleDocumentToc`。最初は閉じていて、項目を押すと閉じてから移動する）。項目と出す条件は右の目次と同じ。画面幅でどちらか一方だけを描画する。閲覧中は、見出しの「コメント」スイッチ（未解決の件数つき。開くたびにオフ）で、箇所へのコメント（§3.2 document_comments）を出す（`DocumentComments`）。オンにすると、段落・見出し・箇条書きの1項目・表の1行・コードブロックの左に、マウスを乗せるかキーボードで選んだとき + ボタンが出る（マウスの無い端末では常に出す）。押すとその箇所のすぐ下に入力欄が開き、投稿済みのコメントも同じ場所に古い順で並ぶ。コメントの下には返信が古い順に並び、「返信」で入力欄を開く（返信への返信は無い）。変更・削除のボタンは自分が書いたものだけに出し、変更したものには「編集済み」と出す。返信のあるコメントの削除では、一緒に消える返信の件数を確認に出す。「解決済みにする」は誰のコメントにも出し、押すと「解決済み・解決した人（AI なら「AI」）・日時」の1行に折りたたむ。その行を押すと中身と「再開」を出し、解決済みの間は返信できない。操作は DB に保存できてから表示に反映し、失敗したら表示と入力を残してエラーを出す。箇所は rehype のプラグイン（`rehypeCommentAnchors`、`web/src/lib/documentAnchors.ts`）が元の Markdown の位置から決める。項目の中の段落は項目にまとめ、入れ子の項目は別の箇所にする（親の項目の引用には入れ子のリストを含めない）。コメントは引用が完全に一致する箇所（複数あれば元の行に一番近いもの）に出し、無ければ元の行に一番近い箇所に「元の文章は変更されています」と元の引用を添えて出す。箇所が1つも無ければ本文の先頭に出す。コメントの中の見出しは目次に入れない。投稿していない入力があるときは、画面を離れる・編集を始める・スイッチを切る前に確認する。編集中とプレビューでは出さない。添付の操作はゲストには出さない。見つからないときと権限が無いときは区別しない。
- **設定**（`/settings`）: 左の項目ごとに URL を分ける。`/settings/profile` は表示名とアイコン、`/settings/agents` は MCP で接続中の AI エージェントの一覧と接続の解除（§7.1）。
- ビュー切替:
  - **階層ツリー（マインドマップ）**: story → task を展開。React Flow で放射状/ツリー。
  - **ブランチ図（DAG）**: ストーリー配下のタスクを、依存で結んだ Git ブランチ状に表示。rank を軸に**前後関係は横（左→右）、並列（同 rank）は縦**（R4/R5）。担当（人 / AI）はアイコンで表す。
  - **リスト**: status 別（closed / done / in_progress / todo）。これから進める・終わったを一覧（R3）。
  - **クリティカルパス**: ストーリー内の CP 上の task を太線・強調色でハイライト、直列連鎖長を表示（R6）。

### 5.2 表現

- **色**: status（planning=薄いグレー / todo=水色 / in_progress=青 / in_review=紫 / done=緑 / closed=グレー）。
- **level で形状/サイズ**: story=大, task=小（チェックボックス）。
- **枠強調**: クリティカルパス上の task。
- **アイコン**: task の担当（人 / AI）。人はプロフィールの画像、AI は接続中のエージェントの名前とプロバイダのアイコン（`assignee_type = 'ai'`、`assignee_id` は null、`assignee_client_id` を `listGrants()` の一覧と突き合わせる。判定は設定画面と同じ `agentProviders.ts`）。候補は接続中のエージェントだけ。接続を解除したエージェントのタスクは担当を残して「解除済みのエージェント」、`client_id` の無いタスクは「AI（未指定）」、一覧を読めないあいだは「エージェント」と出す。動的登録をやり直すと別の `client_id` になるので、古い `client_id` のタスクは担当を選び直す。
- **バッジ**: 進捗率（親）、着手可能 / 前提待ち（依存から導出。表示方法は §9 Q10）。
- **本文中のドキュメントのリンク**: Markdown の本文に貼っただけの `/documents/<documentId>` の URL（アプリと同じ origin。パスだけのリンクも含む）は、アイコンとドキュメントのタイトルで出す。文字を自分で書いたリンクはその文字のまま。本文には URL をそのまま保存し、表示のときにタイトルを引く（同じタイミングの分を1回で取り、30 秒キャッシュする。画面でドキュメントを保存・削除したら捨てる）。取得中・失敗と、見つからない・権限が無い（区別しない）ときは URL のまま出す。

### 5.3 レイアウト

- 階層ツリー: dagre のツリーレイアウト。
- DAG: rank で列を決める有向整列。前後関係＝横方向（左→右）、並列（同 rank）＝縦方向。分岐・合流は矢印で表す。

### 5.4 ビュー層のアーキテクチャ（拡張性の要）

- **正規化した1つのデータソース**（tasks + dependencies + RPC の集約結果）をフロントで一度取得し、
  各ビューは**同じデータを描画方法だけ変えて表示する純粋な射影**として実装する。
- 共通の型（例: `TaskNode`, `Dependency`, `ProjectGraph`）を定義し、各ビューは
  `render(data): UI` の**アダプタ**として追加する。ビュー追加でデータ層・API は変更不要。
- ビュー切替は URL / タブで管理。ビューごとの表示設定（表示 level、期間、フィルタ等）は
  `metadata` またはローカル設定に保持し、コアスキーマに混ぜない。

```
        ┌── ツリー   ┐
ProjectGraph(正規化) ─┼── DAG      ┼─ 各ビューは読み取り射影（アダプタ）
 (tasks/deps/rank)   ├── リスト    │   ← 将来: ガント/カレンダー/カンバンを同様に追加
        │            └── CP       ┘
```

---

## 6. ローカル開発 → 本番

### 6.1 ローカル（初期）

```bash
npx supabase init          # supabase/ 生成
npx supabase start         # ローカル Supabase 起動 (Docker)
# → API URL / anon key が発行される。フロントはこれを使う
```

- マイグレーションは `supabase/migrations/*.sql` に記述しバージョン管理。

### 6.2 本番（将来）

本番は Supabase Cloud（DB・API）＋ Vercel（画面）。マイグレーションは GitHub Actions で適用する。

| ワークフロー              | 起動                             | やること                                                                                       |
| ------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------- |
| `release.yml`             | `main` への push（手動実行も可） | 本番に `supabase db push`。将来、画面のデプロイをこの後ろに足す                                |
| `pull-request.yml`        | `main` 向けの PR                 | `supabase db push --dry-run` で、マージ時に適用される migration を一覧にする（何も変更しない） |
| `supabase-migrations.yml` | 上の 2 つから呼ばれる部品        | `link` → `db push`（`dry_run` 入力で切り替え）                                                 |

- 必要な Secrets：`SUPABASE_ACCESS_TOKEN` / `SUPABASE_DB_PASSWORD` / `SUPABASE_PROJECT_ID`。GitHub の **Environment `prd`** に登録する（リポジトリ全体ではなく環境ごとに持たせ、あとから承認ルールやブランチ制限を付けられるようにする）。
- **`--include-seed` は使わない**：seed のサンプル SQL は「同名のプロジェクトを消してから入れ直す」ため、本番のデータが初期化される。
- **今は画面が先に更新されうる**：画面は Vercel の Git 連携で、migration と同時にデプロイされる。そのため migration は、今公開中の画面と両立する形にする（列・テーブルは先に足し、削除や名前の変更は後のリリースで行う）。
- **将来**：Vercel の自動の本番デプロイを止め、`release.yml` に `deploy` ジョブを `needs: migrate` で足して「migration → 画面のデプロイ」の順にする。

手動で適用する場合（CI が使えないとき）：

```bash
npx supabase link --project-ref <cloud-ref>
npx supabase db push       # 同一マイグレーションをクラウドへ（--include-seed は付けない）
```

- フロントの環境変数（API URL / key）を切り替えるだけで「どこからでも編集」を実現。

### 6.3 リポジトリ構成（予定）

```
task-branch/
├─ DESIGN.md
├─ supabase/
│  ├─ config.toml
│  └─ migrations/          # スキーマ・RPC 関数
├─ web/                    # React + Vite フロント（Vercel の Root Directory）
│  ├─ src/
│  ├─ api/                 # Vercel の関数（MCP サーバー。§7.3）
│  │  ├─ mcp.ts
│  │  ├─ oauth-protected-resource.ts
│  │  └─ _lib/             # 関数の共通コード（`_` 始まりは関数としてデプロイされない）
│  ├─ vercel.json          # /.well-known と SPA の rewrite
│  └─ package.json
└─ .claude/
   └─ launch.json          # 開発サーバーの起動設定（planning / do スキルはリポジトリ外）
```

---

## 7. セキュリティ（個人用の割り切り）

- ローカル: 本番と同じマイグレーションで同じ RLS が入る。psql（postgres ロール）からの操作は RLS を受けない。
- 本番（クラウド）: RLS を有効化し、本人と本人の AI だけがデータに触れるようにする（§3.5）。
- AI が使うトークンは Claude Code が持ち、自動で更新する。リポジトリにも AI の会話にも出さない（§7.1）。

### 7.1 AI のトークン

AI（Claude Code）は MCP の OAuth 2.1 認可（§7.2）で、人のアカウントのトークンを得て RLS の下で動く。

| 項目       | 決定                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| アカウント | AI 専用のアカウントは作らない。人が Google でログインした自分のアカウントで同意する。AI はトークンの `client_id` で見分ける（`current_actor_type()`、§3.5） |
| トークン   | Claude Code が持ち、自動で更新する（refresh_token）。AI の会話には出ない                                                                                    |
| 署名鍵     | ES256。MCP サーバーは JWKS（`/auth/v1/.well-known/jwks.json` の公開鍵）で検証し、service_role キーも JWT secret も持たない                                   |
| 止め方     | 設定画面の AI エージェント（`/settings/agents`）で「接続を解除」する。中身は人のセッションでの `revokeGrant`（`DELETE /auth/v1/user/oauth/grants`）。一覧は `listGrants`（同じパスの GET） |

- 人と AI は同じ uid になる。所有者の判定（`current_owner_id()`）は人と同じ範囲になり、投稿者は `author_id` と `author_type` の組で見分ける（§3.5）。
- service_role キーは MCP サーバーに持たせない（RLS を素通りするため）。
- 長期の JWT を自分で署名する方式と、独自の API トークン表は採らない。前者は個別に失効できず、後者は作るものが増えるため。

### 7.2 MCP の OAuth 2.1 認可（動的クライアント登録）

Claude Code は MCP の仕様に沿って、Supabase Auth の OAuth 2.1 サーバーから認可を得る。クライアントは動的登録で作るため、事前の設定は要らない。

![MCP の OAuth 2.1 認可（動的クライアント登録）のシーケンス図](mcp-oauth-dcr.drawio.png)

| 手順    | 内容                                                                                                                                                                                                                       |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1〜6   | 発見。Claude Code がトークンなしで MCP サーバーを呼ぶと 401。`/.well-known/oauth-protected-resource` で認可サーバー（`<Supabase>/auth/v1`）を知り、`/.well-known/oauth-authorization-server/auth/v1` でエンドポイントを得る |
| 7〜9   | 動的登録（初回だけ）。`POST /auth/v1/oauth/clients/register`（戻り先は `http://localhost:<任意のポート>/callback`、`token_endpoint_auth_method = none`）で Supabase が `client_id` を発行・記録し、Claude Code が保存する |
| 10〜16 | 同意。ブラウザで `/auth/v1/oauth/authorize`（PKCE S256）を開くと同意画面 `/oauth/consent` へ 302。未ログインなら Google でログインして同じ画面に戻り、「許可」で `approveAuthorization` → localhost の戻り先に `code`   |
| 17〜19 | トークン。`POST /auth/v1/oauth/token`（`code` と `code_verifier`）で access_token（`sub` = 人、`client_id` 入り）と refresh_token を得て、Bearer で MCP のツールを呼ぶ                                                      |

- 動的登録を有効にする（`allow_dynamic_registration = true`）。運営者がダッシュボードでクライアントを作る必要も、利用者が `client_id` を設定する必要もない（2026-10-14 決定）。
- `client_id` が表すのはアプリ（Claude Code）で、利用者ではない。利用者は Google ログインで Supabase Auth のユーザーになる。
- 誰でもクライアントを登録できるが、トークンを得るには本人のログインと同意が要るため、登録だけではデータに触れない。
- 2 回目以降は保存済みの `client_id` を使い、7〜9 を省く。
- 戻り先 `http://localhost:8976/callback`（Claude Code と同じ形）は登録・認可とも通ることを、ローカルで `scripts/oauth-flow-check.sh` を使って確かめた。
- ローカルの Supabase（Kong）では 6 のパスが 404 になり、メタデータは `/.well-known/oauth-authorization-server` と `/auth/v1/.well-known/oauth-authorization-server` で返る。issuer は `http://127.0.0.1:54321/auth/v1`。
- 図のソースは PNG に埋め込んである（draw.io で開いて編集する）。

### 7.3 MCP サーバー

Claude Code から呼ぶ MCP サーバー。画面と同じ Vercel のプロジェクトに、関数（`web/api/`）として置く。

| 項目           | 内容                                                                                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| エンドポイント | `POST https://task-branch.vercel.app/api/mcp`（`web/api/mcp.ts`）。GET / DELETE は 405（`Allow: POST`）                                                                      |
| 方式           | Streamable HTTP のステートレス。セッション ID を発行せず、リクエストごとにサーバーとトランスポートを作り、SSE ではなく JSON で応答する。サーバー名は `task-branch`           |
| 認証           | `Authorization: Bearer <JWT>`。JWKS（`<SUPABASE_URL>/auth/v1/.well-known/jwks.json`）で署名を検証する（`web/api/_lib/auth.ts`）                                             |
| Supabase の呼び方 | anon key ＋ 利用者の JWT で REST を呼ぶ（`web/api/_lib/supabase.ts`）。RLS の下で動き、service_role キーは持たない                                                        |
| ツール         | `web/api/_lib/tools.ts` の `registerTools` に足す。確認用の `list_projects`、`create_project`（下記「プロジェクトの作成のツール」）、`list_members`（下記「担当にできる人のツール」）、`export_project`（下記「プロジェクトの全体のツール」）、`list_stories`（下記「ストーリーの一覧のツール」）、`get_story`（下記「ストーリーの中身のツール」）、`find_items`（下記「検索のツール」）、`update_story`（下記「ストーリーの更新のツール」）、`update_task`（下記「タスクの更新のツール」）、`move_task`（下記「タスクの移動のツール」）、`get_task_context`（下記「タスクの文脈のツール」）、`get_next_task`（下記「次のタスクのツール」）、作業進行の `start_task` / `request_task_review` / `complete_task`（下記「作業進行のツール」）と、コメントの4ツール（下記「コメントのツール」）、ドキュメントの4ツール（`web/api/_lib/documents.ts`。下記「ドキュメントのツール」）、ドキュメントのコメントの2ツール（`web/api/_lib/documentComments.ts`。下記「ドキュメントのコメントのツール」）                                                 |

**JWT の検証**

- `alg` は ES256 だけを受ける。`iss` は `<SUPABASE_URL>/auth/v1`、`aud` は `authenticated`。
- `client_id` が入っていないトークン（画面のセッションのトークン）は拒否する。MCP 経由の操作を必ず AI として記録するため（§3.5）。
- 通らないときは 401 と `WWW-Authenticate` を返す。トークンがないときは `Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/api/mcp"`、検証に失敗したときは `Bearer error="invalid_token", resource_metadata="…"`。拒否の理由は関数のログ（`[auth] トークンを拒否: …`）に出す。

**保護リソースメタデータ（RFC 9728）**

`/.well-known/oauth-protected-resource` と `/.well-known/oauth-protected-resource/api/mcp` の両方で、同じ JSON を返す（`web/vercel.json` の rewrite で `web/api/oauth-protected-resource.ts` に送る）。Claude Code が `WWW-Authenticate` の `resource_metadata` とルートの `/.well-known` のどちらを見ても通るようにするため。

```json
{
  "resource": "https://task-branch.vercel.app/api/mcp",
  "authorization_servers": ["https://<project-ref>.supabase.co/auth/v1"],
  "bearer_methods_supported": ["header"]
}
```

- `resource` と `resource_metadata` の origin は、環境変数ではなくリクエスト（`x-forwarded-proto` / `x-forwarded-host`）から作る。本番・プレビュー・ローカルを同じコードで動かすため。
- CORS を開けている（`Access-Control-Allow-Origin: *`。GET / OPTIONS）。

**環境変数**

| 変数                | 値                                                                  |
| ------------------- | ------------------------------------------------------------------- |
| `SUPABASE_URL`      | 本番は `https://<project-ref>.supabase.co`、ローカルは `http://127.0.0.1:54321` |
| `SUPABASE_ANON_KEY` | 画面と同じ publishable key（`VITE_SUPABASE_ANON_KEY` と同じ値）     |

- Vercel には Production と Preview の両方に登録する（`VITE_` 付きの変数と同じ）。ローカルは `web/.env` に書く。
- 起動時ではなく呼び出し時に読み、無ければ例外にする。未登録のまま本番に出すと、メタデータも含めて 500 になり、Claude Code は認可サーバーを見つけられない。
- service_role キーは登録しない。

**ツールの足し方**

- `registerTools(server, db, clientId, ownerId, origin)` の中で `server.registerTool(名前, { title, description, inputSchema }, ハンドラ)` を呼ぶ。`db` は利用者の JWT 付きのクライアントなので、RLS がそのまま効く。
- REST のエラーは例外にせず、`isError: true` のツールの結果として AI に返す（500 にしない）。結果とエラーは `web/api/_lib/common.ts` の `json` / `toolError` / `restError` で作る。
- 関数のファイルを足すときは `web/api/` に置き、共通のコードは `web/api/_lib/` に置く。相対 import には拡張子（`.js`）を付ける。

**ツールの一覧**

| ツール                | 入力                     | 返り値                                                                                     |
| --------------------- | ------------------------ | ------------------------------------------------------------------------------------------ |
| `list_projects`       | なし                     | 自分のプロジェクト（個人と、メンバーになっている組織のもの）の `id` / `name` / `description` / `url` / `repository_url` / `owner_type`（`user` / `org`）/ `org`（`{ id, slug, name }`、個人なら null）の配列（作成順。URL は未登録なら null） |
| `create_project`      | `name`, `description` / `url` / `repository_url` / `org`（いずれも任意） | 作ったプロジェクト（`list_projects` と同じ形）。`org`（組織の slug）を省略したら個人のプロジェクトで持ち主は人のユーザー、渡したらその組織のプロジェクト（下記「プロジェクトの作成のツール」） |
| `list_members`        | `project_id`             | 担当にできる人の配列 `[{ user_id, display_name, role, is_me }]`。個人は持ち主1人、組織はメンバー全員で自分が先頭（下記「担当にできる人のツール」） |
| `export_project`      | `project_id`             | `{ format, version: 4, exported_at, project, stories }`。ストーリー（`context` 込み）と配下のタスクの入れ子。コメントは含まない（下記「プロジェクトの全体のツール」） |
| `list_stories`        | `project_id`             | `{ project, stories }`。ストーリーの一覧（進捗・タスク数込み）。`context` と配下のタスクは含まない（下記「ストーリーの一覧のツール」） |
| `get_story`           | `story_id`               | `{ story, project, tasks }`。ストーリー1件（`context`・進捗込み）と配下のタスク。コメントは含まない（下記「ストーリーの中身のツール」） |
| `find_items`          | `query`, `kind`（任意）  | `{ items, truncated }`。プロジェクト・ストーリー・タスクを短縮 ID か名前の一部で横断検索する（下記「検索のツール」） |
| `update_story`        | `story_id`, `title` / `description` / `context` / `start_date` / `due_date` / `status`（いずれも任意） | 更新後のストーリー（`id` / `title` / `description` / `context` / `status` / `start_date` / `due_date`）。渡した項目だけ書き換える（下記「ストーリーの更新のツール」） |
| `create_plan`         | `project_id`, `stories`（`stories[]` の `status`、`tasks[]` の `assignee` / `assignee_user_id` は任意） | `{ project_id, stories }`。ストーリーと配下のタスクを一括で登録する。新規のストーリーは `status`（`planning` / `todo`。既定 `todo`）、新規のタスクは `todo` で作る。`external_id` が既存の行と一致したら作らず、担当も書き換えない（`assignee` の値は下記「タスクの更新のツール」）。処理は RPC `create_plan`（§4.2）で、入力の誤りはその例外のメッセージを `isError` で返す |
| `update_task`         | `task_id`, `title` / `description` / `start_date` / `due_date` / `assignee` / `assignee_user_id`（いずれも任意） | 更新後のタスク（`id` / `title` / `description` / `status` / `assignee_type` / `assignee_client_id` / `start_date` / `due_date`）。渡した項目だけ書き換える。状態は変えない（下記「タスクの更新のツール」） |
| `move_task`           | `task_id`, `story_id`    | `{ task, from_story, to_story }`。タスクを同じプロジェクトの別のストーリーの末尾へ移す。`task` は `update_task` と同じ形、`from_story` / `to_story` は `{ id, title }`。状態・担当・期間は変えない（下記「タスクの移動のツール」） |
| `list_task_comments`  | `task_id`                | タスクのコメントの配列（古い順）。各要素は下記「コメントの形」                             |
| `get_task_context`    | `task_id`                | `{ task, story, project, comments }`。タスクと親ストーリー（`context` 込み）・プロジェクト・コメントをまとめて返す（下記「タスクの文脈のツール」） |
| `get_next_task`       | `project_id`（任意）     | `{ task, story, project }`。次に着手するタスクを1件返す。呼び出したエージェントの担当を優先する。候補が無ければ `{ task: null, message }`（下記「次のタスクのツール」） |
| `start_task`          | `task_id`                | 更新後のタスク（`id` / `title` / `status` / `updated_at` / `completed_at` / `closed_at`）。`todo` / `in_review` を `in_progress` にする（下記「作業進行のツール」） |
| `request_task_review` | `task_id`, `result`      | `{ task, comment }`。`in_review` にし、`result`（作業結果）を AI のコメントとして投稿する（下記「作業進行のツール」） |
| `complete_task`       | `task_id`, `result`      | `{ task, comment }`。`done` にし、`result`（作業結果）を AI のコメントとして投稿する（下記「作業進行のツール」） |
| `add_task_comment`    | `task_id`, `body`        | 投稿したコメント（コメントの形）。投稿者は AI になる                                       |
| `update_task_comment` | `comment_id`, `body`     | 更新後のコメント（コメントの形）。AI のコメントだけが対象                                  |
| `delete_task_comment` | `comment_id`             | `{"deleted": "<コメントの id>"}`。物理削除で元に戻せない。AI のコメントだけが対象          |
| `create_attachment_upload` | `task_id` か `document_id`（どちらか一方）, `mime_type`, `size_bytes`, `original_name`（任意） | `{ attachment_id, task_id \| document_id, upload_url, token, method, headers, markdown, curl }`。添付の行を作り、署名付きアップロード URL を返す（下記「添付のツール」） |
| `list_attachments`    | `task_id` か `document_id`（どちらか一方） | 添付の配列（新しい順）。各要素は `id` / `original_name` / `mime_type` / `size_bytes` / `created_at` / `markdown` / `uploaded` / `signed_url`。`document_id` を渡したときは `document_id` も（下記「添付のツール」） |
| `list_documents`      | `project_id`, `query`（任意） | `{ project, documents }`。ドキュメントの一覧（`id` / `parent_id` / `title` / `updated_at` / `url`）。本文は含まない（下記「ドキュメントのツール」） |
| `get_document`        | `document_id`            | `list_documents` の項目に `body` / `updated_by_type` / `project` / `ancestors` / `children` / `open_comment_count` を足したもの（下記「ドキュメントのツール」） |
| `create_document`     | `project_id`, `title`, `body` / `parent_id`（任意） | `{ id, url }`。同じ親の末尾に作る（下記「ドキュメントのツール」） |
| `update_document`     | `document_id`, `title` / `body` / `parent_id` / `expected_updated_at`（いずれも任意） | 更新後の `id` / `parent_id` / `title` / `updated_at` / `url`。渡した項目だけ書き換える。`parent_id` で移動する（下記「ドキュメントのツール」） |
| `list_document_comments` | `document_id`, `include_resolved`（任意。既定 false） | `{ document: { id, title }, comments }`。未解決のコメントと返信（下記「ドキュメントのコメントのツール」） |
| `reply_document_comment` | `comment_id`, `body`, `resolve`（任意。既定 false） | `{ comment_id, reply: { id, body, created_at }, resolved_at }`。返信し、`resolve` が true なら解決済みにする（下記「ドキュメントのコメントのツール」） |

**プロジェクトの作成のツール**

`create_project` は、計画の立ち上げで AI がプロジェクトを作るのに使う。DB の変更は持たず、RLS の下で `projects` に1行入れるだけ。

- `name` は前後の空白を落として 1 文字以上。`url` / `repository_url` は URL の形でなければ入力エラー。
- `owner_id` は送らず、DB の既定値 `current_owner_id()`（§3.5）に任せる。AI の JWT では `app_metadata.owner_id` が入るので、持ち主の人のプロジェクトになり、画面の `/projects` にそのまま出る。`is_active` は既定の `true`。
- 同じ名前のプロジェクトは弾かない（画面と同じ）。ツールの説明で、作る前に `list_projects` で重複を確かめるよう伝える。
- `org`（組織の slug）を渡すと、`organizations` を slug で引き（RLS でメンバーにしか見えない）、`org_id` を付けて入れる。見つからなければ `isError`（メンバーでない組織も同じ）。`owner_id` はトリガ `set_project_owner_for_org()`（0043）が null にする。組織プロジェクトの作成はメンバーなら誰でもよい（`projects` の insert ポリシー、0044）。

**担当にできる人のツール**

`list_members` は、`create_plan` / `update_task` の `assignee_user_id` に渡す人を選ぶのに使う。DB の変更は持たず、RLS の下で読むだけ。

- 個人プロジェクトは持ち主1人（`role: owner`）。組織プロジェクトは `organization_members`（同じ組織のメンバーなら読める、0042）を参加順に返し、自分（`is_me: true`。JWT の `app_metadata.owner_id`、無ければ `sub`）を先頭にする。
- `display_name` は `profiles`（同じ組織のメンバーなら読める）から別に引く。プロフィール未設定なら null。
- 見つからない（他人のものを含む）プロジェクトは `isError`。

**プロジェクトの全体のツール**

`export_project` は、プロジェクト全体の書き出し用に、プロジェクトを1回で返す（画面のエクスポートと同じ形）。全ストーリーの `context` と全タスクの説明を含んで大きいので、計画の現状把握は `list_stories` と `get_story` で行う（ツールの説明にもそう書く）。

- RPC `export_project(project)`（画面のエクスポートと同じ）を呼び、返り値の `stories[]` から `activated_at` だけを落として返す（着手前はステータスの `planning` で表し、MCP からは旧 Active / InActive を読ませない。RPC と画面のエクスポートはそのまま）。
- `project`: `id` / `name` / `description` / `created_at`。`stories[]`: `id` / `title` / `description` / `context` / `status`（`planning` を含む） / `sort_order` / `start_date` / `due_date` / `progress` / `metadata` / `tasks[]`。`tasks[]`: `id` / `title` / `description` / `status` / `assignee_type` / `assignee_id` / `sort_order` / `start_date` / `due_date` / `metadata`。
- コメントは含まない（タスクごとに `get_task_context` で取る）。
- 見つからない（他人のものを含む）プロジェクトは RLS で見えず RPC が `null` を返すので、`isError`（「プロジェクトが見つかりません」）にする。

**ストーリーの一覧のツール**

`list_stories` は、計画の現状把握の入口。`export_project` は全ストーリーの `context` と全タスクの説明を返すため大きくなりすぎるので、一覧はこちらで取り、中身は必要なストーリーだけ `get_story` で読む。DB の変更は持たず、RLS の下で読むだけ。

- `project`: `id` / `name`。`stories[]`（`sort_order` 順）: `id` / `title` / `description` / `status`（`planning` / `todo` / `in_progress` / `done` / `closed`）/ `start_date` / `due_date` / `progress`（RPC `get_progress(project)` の値。0〜1）/ `task_count`（配下のタスク数）/ `done_count`（`done` と `closed` の数）。
- `context` と配下のタスクの中身は返さない。
- `projects` を id で引き、見つからない（他人のものを含む）ときは `isError`（「プロジェクトが見つかりません」。`export_project` と同じ文言）。
- ストーリーは `tasks` を `project_id` と `level = 'story'` で、タスク数は `level = 'task'` の `parent_id` / `status` を取って関数の中で数える。どちらも 1000 行ずつ `range` で分けて全部取る（`find_items` と同じ）。

**ストーリーの中身のツール**

`get_story` は、`list_stories` で見つけたストーリー1件の中身（`context` と配下のタスク）を読むのに使う。DB の変更は持たず、RLS の下で読むだけ。

- `story`: `id` / `title` / `description` / `context` / `status`（`planning` を含む）/ `start_date` / `due_date` / `progress`（RPC `get_progress(project)` のそのストーリーの値。0〜1）。`project`: `id` / `name`。
- `tasks[]`（`sort_order` 順）: `id` / `title` / `description` / `status` / `assignee_type` / `assignee_client_id` / `assigned_to_me` / `start_date` / `due_date`。`assigned_to_me` は下記「タスクの文脈のツール」と同じ。`parent_id` と `level = 'task'` で、1000 行ずつ `range` で分けて全部取る。
- コメントは含まない（タスクごとに `get_task_context` で取る）。
- 見つからない（他人のものを含む）ストーリーは `isError`（「ストーリーが見つかりません」）、タスクの id は `isError`（「タスクの id です。ストーリーの id を指定してください」）。どちらも `update_story` と同じ文言。

**検索のツール**

`find_items` は、短縮 ID（「/do 2215041f」）や名前で渡されたものを id に引き直すのに使う。プロジェクトをまたいで探す。

- `query`（前後の空白を落として 1 文字以上）: id は前方一致、名前（プロジェクトは `name`、ストーリー・タスクは `title`）は部分一致で、大文字小文字を区別しない。完全な uuid を渡したらその id の1件だけを返す。
- `kind`（任意）: `project` / `story` / `task` で絞り込む。
- `items` の各要素は `kind` / `id` と、プロジェクトは `name`、ストーリーは `title` / `status` / `project`、タスクは `title` / `status` / `story` / `project`。`story` は `id` / `title`、`project` は `id` / `name`。中身を読むときは `get_task_context` などを呼ぶ。
- 並びはプロジェクト → ストーリー → タスクで、それぞれプロジェクトの作成順 → ストーリーの `sort_order` → タスクの `sort_order`。20 件を超えたら先頭の 20 件だけ返し、`truncated: true` にする。見つからなければ `items` は空（`isError` にしない）。
- uuid は PostgREST で前方一致できないため、自分の `projects` と `tasks` を RLS の下で全部取り（1000 行ずつ `range` で分ける）、関数の中で絞り込む。マイグレーションは持たない。件数が増えて重くなったら、`id::text` の前方一致の RPC に移す。

**ストーリーの更新のツール**

`update_story` は、計画の見直しや作業の結果に合わせて、ストーリーを書き換える。DB の変更は持たず、RLS の下で `tasks`（`level = 'story'` の行）を更新するだけ。

- 渡した項目だけ書き換える（`description` / `context` は置き換え）。ひとつも無ければ `isError`。`title` は前後の空白を落として 1 文字以上。
- `context` を書き換えると、トリガが `story_context_revisions` に版を残す（編集者は AI。ストーリー詳細に「版 N・AI が更新」と出る）。コードでは何もしない。
- `status`: `planning`（計画中）/ `todo` / `in_progress` / `done` / `closed`。`in_review` はタスクだけの状態なので受け付けない（入力エラー）。`activated_at`（旧 Active / InActive）は読まない・書かない。以前の `active` は廃止した。渡されても入力の検証で捨てて無視し、`active` だけのときは「更新する項目がありません」の `isError` になる（`create_plan` の `stories[].active` も同じく無視され、未着手で作られる）。
- `status` を `closed` にすると、DB のトリガが配下のタスクもすべて `closed` にする（§3.2 tasks）。ツールの処理と返り値は変わらない。開き直してもタスクは戻らない。
- 期間（`start_date` / `due_date`）を変えても、配下のタスクの期間はずらさない（`shift_story_dates` は使わない）。
- 見つからない（他人のものを含む）ストーリーと、タスクの id は `isError`。

**タスクの更新のツール**

`update_task` は、作業の結果や仕様の決定に合わせて、タスクの名前・説明・期間・担当者を書き換える。DB の変更は持たず、RLS の下で `tasks`（`level = 'task'` の行）を更新するだけ。

- 渡した項目だけ書き換える。ひとつも無ければ `isError`。`title` は前後の空白を落として 1 文字以上。
- `description` は置き換え。追記は、呼び出し側が `get_task_context` で今の説明を取り、末尾に足して渡す（ツールに追記の機能は持たせない）。
- `status` は入力に含めない。状態は `start_task` / `request_task_review` / `complete_task` で変える。
- `assignee`（`create_plan` の `tasks[]` も同じ）: `user` は `assignee_type = 'human'`、`assignee_id` に呼び出した AI の持ち主（本人）の id（JWT の `app_metadata.owner_id`、無ければ `sub`。個人プロジェクトでは持ち主と同じ）。`ai` は `assignee_type = 'ai'`、`assignee_client_id` に呼び出したトークンの `client_id`。`none` は3列とも null。
- `assignee_user_id`（`create_plan` の `tasks[]` も同じ）: その人を担当にする（`assignee_type = 'human'`）。`assignee` と同時に渡すと `isError`。担当にできるかは DB のトリガ `check_task_assignee()`（0045）が見て、拒否は日本語にして返す（`create_plan` は RPC の中で先に確かめる）。候補は `list_members` で取る。
- `ai` は呼び出したエージェントの担当になる。動的登録で環境ごとに `client_id` が変わるので、別の環境の同じエージェントでは `get_next_task` の候補から外れる。別のエージェントの指定は画面で行う（接続中のエージェントの一覧は画面のセッションでしか読めない）。
- 見つからない（他人のものを含む）タスクと、ストーリーの id は `isError`（ストーリーには `update_story` を使うよう伝える）。`start_task` と同じ `findTask` で引く。

**タスクの移動のツール**

`move_task` は、計画の組み替えやタスクの置き場所の直しで、タスクを同じプロジェクトの別のストーリーへ移す。DB の変更は持たず、RLS（`tasks_owner`）の下で `tasks` の `parent_id` と `sort_order` を更新するだけ。挙動は画面のガントの `moveTaskToStory`（`web/src/lib/api.ts`）に揃える。

- 移動先の並びは末尾（移動先の配下タスクの `sort_order` の最大 + 1。配下が無ければ 1）。
- `status` / 担当 / 期間は変えない（カンバンのレーン間のドラッグ `moveTask` は落とした列でステータスを決めるが、MCP には列が無いので変えない）。
- 移せるのは同じプロジェクトのストーリーだけ。ツールで先に確かめて `isError`（「同じプロジェクトのストーリーにだけ移せます」）にし、最終の守りは DB のトリガ `check_task_hierarchy`（その例外は `restError` で返す）。
- `isError` になるもの: 見つからない（他人のものを含む）タスク・ストーリーの `task_id`（`findTask`）、見つからない移動先（「ストーリーが見つかりません」）、移動先にタスクの id（「タスクの id です。ストーリーの id を指定してください」）、すでにそのストーリーにある（「すでにそのストーリーにあります」。何も変えない）。
- 完了・クローズのストーリーへの移動は拒否しない。
- 移動は DB のトリガ（`0040_task_moved_events.sql`）が `task_events` に `moved` として記録し、タイムラインに出る。ツールでは何もしない（操作者は AI になる）。

**タスクの文脈のツール**

`get_task_context` は、AI が作業を始める前に読むものを1回で返す。

- `task`: `id` / `title` / `description` / `status` / `assignee_type` / `assignee_client_id` / `assigned_to_me` / `start_date` / `due_date` / `metadata` / `created_at` / `updated_at` / `completed_at` / `closed_at`。
- `assignee_client_id` は担当のエージェント（未指定なら null）。`assigned_to_me` は、それが呼び出したトークンの `client_id` と一致するとき `true`。動的登録で環境ごとに `client_id` が変わるので、別の環境の同じエージェントの担当は `false` になる。
- `story`: 親ストーリーの `id` / `title` / `description` / `status` / `context`。`context` はストーリーのドキュメント（§3.2）で、決定事項などの正の情報。
- `project`: `id` / `name` / `description` / `url` / `repository_url`。`url` / `repository_url` は未登録なら null。作業するリポジトリは `repository_url` から決める。
- `comments`: `list_task_comments` と同じコメントの形の配列（古い順）。
- タスク・親・プロジェクトは1回の REST で取る（外部キーの列名 `parent_id` / `project_id` で埋め込む）。コメントは別に引く。
- 見つからない（他人のものを含む）タスクと、ストーリーの id は `isError`。`list_task_comments` と同じ扱い。

**次のタスクのツール**

`get_next_task` は、AI が次に着手するタスクを1件選んで返す。

- 候補は、進行中（`status = 'in_progress'`）のストーリー配下で、`status` が `todo`、`assignee_type` が `human` でない（null か `ai`）タスク。カンバンに出ているタスクのうち、人の担当を除いたもの。
- 担当のエージェントで絞る。`assignee_client_id` が呼び出したトークンの `client_id` と一致するタスク（自分の担当）と、null のタスク（未割り当てと AI（未指定））が候補で、別の `client_id` のタスク（解除済みのエージェントを含む）は返さない。未割り当てを残すのは、担当を付けていない運用でも候補が空にならないようにするため。
- 自分の担当を、プロジェクトをまたいで優先する。同じ優先度の中の並びはプロジェクトの作成順 → ストーリーの `sort_order` → タスクの `sort_order`（カンバンの並びと同じ）で、先頭を返す。`project_id` を渡したらそのプロジェクトだけから選ぶ。
- `task` は `id` / `title` / `description` / `status` / `assignee_type` / `assignee_client_id` / `assigned_to_me` / `start_date` / `due_date`、`story` は `id` / `title`、`project` は `id` / `name` / `url` / `repository_url`（未登録なら null。取ったタスクからすぐリポジトリを決められるように）。中身を読むときは `get_task_context` を呼ぶ。
- 候補が無いとき（見えないプロジェクトの id を含む）は `isError` にせず `{ task: null, message }` を返す。
- 状態は変えない（着手は `start_task`）。タスク間の依存関係はまだ見ない（依存の設計後に足す）。
- 親ストーリーの `status` で絞るため、ストーリーを `!inner` で埋め込んで1回の REST で取り、並べ替えは関数の中で行う（埋め込んだ列では並べられないため）。

**作業進行のツール**

AI がタスクに着手し、終えたら作業結果を残す。PR を作るタスクはレビュー中で止め、人がマージしたあとに完了にする。DB の変更は持たず、RLS の下で `tasks.status` を更新してコメントを投稿するだけ。

- `start_task`: `todo` を `in_progress` にする。`in_review` もレビューの指摘の対応のため `in_progress` に戻せる。すでに `in_progress` なら何も変えずに返す（呼び直してよい）。`done` / `closed` は `isError`。
- `request_task_review`: `todo` / `in_progress` を `in_review` にし、`result` を `complete_task` と同じく AI のコメントとして投稿する。PR を作ったときに使い、PR を作らないタスクは `complete_task` を使う。すでに `in_review` なら作業結果を二重に記録しないよう `isError`。`done` / `closed` も `isError`。
- `complete_task`: `todo` / `in_progress` / `in_review` を `done` にし、`result`（前後の空白を落として 1 文字以上）を `add_task_comment` と同じく AI のコメントとして投稿する。`done` / `closed` は作業結果を二重に記録しないよう `isError`。`completed_at` はトリガ `touch_updated_at()` が入れる。
- `in_review` はストーリーでは使わないので、`update_story` の `status` の選択肢には無い。`planning` はストーリー専用（MCP ツールでの指定は「MCP ツールの計画中ステータスへの対応」で足す）。`get_next_task` の候補は `todo` のままで、レビュー中のタスクは返さない。
- 状態は、引いたときの状態のままのときだけ更新する（`status in (...)` を条件に付ける）。間に別の操作で変わっていたら 0 行になり、`isError` にする。
- 状態を `in_review` / `done` にしたあとでコメントの投稿に失敗したら `isError` で返し、状態が変わったこと・`add_task_comment` で記録し直すことを伝える。
- 見つからない（他人のものを含む）タスクと、ストーリーの id は `isError`。`get_task_context` と同じ扱い。

**コメントのツール**

`task_comments`（§3.2）を AI から読み書きする。作業前に経緯を確かめ、作業メモ・確認したこと・申し送りを残すのに使う。

- コメントの形は `id` / `author_type`（`human` / `ai`）/ `body` / `created_at` / `updated_at` / `editable`。`author_id` は人と AI が同じ uid で見分けに使えないため返さない。
- MCP 経由の操作は常に AI（`current_actor_type()` = `ai`、§3.5）なので、`editable` は `author_type = 'ai'` のときだけ `true` になる。RLS の `task_comments_update` / `delete` と同じ条件。
- `add_task_comment` は `author_type` / `author_id` を送らず、DB の既定値（`current_actor_type()` / `current_actor_id()`）に任せる。画面では投稿者が「AI」と表示され、人の画面には AI のコメントの編集・削除ボタンは出ない（人と AI は別の投稿者）。
- `body` は前後の空白を落として 1 文字以上。画面では Markdown として解釈せず、プレーンテキストで表示する（§3.2）。
- `list_task_comments` は先にタスクを引き、見つからない（他人のものを含む）ときと、ストーリーの id を渡したときは `isError` にする。コメントが 0 件のタスクと区別するため。
- `update_task_comment` / `delete_task_comment` は、RLS で弾かれた行がエラーにならず 0 行になるため、0 行を失敗として `isError`（「コメントが見つからないか、編集・削除できません（AI が書いたコメントだけが対象）」）にする。人のコメントの本文と `updated_at` は変わらない。
- `updated_at` はトリガ `check_task_comment()` が now() にする。

**添付のツール**

`task_attachments`（§3.2）と非公開バケット `attachments` を AI から使う。動作確認のスクリーンショットなどをコメント・説明・コンテキスト・ドキュメントの本文に差し込むのに使う。画像のファイルはツールの引数に入れず（トークンが大きくなり、Vercel 関数の 4.5MB の上限にも当たる）、署名付きアップロード URL へ AI が直接 PUT する。

- 添付先は `task_id`（タスクかストーリー）か `document_id`（ドキュメント）のどちらか一方だけを渡す。両方・どちらも無しは `isError`。返り値には渡した方の id が入る（`task_id` を渡したときの返り値の項目は、ドキュメント対応の前と同じ）。
- ドキュメントに差し込むときは、`get_document` で読んだ本文に `markdown` を入れた全文を `update_document` の `body` に渡す。
- `create_attachment_upload`: 添付先（`tasks` / `documents`）の行から `project_id` を引き、id を作って `task_attachments` に行を入れ（`storage_path` は `<project_id>/<id>.<拡張子>`、`created_by` は DB の既定値 `auth.uid()`）、Storage の `createSignedUploadUrl` で URL を発行する。
  - 入力の検査: `mime_type` は png / jpeg / webp / gif の4つ、`size_bytes` は 1〜5242880、`original_name` は 255 文字まで（前後の空白を落とし、空なら null）。最終の守りは task_attachments の check とバケットの MIME・サイズ制限（PUT のときに効く）。
  - 返り値の `curl` は `curl -sS -X PUT --data-binary @<ファイルのパス> -H 'Content-Type: <mime_type>' '<upload_url>'`。PUT には JWT は要らず、URL のトークンだけで通る。同じ URL への2回目の PUT は上書きにならず 400。
  - `markdown` は `![名前](attachment:<id>)`。名前の `[` `]` `\` はエスケープし、改行は空白にする（画面の `attachmentMarkdown` と同じ規則。名前が無ければ「画像」）。
  - 見えない（他人のものを含む）id は「タスクが見つかりません」「ドキュメントが見つかりません」の `isError`。ゲストの持ち主のタスクは RLS（42501）で拒否され、理由が分かる文言で `isError` にする。行を作ったあとに URL の発行に失敗したら、ファイルの無い添付として残ることを伝える。
- `list_attachments`: 先に添付先を引き（0 件と見えない添付先を区別するため）、添付を新しい順に返す。`signed_url` は `createSignedUrls`（600 秒）で、ファイルの無いパスは要素ごとのエラーになるため `uploaded: false`・`signed_url: null` にする。追加の問い合わせはしない。
- ファイルの無い行（行を作ったあと PUT しなかった・失敗した添付）は、`uploaded: false` で見分けるだけにする。AI は task_attachments を消せない（delete は人だけ、§3.5）ので、完了確認・削除のツールは持たない。消すのは画面の添付一覧から人が行う。
- 実装は `web/api/_lib/attachments.ts`（制限・パス・Markdown・添付先の解決）と `web/api/_lib/tools.ts`。`web/src/lib/attachments.ts` は window / document を使うので API 側からは import しない。

**ローカルでの確認（添付のツール、2026-11-22）**

ローカルの Supabase に、`/api/mcp` の `POST` を直接呼ぶ使い捨てのスクリプト（A のトークンに client_id を足して署名し直した AI のトークン）で確かめた。22 件すべて期待どおり。

- 作成 → 返った `curl` で PUT（200）→ `list_attachments` で `uploaded: true`・`signed_url` から上げた画像そのものが取れる → `markdown` を `add_task_comment` に入れられる。ストーリーの id にも作れる。
- PUT しなかった添付は `uploaded: false`・`signed_url: null`。一覧は新しい順。
- SVG の `mime_type`・5MB 超・256 文字の名前は入力エラー。Content-Type を `image/svg+xml` にした PUT はバケットが 400。同じ URL への2回目の PUT は 400。
- A の AI は B のストーリーに作れず、一覧も「見つかりません」。ゲストの AI は 42501 で拒否。AI のトークンでは添付の行を消せない（0 行）。
- ドキュメント対応（2026-12-27）: 同じやり方で 26 件すべて期待どおり。`document_id` で作成 → PUT → 一覧 → `update_document` で差し込んだ画像が `/documents/<id>` の画面に出る。両方・どちらも無し・他人のドキュメントは `isError`、ゲストは拒否。`task_id` の返り値の項目は変わらない。

**ドキュメントのツール**

`documents`（§3.2）を AI から読み書きする。DB の変更は持たず、RLS の下で行う。実装は `web/api/_lib/documents.ts`。AI は削除できない（§3.5）ので、削除のツールは作らない。

- `url` は `<origin>/documents/<id>`。origin は `requestOrigin(req)`（保護リソースメタデータと同じ）から作る。タスクの説明・コメント・コンテキストに貼ると、画面ではタイトルで出る（§5.2）。
- `list_documents`: 先にプロジェクトを引き（0 件と見えないプロジェクトを区別するため）、画面と同じ並び（`sort_order` → 作成順）で返す。`query` はタイトルの部分一致で、大文字小文字を区別しない（`%` や `_` も文字として扱うよう、関数の中で絞る）。
- `get_document`: `ancestors` は最上位から親まで、`children` はすぐ下のドキュメントで、どちらも `{ id, title }`。プロジェクトのドキュメントを本文なしで取り、関数の中でたどる。`open_comment_count` は未解決のコメントの件数（返信は数えない）。
- `create_document`: 同じ親の末尾（最大の `sort_order` + 1）に作る。タイトルは前後の空白を落として 1〜200 文字。同じタイトルは弾かない。
- `update_document`: `body` は置き換え。`parent_id` は null で最上位へ、別の親なら配下ごとその末尾へ移す。今と同じ親を渡したときは並びを変えない。
  - `expected_updated_at` を渡すと、`updated_at` が同じ行だけを更新する（画面の保存と同じ。UPDATE の条件に入れるので、確かめてから書くまでの間の更新も拾う）。違えば書き換えずに `isError`。並び順・親だけの変更でも `updated_at` は変わる。
- エラーはどれも `isError`: 見つからない（他人のものを含む）、親が別のプロジェクト・自分自身・自分の配下（トリガ `check_document_parent()` の `detail` を返す）、ゲストの上限（50 件）。

**ドキュメントのコメントのツール**

`document_comments`（§3.2）を AI から読み、返信と解決をする。DB の変更は持たず、RLS の下で行う。実装は `web/api/_lib/documentComments.ts`。

- 運用は、人が画面でコメント → `list_document_comments` で読む → `get_document` → `update_document`（`expected_updated_at` 付き）で本文を直す → `reply_document_comment` に直した内容と `resolve: true`。判断がつかないときは `resolve` を付けずに質問を返信する。直し方が違えば人が画面で再開し、また既定の一覧に出る。この手順はツールの説明にも書く。
- `list_document_comments`: 先にドキュメントを引き（0 件と見えないドキュメントを区別するため）、最初のコメントを `line`（同じ行なら古い順）で返す。各要素は `id` / `quote` / `line` / `quote_found` / `body` / `author_type` / `author_name` / `created_at` / `resolved_at` / `replies`。
  - `quote` / `line` は付けたときの `anchor_quote` / `anchor_line`。`quote_found` は、今の本文に `quote` がそのままの文字列で含まれるか。画面の「元の文章は変更されています」は箇所の単位で比べるので、箇所の末尾に書き足しただけのときは画面と違い true になる。
  - `author_name` は `profiles.display_name`（AI の投稿は持ち主の名前）。取れなければ null。
- `reply_document_comment`: 返信を入れてから `set_document_comment_resolved()`（§4.2）を呼ぶ。返信だけ成功したときは、呼び直しで返信が二重にならないよう、返信が残ったことを `isError` の文に書く。
- エラーはどれも `isError`: 見つからない（他人のものを含む）、返信の id、解決済みのコメント、ゲストの上限（コメント 200 件）。
- 返信せずに解決だけ行うツールは作らない（何を直したかを必ず残すため）。新しいコメントの追加、編集・削除のツールも作らない。

**ローカルでの確認（ドキュメントのコメントのツール、2026-12-31）**

ローカルの Supabase に、`/api/mcp` の `POST` を直接呼ぶ使い捨てのスクリプトで確かめた。31 件すべて期待どおり。画面で付けたコメントを読む → 本文を直す → 返信して解決 → 画面の未解決の件数が消える、も通した。

**本番での確認（2026-10-20）**

- Claude Code（WSL）で `claude mcp add --transport http --scope user task-branch https://task-branch.vercel.app/api/mcp` → `/mcp` → Authenticate → 同意画面で許可、の順でつながり、`list_projects` が自分のプロジェクトだけを返した。
- Claude Code は認可リクエストに `resource=https://task-branch.vercel.app/api/mcp`（RFC 8707）を付ける。Supabase はこれを受け付ける。
- 同意画面のスコープは `email` だけだが、refresh_token も発行される。access_token の有効期間は 3600 秒。

**本番での確認（コメントのツール、2026-10-21）**

- `list_task_comments` で、人のコメントは `editable: false`、AI のコメントは `editable: true` で返った。
- `add_task_comment` のコメントは画面で投稿者が「AI」と表示され、編集・削除ボタンは出なかった。
- AI のコメントの `update_task_comment` / `delete_task_comment` は成功した（削除は `{"deleted": "<id>"}`）。
- 人のコメントの編集・削除は `isError`（上記のメッセージ）になり、本文と `updated_at` は変わらなかった。

---

## 8. 拡張性設計（将来ビュー: ガント / カレンダー / カンバン）

将来ビューを **コアモデルへの読み取り射影** として追加する前提で、必要データと追加箇所を先取りしておく。
いずれも既存機能を壊さず、追加は「nullable カラムの利用」か「新ビューのアダプタ追加」で完結する。

### 8.1 各ビューが必要とするもの

| ビュー             | 必要データ                               | 本設計での準備状況                                                                                                  |
| ------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **ガントチャート** | 開始/終了日 または 開始日+期間、依存関係 | `start_date` / `due_date` を用意済（nullable）。依存は未設計（§1.2）。期間は将来 `estimate`                         |
| **カレンダー**     | 日付（期限 / 予定日）                    | `start_date` / `due_date` を用意済                                                                                  |
| **カンバン**       | 列（status）とカード、列内の並び順       | `status`（既存）＋ `sort_order`（列内順）。列 = status 値（`todo` / `in_progress` / `in_review` / `done` / `closed`。`planning` はストーリー専用なので列に無い。`closed` の列のカードはトグルでのみ表示） |

### 8.2 拡張ポイントと方針

- **日付**: `start_date` / `due_date` は初期未使用。ガント/カレンダー導入時に `planning` スキル・UI が埋める。
  依存から自動スケジューリング（先行の due の翌日を後続の start に）する RPC を後付け可能。
- **見積り/期間**: 導入時に `estimate_value numeric` + `estimate_unit text`（`day`/`week`/`point`）を追加。
  クリティカルパスをホップ数から**重み付き最長経路**へ差し替える（RPC 内部のみ変更、IF 不変）。
- **カンバン列（status）の可変化**: 初期は enum 固定。将来カスタム列が要るなら
  `workflow_states(project_id, key, label, sort_order, color)` テーブルを追加し、`status` をそこへ FK 化。
  移行は既存4値を初期データとして投入するだけで済む。
- **ビュー固有設定**: 期間レンジ・表示 level・フィルタ等は `metadata` JSONB かローカル設定に保持し、
  コアスキーマを汚さない。
- **任意属性**: 色・タグ・外部チケットID などは `metadata` に持たせ、確定したら正式カラムへ昇格。

### 8.3 破壊的変更を避ける原則

1. コアモデル（tasks / dependencies）は最小・正規化を維持。ビューはそこへの射影に限定する。
2. 追加は「nullable カラム」か「新テーブル」で行い、既存の読み書きを変えない。
3. 計算ロジックは RPC に閉じ込め、シグネチャを保ったまま内部を差し替える（例: CP の重み付け）。
4. UI はビューをアダプタとして疎結合に追加（§5.4）。

---

## 9. 未決事項 / 要確認

| #   | 項目                   | メモ                                                                                                                 |
| --- | ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Q1  | level の呼称           | `story` / `task` で確定（表示名は日本語可。`epic` は Q4 でなくした）                                                                 |
| Q2  | ストーリー間の順序     | 依存は同じストーリー内のタスク間のみ。ストーリーをまたぐ順序（例: 認証 → RLS）を依存で表すか、期間の並びだけで表すか |
| Q3  | 見積りの再導入         | 初期はホップ数 CP。時間見積りが要るなら `estimate` 追加で重み付き CP へ                                              |
| Q4  | 階層の段数固定         | **2段（story/task）に決定**。移行は §1.3.1                                                                           |
| Q5  | フロントのデプロイ先   | **Vercel に決定**。画面と MCP サーバー（Vercel の関数、§7.3）を同じプロジェクトに置く                              |
| Q6  | 担当の既定値           | 新規タスクの `assignee_type` を人 / AI のどちらにするか。AI が起票するときの判断基準                                 |
| Q7  | AI 担当の識別          | AI の場合もどのエージェント（Devin / Claude Code 等）かを持つか                                                      |
| Q8  | 人の作業待ちの知らせ方 | 次に着手できるのが人の担当タスクだけになったとき、どう知らせるか                                                     |
| Q9  | 担当者（人）の範囲     | 自分専用か、チームで共有するか。ユーザー登録・RLS の設計に影響                                                       |
| Q10 | 前提待ちの見せ方       | 前提が未完了の task に印（鍵アイコン等）を付けるか                                                                   |
| Q11 | ストーリーの見せ方・完了 | **決定**: カンバンには `status` が `in_progress` のストーリーを出す。完了は `status` を手で動かす（配下 100% での自動化はしない）。着手前は `planning`（計画中）で表し、`activated_at` は画面から読み書きしない（旧 Active / InActive。過去の履歴のために列だけ残す） |

---

## 10. 次のステップ

1. 本 DD のレビュー・確定（特に §9）。
2. `supabase init` + スキーマ/RPC のマイグレーション作成。
3. React + Vite + React Flow の UI 雛形（初期4ビュー + §5.4 のビュー層）。
4. `planning` / `do` スキルの定義（リポジトリ外。今は画面操作。MCP サーバー（§7.3）に起票・参照のツールを足したら、そちら経由に切り替える）。
