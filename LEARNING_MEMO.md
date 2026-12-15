# 学習メモ — 課題23 CSV取り込み＋集計ダッシュボード

## 1. 学習進捗
| 工程 | 内容 | 進捗 |
|---|---|---|
| 工程① | アプリ全体の構造理解 | 100%（認証追加後に再復習完了。9章） |
| 工程② | 初回画面表示 | 100%（主要処理の確認完了。10章） |
| 全体 | 全10工程 | 20%（工程数ベース：2/10工程完了） |

## 2. コードの調査方法
1. URLから対応する `page.tsx` を特定する（例：`/` → `app/page.tsx`）
2. `return` の中から、画面表示に関わるコードを探す
3. 変数・関数の定義元を確認する
4. `import` 文から関連ファイルを特定する
5. 引数や戻り値、変数の使用先を追いかける
6. `fetch` のURLから対応する `route.ts` を特定する
   （例：`/api/dashboard` → `app/api/dashboard/route.ts`）

## 3. 確認したファイル
| ファイル | 役割（今回確認した範囲） |
|---|---|
| `app/layout.tsx` | 全画面共通の外枠。`metadata`（タイトル・説明）を定義し、`children` に各ページを差し込む |
| `app/page.tsx` | `/` の画面。見出しを表示し、`Suspense` の中で `Dashboard` 関数（20〜23行目）を呼び出す。`Dashboard` 関数が `DashboardClient` を呼び出す（22行目） |
| `components/DashboardClient.tsx` | ダッシュボードの状態（絞り込み条件・グラフ形式・集計結果）を持ち、APIを呼ぶ |
| `components/UploadPanel.tsx` ほか | DashboardClientから呼ばれる部品（UploadPanel・FilterPanel・KpiCards・ChartModeToggle・Charts）。呼び出し位置を確認（内部の処理は未確認） |
| `app/api/dashboard/route.ts` | `fetch` の接続先であることを特定（中の処理は未確認） |

画面の呼び出し関係：
`app/layout.tsx`（children）→ `app/page.tsx`（Home）→ `Suspense` → `Dashboard` 関数 → `DashboardClient` → 各コンポーネント

## 4. DashboardClient.tsx の調査経路
絞り込み条件を変えてからAPI通信までの流れを、画面表示（return）から逆にたどった。

| 順 | 行 | 内容 |
|---|---|---|
| 1 | 94〜103 | `<FilterPanel>`：絞り込みの部品を表示 |
| 2 | 100 | `setFilter(f)`：変更された条件 `f` を状態に保存 |
| 3 | 31 | `useState<Filter>(EMPTY_FILTER)`：`filter` と `setFilter` の定義元 |
| 4 | 21 | `EMPTY_FILTER`：初期値（期間・カテゴリとも未指定） |
| 5 | 67〜74 | `useEffect`：初回描画後と、依存配列の `filter` などが変わったときに中の処理が実行される |
| 6 | 73 | `load(filter)`：現在の条件で集計を取り直す |
| 7 | 40 | `load` の定義元（`useCallback` で作成） |
| 8 | 42〜45 | `URLSearchParams` で `start`・`end`・`category` を組み立てる（空の項目は付けない） |
| 9 | 52 | `` fetch(`/api/dashboard?${params}`) `` でAPIへ通信 |

流れのまとめ：
FilterPanelで条件変更 → setFilter → filterが変わる → useEffectが動く → load(filter) → URLパラメータ作成 → fetch → route.ts

※ 52行目の fetch は、50行目の `latest.run(...)`（古い応答を捨てる仕組み）の中にある。`latest.run` の詳細は未確認。

