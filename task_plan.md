# Task Plan: 机房管理系统长任务开发

## Goal
在用户确认整体方向后，基于现有 Markdown 开发方案，逐步实现一个最小可运行的机房管理系统：以服务器约束为部署 Agent 的核心原则，支持强电/弱电拓扑建模、多批次部署、阻断与警示、基础前端页面和可验证的最小数据闭环。

## Current Phase
Phase 10 complete. 推荐结果已可一键采纳并创建部署批次；本地服务运行在 `http://127.0.0.1:3107/`。

## Scope

### In Scope
- 建立最小工程骨架，优先采用现有方案建议的 Node.js + Express + Vanilla HTML/CSS/JS + JSON 文件存储。
- 固化机房强电拓扑、弱电网络拓扑、机柜、层位、服务器、部署批次等基础数据模型。
- 实现部署 Agent 预检：服务器约束、机柜高度/承重/功耗、PDU 警示、支路/机房功耗、弱电端口容量。
- 实现多批次部署：预检、分批执行、轮询状态、暂停/继续/终止、失败停止。
- 实现警示视图和最小可用前端：仪表盘、强电拓扑、弱电拓扑、服务器管理、批次部署、警示列表。
- 提供可重复的验证方式，覆盖约束阻断、警示生成、批次状态流转、前端基本可用性。

### Out of Scope for MVP
- 真实远传电表、SNMP、交换机 API、CMDB、工单系统对接。
- 用户、权限、审计流、生产级数据库和复杂部署流水线。
- 真实物理设备控制；本阶段只做约束驱动的模拟部署与管理闭环。

## Phases

### Phase 0: Context Recovery & Discovery
- [x] 检查是否已有 `task_plan.md`、`findings.md`、`progress.md`。
- [x] 检查工作区根目录、文件清单和当前状态。
- [x] 确认可用的既有方案文件。
- [x] 记录当前发现。
- **Status:** complete
- **Completion Standard:** 能明确回答“当前是否已有工程实现、已有方案在哪里、是否有遗留规划上下文”。

### Phase 1: Direction Confirmation
- [x] 用户确认是否按“Node.js + Express + Vanilla 前端 + JSON 存储”的最小方案推进。
- [x] 用户确认强电冲突处理原则：左侧支路图示 `100KW` 与机柜额定合计 `120KW` 不一致时，先按更保守口径阻断。
- [x] 用户确认弱电口径：每台接入交换机下挂 2 个服务器机柜，每柜 `1Gx24`，每台接入交换机 `1Gx48` 下联满配。
- [x] 用户确认是否把现有 Markdown 方案作为开发蓝本，不再另行扩展复杂功能。
- **Status:** complete
- **Completion Standard:** 用户明确同意方向，或提出需要调整的技术栈/范围/约束口径。

### Phase 2: Project Skeleton & Seed Data
- [x] 创建 `datacenter-mgr/` 工程骨架。
- [x] 初始化 `package.json`、`server.js`、`data/`、`public/`、`src/` 或等价结构。
- [x] 写入 `topology.json`、`cabinets.json`、`servers.json`、`batches.json`、`deployments.json` 初始数据。
- [x] 将强电/弱电拓扑中的编号映射为稳定 ID：`CAB-01` ~ `CAB-20`、`NET-01` ~ `NET-02`、`ASW-01` ~ `ASW-10`、`PBR-LEFT`、`PBR-RIGHT`。
- **Status:** complete
- **Completion Standard:** 启动服务前即可通过数据文件看到完整拓扑、机柜和部署批次基础结构；无空占位标记。

### Phase 3: Constraint Validators
- [x] 实现机柜层位校验：`42U` 总高度、底层规则、非底层 `6U~12U`、可用高度 `space_u - 2`、服务器 U 位占用。
- [x] 实现强电校验：单柜额定功率、服务器功耗汇总、PDU `8KW` 警示、支路容量、机房 `200KW` 总功耗。
- [x] 实现承重校验：单柜 `420KG` 硬上限与高水位 warning。
- [x] 实现弱电校验：接入交换机 `1Gx48` 下联端口容量、`10Gx2` 上联字段存在性、机柜端口占用。
- [x] 输出统一 `blockers[]` 和 `warnings[]`。
- **Status:** complete
- **Completion Standard:** 给定一组候选部署请求，系统能稳定返回硬性阻断、软警示和可继续状态，且每条结果有编码、对象 ID 和可读说明。

