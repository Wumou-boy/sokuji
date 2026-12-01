# AED Translator V0.4.4 Windows x64

本版基于 Sokuji v0.52.0。文字翻译页按条目保留已完成的原文和译文；每次成功后输入框应清空并可继续输入。每条翻译可单独复制译文、复制双语内容或保存到本机历史。失败或停止后可重试，失败/空输入不应留下翻译卡片。

## Windows 成品回环验证

收到发布验证启动信号后，先执行 Vite production build，再用 Electron Forge 生成 Windows x64 文件夹。对该成品使用 `out/v044-qa/desktop.cjs` 启动 Electron，并通过本机 `127.0.0.1` 合成 OpenAI-compatible 回环服务返回固定翻译。回环配置、浏览器调试端口和应用数据均放在独立临时目录；启动前检查配置中没有用户凭据。测试不读取、修改或复用用户 profile，不调用个人 API 或外部翻译服务。退出后校验并清理该临时目录。

逐条执行三句无关内容的连续翻译。混用日文、中文、英文输入并在句间切换方向；每次成功后检查：

1. 页面仍只有一个可见的 `textarea`，并且成功后清空、保留焦点，可直接键入下一句或使用系统语音输入。此回环场景检查焦点和键入，不模拟麦克风或验证语音识别。
2. 页面为每条成功结果保留独立 `.written-translation__entry`，其 `.written-translation__entry-original` 和 `.written-translation__entry-result` 与该次请求严格对应。
3. 在不同卡片分别执行“复制译文”“复制双语”“保存”，检查剪贴板内容和本机历史详情对应到所选卡片；历史记录数量及内容不得串卡。
4. 对空输入和停止中的请求检查没有空卡；停止后用同一句重试并成功。验证失败后重试路径时，额外记录该轮回环响应状态。
5. 成功后重复 Ctrl+Enter，不新增网络请求或空卡。观察 1200 px 与窄窗口下焦点、滚动、卡片排列和横向溢出；保存简体中文界面截图。

### 验证结果

| 项目 | 结果 |
| --- | --- |
| Vite build | `npm run build` 成功；Vite 提示 `theme-boot.js` 未设为 module、不能打包，该脚本仍由页面直接载入 |
| Electron Forge | `AED_WINDOWS_PORTABLE=1` 下生成便携版 `AED Translator.exe`；默认模式的 `sokuji.exe` 产物未用于验收 |
| 三句连续回环 | EN→JA、JA→ZH、ZH→EN；本机回环共 5 次请求（含一次停止及同句重试），4 张成功卡。前三次请求体各自包含当条原文，不含其他卡原文或既有译文 |
| 卡片操作与历史 | 第 1 卡复制译文、第 2 卡复制双语、第 4 卡保存；文字翻译历史仅有明确保存的 1 条，详情原文/译文与第 4 卡一致 |
| 空输入、停止重试、重复快捷键 | 停止请求不留卡；同句重试成功；成功后在空编辑器重复 Ctrl+Enter 没有新增请求或卡片 |
| 390×740 焦点/滚动 | 第三次翻译提交前将窗口缩到 390×740；成功后、任何 Playwright 滚动辅助前测得 textarea `top=640, bottom=693`，处于 740 px 视窗内；document/body 宽度均为 390 px，无横向溢出 |
| 相关代码回归 | 9 个相关测试文件、213 项通过；全仓 TypeScript 检查输出与 V0.4.3 的 `types.log` 字节相同，为既有基线问题 |
| ZIP | `out/AED-Translator-V0.4.4-Windows-x64.zip` 含 58 个文件；与 V0.4.3 ZIP 文件清单一致，CRC 校验通过，key 扫描 0 命中；含 `AED-Teams-Live.cmd`、`AED-Audio-Report.cmd` 和本验证说明 |

执行命令：

```powershell
npm run build
$env:AED_WINDOWS_PORTABLE='1'; node 'out/v044-qa/package-current.mjs'
node 'out/v044-qa/written-translation.cjs'
node 'out/v044-qa/package.mjs'
```

截图保存在 `out/v044-qa/`：`v044-zh-three-cards-wide.png`、`v044-zh-three-cards-narrow-viewport.png`、`v044-zh-three-cards-narrow-full.png`。首轮默认 Forge 模式生成的 `sokuji.exe` 目录与最终 ZIP 隔离；验收和 ZIP 只使用便携模式目录。

测试结果只描述本机隔离配置下的 Windows 成品回环。它不表示任何外部翻译服务、个人凭据、会议音频或生产环境已验收。
