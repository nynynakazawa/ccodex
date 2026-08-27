# CCodex ローカル構成メモ（nynynakazawa フォーク）

upstream: [gkorepanov/ccodex](https://github.com/gkorepanov/ccodex) — MIT。
このフォークは upstream に**2つの修正**を足しただけのもの。実機で踏んだ不具合と、その直し方を再現できる形で残してある。

検証環境:

| | |
|---|---|
| macOS | 26.5.2 (arm64) |
| Codex デスクトップアプリ | 26.820.60940（同梱 codex-cli 0.150.0-alpha.8） |
| CCodex | 0.4.18 |
| codex-cli（CCodex 同梱） | 0.146.0 |
| Node | 22.22.0 |
| Claude Code | 2.1.219 |

---

## 1. すぐ試す

```sh
# 1) upstream の手順どおり CCodex を入れる
curl -fsSL https://github.com/gkorepanov/ccodex/releases/latest/download/install.sh | sh

# 2) config.toml の修正（必須）
./local-setup/apply-config-fix.sh

# 3) npm 版の dist にパッチ（ソースからビルドしないなら必須）
./local-setup/apply-dist-patches.sh
```

このフォークをソースからビルドする場合、3) は不要（`src/` に取り込み済み）。

```sh
npm install
npm run build
```

---

## 2. 修正その1 — `invalid transport in mcp_servers.codex_app`

### 症状

Codex デスクトップアプリで過去のチャットを開くと、こう出て開けない。

```
ChatGPT は config.toml を読み込めないため、このスレッドを再開できません。
config.toml を修正してください: invalid transport in `mcp_servers.codex_app`
```

### 原因

デスクトップアプリは、スレッドを開くたびに `thread/resume` の `params.config` で
**`mcp_servers.codex_app.enabled_tools` だけ**を部分上書きとして送ってくる。

- アプリが**自分で起動する** app-server には、起動時の argv に
  `-c mcp_servers.codex_app={command=…, args=…, env=…}` という**本体定義**が渡る。
  だから部分上書きはそこにマージされて問題ない。
- ところが **CCodex が別に立てる常駐 app-server**（remote control 用、
  `~/.codex/app-server-daemon/`）には本体定義が渡らない。

結果、`mcp_servers.codex_app` が `enabled_tools` だけの断片テーブルになる。
`command` も `url` も無いので codex は transport を決められず、**設定の読み込みごと失敗する**。
codex 0.146 / 0.147 の両方で再現するので、バージョン差ではない。

### 直し方

`~/.codex/config.toml` に受け皿となる本体定義を置く。`apply-config-fix.sh` がこれを書く。

```toml
[mcp_servers.codex_app]
command = "/Applications/ChatGPT.app/Contents/Resources/plugins/openai-bundled/plugins/codex-app-tools/scripts/launch_codex_app_tools_mcp"
args = ["./server.mjs"]
cwd = "/Applications/ChatGPT.app/Contents/Resources/plugins/openai-bundled/plugins/codex-app-tools"
enabled = false
```

`enabled = false` なので、ここからは何も起動しない。ツールが実際に要る場所ではアプリが
`-c` で完全な定義を渡してくるし、**CLI 上書きは config.toml より優先される**ので
アプリ側の codex_app ツールは壊れない。

アプリが `Codex.app` の環境では `command` / `cwd` のパスがそちらになる。スクリプトは
`ChatGPT.app` と `Codex.app` の両方を見る。

### 確認

```sh
# 修正前は config 読み込み失敗、修正後は "config loaded"
codex -c 'mcp_servers.codex_app.enabled_tools=["fork_thread"]' doctor

# アプリ形式の全体上書きが勝つことの確認（command が上書き側になる）
codex -c 'mcp_servers.codex_app={"command"="/bin/echo","enabled"=true}' \
      -c 'mcp_servers.codex_app.enabled_tools=["fork_thread"]' \
      mcp get codex_app
```

---

## 3. 修正その2 — paginated スレッドの履歴が読めない

### 症状

新しめの stock app-server は、履歴が paginated 形式で保存されたスレッドに対して
`thread/read(includeTurns=true)` を拒否する。

```
paginated threads do not support thread/read(includeTurns=true)
```

CCodex 0.4.18 にはこのフォールバックが無いので、該当するチャットが開けない。

### 直し方

