# AED 在线会议麦克风到字幕实测

2026-11-29 · Windows · 百炼北京共享端点 · qwen3.8-livetranslate-flash-realtime

通过 Windows 成品的在线会议按钮启动真实会话。使用日常配置中已保存的个人百炼凭据。测试会话使用临时配置，关闭译音、原声直通和自动纪要。正常使用的配置没有切换回声模式。

语料来自原有的四人中日英合成会议，从固定录音中取开头九句，每种语言三句。日英说话译为中文，中文说话译为英文。测试在同一台电脑、同一模型上顺序进行，云端输出可能波动。

## 端到端结果

“显示双语”按每句播放后 AED 界面新增的原文和译文计数，即使出现了无关字幕也计入。末两列为这批连接观察到的音频和模型返回的用量（每条连接只取最终累计值）。“完整末帧”要求当句同时收到有文字的原文完成事件与译文完成事件；断线前留在界面的流式字幕可能没有完成事件。

| 输入与设置 | 版本 | 显示双语 | 完整末帧 | 上传 PCM 字节（含静音） | 模型回报 Token |
| --- | --- | ---: | ---: | ---: | ---: |
| 独立的合成麦克风 | V0.3.6 | 9/9 | 9/9 | 3,128,832 | 694 |
| 独立的合成麦克风 | V0.3.5 | 8/9 | 8/9 | 3,414,528 | 677 |
| 独立的合成麦克风 | 早期 AED（基于 Sokuji 0.51.2） | 9/9 | 9/9 | 3,841,536 | 703 |
| 两者模式，独立合成麦克风与静音对方轨 | V0.3.6 | 3/3 | 3/3 | 2,076,672 | 249 |
| Windows 线缆，所有声音 | V0.3.6 | 2/9 | 2/9 | 5,262,336 | 168 |
| Windows 线缆，所有声音 | V0.3.5 | 1/9 | 1/9 | 5,200,896 | 162 |
| Windows 线缆，仅应用回声 | V0.3.6 | 3/3 | 2/3 | 1,383,936 | 226 |
| Windows 线缆，仅应用回声 | V0.3.5 | 3/3 | 3/3 | 1,236,480 | 285 |

V0.3.6 在独立麦克风九句测试里，三种语言的正文含义均能从字幕读出。中文、英文的正文分别为 3/3；日文三句均保留原意，其中一处动词形式有差异，一处用片假名写“包”。严格核对全句时，问题集中在开头的“测试句＋编号”。英文两句的提示前缀被写成日语，一句缺失。日译中有一句多了“好的”。从样本播放完毕到原文和译文都获得最终确认的中位数为 2.78 秒，范围 2.63–3.19 秒。此数包括 2 秒的模型停顿设置，指最终确认时间。

早期对照取自本机存档的 AED 品牌化 Windows 包（Sokuji 0.51.2）。九句的原文和译文均在界面核对过；它的第二场在结束操作时失去窗口连接，因此该场的正常退出没有验证。V0.3.5 的独立麦克风对照中发生重连，有一句未显示，不能将差别全部归因于版本。

在 V0.3.6 的“两者”模式另测三句英文。测试端为对方音轨提供静音，以免把桌面上其他程序或真人的声音发往云端。麦克风及对方分别连接到真实百炼，两条流可区分。该测试验证我的原文及中文译文，不测 Teams 对方收音。

独立麦克风在 getUserMedia 的输入边界提供一条 MediaStream，把 WAV 样本交给应用原有的录音、降噪、分帧、上行和字幕渲染。该输入没有实际经过 Windows 的麦克风驱动和浏览器声学回声处理。Windows 线缆组将 WAV 送入 CABLE Input，并通过 getUserMedia 打开实际的 CABLE Output 录音端点，保留相应的浏览器采集约束。

前次离线脚本只等 session.update，有密钥探测连接就可能满足条件。真实记录里，探测声明 16 kHz、零音频字节；会议连接声明 24 kHz，持续发送 input_audio_buffer.append。只有后者计入音频。

本机线缆组中，另用 DirectShow 从同一个 CABLE Output 独立录取 43.988 秒。句 4 和句 7 的整段有效语音与 WAV 参考做归一化波形互相关，结果均大于 0.9999，增益差小于 0.01 dB。Windows 线缆同时属于本机播放链，因此“消除所有声音”会把样本当作可消除的回放。这项压力测试无法代替真人对物理麦克风说话。

## 识别与翻译逐句核对

以下是直接读到的界面文字。首个表展示 V0.3.6 九句的原文和译文，其余表用于查对同句差异。

### 独立的合成麦克风 · V0.3.6

