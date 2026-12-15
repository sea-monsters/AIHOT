# Crossref 冷却：已扣页预算但未发出的请求

保留原子页预算扣减和来源入场记录。只有本地 HTTP 派发点明确因截止时间未发出 Crossref GET、当前来源已终止且不存在未决写入时，冷却后才可继续本批尚未入场的来源。已入场来源不重试。下载超时和未知写入按原来证据处理，不据 HTTP 上层状态推断完成。

`sites/research-collector.test.ts` 使用真实采集、预算、操作记录与收尾代码和模拟上游，验证扣页后截止、另一个来源 429、仅继续未入场来源、未知写入仍拦截，以及最终批次收尾。该测试不对生产批次进行重放。

真实 Worker/D1：`node sites/test-crossref-reserved-no-dispatch-worker.mjs`。
