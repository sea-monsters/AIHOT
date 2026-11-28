# 摘取管线对抗审查：来源→入库→筛选

## 已复现并修复
- 出版日期：优先采用可验证的线上日期并保留原精度。无效日期不挡住可信的备选字段，印刷日期只在没有更优字段时使用。RSS 的本地日历日不因 UTC 跨日移位；不把“May”、更新时间或无效日转换成发表日。稀疏的后续记录不能抹掉已保存的线上日期。
- DOI、标题与合并：只从显式 DOI 字段、DOI 链接或已知出版域的文章 DOI 路径取值。不从搜索参数捡 DOI；相互矛盾的声明保留证据但不认定 DOI。空标题和 DOI/标题冲突不能为当前记录补入其他来源的摘要或作者。
- 作者：仅按唯一 ORCID 或两边都唯一且没有 ORCID 冲突的全名转移通讯角色、关联单位，不猜姓名缩写或拼写。RSS 邮箱不充当姓名，明确署名和原始来源独立保存。
- 摘要和关键词：来源的空值提示不当作摘要；超长且不得不截断的提供方文本不当作完整摘要。仅移除明确的 JATS 摘要栏标题；出版方索引词和作者关键词分别标记。
- 文献形式、方法：来源类型只命中明确映射。按题目和摘要中可引用的短语分别判定方法，不把既有文献、否定、未来计划或纯模拟语境当作当前实验。实验和仿真可同时命中，未确认的方法保持未标注。

## 验收与边界
使用 `node --test sites/research-extraction-acceptance.test.ts`，然后运行完整 Sites 测试、类型检查、带版本绑定的构建和隔离 Worker/MCP/D1 回归。以共存方法、无 DOI 论文、否定与前人语境作为正反对照，不以总数替代原文字句核验。
修复不变更采集频率、预算、来源、数据表或访问权限，不重写已冻结日报。历史方法在读取时重算；需要原始来源补证的历史字段不会批量猜填。首次自然批次复核捕获→入库→筛选的新记录。

发布后用独立论文样本复测：涵盖被动语态的电学与光谱测量、已制备的 HEMT/TFT，以及第一性原理与密度泛函计算。以转述、否定、未来计划、虚拟器件和仅有指标而未交代实测的摘要作负对照。

### Natural 2026-11-28 /08 method audit

Replayed all 13 frozen abstracts against the deployed method-rule source. Added acceptance coverage for current-work experimental findings, spectroscopy or electrical characterization, and observed/device-tested results; retain simulation independently. The SiC surge and wavelength-dependent optosynapse fixtures must hit both filters; a TCAD paper calibrated on previously published measurements must remain simulation-only. This changes the read-time metadata projection, not abstracts, publication dates, paper identities, or batch snapshots.
