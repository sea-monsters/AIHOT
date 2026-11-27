# AIHOT 动效选择性适配 · 2026-11-26 上游更新

- 主动效提交：[5a59b8e1b5e3a06fab83e7f300f59edce34c9a14](https://github.com/KKKKhazix/AIHOT/commit/5a59b8e1b5e3a06fab83e7f300f59edce34c9a14)，2026-11-26 05:08:30 UTC+08。该同步跨 58 个文件，不整笔 cherry-pick。
- 另核对同日铺垫 [c7c2531](https://github.com/KKKKhazix/AIHOT/commit/c7c2531512ba8468c0023343a297431fab1d410d) 和次日动效后续 [73773f3](https://github.com/KKKKhazix/AIHOT/commit/73773f3c03626e09fa34020cb23e3d3b48e88c7d)。本专项仅审查动画相关差异，不推进全仓选择性审查位置或最后完整合并基线 `cf8f8d07d68dfa9079becc72b0717a45b33485f3`。
- 吸收上游“动效是表现层”的做法：共享标签只变换选中底板，不动画布局宽度，不改标签文字和链接行为；保留 HKIS 160 ms 节奏与中途反向。共享退场先禁用点击与键盘焦点，启用或在退场中切到系统减少动态时立即卸载，首次显示不补入场。沿用现有 CSS 和组件接口，不引入动画库。
- 保留论文及更新日志现有抽屉、暖纸主题、手机导航和焦点行为。没有复制全站高度折叠、逐卡入场、滚动或页面切换，也没有移植上游媒体、新闻源、模型、数据库或调度代码。
- 验收入口：`sites/upstream-ui-regression.test.mjs`、`sites/test-shared-controls-browser.mjs`、`sites/test-paper-item-browser.mjs`、`sites/test-changelog-browser.mjs`。界面验证使用本地合成/隔离数据，不能证明下一自然采集已运行。

## 论文条目反馈

继续选择性适配同一上游提交的卡片悬停与按下反馈。只在共享论文条目加细描边、底色响应和与控件焦点一致的键盘反馈：悬停仅在可悬停设备启用；触屏按既有控件时有反馈，空白区域不增加点击动作。选中底色不被覆盖，条目不缩放、不上浮、不加阴影，列表密度与抽屉测量不变。系统减少动态效果时保留状态提示但取消过渡。未扩大上游同步范围或改动采集。
