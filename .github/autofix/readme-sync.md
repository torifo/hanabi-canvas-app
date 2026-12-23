この Vite + TypeScript 製の PWA（花火と心模様 / Hanabi Canvas）の README.md を、実際の実装に合わせて直してください。このリポジトリは公開されています。

## やること

README.md の記述と実装を突き合わせ、**食い違っている所だけ**を直す。

とくに次が古くなりやすいので必ず確かめる:

- 「ローカルで起動する」「検証」「配布ビルド」のコマンド → `package.json` と `server/package.json` の `scripts`
- 推奨の Node.js の版 → `.github/workflows/*.yml` の `node-version` と `server/Dockerfile` の `FROM`
- 環境変数 → `.env.example`、`server/deploy/realtime.env.example`、`src/` の `import.meta.env`、`server/` の `process.env`
- 「ディレクトリ構成」 → 実際のトップレベルのフォルダと `src/` の下のフォルダ・ファイル
- 「技術構成」 → `package.json` と `server/package.json` の依存
- README からのリンク（`docs/`・`server/deploy/`・`deploy/` の文書）が実在するか

## 守ること

- 直すのは `README.md` だけ。ほかのファイルは変更しない
- README の今の構成・見出し（✦ 付き）・日本語の調子は保つ。書き直さず、ずれている箇所だけ直す
- 「こんな時に」「コンセプト」「プライバシー」の文章は、実装と矛盾する所が無い限り触らない
- 「対応環境」の「現在の状態」の言い方や、どの環境を配るかの方針は変えない（持ち主が決めること）。コードやファイルが消えている場合だけ直す
- 「License」の節は一字も変えない
- 実装に無い機能を書かない。コードで確かめられたことだけ書く
- 公開されている文書なので、住所・町名・店・沿線など場所の手がかり、個人の情報、秘密の値、内部のホスト名を書き足さない（今ある本番の URL はそのままでよい）
- 直す所が無ければ、何も編集せずに終える
