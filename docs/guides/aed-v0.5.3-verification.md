# AED Translator V0.5.3 · Windows x64

## 词表与背景

在设置里打开「词表与背景」可以导入或导出 UTF-8 CSV。文件保存原词、译名、译名的目标语言和常见误听。空词表可以导出仅有表头的模板。

## 用本地智能体打开词表

已安装项目命令行工具的电脑可以用下面两条命令打开设置并查询当前页面。第二条只读取导航状态。

```powershell
sokuji-agent settings open words
sokuji-agent settings status
```

Windows 上用 `AED Translator.exe --agent-control` 开启本次运行的控制接口。如果 AED 已经在运行，从原目录再启动一次带该参数的同一可执行文件，即可接入原来的窗口。首次安装的用户可先完成初始设置，或用 `sokuji-agent mode text` 进入文字翻译。

## 从文件导入和导出

```powershell
sokuji-agent glossary import team.csv
sokuji-agent glossary import team.csv --apply
sokuji-agent glossary export team-copy.csv
```

第一条预览新增、更新和已有词条的数量。第二条把词条合并到当前用户的词表。第三条写入一个新的 CSV 文件。会议期间可预览和导出，结束后可写入。图形界面与命令行使用同一份词表和合并规则。命令行工具及其余设置分类见仓库中的 `docs/guides/agent-control.md`。

包内附有 `AED-Teams-Live.cmd` 和 `AED-Audio-Report.cmd` 两个音频诊断工具。上游 Sokuji 基线为 v0.52.0。
