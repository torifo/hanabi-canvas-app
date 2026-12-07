# 音素材の出典

`public/audio/` の 5 本は、Freesound の CC0（パブリックドメイン）の録音から作った。クレジットは不要だが、画面右下に「音: Freesound の素材 (CC0)」と出している。

| ファイル | 元の音 | 作者 | ライセンス | 加工 |
| :--- | :--- | :--- | :--- | :--- |
| `crackle-loop.wav` | [Sparkler.aif](https://freesound.org/people/Ned%20Bouhalassa/sounds/8320/) | Ned Bouhalassa | CC0 | 25.0 秒から 8 秒、110Hz 以下を落とす |
| `waves-loop.wav` | [Gentle Waves - Quiet Beach](https://freesound.org/people/amholma/sounds/376795/) | amholma | CC0 | 89.0 秒から 8 秒 |
| `rain-loop.wav` | [Rain_01.wav](https://freesound.org/people/Q.K./sounds/56306/) | Q.K. | CC0 | 7.75 秒から 8 秒、110Hz 以下を落とす |
| `insects-loop.wav` | [Cricket on Summer Night (binaural)](https://freesound.org/people/hargissssound/sounds/319372/) | hargissssound | CC0 | 100.2 秒から 8 秒、110Hz 以下を落とす |
| `sparkle.wav` | [firework_rocket_ignition.ogg](https://freesound.org/people/derplayer/sounds/587173/) | derplayer | CC0 | 鳴り始めから 1.3 秒、終わり 0.25 秒をフェード |

- 2026-12-07 に各ページでライセンスを確かめ、試聴用の HQ プレビュー（mp3）から作った。
- ループは 22.05kHz・モノラル・16bit・ちょうど 8 秒。録音の中から音量の揺れがいちばん小さい区間を選び、末尾の続き 0.5 秒を先頭へ等パワーで重ねて継ぎ目をなくした（`scripts/verify-audio-assets.mjs` の検査を通る形）。
- 虫は日本の虫の CC0 が見つからなかったため、米国の郊外で録られたコオロギを使っている。
- `npm run audio:generate` は以前の合成音を作るスクリプトで、走らせるとこの 5 本を上書きする。
