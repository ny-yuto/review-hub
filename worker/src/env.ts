export interface Bindings {
  ASSETS: Fetcher;
  DB: D1Database;
  /** カードの画像（スクリーンショット）。非公開のバケットで、/api/images/:key 経由でだけ返す */
  IMAGES: R2Bucket;
  /** 完了したバッチと画像を保持する日数。wrangler.jsonc の vars で設定する */
  RETENTION_DAYS?: string;
  /** Cloudflare Access のチームドメイン。例: your-team.cloudflareaccess.com */
  ACCESS_TEAM_DOMAIN?: string;
  /** Access アプリケーションの AUD タグ */
  ACCESS_AUD?: string;
  /** 許可する唯一の利用者のメールアドレス */
  ALLOWED_EMAIL?: string;
  /** ローカル開発専用。localhost でのみ有効な認証バイパス */
  DEV_AUTH_EMAIL?: string;
}

export interface Variables {
  email: string;
}

export type AppEnv = { Bindings: Bindings; Variables: Variables };
