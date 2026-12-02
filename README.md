# TTS Enhancer 宣传页（静态源码）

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

## 内容

- `index.html` —— 9 个场景：片头 / BEFORE / AFTER / PROVIDERS / FREE MODELS / 原理 / 声音场景 / Studio / 片尾
- `film.js` —— 时间轴引擎：`buildTimeline()` / `render(t)` / `scheduleAudio()` / 手动试听 / BGM 开关
- `film.css` —— 动效层
- `styles.css` —— 纸感主题
- `assets/logo.png`
- `audio/` —— 12 段人声 + 8bit 循环垫乐（页面实际使用的全部音频）

## 说明

- 时间轴总长 156.09s；声音场景用的是百炼 `qwen-audio-3.1-tts-next` 一次生成的台词 + 音效 + 环境音。
- 页面里所有音频都是各 TTS 供应商生成的真实样例，仅用于演示。
- 片尾信息对应插件 v2.0.0（AstrBot ≥ 4.30.0 / Python ≥ 3.12 / 13 个适配器）。
- 未包含：渲染帧、成片、试听页、旧音频备份和 BGM 生成脚本。