### Phase 4: Deployment Agent & Batch Engine
- [x] 实现 `/api/deploy/precheck` 聚合预检。
- [x] 实现 `/api/deploy/batch` 创建批次，支持按批次大小拆分。
- [x] 实现批次状态机：`pending`、`running`、`paused`、`failed`、`completed`、`cancelled`。
- [x] 实现批次轮询、暂停、继续、终止。
- [x] 确保 blocker 阻断部署，warning 需要确认后才允许继续。
- **Status:** complete
- **Completion Standard:** 至少能演示一个成功批次、一个 warning 确认后继续批次、一个 blocker 阻断批次、一个失败暂停批次。

### Phase 5: API Surface
- [x] 实现拓扑、机柜、服务器、部署、警示相关最小 API。
- [x] 返回结构保持稳定，前端无需解析散乱文本。
- [x] 为关键接口补充最小错误处理。
- **Status:** complete
- **Completion Standard:** 所有前端页面所需数据均来自 API；接口能通过手工 curl 或等价命令验证核心响应。

### Phase 6: Frontend MVP
- [x] 实现仪表盘：总功耗、支路负载、端口容量、批次状态、警示摘要。
- [x] 实现强电拓扑页面：左右支路、机柜类型、容量、超限/高水位状态。
- [x] 实现弱电拓扑页面：核心交换机、接入交换机、机柜端口占用。
- [x] 实现服务器管理页面：新增/编辑服务器候选信息并触发预检。
- [x] 实现批次部署页面：创建批次、查看进度、暂停/继续/终止。
- [x] 实现警示视图：按级别、对象、类型筛选。
- **Status:** complete
- **Completion Standard:** 本地打开系统后能完成“查看状态 -> 预检 -> 创建批次 -> 查看警示/阻断 -> 跟踪部署”的端到端路径。

### Phase 7: Verification & Hardening
- [x] 运行后端启动检查。
- [x] 运行约束校验单元或脚本化场景测试。
- [x] 运行 API 冒烟测试。
- [x] 启动本地服务并做前端基本交互验证。
- [x] 修正文档和实现不一致处。
- **Status:** complete
- **Completion Standard:** 验证记录写入 `progress.md`；关键场景均有实际命令或手工步骤结果，不以口头判断代替验证。

### Phase 8: Delivery Review
- [x] 汇总已实现功能、未实现范围、已知风险。
- [x] 给出运行方式和验证方式。
- [x] 标记计划阶段状态。
- **Status:** complete
- **Completion Standard:** 用户可以根据交付说明在本机启动并复核 MVP；遗留风险清楚列出。

### Phase 9: Agent Placement Recommendation
- [x] 调整约束口径：强电支路容量与弱电接入交换机端口满载不再作为部署阻断。
- [x] 新增推荐引擎：输入服务器 U 位、功耗、重量、网口、数量后，返回推荐机柜与层位。
- [x] 推荐结果包含排名、机柜 ID、层位 ID、剩余 U、功耗余量、承重余量、警示与推荐理由。
- [x] 新增 API：`POST /api/agent/recommend-placement`。
- [x] 更新前端服务器页：从“仅预检”升级为“输入参数 -> 预检/推荐位置”。
- [x] 更新测试、进度与验证记录。
- **Status:** complete
- **Completion Standard:** 给定输入参数，Agent 能返回可部署位置列表；左侧强电支路冲突和 ASW 端口满载不再阻断推荐或部署预检。

### Phase 10: Adopt Recommendation Into Deployment
- [x] 新增 API：采纳一个推荐位置并创建部署批次。
- [x] 采纳入参包含服务器输入参数、推荐机柜、推荐层位、批次名称、批大小和警示确认状态。
- [x] 采纳后生成的批次复用现有批次状态机，可以继续轮询、暂停、继续和终止。
- [x] 前端推荐列表支持“采用并创建批次”，并跳转/刷新批次队列。
- [x] 更新测试、进度和验证记录。
- **Status:** complete
- **Completion Standard:** 用户输入服务器参数后可点击推荐位置直接生成部署批次，并能在批次页看到该批次继续执行。