| 句号 | 参考原文 | 界面原文 | 界面译文 |
| ---: | --- | --- | --- |
| 1 | 测试句一：早上好，我们开始今天的讨论。 | 测试句一 早上好 我们开始今天的讨论 | Test sentence one. Good morning. Let's start today's discussion. |
| 2 | テスト文二：今日は駅の前で待ち合わせます。 | 今日は駅の前で待ち合わせ します。 | 测试：今天我们在车站前见面。好的。 |
| 3 | Test sentence three: the blue folder is on the table. | テスト文句3 The blue folder is on the table. | 测试句子三。蓝色的文件夹在桌子上。 |
| 4 | 测试句四：窗外的雨已经慢慢停了。 | 窗外的雨已经慢慢停了 | The rain outside the window has gradually stopped. |
| 5 | Test sentence five: please remember the small green key. | テスト文5 please remember the small green key. | 测试句子五：请记住那把绿色的小钥匙。 |
| 6 | テスト文六：新しい地図をかばんに入れました。 | テスト文6 新しい地図をカバンに入れました。 | 测试句子六：我把新地图放进了包里。 |
| 7 | 测试句七：这家咖啡店离公园很近。 | 这家咖啡店离公园很近 | This coffee shop is very close to the park. |
| 8 | Test sentence eight: I will call you after lunch. | i will call you after lunch. | 我午饭后给你打电话。 |
| 9 | テスト文九：午後に図書館で本を返します。 | テスト文9 午後に図書館で本を返します。 | 测试句子九：下午我在图书馆还书。 |

### 独立的合成麦克风 · V0.3.5

| 句号 | 参考原文 | 界面原文 | 界面译文 |
| ---: | --- | --- | --- |
| 1 | 测试句一：早上好，我们开始今天的讨论。 | 测试句一 早上好 我们开始今天的讨论 | Test sentence one. Good morning. Let's start today's discussion. |
| 2 | テスト文二：今日は駅の前で待ち合わせます。 | テスト分時 今日は駅の前で待ち合わせます。 | 测试部分。今天我们在车站前见面。 |
| 3 | Test sentence three: the blue folder is on the table. | テスト文三 The blue folder is on the table. | 测试句子三。蓝色的文件夹在桌子上。 |
| 4 | 测试句四：窗外的雨已经慢慢停了。 | 测试句四 窗外的雨已经慢慢停了 | Test sentence four. The rain outside the window has gradually stopped. |
| 5 | Test sentence five: please remember the small green key. | — | — |
| 6 | テスト文六：新しい地図をかばんに入れました。 | テスト文六新しい地図をかばんに入れました。 | 测试句子六。我把新地图放进了包里。 |
| 7 | 测试句七：这家咖啡店离公园很近。 | 测试句七 这家咖啡店离公园很近 | Test sentence seven. This coffee shop is very close to the park. |
| 8 | Test sentence eight: I will call you after lunch. | I will call you after lunch. | 我午饭后给你打电话。 |
| 9 | テスト文九：午後に図書館で本を返します。 | テスト文9 午後に図書館で本を返します。 | 测试题9：下午我在图书馆还书。 |

### 独立的合成麦克风 · 早期 AED（基于 Sokuji 0.51.2）

| 句号 | 参考原文 | 界面原文 | 界面译文 |
| ---: | --- | --- | --- |
| 1 | 测试句一：早上好，我们开始今天的讨论。 | 测试句一 早上好 我们开始今天的讨论 | Test sentence one. Good morning. Let's start today's discussion. |
| 2 | テスト文二：今日は駅の前で待ち合わせます。 | テスト分時 今日は駅の前で待ち合わせます。 | 测试时间。今天我们在车站前见面。 |
| 3 | Test sentence three: the blue folder is on the table. | test sentence three. the blue folder is on the table. | 测试句子三。蓝色的文件夹在桌子上。 |
| 4 | 测试句四：窗外的雨已经慢慢停了。 | 测试句四 窗外的雨已经慢停了 | Test sentence four. The rain outside the window has slowed down. |
| 5 | Test sentence five: please remember the small green key. | test sentence five. please remember the small green key. | 测试句子五。请记住那把绿色的小钥匙。 |
| 6 | テスト文六：新しい地図をかばんに入れました。 | テスト文6. 新しい地図をかばんに入れました。 | 测试句子六。我把新地图放进了包里。 |
| 7 | 测试句七：这家咖啡店离公园很近。 | 这家咖啡店离公园很近 | This coffee shop is very close to the park. |
| 8 | Test sentence eight: I will call you after lunch. | test sentence eight. i will call you after lunch. | 测试句子八。我午饭后给你打电话。 |
| 9 | テスト文九：午後に図書館で本を返します。 | テスト文9. 午後に図書館で本を返します。 | 测试句子九。下午我在图书馆还书。 |

### 两者模式，独立合成麦克风与静音对方轨 · V0.3.6