## 5. 学習した文法・仕組み
| 項目 | 説明 | 確認した場所 |
|---|---|---|
| metadata | ページのタイトルや説明をNext.jsに伝える設定 | layout.tsx 15〜18行目 |
| children | 親の部品の中に差し込まれる中身。layoutでは各ページが入る | layout.tsx 20・26行目 |
| import / export | 他のファイルの部品・関数を使う／他のファイルに公開する | 各ファイル冒頭 |
| Suspense | 中身の準備ができるまで、代わりの表示（fallback）を出す | page.tsx 34〜42行目 |
| useState | 画面の状態を持つ。値と更新用関数の組を返す | DashboardClient.tsx 31行目 |
| useEffect | 描画の後に実行する処理（API通信など）を書く。初回描画後に実行され、その後は依存配列の値が変わったときに再実行される | DashboardClient.tsx 67〜74行目 |
| useCallback | 依存する値が変わらない限り、同じ関数を再利用する仕組み（依存する値が変わると関数を作り直す） | DashboardClient.tsx 40〜65行目 |
| 依存配列 | useEffect・useCallbackの第2引数。中の値が変わったときに再実行・再作成する | DashboardClient.tsx 64行目・74行目 |
| 引数の受け渡し | `onChange={(f) => ...}` で子から受け取った値を `setFilter(f)` に渡す | DashboardClient.tsx 98〜101行目 |
| async / await | 時間のかかる処理（通信）の完了を待つ | DashboardClient.tsx 41行目・52行目 |
| URLSearchParams | URLの `?start=...&end=...` の部分を組み立てる | DashboardClient.tsx 42〜45行目 |
| fetch | サーバーのAPIにリクエストを送る | DashboardClient.tsx 52行目 |
| page.tsx と route.ts の違い | page.tsx は画面（HTML）を返す。route.ts はAPI（JSONなどのデータ）を返す | app/page.tsx・app/api/dashboard/route.ts |

## 6. 今後の予定
- ログイン・ログアウト機能の要件定義
- 認証機能の設計・実装
- 実装前後のコードの比較
- 工程②以降のソースコード理解

## 7. 未確認（理解済みとしない項目）
- `latest.run`（`lib/client/latest`）の仕組み
- `perf`（測定用処理）の詳細
- 各子コンポーネントの内部の処理
- `app/api/dashboard/route.ts` の中の処理と、その先の集計RPC
  （2026-12-15追記：route.ts の15〜27行目の流れは工程②で確認済み。エラー時の28〜32行目、
  `parseDashboardQuery`・`fetchDashboard` の中身、集計RPC は引き続き未確認。10.4参照）

---

## 8. 認証機能（ログイン・ログアウト）の追加（2026-12-14、feature/auth ブランチ）

> この節は**追加されたコードの記録と、今後の学習対象**です。まだ読み解いていないため、理解済みとはしません。

### 8.1 追加・変更したファイル
| ファイル | 種類 | 役割（概要） |
|---|---|---|
| `proxy.ts` | 新規 | 画面を表示する前に動く。ログイン状態（cookie）の更新と、未ログインなら `/login` へ移す簡易チェック |
| `lib/supabase/auth-cookie.ts` | 新規 | ログイン状態を保存する cookie の設定（HttpOnly など） |
| `lib/supabase/auth.ts` | 新規 | cookie を使う認証用クライアントの作成（`createAuthClient`）と、ログイン中のユーザーの取得（`getCurrentUser`） |
| `lib/auth/api-guard.ts` | 新規 | API 用の確認（`checkApiAuth`）。未ログインなら401を返す |
| `lib/auth/login-input.ts` | 新規 | ログインフォームの入力チェック（`parseLoginInput`） |
| `app/login/page.tsx` | 新規 | ログイン画面（`/login`） |
| `app/login/LoginForm.tsx` | 新規 | ログインフォーム（Client Component。`useActionState`） |
| `app/login/actions.ts` | 新規 | ログイン・ログアウトの Server Action（`login`・`logout`） |
| `app/page.tsx` | 変更 | `Dashboard` 関数でログインを確認。ヘッダーにログアウトボタン |
| `app/api/*/route.ts`（3つ） | 変更 | 先頭で `checkApiAuth` を呼ぶ |
| `tests/auth/*`・`tests/integration/auth.test.ts`・`tests/setup/auth-logged-in.ts` | 新規 | 認証のテストと、ほかのテスト用の「ログイン中」の偽物 |

