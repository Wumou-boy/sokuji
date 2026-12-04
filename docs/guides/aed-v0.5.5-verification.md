# AED Translator V0.5.5 · Windows x64

## 文字与截图翻译

打开「设置 → 服务商与模型 → 文字与截图翻译」可选择文字翻译服务、文字模型和截图识字模型。

截图先使用百炼北京的视觉模型提取原文。检查原文后点击翻译，译文使用当前文字模型。两步独立选择，可分别查看用量。文字翻译默认使用 Qwen-MT Flash，截图识字默认使用 Qwen-VL-OCR。已保存的文字模型继续生效。

本机智能体可用 `sokuji-agent settings open written-models` 打开设置页，用 `sokuji-agent text models` 读取当前选择。

上游 Sokuji 基线为 v0.52.0。