`thread/read(includeTurns=true)` が上のエラーで落ちたら、同じ履歴を
`thread/turns/list` + `thread/items/list` のページングで組み立て直す。

このフォークでの変更点:

- `src/handoff/service.ts` — `readStockThreadWithTurns()` / `listStockThreadTurns()` を追加し、
  `thread/read(includeTurns=true)` を叩いていた 9 箇所を差し替え
- `src/gateway/clientConnection.ts` — 既にある「turns 無しで読み直す」フォールバックの
  許容エラー一覧に、このメッセージを追加

npm 版の `dist/` にそのまま当てられる差分は `local-setup/patches/` にある。

### 確認

```sh
npm run check   # tsc --noEmit + アーキテクチャ検査 + 公開ツリー検査
npx vitest run --config config/vitest.config.ts   # 817 passed
```

> `tests/claude/shellErrorOwnership.test.ts` の
> "does not spawn a command when the supervisor receives kill before start" は
> タイミング依存で稀に落ちる。上の変更とは無関係（単体でも upstream でも再現する）。

---

## 4. 踏んだ落とし穴

### `launchctl submit` の修復スクリプトは永久ループになる

上の不具合を直そうとして書いた一回きりの修復スクリプトを `launchctl submit` で
デタッチ実行すると、**KeepAlive 相当になって永久に再起動し続ける**。

実際に起きたこと（10 秒周期）:

1. `thread_history_1.sqlite` を 6 MB ずつ `~/.codex/*.pre-ordinal-repair-*.bak` にコピー（110 個・652 MB 蓄積）
2. 対象スレッドの `thread_history_projection_state` / `thread_items` / `thread_turns` を DELETE
3. その DB を開いている CCodex の stock app-server を SIGTERM

つまり、チャットを開こうとして app-server が DB を開いた数秒後に殺される。
**元の不具合とは別物なのに、症状が完全に同じに見える。**

`launchctl submit` したジョブは `~/Library/LaunchAgents` に plist が無いので `ls` では見つからない。

```sh
./local-setup/check-runaway-repair-jobs.sh   # 検出（読み取りのみ）
launchctl list | grep -v com.apple          # 手で見るなら
launchctl print gui/$(id -u)/<label>        # program / runs / last exit code
launchctl remove <label>                    # 削除
```

一回だけ動かしたいなら `nohup … &` にする。`submit` したなら手順に `launchctl remove` まで含める。

### `models_cache.json` のバージョン差（実害小）

`~/.codex/models_cache.json` はアプリ同梱の新しい codex が書くので、CCodex 同梱の
0.146 が読めずに繰り返しこう出る。

```
failed to load models cache: missing field `base_instructions`
```

オンライン再取得にフォールバックするので致命的ではない。`~/.codex` を複数バージョンの
codex が共有する構成の宿命。

### リモートホストのピン留めスレッドが混ざる

Remote Control で別マシンに繋いでピン留めすると、その thread id が
`~/.codex/.codex-global-state.json` の `pinned-thread-ids` に入る。ローカルには実体が無いので、
そのスレッドだけ `thread not loaded: <id>` で開けない。CCodex とは無関係。
アプリ側でピン留めを外すのが確実（アプリ起動中に JSON を書き換えても上書きされる）。

---

## 5. 調査の足がかり

| 見る場所 | 中身 |
|---|---|
| `~/.ccodex/state/rpc.jsonl` | デスクトップアプリ ↔ CCodex の全 JSON-RPC フレーム。`grep -F 'invalid transport'` や `thread/resume` の `params.config` を見るのが速い。巨大なので `grep -F`（正規表現だと ugrep が complexity limit で落ちる） |
| `~/.codex/logs_2.sqlite` | codex 本体のログ。実メッセージは `feedback_log_body` の**末尾**にあるので `substr(feedback_log_body,-200)` で見る |
| `~/.ccodex/state/app-server.stderr.log` 相当（`~/.codex/app-server-daemon/app-server.stderr.log`） | 常駐 app-server の起動・接続ログ、バージョン整合 |
| `ccodex doctor` | node / relay / codex / claude のバージョンと認証状態 |

gateway が返したエラーだけ拾うならこれが早い。

```sh
grep -F '"error":{"code":' ~/.ccodex/state/rpc.jsonl |
  grep -o '"message":"[^"]*"' | sort | uniq -c | sort -rn
```