| 句号 | 参考原文 | 界面原文 | 界面译文 |
| ---: | --- | --- | --- |
| 3 | Test sentence three: the blue folder is on the table. | Test sentence three. The blue folder is on the table. | 测试句子三。蓝色的文件夹在桌子上。 |
| 5 | Test sentence five: please remember the small green key. | Test sentence five. Please remember the small green key. | 测试句子五。请记住这把小的绿色钥匙。 |
| 8 | Test sentence eight: I will call you after lunch. | Test sentence eight. I will call you after lunch. | 测试句子八。我午饭后会给你打电话。 |

### Windows 线缆，所有声音 · V0.3.6

| 句号 | 参考原文 | 界面原文 | 界面译文 |
| ---: | --- | --- | --- |
| 1 | 测试句一：早上好，我们开始今天的讨论。 | 好 | Okay. |
| 2 | テスト文二：今日は駅の前で待ち合わせます。 | — | — |
| 3 | Test sentence three: the blue folder is on the table. | — | — |
| 4 | 测试句四：窗外的雨已经慢慢停了。 | — | — |
| 5 | Test sentence five: please remember the small green key. | — | — |
| 6 | テスト文六：新しい地図をかばんに入れました。 | Thank you. | 谢谢。 |
| 7 | 测试句七：这家咖啡店离公园很近。 | — | — |
| 8 | Test sentence eight: I will call you after lunch. | — | — |
| 9 | テスト文九：午後に図書館で本を返します。 | — | — |

### Windows 线缆，所有声音 · V0.3.5

| 句号 | 参考原文 | 界面原文 | 界面译文 |
| ---: | --- | --- | --- |
| 1 | 测试句一：早上好，我们开始今天的讨论。 | — | — |
| 2 | テスト文二：今日は駅の前で待ち合わせます。 | — | — |
| 3 | Test sentence three: the blue folder is on the table. | — | — |
| 4 | 测试句四：窗外的雨已经慢慢停了。 | — | — |
| 5 | Test sentence five: please remember the small green key. | That's it. | 就是这样。 |
| 6 | テスト文六：新しい地図をかばんに入れました。 | — | — |
| 7 | 测试句七：这家咖啡店离公园很近。 | — | — |
| 8 | Test sentence eight: I will call you after lunch. | — | — |
| 9 | テスト文九：午後に図書館で本を返します。 | — | — |

### Windows 线缆，仅应用回声 · V0.3.6

| 句号 | 参考原文 | 界面原文 | 界面译文 |
| ---: | --- | --- | --- |
| 1 | 测试句一：早上好，我们开始今天的讨论。 | 早上好，我们开始 今天的讨论 | Test sentence 1: Good morning. Let's start. with today's discussion. |
| 2 | テスト文二：今日は駅の前で待ち合わせます。 | テスト分時 今日は駅の前で待ち合わせます。 | 测试阶段，今天我们在车站前见面。 |
| 3 | Test sentence three: the blue folder is on the table. | test sentence three. The blue folder is on the table. | 测试句子三。蓝色的文件夹在桌子上。 |

### Windows 线缆，仅应用回声 · V0.3.5

| 句号 | 参考原文 | 界面原文 | 界面译文 |
| ---: | --- | --- | --- |
| 1 | 测试句一：早上好，我们开始今天的讨论。 | 测试句一 早上好 我们开始今天的讨论 | Test sentence one. Good morning. Let's start today's discussion. |
| 2 | テスト文二：今日は駅の前で待ち合わせます。 | テスト分時 今日は駅の前で待ち合わせます。 | 测试时间。今天我们在车站门口见面。 |
| 3 | Test sentence three: the blue folder is on the table. | test sentence three. The blue folder is on the table. | 测试句子三。蓝色的文件夹在桌子上。 |

## 全句文本差异

中、日文按字符算编辑距离（CER），英文按词算（WER）。英文识别中混入的日文字符各算一个单位。忽略大小写、空格和标点，保留题号、数字写法、日文假名写法差异，整句缺失按全删计。表格是小样本逐字严格匹配，不能外推为 Teams 会议总体识别率。

| 版本（独立麦克风） | 中文 CER | 日文 CER | 英文 WER |
| --- | ---: | ---: | ---: |
| V0.3.5 | 0/44（0.0%） | 3/57（5.3%） | 17/28（60.7%） |
| V0.3.6 | 8/44（18.2%） | 11/57（19.3%） | 14/28（50.0%） |
| 早期 AED（基于 Sokuji 0.51.2） | 5/44（11.4%） | 4/57（7.0%） | 0/28（0.0%） |

会话中我方音轨选“自动识别”时，V0.3.6 这一批原文的语种标签显示 AUTO。中日英转写可用；界面标签并未逐句切换。没有开展实体麦克风拾音或真人 Teams 双人外放测量。