### 8.2 処理の流れ（今後コードで確かめる）
**画面を開く**
ブラウザ → `proxy.ts`（未ログインなら `/login` へ）→ `app/page.tsx` の `Dashboard` 関数（`getCurrentUser` で再確認）→ `DashboardClient`

**ログイン**
`LoginForm`（送信）→ `actions.ts` の `login` → `parseLoginInput` → `signInWithPassword` → 成功：cookie に保存して `/` へ／失敗：エラーメッセージを返して表示

**API を呼ぶ**
`DashboardClient` の `fetch` → `route.ts` の先頭の `checkApiAuth` → `getCurrentUser` → 未ログイン：401（画面の既存のエラー表示に出る）／ログイン中：今までどおりの処理

**ログアウト**
ヘッダーのボタン（form）→ `actions.ts` の `logout` → `signOut` → `/login` へ

### 8.3 今後の学習対象
- `proxy.ts` と `matcher`（どの URL で動くか）、`NextResponse.next`・`redirect`
- cookie によるログイン状態の保持と、`@supabase/ssr` の `getAll`・`setAll`
- cookie の属性（HttpOnly・SameSite・Secure）と、HttpOnly にした理由
- Server Action（`"use server"`）と `useActionState`
- `redirect()` が例外を投げて画面を移す仕組み（`try` の外で呼ぶ理由）、`unstable_rethrow`
- `getUser()` で認証サーバーに確かめる理由（cookie をそのまま信用しない）
- 確認を `proxy.ts`・`page.tsx`・`route.ts` の3か所で行う理由（proxy は簡易チェック）
- 401（未ログイン）と403（閲覧専用モード）の違い、確認の順序
- テストでの `vi.mock` と setupFiles（`tests/setup/auth-logged-in.ts`）

---

## 9. 工程① アプリ全体の構造理解（再復習、2026-12-15）

認証機能の追加後のコードで、工程①を復習した。選択問題は**全問正解**。

### 9.1 復習した内容
- URLから対応するファイルを特定する（`/` → `app/page.tsx`、`/api/dashboard` → `app/api/dashboard/route.ts`）
- `app/layout.tsx` の `children`（20・26行目）に、各ページが差し込まれる
- 認証追加後の `app/page.tsx` の構成
  - `Home`（31〜58行目）：ヘッダー（ログアウトボタン）・見出し・`Suspense` の外枠
  - `Dashboard`（23〜29行目）：ログインを確認してから `DashboardClient` を呼ぶ
- `return` と `import` から、コンポーネントの定義元をたどる
  （例：page.tsx 28行目の `<DashboardClient>` → 8行目の `import` → `components/DashboardClient.tsx`）
- `DashboardClient.tsx` の役割：画面の状態を持ち、APIを呼び、子コンポーネントに結果を渡す
- `useState`（状態を持つ）→ `useEffect`（描画後に実行）→ `fetch`（APIを呼ぶ）の関係

### 9.2 行番号の変化（認証追加の前後）
3章・5章の行番号は認証追加**前**のもの。記録として残し、現在の行番号を下に示す。

| 内容 | 3章・5章の記録 | 現在 |
|---|---|---|
| `Dashboard` 関数 | page.tsx 20〜23行目 | page.tsx 23〜29行目 |
| `DashboardClient` の呼び出し | page.tsx 22行目 | page.tsx 28行目 |
| `Suspense` | page.tsx 34〜42行目 | page.tsx 46〜54行目 |

※ `DashboardClient.tsx` と `layout.tsx` の行番号は変わっていない。

---

## 10. 工程② 初回画面表示（2026-12-15）

ブラウザで `/` を開いてから、KPI・グラフが表示されるまでの主要処理を確認した。

