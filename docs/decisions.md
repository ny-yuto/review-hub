# 設計上の決定と検証結果

実装指示書（[Review Hub 実装指示書](https://claude.ai/artifact/FzXruLXm48ZShG6peafv5L)）9章の確認事項と、実装中に決めたことの記録。
状態は「確認済み」（公式ドキュメントまたはローカル実行で確かめた）と「未検証」（デプロイ後に実機で確かめる必要がある）を区別する。

最終更新: 2026-12-01（フェーズ3）

## ユーザーに確認したこと

| 項目 | 決定 |
| --- | --- |
| リポジトリ | `ny-yuto/review-hub` |
| Cloudflare アカウント | ny-yuto の個人アカウント |
| 公開ドメイン | 独自ドメインは取らず `workers.dev` を使う |
| Access で許可するメールアドレス | 本人の Gmail アドレス1つだけ。値はリポジトリに置かず、シークレット `ALLOWED_EMAIL` で渡す |
| バッチの保持日数 | 未回答。仮の30日で進める（フェーズ4で設定値にする） |

## 技術検証

### 1. リモートMCPの実装方式（確認済み）

Cloudflare の現行ドキュメント（2026-10-27 更新）とインストールしたパッケージ同梱のドキュメントで確認した。

- `agents/mcp/server` の `createMcpHandler` に、MCP SDK v2（`@modelcontextprotocol/server`）の `McpServer` を返すファクトリー関数を渡す。
- トランスポートは Streamable HTTP のみ。SSE は廃止済み。
- ハンドラーはステートレスで、リクエストごとに新しい `McpServer` を作る。Durable Object もセッションも不要。永続データは D1 などのバインディングに置く。
- 以前の `McpAgent`（Durable Object ベース）は非推奨。使わない。
- `nodejs_compat` フラグが必須。
- `@modelcontextprotocol/server` は `agents` が要求するバージョンと完全一致させる（現在は 2.4.0）。

ローカルの `wrangler dev` と Vitest で、`initialize`、`tools/list`、`tools/call` が通ることを確認した。

### 2. MCPの認証（方式は決定、実機での接続は未検証）

**採用: Cloudflare Access の Managed OAuth。** Worker 側に OAuth サーバーを実装しない。

- `workers.dev` のホスト名全体を1つの Access アプリケーション（セルフホスト）で保護し、Managed OAuth を有効にする。
- ブラウザ（スマホUI）は通常の Access ログインを通る。
- MCP クライアントは、Access が返す `401` と `WWW-Authenticate` から OAuth のエンドポイントを発見し、ブラウザで Access にログインしてトークンを得る。
- どちらの経路でも、Access を通過したリクエストには同じ形式の JWT が `Cf-Access-Jwt-Assertion` ヘッダーで届く。Worker はこの JWT を検証し（署名、発行者、AUD、メールアドレス）、UI・`/api`・`/mcp` を1か所で認証する。
- 許可する利用者は、Access のポリシーと Worker 側の `ALLOWED_EMAIL` の二重で1人に固定する。

選んだ理由:

- 指示書の要件（UI と `/api` は Access、`/mcp` は OAuth、利用者は1人）を、OAuth のコードを1行も書かずに満たせる。認証の実装が少ないほど穴も少ない。
- 認証の入口が Access の1つにまとまり、UI と MCP で別々の仕組みを持たなくて済む。

**確認済み**（2026-12-01、本番）: Claude のカスタムコネクタから Access の Managed OAuth を通って接続し、`whoami` が利用者のメールアドレスを返した。Managed OAuth の「許可されたリダイレクトURI」に `https://claude.ai/api/mcp/auth_callback` を登録し、localhost とループバックのクライアントを許可している。Access のポリシーは、ワンクリックで作られた「Cloudflare account members」（アカウントのメンバーを許可）のまま。利用者の限定は Worker 側の `ALLOWED_EMAIL` と合わせて行っている。

**未検証の点**: Claude Code（`claude mcp add --transport http`）からの接続。localhost へのリダイレクトを使う。

**代替案**（上記が通らなかった場合）: `@cloudflare/workers-oauth-provider` v1 で Worker 上に認可サーバーを立て、サインインを Access for SaaS（OIDC）に委譲する。Cloudflare のドキュメントに手順と見本がある。この場合 `/mcp` だけを Access アプリケーションの対象から外し、Worker 側の OAuth で守る。

### 3. クラウド環境からの到達性（未検証）

デプロイとコネクタ登録の後、Claude のクラウド環境のセッションからツールを呼んで確かめる。
参考: このリポジトリの作業に使ったクラウド環境では、シェルから `developers.cloudflare.com` への直接HTTPが拒否された。ハブへの直接HTTPが通らない前提（MCP コネクタ経由で使う）は妥当。

### 4. ツール入力のサイズ上限（未検証）

`add_card_image` は実装した。上限は指示書どおり1枚500KB（base64 にする前の大きさ）。
MCP SDK のハンドラーはリクエスト本文の上限が既定で 4MiB なので、base64 で500KBの画像（約670KB）はサーバー側の上限には収まる。クライアント（Claude）側で、この大きさの base64 をツールの引数として実用的に送れるかは実測していない。通らなければ上限を下げ、スキルの圧縮手順を強める。

### 5. サンドボックスiframeの挙動（PCでは確認済み、iOS の実機は未検証）

iframe の中のタッチは親ページから見えないため、iframe 内のスクロールと親側のスワイプ判定は、そのままでは両立しない。次の方式にした。

- `/api/cards/:id/frame` の応答の末尾に小さなスクリプトを足し、本文の高さを `postMessage` で親に伝える。親はその高さに iframe を合わせ、iframe の中ではスクロールが起きないようにする。
- iframe には既定で `pointer-events: none` を付け、タッチをすべて親に渡す。縦スクロールは親のスクロール領域が、横スワイプは親の判定処理が受ける。
- カードの中のボタンなどを試したいときだけ、「中身を操作」で iframe にタッチを渡す。

iframe の中からスワイプを親に転送する方式は採らなかった。カード本文は信頼できない入力なので、本文のスクリプトが判定の操作を偽装できる経路を作らないため。親が本文から受け取るのは高さの数値だけで、送信元が該当の iframe であることを確かめ、上限（20000px）で切る。

PC の Chrome では、高さの追従、本文のスクロール、iframe の上でのスワイプ、「中身を操作」を確認した。iOS Safari の実機では未確認。

## 実装中に決めたこと

### 未認証の経路を作らない

- `run_worker_first: true` にして、静的アセットも含めたすべてのリクエストで Worker の認証ミドルウェアを通す。
- 認証の設定（`ACCESS_TEAM_DOMAIN`、`ACCESS_AUD`、`ALLOWED_EMAIL`）が1つでも欠けていれば、全リクエストを 503 で拒否する（フェイルクローズ）。初回デプロイ直後は、シークレットを設定するまで何も表示されない。
- プレビューURL（`preview_urls`）は Access の保護から漏れやすいので無効にする。
- ローカル開発用の認証バイパス（`DEV_AUTH_EMAIL`）は、リクエストのホスト名が localhost のときだけ有効。本番のホスト名では効かないことをテストで確認している。

### バッチの状態と「取得済み」の扱い（フェーズ1）

指示書が定めていない細部を次のように決めた。

- `get_decisions` は、全カードが判定済み（`completed`）のバッチだけを取得済み（`delivered`）にする。未判定が残るバッチは、取得しても `open` のまま。途中で取得済みにすると、残りの判定が「未取得の最新」から漏れるため。
- 取得済みのバッチで判定やバッチ全体のメモが変わったら、`completed`（未判定ができた場合は `open`）に戻す。変更後の判定が次の `get_decisions` で取れるようにするため。同じ判定の再送では状態を変えない。
- 判定JSONには指示書の項目に加えて `branch`、`status`、`pending`（未判定カードの一覧）を入れた。
- `submit_cards` は `batch_id`、URL、件数に加えて各カードの `card_id` を返す。フェーズ3の `add_card_image` で必要になるため。
- 差し戻し以外の判定では `reject_reasons` と `note` を保存しない。
- `kind` と中身の不一致として弾く条件: `html` と `text` で `body` が空、`html` の `body` にタグがない、`image` に `body` がある。
- `context` は JSON で16KBまで、メモは4000文字まで。

### HTMLカードのフレーム（フェーズ1）

`GET /api/cards/:id/frame` の CSP に `sandbox allow-scripts` を入れた。iframe の `sandbox` 属性を付け忘れても、また URL を直接開かれても、本文は別オリジン扱いになり、ハブの Cookie や API に触れられない。

### D1（フェーズ1、本番での動作は未検証）

- `wrangler.jsonc` の D1 バインディングに `database_id` を書かず、初回デプロイ時の自動作成に任せる。wrangler の設定スキーマで `database_id` が任意であること、ローカルと dry-run で動くことは確認した。
- 本番で `wrangler d1 migrations apply DB --remote` が ID なしの設定でデータベースを解決できるかは未検証。失敗する場合は `database_id` を書き足す。

### スワイプUI（フェーズ2）

- スワイプを判定として扱う条件は `web/src/swipe.ts` にまとめた。向きがはっきりしていて（主方向の成分がもう一方の1.4倍以上）、96px 以上動かしたか、36px 以上を 0.55px/ms 以上の速さで払った場合。
- 本文には `touch-action: pan-y` を付け、縦の動きはブラウザのスクロールに任せる。上スワイプ（スキップ）は縦スクロールと区別できないので、見出し部分から始めたときと、本文がスクロールしないときだけ受け付ける。
- 表示するカードは常に「未判定の先頭」。途中で閉じても続きから始まり、取り消したカードはすぐ表示に戻る。
- 判定は画面に先に反映してから保存し、失敗したら元に戻してエラーを出す。
- 「戻る」は、その画面で判定した順に取り消す。開き直した直後は、判定時刻が最も新しいカードを取り消す。
- テキストカードの Markdown は `react-markdown` で React 要素に変換する。生の HTML は描画されず、本文が DOM に直接入ることはない。外部への通信を起こさないよう、画像は描画しない。
- 判定JSONのコピーは、結果画面を開いた時点で取得しておいた内容を書き込む。iOS Safari は、タップの後に通信を挟むとクリップボードへの書き込みを拒否するため。
- ルーターのライブラリは使わず、History API の薄いラッパーにした（画面は2つだけ）。

### 画像（フェーズ3、本番は未検証）

- 画像は R2 の非公開バケット `review-hub-images` に置き、認証済みの `GET /api/images/:key` からだけ返す。
- キーは `<カードID>-<slot>-<ULID>.<拡張子>`。保存のたびに変わるので、応答は長くキャッシュさせる。取得時にはキーの形を正規表現で確かめる。
- 受け付ける形式は PNG、JPEG、WebP、GIF。申告された `mime` を信用せず、先頭のバイト列で形式を確かめる。SVG はスクリプトを含められるので受け付けない。
- 画像を付けられるのは `kind` が `image` のカードだけ。同じ `slot` に送り直すと置き換え、古い画像は消す。
- 画像が届く前の `image` カードは、スマホには「まだ届いていません」と出る。投稿と画像の送信が別の呼び出しなので、この状態は一時的に起きる。
- 拡大はピンチとダブルタップ。片手で使えるよう、ダブルタップでも拡大できるようにした。拡大中はスワイプ判定を止める。計算は `web/src/zoom.ts` にまとめた。
- ピンチは PC では試せないので、実機では未確認。計算はテストで確かめている。

### PWA（フェーズ2、実機は未検証）

- すべての経路が Access の認証を通るので、マニフェストは `crossorigin="use-credentials"` で読ませる。
- iOS のホーム画面用アイコン（`apple-touch-icon`）は `data:` URL で `index.html` に埋め込んだ。iOS はアイコンの取得に Cookie を付けないことがあり、認証つきのURLだと取れないため。認証を外した経路は作らない。
- Android のマニフェスト内のアイコンは通常のURL。インストール時に取得できるかは未検証。
- オフライン対応は不要なので、Service Worker は置いていない。
- アイコンは `scripts/make-icons.mjs` で生成する（依存なし）。

### リポジトリ構成

指示書の構成に `shared/` を加えた。`worker` と `web` で共有する zod スキーマと型を置く。
パッケージは1つ（ルートの `package.json`）にまとめ、ワークスペースには分けていない。個人用の小さなアプリで、分ける利点が手間に見合わないため。

### ツール

| 用途 | 採用 | 備考 |
| --- | --- | --- |
| パッケージ管理 | pnpm 10 | |
| 型検査 | TypeScript 7 | ランタイムの型は `wrangler types` で生成（コミットしない） |
| lint とフォーマット | Biome 2 | |
| テスト | Vitest 4 + `@cloudflare/vitest-plugin` | `@cloudflare/vitest-pool-workers` は 2026-08 に改名されて非推奨。Vitest 5 には未対応 |
| JWT検証 | jose | Cloudflare のドキュメントの見本と同じ |
| フロントのビルド | Vite 8 + React 19 | `web/dist` を Workers の静的アセットとして配信 |

### 指示書との差分

- 指示書は `docs/` に指示書そのものを置くとしているが、現時点ではリンクのみ。原本は Claude のドキュメントにある。
- 指示書はリポジトリを「プライベート（仮）」としているが、現在の `ny-yuto/review-hub` は公開リポジトリ。メールアドレスなどの個人情報はコミットしない方針で進めている。