## Key Questions
1. 是否确认采用 `datacenter-mgr/` 作为新工程目录，避免污染现有零散工作区文件？
2. 是否确认 MVP 技术栈为 Node.js + Express + Vanilla HTML/CSS/JS + JSON 文件存储？
3. 左侧强电支路 `100KW` 与机柜额定合计 `120KW` 冲突时，是否按“任一口径超限即阻断”的保守原则？
4. 是否需要把网络机柜 `NET-01`、`NET-02` 纳入强电警示，但不计入服务器总功耗 `200KW`？
5. 首版是否只做模拟部署状态机，不连接真实设备？

## Decisions Made
| Decision | Rationale |
|----------|-----------|
| 先做长任务规划文件，不改代码 | 用户明确要求先确认整体方向 |
| 以 `outputs/2026-07-08-datacenter-minimal-development-plan.md` 作为开发蓝本 | 该文件已包含图片拓扑、约束、模型、API、前端和验收标准 |
| 新工程建议放入 `datacenter-mgr/` | 当前工作区混有多个无关文档/脚本，新目录可降低误改风险 |
| MVP 默认沿用 JSON 文件存储 | 符合最小化方案，便于快速验证约束逻辑 |
| 用户进入执行模式视为确认 Phase 1 默认方向 | 用户明确要求按已有计划继续推进，遇到真正决策阻塞再暂停 |
| 运行时使用 Codex bundled Node.js | 系统 PATH 没有 `node`/`npm`，Codex bundled Node.js 可用于测试与服务 |
| MVP 服务端采用 Node 内置 HTTP，而非 Express 依赖 | 当前 Express 未预装且网络受限，内置 HTTP 能保持 API 可运行；接口设计仍按原 Express 方案提供 |
| 忽略强弱电分支作为硬阻断 | 用户明确要求忽略强弱电分支，后续 Agent 推荐重点使用服务器输入参数、机柜容量、层位和 PDU 规则 |

## Risks
| Risk | Impact | Mitigation |
|------|--------|------------|
| 强电左支路容量标注与额定合计冲突 | 可能导致部署结果过严或过松 | 采用更保守口径，并在 UI 中标注“待确认容量” |
| `80KW` 图示含义未明确 | 可能影响电源入口/支路建模 | 首版保留字段，不作为自动阻断依据，等待确认 |
| 无真实设备接口 | 无法验证实际功率和端口状态 | MVP 明确为模拟数据和约束预检 |
| 当前根目录不是 git 仓库 | 无法依赖 git diff 做变更追踪 | 用规划文件和明确文件清单记录变更 |
| 工作区已有无关文件较多 | 容易误触无关资料 | 所有实现集中到新目录，避免根目录散改 |

## Verification Strategy
- 文件级：检查规划文件、数据文件、代码文件存在且无空占位标记。
- 数据级：校验初始拓扑包含 `CAB-01` ~ `CAB-20`、`NET-01` ~ `NET-02`、`ASW-01` ~ `ASW-10`、`PBR-LEFT`、`PBR-RIGHT`。
- 约束级：构造通过、warning、blocker 三类部署输入，验证输出编码和对象 ID。
- API 级：用 `curl` 或等价命令检查核心接口响应。
- 前端级：启动本地服务，访问页面并验证端到端路径。
- 回归级：每完成一个阶段更新 `progress.md`，必要时更新 `task_plan.md` 状态。

## Errors Encountered
| Error | Attempt | Resolution |
|-------|---------|------------|
| `git status --short` 返回非 git 仓库 | 1 | 记录为当前状态，不依赖 git 追踪后续计划 |
| 系统 PATH 中没有 `node`/`npm` | 1 | 使用 Codex bundled Node.js 与 pnpm 路径执行验证 |
| Playwright 浏览器自动化受限 | 1 | 使用 HTTP/静态资源/API 冒烟验证，并保留本地服务 URL 给用户手动打开 |

## Notes
- 用户确认前不创建系统代码、不安装依赖、不启动开发服务器。
- 后续每完成一个阶段，需要更新本文件状态，并把发现写入 `findings.md`、执行记录写入 `progress.md`。