### 10.1 処理の流れ（実際のコードと行番号）
| 順 | ファイル | 行 | 内容 |
|---|---|---|---|
| 1 | `proxy.ts` | 34 | `supabase.auth.getUser()` で認証サーバーにログイン状態を確かめる |
| 2 | `proxy.ts` | 36〜39 | 未ログイン（かつ `/login` 以外）なら `/login` へリダイレクト。ログイン中なら `response` を返して先へ進める |
| 3 | `app/page.tsx` | 23〜29 | `Dashboard` 関数。26行目の `getCurrentUser()` でログインを再確認し、未ログインなら27行目で `/login` へ。ログイン中なら28行目で `DashboardClient` を呼ぶ |
| 4 | `DashboardClient.tsx` | 31〜35 | 初期状態。`filter`＝未指定（`EMPTY_FILTER`）、`chartMode`＝`"bar"`、`dash`＝`{ status: "loading", data: null }`、`reloadKey`＝0、`latest`（古い応答を捨てる仕組み） |
| 5 | `DashboardClient.tsx` | 67〜74 | `useEffect`。初回描画の後に実行され、73行目の `load(filter)` で集計を取りに行く |
| 6 | `DashboardClient.tsx` | 52 | `` fetch(`/api/dashboard?${params}`) `` でGETリクエストを送る（初回は条件が未指定なので `params` は空） |
| 7 | `app/api/dashboard/route.ts` | 15〜27 | `GET` 関数。17〜18行目：認証（未ログインなら401）→ 20〜23行目：条件の検証（不正なら400）→ 26行目：`fetchDashboard` で集計結果を取得 → 27行目：`Response.json(data)` でJSONを返す |
| 8 | `DashboardClient.tsx` | 53〜59 | 53行目：`res.json()` で応答の本文を読む → 54行目：失敗ならエラーにする → 57行目：古い応答なら捨てる → 59行目：`setDash({ status: "ready", data })` で状態を更新 |
| 9 | `DashboardClient.tsx` | 105・135 | 状態の更新で再描画され、105行目の `<KpiCards>`・135行目の `<Charts>` に集計結果が表示される |

流れのまとめ：
ブラウザで `/` を開く → `proxy.ts`（簡易チェック）→ `page.tsx` の `Dashboard`（ログイン再確認）→ `DashboardClient`（初期状態は loading）
→ `useEffect` → `load` → `fetch` → `route.ts`（認証・検証・集計・JSON）→ `res.json()` → `setDash` → 再描画 → KPI・グラフ表示

### 10.2 理解度
- 選択問題：4問中3問正解
- 誤答：`page.tsx` と `route.ts` の違い（解説を受けた）
  - `page.tsx`：画面（HTML）を返す。未ログインのときは `redirect("/login")` で**画面を移す**（27行目）
  - `route.ts`：API（JSONなどのデータ）を返す。未ログインのときは**401のJSONを返す**（17〜18行目。`lib/auth/api-guard.ts` の `checkApiAuth`）
  - どちらもサーバー側で動き、ログインを確認する点は同じ。違いは「何を返すか」
- 最終口頭説明問題：模範回答を確認した段階（自分の言葉での説明は未完了）

### 10.3 今後の深掘り候補
- 複数箇所（`proxy.ts`・`page.tsx`・`route.ts`）で認証を確認する理由（8.3にも記載）
- `useEffect` と `useCallback` の関係（74行目の依存配列に `load` が入っている理由）
- `Response.json()`（route.ts 27行目：サーバーがJSONの応答を**作る**）と
  `res.json()`（DashboardClient.tsx 53行目：ブラウザが受け取った応答からJSONを**読み出す**）の違い

### 10.4 工程②で未確認の項目
- `latest.run`（50行目）・`perf`（47・51・58行目）の仕組み（7章と同じ）
- `route.ts` のエラー時の処理（28〜32行目）
- `parseDashboardQuery`・`fetchDashboard`（`lib/dashboard/query`）の中身と、その先の集計RPC
- `getCurrentUser`（`lib/supabase/auth.ts`）の中身
- `KpiCards`・`Charts` の内部の処理
