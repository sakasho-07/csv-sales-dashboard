// 認証の結合テスト（T-13・T-12）。テスト用プロジェクトの本物の Supabase Auth に接続する
// 必要な環境変数（.env.local）：SUPABASE_URL、SUPABASE_PUBLISHABLE_KEY、TEST_LOGIN_EMAIL、TEST_LOGIN_PASSWORD
// 認証情報の値は、ログにもエラーメッセージにも出さない
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServerClient } from "@/lib/supabase/server";

let url: string;
let key: string;
let email: string;
let password: string;
let admin: SupabaseClient;
const created: string[] = []; // 万一ユーザーが作られてしまったときに消すための ID

/** ログイン状態を保存しない、公開用の鍵のクライアント（ブラウザから鍵が漏れた場合と同じ権限） */
const publicClient = () => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

beforeAll(() => {
  const env = process.env;
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY || !env.TEST_LOGIN_EMAIL || !env.TEST_LOGIN_PASSWORD) {
    // 省略せずに失敗させる（セキュリティのテストが黙って飛ばされないように）
    throw new Error("環境変数 SUPABASE_URL・SUPABASE_PUBLISHABLE_KEY・TEST_LOGIN_EMAIL・TEST_LOGIN_PASSWORD のいずれかが未設定です");
  }
  url = env.SUPABASE_URL;
  key = env.SUPABASE_PUBLISHABLE_KEY;
  email = env.TEST_LOGIN_EMAIL;
  password = env.TEST_LOGIN_PASSWORD;
  admin = createServerClient();
});

afterAll(async () => {
  for (const id of created) await admin.auth.admin.deleteUser(id);
});

describe("ログイン（F-11）", () => {
  it("誤ったパスワードではログインできない", async () => {
    const { data, error } = await publicClient().auth.signInWithPassword({ email, password: `${password}-wrong` });
    expect(error).not.toBeNull();
    expect(data.session).toBeNull();
  });

  it("存在しないアカウントではログインできない（誤ったパスワードと同じエラーコード）", async () => {
    const wrongPw = await publicClient().auth.signInWithPassword({ email, password: `${password}-wrong` });
    const noUser = await publicClient().auth.signInWithPassword({
      email: `no-such-user-${Date.now()}@example.invalid`,
      password: "whatever-password",
    });
    expect(noUser.error).not.toBeNull();
    expect(noUser.data.session).toBeNull();
    expect(noUser.error?.code).toBe(wrongPw.error?.code);
  });

  it("正しい認証情報でログインでき、トークンでユーザーを確かめられる", async () => {
    const client = publicClient();
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    expect(error).toBeNull();
    const token = data.session!.access_token;
    const { data: me, error: meError } = await client.auth.getUser(token);
    expect(meError).toBeNull();
    expect(me.user?.id).toBe(data.user!.id);
    await client.auth.signOut({ scope: "local" });
  });

  it("偽のトークンではユーザーを確かめられない", async () => {
    const { data, error } = await publicClient().auth.getUser("not-a-valid-jwt");
    expect(error).not.toBeNull();
    expect(data.user).toBeNull();
  });
});

describe("会員登録の拒否（アカウントは管理者が事前作成）", () => {
  it("公開用の鍵で signUp しても、ユーザーは作られない", async () => {
    const { data, error } = await publicClient().auth.signUp({
      email: `signup-test-${Date.now()}@example.invalid`,
      password: "Signup-test-password-123",
    });
    if (data.user) created.push(data.user.id); // 設定漏れで作られた場合も、後で必ず消す
    expect(error).not.toBeNull();
    expect(data.user).toBeNull();
  });
});

describe("ログイン中でも DB は直接操作できない（T-12：authenticated ロール）", () => {
  it("テーブルの読み取り・集計RPC の呼び出しが拒否される", async () => {
    const client = publicClient();
    const { error } = await client.auth.signInWithPassword({ email, password });
    expect(error).toBeNull();

    for (const table of ["sales", "imports", "sales_staging"]) {
      const res = await client.from(table).select("*").limit(1);
      expect(res.error, `${table} の読み取り`).not.toBeNull();
    }
    const rpc = await client.rpc("get_dashboard", { p_start: null, p_end: null, p_category: null });
    expect(rpc.error).not.toBeNull();
    const ins = await client.from("sales").insert({ sale_date: "2026-01-01", category: "x", staff: "y", amount: 1 });
    expect(ins.error).not.toBeNull();

    await client.auth.signOut({ scope: "local" });
  });
});

describe("ログアウト（F-12）", () => {
  it("ログアウト後は、それまでのトークンが使えない", async () => {
    const client = publicClient();
    const { data } = await client.auth.signInWithPassword({ email, password });
    const { access_token, refresh_token } = data.session!;

    const { error } = await client.auth.signOut({ scope: "local" });
    expect(error).toBeNull();

    // 更新用トークンでのログイン状態の更新が拒否される
    const refreshed = await publicClient().auth.refreshSession({ refresh_token });
    expect(refreshed.error).not.toBeNull();
    // 認証サーバーに問い合わせる確認（getUser。アプリが使う方法）でも拒否される
    const me = await publicClient().auth.getUser(access_token);
    expect(me.error).not.toBeNull();
    expect(me.data.user).toBeNull();
  });
});
