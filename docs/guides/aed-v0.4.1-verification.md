# AED Translator V0.4.1 Windows 测试版

应用基于 Sokuji v0.52.0。解压整个目录后运行 `AED Translator.exe`。沿用原有 Windows 配置目录。第一次打开时即可进入「文本翻译」，配置百炼可在文字页的翻译设置里打开「账号与密钥」。

## 文本翻译

- 输入或粘贴文字，选择目标语言，点击「翻译」或按 Ctrl+Enter。Enter 换行，中文或日文输入法选词期间的按键不会提交。默认自动识别原文并译为中文。百炼默认模型为 `qwen-mt-flash`。
- 可在会中切页，返回原来的会议或面对面会话。文字请求独立于会议音频和字幕。译文可单独复制，也可和原文一起复制。
- 输入内容和未保存的译文仅在当前应用进程内作为草稿。点击「保存」后，可以在「历史 → 文本翻译」查阅、检索或放入回收站。V0.4.1 首次打开历史时会升级本地历史数据库；旧版遇到较新的数据库会提示升级。
- 月度用量按账户路线、模型和活动汇总。未返回用量的服务显示未知。普通百炼共享端点与公司专属工作空间分别使用各自配置的凭据。官方 OpenAI 与内网 OpenAI 兼容服务可单独选择。
- 附带的 `AED-Teams-Live.cmd` 和 `AED-Audio-Report.cmd` 用于原有会议诊断。文字调用可使用仓库提供的 [Sokuji Agent 命令](https://github.com/Wumou-boy/sokuji/blob/main/docs/guides/agent-control.md)，本版新增 `mode text`、`text translate --stdin`、`text status`、`text result` 和 `text cancel`。

## 实测记录

2026-12-01，在 Windows x64 使用独立临时配置和个人百炼北京共享端点，只发送下列合成样本。

| 原文 | 百炼实际译文 | 输入 / 输出 Tokens |
| --- | --- | --- |
| 明日の午前10時に、IMX728のゲインを6 dBに設定してください。 | 请于明日上午10点将IMX728的增益设置为6 dB。 | 54 / 21 |
| Bitte stellen Sie die Verstärkung des IMX728 morgen um 10 Uhr auf 6 dB ein. | 请于明天上午10点将IMX728的增益设置为6 dB。 | 58 / 21 |

Windows 成品完成了原文提交、流式请求、译文显示、手动保存和历史详情回读。两次请求的语音会话均为空闲。干净配置启动时，OpenAI、个人百炼、公司工作空间凭据三项检查均为空。直接打开文字页以及切页保留草稿通过验证。

OpenAI 兼容路线使用本机模拟服务验证。Windows 成品向配置的地址发送一条用户原文，显示服务返回的 17 / 8 Tokens；原译文复制、用量账本、手动保存和详情回读均吻合。官方 OpenAI 和公司内网的真实端点未在此轮调用。

针对文字翻译、历史、计量、服务、界面和本地 Agent 的回归共 74 个文件、1,476 项通过，其中包括文字页打开账户设置的路由。运行中的会议与面对面会话切页采用组件回归覆盖。此次未举行真人 Teams 会议。仓库全量 TypeScript 检查仍有与 V0.4.0 同样的 89 个诊断，按文件、诊断码和消息比较无新增。

## 翻译项目参考

| 方向 | 观察与后续设计 |
| --- | --- |
| 文字 | NextAI Translator 提供流式显示和一键复制。AED 的文字页也让人可以边读边等，并在完成后复制原文与译文。工程段落中的型号、数值与单位作为回归样本。[NextAI Translator](https://github.com/nextai-translator/nextai-translator#features) |
| 截图 | Pot 将区域截图、OCR 与翻译拆开，并接入 Windows 的系统 OCR。建议先支持粘贴截图和框选，本机识别后将可编辑的原文放进同一个文字页，仅在用户点击翻译时发送文字。Windows OCR 语言包和日文小字号是首轮验证重点。Pot 仓库已归档，许可证为 GPL-3.0。[Pot](https://github.com/pot-app/pot-desktop) |
| 文件 | DOCX 可以按段落、表格单元格抽取并回写，原件另存。先验证样式、超链接、页眉页脚和技术单位。PDF 另行验证双栏、公式、表格和译文溢出；适合做成按需组件，办公本可以继续使用轻量文字入口。[Open XML SDK](https://github.com/dotnet/Open-XML-SDK) · [PDFMathTranslate](https://github.com/PDFMathTranslate/PDFMathTranslate) |

截图和文件属于后续设计。此包交付文字翻译，沿用现有桌面应用和音频组件。
