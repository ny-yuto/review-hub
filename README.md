# Review Hub

AIエージェントの成果物を「1論点1カード」に分けてスマホでスワイプ承認し、判定をJSONでエージェントに返す個人用レビューハブ。

Cloudflare Worker 1つで、API、リモートMCPサーバー、PWA を配信する。

- 仕様: [Review Hub 実装指示書](https://claude.ai/artifact/FzXruLXm48ZShG6peafv5L)
- 設計上の決定と検証結果: [docs/decisions.md](docs/decisions.md)

## 現在の状態

フェーズ4まで実装済み。エージェントは MCP でカードを投稿し、スマホでスワイプして判定し、エージェントが判定を取得できる。カードはテキスト、HTML、画像（before / after の比較つき）。カードの切り方は [skill/SKILL.md](skill/SKILL.md) にまとめてある。

フェーズ4の後に、次の2つを加えた。

- **どのカードにも画像を付けられる**: テキストやHTMLのカードにも、実際の画面のスクリーンショットを添付できる（1カード6枚まで、キャプションつき）。画像のカードにも Markdown の説明を書ける。スマホでは画像をタップすると全画面で拡大できる。
- **説明し直し**: カードの説明が分かりにくいときに、内容の可否とは別に「説明し直し」を依頼できる。エージェントは `update_card` で同じカードを書き直し、同じバッチでもう一度判定できる。

| フェーズ | 内容 | 状態 |
| --- | --- | --- |
| 0 | 検証、最小のMCPサーバー | 実装済み。Claude のコネクタから認証つきで接続できることを確認した |
| 1 | D1、サービス層、MCPツール、HTTP API | 実装済み |
| 2 | スワイプUI、PWA | 実装済み。スマホの実機での確認が残っている |
| 3 | 画像（R2） | 実装済み。本番へのデプロイと実機での確認が残っている |
| 4 | スキル、運用 | 実装済み。別のリポジトリのセッションでの通し確認が残っている |

## 構成

```
worker/    API、MCPサーバー（Hono）、D1 マイグレーション
web/       スマホ向けPWA（Vite + React）
shared/    worker と web で共有する zod スキーマと型
skill/     カードの切り方ルール（SKILL.md）
scripts/   PWA のアイコンを生成するスクリプト
docs/      設計メモ
```

## 開発

Node.js 22 以上と pnpm が必要。

```sh
pnpm install
cp .dev.vars.example .dev.vars   # ローカル用の認証バイパス
pnpm db:migrate:local            # ローカルの D1 にマイグレーションを当てる
pnpm dev                         # Worker: http://localhost:8787  PWA: http://localhost:5173
```

| コマンド | 内容 |
| --- | --- |
| `pnpm dev` | PWA を一度ビルドしてから、`wrangler dev` と Vite を同時に起動する |
| `pnpm build` | PWA を `web/dist` にビルドする |
| `pnpm check` | lint、型検査、テストをまとめて実行する |
| `pnpm format` | Biome で整形し、自動修正できる指摘を直す |
| `pnpm db:migrate:local` | ローカルの D1 にマイグレーションを当てる |
| `pnpm db:migrate:remote` | 本番の D1 にマイグレーションを当てる |
| `pnpm deploy` | ビルドして `wrangler deploy` し、本番の D1 にマイグレーションを当てる |

ローカルでは Cloudflare Access を通らないため、`.dev.vars` の `DEV_AUTH_EMAIL` で認証済みとして扱う。このバイパスは localhost へのリクエストでしか効かない。

## デプロイと初期設定

初回だけ、Cloudflare のダッシュボードで以下を行う。

### 1. Worker をデプロイする

Workers Builds でこのリポジトリを接続する（Workers & Pages → Create → Import a repository）。

- ビルドコマンド: `pnpm run build`
- デプロイコマンド: `npx wrangler deploy && npx wrangler d1 migrations apply DB --remote`
- 本番ブランチ: `main`

以後は `main` への push で自動デプロイされる。手元から出す場合は `pnpm deploy`。

D1 データベース（`review-hub`）と R2 バケット（`review-hub-images`）は、初回のデプロイで自動的に作られる。R2 を使うには、あらかじめダッシュボードの R2 のページで R2 を有効にしておく（無料枠で足りるが、支払い方法の登録が必要）。マイグレーションの適用がデータベースを見つけられずに失敗する場合は、ダッシュボードで D1 の ID を確認し、`wrangler.jsonc` の `d1_databases` に `database_id` を書き足す。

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

## スキルを配布する

カードの切り方のルールは [skill/SKILL.md](skill/SKILL.md) にある。このリポジトリを正とし、変更したら配布先も更新する。
ツールの説明文にも要点は入れてあるが、スキルを読ませたほうがカードの質が揃う。

### Claude Code（各リポジトリのセッション）

ユーザー単位のスキル置き場に置くと、どのリポジトリのセッションからも使える。

```sh
mkdir -p ~/.claude/skills/review-hub
ln -sf "$(pwd)/skill/SKILL.md" ~/.claude/skills/review-hub/SKILL.md
```

シンボリックリンクにしておけば、このリポジトリを `git pull` するだけで更新される。リンクを使えない環境ではコピーする。

### Claude アプリ（デスクトップ、Web、スマホ）

1. `skill` フォルダーを zip にする。フォルダー名がスキル名になるので、`review-hub` という名前にしてから固める。

   ```sh
   mkdir -p /tmp/review-hub && cp skill/SKILL.md /tmp/review-hub/ && (cd /tmp && zip -r review-hub-skill.zip review-hub)
   ```

2. Claude の設定のスキルの画面で、この zip をアップロードして有効にする。

SKILL.md を変えたら、zip を作り直してアップロードし直す。

### クラウド環境のセッション

クラウド環境には手元の `~/.claude/skills` がない。Claude アプリに登録したスキルと、カスタムコネクタの両方が、そのセッションで有効になっていることを確かめる。

## 運用

### 保持期間

全カードの判定が終わってから30日を過ぎたバッチは、カードと画像ごと自動で削除される。Cron Trigger が毎日 18:17 UTC（日本時間 3:17）に実行する。

- 日数は `wrangler.jsonc` の `vars.RETENTION_DAYS` で変える。
- 未判定のカードが残っているバッチは、古くても削除しない。
- 削除の結果は Worker のログに出る（ダッシュボードの Observability で見られる）。

### デプロイ先のアカウント

wrangler から複数のアカウントが見える場合、手元からのデプロイではアカウントを指定する。

```sh
CLOUDFLARE_ACCOUNT_ID=<アカウントID> pnpm deploy
```

## スマホでの使い方

`https://review-hub.<サブドメイン>.workers.dev/` を開くとバッチ一覧が出る。バッチを選ぶと、未判定のカードが順に出る。

| 操作 | 判定 |
| --- | --- |
| 右スワイプ、または「承認」 | 承認。確認なしで次のカードへ進む |
| 左スワイプ、または「差し戻し」 | 差し戻し。理由（複数選択可）と指示を入力するシートが開く |
| 見出し部分を上スワイプ、または「スキップ」 | スキップ |
| 「内容が分かりにくい・説明し直しを依頼」 | 説明し直し。分かりにくい点（複数選択可）とメモを入力するシートが開く |
| 「戻る」 | 直前の判定を取り消す |

- 本文は縦にスクロールできる。横の動きだけがスワイプ判定になる。本文がスクロールしないカードでは、本文の上でも上スワイプが効く。
- 画像だけのカードは、その場でピンチかダブルタップで拡大できる。拡大中はドラッグで動かせ、スワイプ判定は効かない（「等倍に戻す」で解除）。変更前の画像があれば、タブで切り替えて見比べられる。
- 本文に添えられた画像は、タップすると全画面で開く。ピンチかダブルタップで拡大でき、複数枚あれば ‹ › か横に払って切り替える。「閉じる」か Esc で戻る。
- 「説明し直し」は、内容の良し悪しを判断する前に、カードの説明そのものが分かりにくいときに使う。エージェントはコードを変えずにカードを書き直し、同じバッチに「まとめ直し済み」として戻ってくる。
- HTMLカードは、既定では中身に触れない（スクロールとスワイプを優先するため）。中のボタンなどを試すときは「中身を操作」を押す。
- 途中で閉じても、次に開くと続きのカードから始まる。
- 全カードを判定すると、結果、バッチ全体へのメモ欄、判定JSONのコピーボタンが出る。「説明し直し」のカードがあれば、セッションで「レビュー反映して」と伝えると、書き直されたカードが同じバッチに戻ってくる。
- iOS は Safari の共有メニュー、Android は Chrome のメニューから「ホーム画面に追加」できる。

PC では矢印キー（→ 承認、← 差し戻し、↑ スキップ、↓ または ? で説明し直し）と Backspace（取り消し）でも操作できる。

## MCP ツール

| ツール | 内容 |
| --- | --- |
| `submit_cards` | バッチを作ってカードを登録する。`batch_id`、レビュー画面のURL、各カードの `card_id` を返す |
| `get_decisions` | 判定JSONを返す。`batch_id` を省略すると、その `repo` の未取得バッチのうち最新を返す。説明し直しのカードは、書き直しに必要な中身ごと `clarify` に入る |
| `list_batches` | バッチの一覧と、状態ごとのカード件数を返す |
| `add_card_image` | カード（`kind` は問わない）に画像を1枚付ける。`slot` は `after`（表示する本体）、`before`（変更前）、`attachment`（補足。1カード6枚まで、`caption` つき）。1枚500KBまで |
| `update_card` | 投稿済みのカードを同じバッチの中で書き直す（説明し直しへの対応）。判定を消して未判定に戻し、`revision` を1つ増やす。`revision_note` はスマホに表示される。`clear_images` で画像をすべて消せる |
| `whoami` | 接続確認用 |

## HTTP API

| メソッドとパス | 内容 |
| --- | --- |
| `GET /api/batches?status=&repo=&limit=` | バッチ一覧。未判定のあるバッチが先 |
| `GET /api/batches/:id` | バッチとカード全件 |
| `POST /api/cards/:id/decision` | 判定を保存する（冪等） |
| `POST /api/cards/:id/undo` | 判定を未判定に戻す |
| `PUT /api/batches/:id/note` | バッチ全体へのメモを保存する |
| `GET /api/batches/:id/export` | 判定JSON。状態は変えない |
| `GET /api/images/:key` | カードの画像。R2 のバケットは非公開で、この経路からだけ取れる |
| `GET /api/cards/:id/frame` | HTMLカードの本文を、外部通信を禁止する CSP つきで返す |
| `GET /api/me` | サインイン中のメールアドレス |

## セキュリティ

- 未認証で到達できる経路はない。静的アセットを含むすべてのリクエストで、Worker が Access の JWT（署名、発行者、AUD、メールアドレス）を検証する。
- 認証の設定が欠けている場合は、全リクエストを拒否する。
- シークレットとメールアドレスはリポジトリに置かない。
- HTMLカードはエージェントが生成した信頼できない入力として扱う。フレームの応答に CSP を付け、外部への通信を禁止し、`sandbox` で別オリジン扱いにする。
