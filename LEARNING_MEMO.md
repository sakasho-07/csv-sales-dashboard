# 学習メモ — 課題23 CSV取り込み＋集計ダッシュボード

## 1. 学習進捗
| 工程 | 内容 | 進捗 |
|---|---|---|
| 工程① | アプリ全体の構造理解 | 100% |
| 全体 | 全10工程 | 10%（工程数ベース：1/10工程完了） |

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
