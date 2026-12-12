# 跨片 Crossref 冷却后的续采
恢复前先确认本批收到了已知 429 且共享冷却结束。只有来源结果已在本批的事务内确认收尾，且能证明是 Crossref GET 响应读取超时或尚未派发就因时限/共享锁暂缓，才允许把该来源保留为不完整并继续本批未入场的来源。写入状态不明、证据缺失、活动租约、待落库、取消及最终收尾规则不放宽；不使用历史记录补造证明。
不重放任何已入场来源或页，不退已扣分页预算，不增加本次时限、不更改 runner 合同或调度。限流若出现在同一片且该片未通过现有 runner 的等待条件，仍按原保守路径处理；批次收尾不等于来源完整覆盖。
验收：`node --test sites/research-collector.test.ts sites/research-cooldown-resume.test.ts`；`node sites/test-cooldown-mixed-worker.mjs`，通过私有运行入口、隔离 Worker 和 D1 回放。无实时供应商或生产写入。
