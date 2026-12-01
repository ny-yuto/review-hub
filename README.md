# Review Hub

AIエージェントの成果物を「1論点1カード」に分けてスマホでスワイプ承認し、判定をJSONでエージェントに返す個人用レビューハブ。

Cloudflare Worker 1つで、API、リモートMCPサーバー、PWA を配信する。

- 仕様: [Review Hub 実装指示書](https://claude.ai/artifact/FzXruLXm48ZShG6peafv5L)
- 設計上の決定と検証結果: [docs/decisions.md](docs/decisions.md)

## 現在の状態

フェーズ0（検証）。認証つきの最小構成で、接続確認用のMCPツール `whoami` と `GET /api/me` だけがある。

| フェーズ | 内容 | 状態 |
| --- | --- | --- |
| 0 | 検証、最小のMCPサーバー | 実装済み。デプロイと実機での接続確認が残っている |
| 1 | D1、サービス層、MCPツール、HTTP API | 未着手 |
| 2 | スワイプUI、PWA | 未着手 |
| 3 | 画像（R2） | 未着手 |
| 4 | スキル、運用 | 未着手 |

## 構成

```
worker/    API、MCPサーバー（Hono）
web/       スマホ向けPWA（Vite + React）
shared/    worker と web で共有する zod スキーマと型
skill/     カードの切り方ルール（フェーズ4）
docs/      設計メモ
```

## 開発

Node.js 22 以上と pnpm が必要。

```sh
pnpm install
cp .dev.vars.example .dev.vars   # ローカル用の認証バイパス
pnpm dev                         # Worker: http://localhost:8787  PWA: http://localhost:5173
```

| コマンド | 内容 |
| --- | --- |
| `pnpm dev` | `wrangler dev` と Vite を同時に起動する |
| `pnpm build` | PWA を `web/dist` にビルドする |
| `pnpm check` | lint、型検査、テストをまとめて実行する |
| `pnpm format` | Biome で整形し、自動修正できる指摘を直す |
| `pnpm deploy` | ビルドして `wrangler deploy` する |

ローカルでは Cloudflare Access を通らないため、`.dev.vars` の `DEV_AUTH_EMAIL` で認証済みとして扱う。このバイパスは localhost へのリクエストでしか効かない。

## デプロイと初期設定

初回だけ、Cloudflare のダッシュボードで以下を行う。

### 1. Worker をデプロイする

Workers Builds でこのリポジトリを接続する（Workers & Pages → Create → Import a repository）。

- ビルドコマンド: `pnpm run build`
- デプロイコマンド: `npx wrangler deploy`
- 本番ブランチ: `main`

以後は `main` への push で自動デプロイされる。手元から出す場合は `pnpm deploy`。

この時点では認証が未設定なので、どのURLも 503 を返す。

### 2. Cloudflare Access で保護する

1. Worker の Settings → Domains & Routes で、`workers.dev` の「Enable Cloudflare Access」を有効にする。
2. 「Manage Cloudflare Access」から Access アプリケーションを開き、ポリシーを「自分のメールアドレスだけ許可」にする。
3. 同じアプリケーションの Advanced settings で **Managed OAuth** を有効にする。動的クライアント登録を有効にし、localhost へのリダイレクトを許可する。Claude のカスタムコネクタのコールバックURLも許可リストに加える。
4. アプリケーションの **AUD タグ** と、Zero Trust の**チームドメイン**（`<team>.cloudflareaccess.com`）を控える。

### 3. シークレットを設定する

```sh
npx wrangler secret put ACCESS_TEAM_DOMAIN   # 例: your-team.cloudflareaccess.com
npx wrangler secret put ACCESS_AUD           # Access アプリケーションの AUD タグ
npx wrangler secret put ALLOWED_EMAIL        # 許可する唯一のメールアドレス
```

ダッシュボードの Settings → Variables and Secrets からでも設定できる。3つとも「Secret」として登録すること（平文の変数は次のデプロイで消える）。

設定後、`https://review-hub.<サブドメイン>.workers.dev/` を開くと Access のログイン画面が出て、ログイン後に自分のメールアドレスが表示される。

### 4. Claude から接続する

MCP サーバーのURLは `https://review-hub.<サブドメイン>.workers.dev/mcp`。

- **Claude アプリ**: 設定 → コネクタ → カスタムコネクタを追加し、上のURLを入力する。
- **Claude Code**:

  ```sh
  claude mcp add --transport http review-hub https://review-hub.<サブドメイン>.workers.dev/mcp
  ```

どちらもブラウザで Access のログインを求められる。接続できたら、`whoami` ツールを呼んで自分のメールアドレスが返ることを確かめる。

## セキュリティ

- 未認証で到達できる経路はない。静的アセットを含むすべてのリクエストで、Worker が Access の JWT（署名、発行者、AUD、メールアドレス）を検証する。
- 認証の設定が欠けている場合は、全リクエストを拒否する。
- シークレットとメールアドレスはリポジトリに置かない。
