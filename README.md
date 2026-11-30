# dsh-time

**快看，迟早没**

DSH（DeepSeek Harness）的整活模式插件：**抹除模式**。

- **0.2 秒逐字倒计时抹除**：AI 正常输出完后，窗口右上角亮起倒计时器，按总字数 × `0.2s` 往前逐字删除 AI 回复；倒计时归零后立刻切换为删除玩家的发言，删完玩家又回到上一轮 AI 对话并重新计时，直到清空。
- **防 F5 诈尸**：每删完一轮都会通过 `dshTime.commitErase` 持久化到 `state.json`，页面刷新或重启后自动隐藏已抹除轮次。
- **用法**：新建会话时在模式列表里选 **抹除模式**（描述为「快看，迟早没」）。
- **姐妹插件**：同系列整活模式见 `dsh-born`、`dsh-silence`、`dsh-die`、`dsh-doubaolike`、`dsh-glmlike`、`dsh-deepseeklike`、`dsh-qwenlike`、`dsh-claudelike`。
