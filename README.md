# TTS Enhancer 宣传页（静态源码）

![check](https://github.com/sch-chun/tts-enhancer-promo/actions/workflows/check.yml/badge.svg)

AstrBot 插件 **TTS Enhancer** 的 156 秒宣传片配套页面。纯静态，无构建步骤，
`index.html` 直接加载 `film.js` / `film.css`，音频走相对路径 `audio/`。

这个目录只用于**代码存档**，不依赖 GitHub Pages；放在任何静态服务器上都能跑。

## 本地预览

```bash
python -m http.server 8080
# 打开 http://127.0.0.1:8080/
```

- 正常浏览：打开即自动播放（浏览器拦截自动播放时会提示点击）
- 影院模式：`?render=1`，隐藏所有 UI，只剩 1600×900 画面
- 定格某帧：`?render=1&t=122000`（毫秒）
- 手机端：竖屏会提示横屏全屏观看；横屏下顶栏和页脚自动收起，画面尽量占满

## 内容

- `index.html` —— 9 个场景：片头 / BEFORE / AFTER / PROVIDERS / FREE MODELS / 原理 / 声音场景 / Studio / 片尾
- `film.js` —— 时间轴引擎：`buildTimeline()` / `render(t)` / `scheduleAudio()` / 手动试听 / 纯 Web Audio 8bit BGM
- `film.css` —— 动效层
- `styles.css` —— 纸感主题与手机端 `@media` 适配
- `assets/logo.png`、`assets/og.jpg` —— 站标与 1200×630 分享图
- `assets/favicon.ico`、`assets/favicon-32.png`、`assets/apple-touch-icon.png` —— 浏览器标签页与 iOS 主屏图标
- `audio/` —— 12 段人声样例；BGM 由 `film.js` 实时合成，不再附带音频文件

## 分享与缓存

- 页面带 Open Graph / Twitter Card 元信息，分享图固定为 `assets/og.jpg`。
- 人声请求带版本号（`?v=2.0.1`），并走正常 HTTP 缓存，不再用 `cache: 'no-store'`；
  换人声时同步改 `film.js` 里的 `AUDIO_V` 即可。
- BGM 不读文件：`bgmStepAt()` 按 100 BPM、Am–F–C–G 八小节循环现场合成，方波/三角波/噪声全部来自 Web Audio。

## 检查

GitHub Actions 在每次 push / PR 时跑 `.github/workflows/check.yml`：

- `node --check film.js` 检查语法；
- `scripts/check_site.py` 检查页面引用的本地资源、`film.js` 里的音频清单、OG 元信息、
  初始时间码与场景数、LICENSE 与手机端样式是否齐全。

本地也可以直接跑：

```bash
python3 scripts/check_site.py
```

## 许可

- 代码（HTML / CSS / JS / 脚本）采用 **MIT License**，见 `LICENSE`。
- `audio/` 下的样例音频仅用于演示，**不在 MIT 许可范围内**，请勿单独提取、再分发或商用；
  详见 `audio/README.md` 与 `NOTICE`。

## 说明

- 时间轴总长 156.09s；声音场景用的是百炼 `qwen-audio-3.1-tts-next` 一次生成的台词 + 音效 + 环境音。
- 页面里的人声都是各 TTS 供应商生成的真实样例，仅用于演示。
- 片尾信息对应插件 v2.0.0（AstrBot ≥ 4.30.0 / Python ≥ 3.12 / 13 个适配器）。
- 未包含：渲染帧、成片、试听页、旧音频备份。`bgm-chiptune.py` 只用于成片离线混音，网页端不依赖它。
