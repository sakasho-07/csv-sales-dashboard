// 取り込みの設定（サーバー専用の環境変数から読む。NEXT_PUBLIC_ は付けない）
// - 開発・テストでは、環境変数がなければ暫定値を使う
// - 本番（NODE_ENV=production）では、環境変数がそろっていなければ登録を止める（安全側に倒す）
// ※ 本番の上限値は未確定

export const IMPORT_BUCKET = "csv-imports";

/** 開発・テスト用の暫定値（本番の値ではない） */
const DEV_DEFAULTS = {
  maxPerHour: 30,
  maxConcurrent: 3,
  maxTotalRows: 1_000_000,
  maxFileBytes: 10 * 1024 * 1024, // 10MB（バケットの上限と同じ）
};

/** DB総行数の上限は 9,007,199 行以下（合計が Number の安全な範囲に収まる条件。設計書 5.5） */
const MAX_TOTAL_ROWS_CEILING = 9_007_199;

export type ImportLimits = typeof DEV_DEFAULTS;

export type ImportConfig =
  | { enabled: true; limits: ImportLimits }
  | { enabled: false; reason: string };

function readPositiveInt(name: string, env: NodeJS.ProcessEnv): number | undefined {
  const raw = env[name];
  if (raw === undefined || raw === "") return undefined;
  if (!/^[0-9]+$/.test(raw) || Number(raw) <= 0 || !Number.isSafeInteger(Number(raw))) {
    throw new Error(`環境変数 ${name} は正の整数で設定してください`);
  }
  return Number(raw);
}

/** 登録できるか（閲覧専用モードでないか）と、上限値を返す */
export function getImportConfig(env: NodeJS.ProcessEnv = process.env): ImportConfig {
  const isProduction = env.NODE_ENV === "production";

  // 閲覧専用モード：REGISTRATION_ENABLED が "true" 以外なら登録を止める（開発中は未設定なら許可）
  const flag = env.REGISTRATION_ENABLED;
  const enabled = flag === undefined || flag === "" ? !isProduction : flag === "true";
  if (!enabled) {
    return { enabled: false, reason: "現在は CSV の登録を受け付けていません（閲覧専用モード）" };
  }

  const values = {
    maxPerHour: readPositiveInt("IMPORT_MAX_PER_HOUR", env),
    maxConcurrent: readPositiveInt("IMPORT_MAX_CONCURRENT", env),
    maxTotalRows: readPositiveInt("IMPORT_MAX_TOTAL_ROWS", env),
    maxFileBytes: readPositiveInt("IMPORT_MAX_FILE_BYTES", env),
  };

  if (isProduction && Object.values(values).some((v) => v === undefined)) {
    return { enabled: false, reason: "登録の上限値が設定されていないため、CSV の登録を受け付けていません" };
  }

  const limits: ImportLimits = {
    maxPerHour: values.maxPerHour ?? DEV_DEFAULTS.maxPerHour,
    maxConcurrent: values.maxConcurrent ?? DEV_DEFAULTS.maxConcurrent,
    maxTotalRows: values.maxTotalRows ?? DEV_DEFAULTS.maxTotalRows,
    maxFileBytes: values.maxFileBytes ?? DEV_DEFAULTS.maxFileBytes,
  };
  if (limits.maxTotalRows > MAX_TOTAL_ROWS_CEILING) {
    throw new Error(`IMPORT_MAX_TOTAL_ROWS は ${MAX_TOTAL_ROWS_CEILING} 以下にしてください`);
  }
  return { enabled: true, limits };
}
