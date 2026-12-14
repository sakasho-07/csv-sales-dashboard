# CSV取り込み＋集計ダッシュボード（課題23）

売上CSVを取り込んで Supabase に保存し、月次・カテゴリ別・担当者別の売上と KPI（総売上／売上明細件数／平均明細金額）を1つの画面で確認するアプリです。
**公開デモでは架空のデータだけを扱います。**

**公開デモ：https://csv-sales-dashboard-phi.vercel.app**（ログインが必要です。アカウントは管理者が発行します。閲覧専用。架空の売上データ10万行を表示しています）

課題の達成基準
1. 10万行でも5秒以内に集計を反映する（適用範囲は講師に確認中。→ [性能](#性能測定の事実と仮説)）
2. 棒グラフと折れ線グラフを切り替えられる
3. 原票CSVと集計結果の突合テストを行う（→ [テスト](#テスト)）

## 目次
- [主な機能](#主な機能)
- [技術構成](#技術構成)
- [全体の構成](#全体の構成)
- [主要なファイル構成](#主要なファイル構成)
- [処理の流れ](#処理の流れ)
- [セットアップ（ローカル）](#セットアップローカル)
- [環境変数](#環境変数)
- [テスト](#テスト)
- [性能（測定の事実と仮説）](#性能測定の事実と仮説)
- [セキュリティ](#セキュリティ)
- [公開時の安全設定とデプロイ手順](#公開時の安全設定とデプロイ手順)
- [対象外・未確定の事項](#対象外未確定の事項)
- [関連文書](#関連文書)

## 主な機能
| 機能 | 内容 |
|---|---|
| CSV の登録 | UTF-8（BOM 可）、ヘッダー必須、4列（`sale_date, category, staff, amount`）、最大100,000行。**不正な行が1行でもあればファイル全体を登録せず**、行番号と理由を表示する（先頭100件と総件数） |
| 累積登録 | 登録は積み上げる。同じ内容のファイルの再登録は拒否する（上書き登録はしない） |
| KPI | 総売上、売上明細件数、平均明細金額（表示時に四捨五入。0件は0円） |
| グラフ | 月次（YYYY-MM、売上のない月は0円）、カテゴリ別・担当者別（金額の降順、同額は名称順） |
| 棒・折れ線の切替 | 3つのグラフを一括で切り替える。集計値は変わらず、API も呼び直さない |
| 絞り込み | 期間とカテゴリの AND。全 KPI・全グラフに共通。リセットでグラフの形式は維持する |
| 状態表示 | 読み込み中・登録成功・空データ・エラー・再試行を区別する |
| 閲覧専用モード | 登録を止めるモード。画面で隠すだけでなく、**サーバー側で登録 API が403を返す** |
| ログイン・ログアウト | Supabase Auth のメールアドレス・パスワード。アカウントは管理者が事前に作成（会員登録はできない）。**未ログインでは画面は `/login` へ移り、API は401を返す** |

## 技術構成
| 区分 | 使っているもの |
|---|---|
| フレームワーク | Next.js 16（App Router、Route Handler は Node.js ランタイム）、React 19、TypeScript（strict） |
| 画面 | Tailwind CSS 4、Recharts 3（グラフ） |
| DB・ファイル | Supabase（PostgreSQL、Storage〔非公開バケット `csv-imports`〕） |
| CSV の解析 | Papa Parse 5 |
| テスト | Vitest 5（単体・結合・性能測定の3種類） |

## 全体の構成
```
ブラウザ（DashboardClient / UploadPanel）
  │ ① POST /api/upload-url ──────────────┐
  │ ② PUT（署名付きURLへ CSV を直接転送）──┼─────────────▶ Supabase Storage（csv-imports・非公開）
  │ ③ POST /api/import ──────────────────┤                     ▲ ファイルの取得・削除
  │ ④ GET  /api/dashboard ───────────────┤                     │
  ▼                                       ▼                     │
Next.js Route Handler（サーバー。秘密鍵はここだけで使う）─────────┘
  │ DB 関数（RPC）の呼び出し
  ▼
Supabase PostgreSQL：imports（登録の状態）／sales_staging（仮置き）／sales（確定した明細）
                     集計RPC get_dashboard、取り込み用の DB 関数（行ロックで状態を管理）
```
- CSV は Next.js のサーバーを通さず、ブラウザから Storage へ直接送ります（Vercel のリクエスト本文の上限 4.5MB を避けるため）。
- 明細データはブラウザに返しません。集計は DB 側で行い、結果だけを返します。

## 主要なファイル構成
```
proxy.ts                    画面の前に動く。ログイン状態（cookie）の更新と、未ログインなら /login へ移す簡易チェック
app/
  page.tsx                  画面の外枠（Server Component）。ログインを確認し、閲覧専用モードかを実行時に読み、DashboardClient に渡す
  login/                    ログイン画面（page.tsx・LoginForm.tsx）と、ログイン・ログアウトの Server Action（actions.ts）
  api/upload-url/route.ts   POST：登録の受付。署名付きURL・importId・処理用トークンを発行する
  api/import/route.ts       POST：取り込みの実行と再確認（maxDuration 300秒）
  api/dashboard/route.ts    GET：絞り込み条件を検証し、集計結果を返す
components/
  DashboardClient.tsx       画面全体の状態（登録の状態と集計の状態を分けて持つ）。集計APIの呼び出し
  UploadPanel.tsx           CSV の選択・登録・結果表示・再試行
  FilterPanel.tsx           期間・カテゴリの絞り込みとリセット
  KpiCards.tsx              KPI 3種の表示
  Charts.tsx                3つのグラフ（Recharts）
  ChartModeToggle.tsx       棒・折れ線の切替
lib/
  csv/                      CSV の解析・検証（画面・DB から切り離した純粋な関数）
    parse.ts                  decodeUtf8（厳密な UTF-8 の読み込み・BOM 除去）、parseCsvText（行番号付きで解析）
    validate.ts               parseAndValidateCsv（全体）、validateHeader、validateRow、isValidDate、parseAmount
    types.ts                  定数（必須列、最大100,000行、金額上限999,999,999円、エラー表示100件）と型
  import/                   取り込み（サーバー専用）
    config.ts                 getImportConfig：閲覧専用モードの判定と、登録の上限値
    issue.ts                  issueUpload：掃除 → create_import（上限の確認）→ 署名付きURLの発行
    process.ts                processImport：取り込みの本体（下の「処理の流れ」）
    cleanup.ts                runCleanup：期限切れの登録を failed にし、一時ファイルを削除する
    token.ts                  処理用トークンの生成と SHA-256
    errors.ts                 DB のエラーを HTTP の応答に変換する
  dashboard/query.ts        parseDashboardQuery（絞り込み条件の検証）、fetchDashboard（集計RPC の呼び出し）
  client/                   ブラウザ側の処理
    import.ts                 registerCsv（登録の流れ）、recheckImport（結果の再確認）
    latest.ts                 createLatestRequest（連続した絞り込みで古い応答を捨てる）
    perf.ts                   性能測定用（NEXT_PUBLIC_PERF=1 でビルドしたときだけ動く）
  format/money.ts           formatYen（金額は文字列のまま BigInt で整形）、toChartNumber（グラフ用の安全な数値）
  supabase/server.ts        createServerClient：秘密鍵を使うサーバー専用のクライアント（server-only で保護）
  supabase/auth.ts          createAuthClient・getCurrentUser：cookie のログイン状態を読む（公開用の鍵。DB の操作には使わない）
  supabase/auth-cookie.ts   ログイン状態の cookie の設定（HttpOnly・SameSite=Lax・本番は Secure）
  auth/api-guard.ts         checkApiAuth：API の先頭で呼ぶ。未ログインなら401
  auth/login-input.ts       parseLoginInput：ログインフォームの入力チェック
supabase/migrations/        DB の定義（SQL Editor で番号順に実行する）
  0001_tables.sql             テーブルとインデックス（imports・sales・sales_staging）
  0002_security.sql           RLS と権限（service_role だけに許可）
  0003_get_dashboard.sql      集計RPC
  0004_import_functions.sql   取り込み用の DB 関数（状態の変更は行ロックを取ってから行う）
  0005_storage.sql            Storage バケットと get_db_stats
scripts/
  generate-csv.ts           架空の売上CSV（100行・1万行・10万行）を作る
  cleanup.ts                手動の掃除（閲覧専用モードでも実行できる）
tests/                      単体（csv・client・dashboard・format・import・oracle）、integration（DB に接続）、perf（10万行の測定・突合）
  oracle/aggregate.ts       突合テスト用の検証用の集計。本番の解析・集計とロジックを共有しない
```

## 処理の流れ
### 1. CSV の登録
ブラウザ側は `lib/client/import.ts` の `registerCsv` が、次の①〜③を順に行います。

1. **受付（`POST /api/upload-url`）**：`app/api/upload-url/route.ts`
   - `getImportConfig` で閲覧専用モードなら403
   - `parseIssueInput` でファイル名・サイズを検証
   - `issueUpload`：期限切れの登録の掃除（`runCleanup`）→ DB 関数 `create_import`（1時間あたりの回数・同時処理件数・DB 総行数の上限を確認し、状態 `uploading` の登録を作る）→ Storage の署名付きアップロードURLを発行
   - 返す値：`importId`、署名付きURL、処理用トークン（DB にはトークンのハッシュだけを保存）
2. **転送（PUT）**：ブラウザが署名付きURLへ CSV を直接送る。保存先のパスはサーバーが決め、クライアントからは受け取らない
3. **取り込み（`POST /api/import`）**：`lib/import/process.ts` の `processImport`
   1. `get_import_status`：トークンを照合し状態を確認。`uploading` 以外なら状態を返すだけ（再確認として使える）
   2. Storage からファイルを取得し、SHA-256 を計算
   3. `start_import`：状態を `processing` にする（1回だけ成立）。同じ内容のファイルが登録済みなら `failed`（DUPLICATE_FILE）
   4. `parseAndValidateCsv`：解析・検証。不正が1行でもあれば `fail_import` で `failed`（エラーは先頭100件と総件数）
   5. `stage_sales`：検証済みの行を5,000行ずつ仮置き（`sales_staging`）へ送る
   6. `complete_import`：仮置きの件数を確認し、`sales` へ一括で移して `completed` にする（全件か0件か）
   7. Storage の一時ファイルを削除
   - 応答が届かなかったときは、同じ `importId` で `/api/import` を呼び直すと、二重に登録されずに結果だけが返る
4. **画面**：`UploadPanel` が結果を表示する。通信エラーや5xxのときは「再試行」ボタンを出す（受付前なら登録からやり直し、受付後なら結果の再確認）。成功したら集計を読み直す

登録の状態は `uploading → processing → completed / failed` の4つです。**`completed` は別の状態に変えません**。状態の変更は、DB 関数の中で行ロックを取ってから行います。

### 2. 集計の表示と絞り込み
1. `DashboardClient` が `GET /api/dashboard?start=&end=&category=` を呼ぶ（`createLatestRequest` で、古い応答は捨てる）
2. `app/api/dashboard/route.ts`：`parseDashboardQuery` で日付の形式・実在と、開始日≦終了日を検証（誤りは400）
3. `fetchDashboard` → 集計RPC `get_dashboard`：**1つの SELECT 文**で、KPI・月次・カテゴリ別・担当者別・カテゴリ一覧・データの期間をまとめて返す（同じ時点のデータにするため）。名称順は `COLLATE "C"`（コードポイント順）
4. 金額の合計・平均は文字列で受け取り、KPI は `formatYen`（BigInt）で整形、グラフ用の数値は `toChartNumber`（`Number.isSafeInteger` で確認）に変換
5. `KpiCards`・`Charts` が表示する。棒・折れ線の切替は表示だけを変え、API は呼ばない

## セットアップ（ローカル）
1. `npm install`
2. Supabase でプロジェクトを作り（東京リージョン推奨）、SQL Editor で `supabase/migrations/0001`〜`0005` を番号順に実行する
3. `.env.example` をコピーして `.env.local` を作り、値を設定する（`.env.local` はコミットしない）
4. `npm run dev` で http://localhost:3000 を開く
5. 架空の CSV が必要なら `node scripts/generate-csv.ts`（`test-data/` に出力。`test-data/` はコミット対象外）

## 環境変数
すべて**サーバー専用**です。秘密情報に `NEXT_PUBLIC_` は付けません。

| 名前 | 必須 | 用途 |
|---|---|---|
| `SUPABASE_URL` | 必須 | Supabase の URL |
| `SUPABASE_SECRET_KEY` | 必須 | Supabase の秘密鍵（service_role 相当）。サーバーの処理だけで使う |
| `REGISTRATION_ENABLED` | 任意 | `true` で登録を許可。**本番（`next start`・Vercel）では未設定なら閲覧専用** |
| `IMPORT_MAX_PER_HOUR` | 本番で登録する場合は必須 | 1時間あたりの登録回数の上限 |
| `IMPORT_MAX_CONCURRENT` | 同上 | 同時に処理する登録の上限 |
| `IMPORT_MAX_TOTAL_ROWS` | 同上 | DB 総行数の上限（9,007,199以下） |
| `IMPORT_MAX_FILE_BYTES` | 同上 | ファイルサイズの上限（バケットの上限10MB以下） |
| `SUPABASE_PUBLISHABLE_KEY` | 必須 | 公開用の鍵。ログインの確認に使う（サーバーでだけ使う）。結合テストでは「公開用の鍵では DB を操作できない」ことの確認にも使う |
| `TEST_LOGIN_EMAIL`・`TEST_LOGIN_PASSWORD` | テストのみ | 認証の結合テスト用のテスト用アカウント（テスト用プロジェクトで管理者が作成）。コミットしない |
| `TEST_FETCH_TIMEOUT_MS` | 任意（テストのみ） | テスト中の通信1回の上限（既定60秒） |
| `NEXT_PUBLIC_PERF` | 任意（測定のみ） | `1` でビルドすると性能測定用の記録が動く。通常は設定しない |

- 本番では、`REGISTRATION_ENABLED=true` と上限4種が**すべてそろったときだけ**登録できます（`lib/import/config.ts`）。開発時は、上限が未設定なら暫定値を使います。

## テスト
| コマンド | 内容 | DB への接続 |
|---|---|---|
| `npm test` | 単体テスト（CSV の検証、絞り込み条件、金額の整形、再試行、API のログイン確認など。178件） | なし |
| `npm run test:integration` | 結合テスト（取り込み API、DB 関数、集計 RPC・API、RLS と権限、Supabase Auth。95件） | テスト用プロジェクト |
| `npx vitest run --project perf --silent=false tests/perf/reconcile.perf.test.ts` | **原票突合テスト（T-09）**：100行・1万行・10万行を実際の登録の流れで取り込み、集計RPC・集計API の結果を検証用の集計（`tests/oracle`）と10条件で比べる（63件） | テスト用プロジェクト |
| `npm run perf:rpc`／`npm run perf:import` | 10万行の集計RPC・取り込みの区間ごとの測定 | テスト用プロジェクト |
| `npm run lint`／`npx tsc --noEmit`／`npm run build` | lint・型チェック・本番ビルド | なし |

- 突合テストの検証用の集計は、原票 CSV を直接読んで計算します。本番の CSV 解析・集計 RPC とロジックを共有しないため、同じ誤りが両方に入っても見逃しません。
- DB に接続するテストは、テスト用の目印を付けたデータだけを作り、最後に削除します。テスト以外のデータがあれば、何も消さずに止まります。
- 受入基準 T-01〜T-13 の結果は [`docs/test-results.md`](docs/test-results.md) にあります（T-05 の時間判定と T-08 は保留）。

## 性能（測定の事実と仮説）
> **性能の正式な判定（T-08）は未実施です。** 下記は手元の環境での早期検証の値です。CSV の取り込み時間の原因については講師とすり合わせ中で、結論は出ていません。詳細は [`docs/performance-log.md`](docs/performance-log.md)。

**測定の事実**（2026-12、10万行、本番ビルド＋テスト用 Supabase〔Free・東京〕、手元の PC から、各5回）
| 測定 | 平均 | 最大 | 暫定目標 |
|---|---|---|---|
| 集計表示（API 呼び出し〜KPI・3グラフの描画完了） | 778ms | 1,359ms | 5秒以内 |
| 絞り込み（〜描画完了） | 748ms | 1,247ms | 5秒以内 |
| グラフ切替（API 呼び出しなし） | 34ms | 36ms | 1秒以内 |
| CSV 取り込み・保存 | 34.0秒 | 37.4秒 | 30秒以内（**未達**） |
| 登録開始〜集計表示完了 | 34.6秒 | 38.1秒 | （参考） |

- 取り込みの内訳では、仮置き（`stage_sales` を20回）が大半を占めていました。DB 側の処理時間（Supabase の統計）は1回あたり最大約0.3秒でした。
- サーバー側の取り込み処理（`/api/import`）は、工程7（ブラウザ・Next.js サーバーを通さず Node.js から測定）では約11秒、工程9のブラウザでの測定では約28.8秒でした。

**仮説（確定していない）**
- 測定時の手元の回線（大きな遅延とアップロード速度の低下）が、仮置きの20回の通信に影響したと推定しました。
- ただし、講師から「ネットワークは原因ではない」との指摘を受けており、**次回の講師セッションで原因の見立てをすり合わせます**。性能改善（仮置きの件数の見直しなど）は、それまで保留しています。

## セキュリティ
- **認証**：未ログインでは画面・API（集計・登録）を使えません。確認はサーバー側で、認証サーバーへの問い合わせ（`getUser`）で行います（`proxy.ts` は簡易チェック）。ログイン状態の cookie は HttpOnly です。会員登録は Supabase 側で無効にしています。ログインしたユーザーも DB を直接操作できません（結合テストで確認）。
- **RLS と権限**：全テーブルで RLS を有効にし、テーブルと DB 関数の権限は service_role だけに与えています（PUBLIC・anon・authenticated からは外す）。公開用の鍵で操作できないことを結合テストで確認しています（T-12）。
- **秘密鍵**：`SUPABASE_SECRET_KEY` はサーバーの処理（`lib/supabase/server.ts`、`server-only` で保護）だけで使います。ブラウザに配信されるファイルに鍵が含まれないことを、ビルド結果の照合で確認しています。
- **取り込み API**：`importId` に加えて処理用トークンを照合します（DB にはハッシュだけを保存）。保存先のパスはクライアントから受け取りません。
- **入力の検証**：サーバー側で必ず CSV を検証します。
- **不正な大量登録への対策**：署名付きURLの発行時に、登録回数・同時処理件数・DB 総行数の上限を確認します。Storage のバケットにはファイルサイズの上限（10MB）があります。
- **閲覧専用モード**：本番では、設定がそろわない限り登録 API が403を返します。
- **掃除**：期限切れの登録と一時ファイルは、登録の受付時に自動で掃除します。閲覧専用モードでは `node --env-file=.env.local scripts/cleanup.ts` で手動で掃除します。

## 公開時の安全設定とデプロイ手順
> 公開デモ（https://csv-sales-dashboard-phi.vercel.app）は、下記の方針で Vercel に公開済みです（閲覧専用。ログイン機能〔v0.4〕は 2026-12-14 に反映し、公開環境で確認済み）。公開時に CSV の登録を許可するかの最終判断は**保留中**です。

### 公開時の方針
| 項目 | 方針 |
|---|---|
| Supabase | 公開デモ専用の別プロジェクトを使う（東京リージョン）。テスト用プロジェクトとは分ける |
| CSV の登録 | 原則として閲覧専用（`REGISTRATION_ENABLED` を設定しない）。登録を許可するかの最終判断は保留 |
| 登録の上限 | 登録を許可する場合だけ設定する。値は未確定 |
| デモデータ | 架空の10万行（`scripts/generate-csv.ts` の出力から、テスト用の端の値の行を除いたもの）。手元の開発サーバーから公開デモ用 DB に1回だけ登録済み（2026-12-12 に1万行から入れ替え） |
| 本番ブランチ | `main` |
| 認証 | 公開デモ用プロジェクトでも「Allow new users to sign up」を OFF にし、アカウントは管理者が作成する。認証情報はリポジトリ・文書に書かない |
| 秘密情報 | 公開デモ用プロジェクトの URL・秘密鍵は、Vercel の環境変数（Production）にだけ置く。`NEXT_PUBLIC_PERF` は設定しない |

### デプロイ手順
1. 公開デモ用の Supabase プロジェクトを作り、`supabase/migrations/0001`〜`0005` を番号順に実行する。RLS と権限が設定されていることを確かめる
2. デモデータ（架空の10万行）を登録する
3. Vercel で GitHub リポジトリを取り込む（Framework：Next.js、ビルドの設定は標準のまま）
4. Production の環境変数に `SUPABASE_URL`・`SUPABASE_SECRET_KEY`・`SUPABASE_PUBLISHABLE_KEY` を設定する。Supabase Auth で会員登録を無効にし、アカウントを作成する（閲覧専用にする場合、`REGISTRATION_ENABLED` と上限は設定しない）
5. Functions のリージョンを東京（hnd1）にする（公開デモでは hnd1 であることを Vercel の管理画面で確認済み）
6. 本番ブランチ（`main`）からデプロイする
7. 公開 URL で確認する：未ログインで `/login` へ移ること・API の401、ログイン・ログアウト、画面の表示、閲覧専用の表示と登録 API の403、集計・絞り込み・グラフの切替、スマートフォンでの表示、配信ファイルに鍵が含まれないこと
8. 結果を `docs/test-results.md` に記録する（公開環境での性能測定は、講師とのすり合わせのあとに行う）

## 対象外・未確定の事項
- **対象外**：CSV の編集・削除、上書き登録、Excel・Shift-JIS、前年比、利益率、複数組織、帳票出力、返品・負数・他通貨、会員登録・パスワード再設定・SNS 認証・権限分け・ユーザー別データ管理、履歴一覧画面、ファイル間の重複明細の検出
- **未確定**：課題文の5秒条件の適用範囲、性能の正式な判定（T-08）、公開方法と登録の可否、本番の上限値、日付の範囲と文字数の上限、カテゴリ・担当者の種類が非常に多い場合の対策

## 関連文書
| 文書 | 内容 |
|---|---|
| [`docs/requirements_v04.md`](docs/requirements_v04.md) | 要件定義書 v0.4（仕様の基準。v0.3 は履歴） |
| [`docs/system-design.md`](docs/system-design.md) | 設計書 |
| [`docs/implementation-plan.md`](docs/implementation-plan.md) | 実装計画（工程表と進捗） |
| [`docs/test-results.md`](docs/test-results.md) | 受入基準 T-01〜T-12 の結果 |
| [`docs/performance-log.md`](docs/performance-log.md) | 性能測定の記録と原因調査 |
| [`docs/dashboard-mock-v03.html`](docs/dashboard-mock-v03.html) | 画面のモック（暫定版） |
