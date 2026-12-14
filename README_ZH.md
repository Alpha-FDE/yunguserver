<p align="center">
  <img src="screenshots/AlphaFDE_logo.jpg" alt="Alpha-FDE" width="96" />
</p>

# AlphaFDE Studio — 云谷政策雷达

**面向科技园区与孵化器的政策匹配与企业服务流水线。**

[English](README.md) | 中文

由 [Alpha-FDE](https://github.com/Alpha-FDE) 维护 · 产品站点：[alphafde.cn](https://alphafde.cn)

---

## 定位

云谷政策雷达把分散的公开政策整理成一条可审计的服务流水线，为编制较小的园区企服团队回答两个问题：

1. 对某一家企业，当前有哪些政策、公开活动、平台规则与园区资源真正适配？
2. 当某个申报窗口即将关闭时，应当优先联系哪几家企业？

系统不代企业申报，也不自动发送消息。它只生成经专员复核的触达草稿，每一次外发都由人工确认。

本仓库的数据为**脱敏演示数据**。企业主体为合成样例，政策条目整理自公开渠道。
具体条件、额度与时限请以官方原文及受理窗口为准。

---

## 当前可用能力

- **三态匹配** —— `符合` / `待核验` / `排除`，每一项都给出依据、缺口与已确认的来源字段。
- **六类雷达通道** —— 政府政策、公开活动、平台规则、阿里服务、园区服务、机构服务。
- **五步 SOP** —— 发送 → 企业接受 → 申请提交 → 办理中 → 已通过，带状态机与审计留痕。
- **双向收益视图** —— `helps_park` / `helps_enterprise` 标记，并支持按收益侧过滤。
- **JSON HTTP API** —— 原生 Node 服务，同时保留纯浏览器静态模式。

当前边界：

- `/api/media_hotspots` 返回三条内置演示条目；Allnet/TikHub 外部刷新尚未接入，`.env.example` 中的占位 Key 不会被服务端读取。
- 种子数据带有 `lifecycle_status` 元数据，但雷达 API 目前只按 `urgency` 过滤；过期与替代条目仍是演示样本，不是自动生命周期引擎。
- 本项目是初筛与协同工具，不替代政府申报入口，也不对接外发通道。

---

## 快速启动

环境要求：Node.js 22.5+（建议 Node 24；早期 22.x 需加 `--experimental-sqlite`）、npm 10+。

```bash
git clone https://github.com/Alpha-FDE/yunguserver.git
cd yunguserver
npm ci
npm run build
npm start
```

打开 `http://127.0.0.1:8766/`。

完整校验：

```bash
npm run verify
```

该命令依次执行类型检查、构建、零依赖仓库校验（`scripts/verify-repo.mjs`）与 HTTP/服务测试；
测试使用系统临时目录中的 SQLite 文件，结束后自动清理。

### Docker（可选）

```bash
docker compose up -d --build
```

SQLite 持久化在 `radar-data` 卷的 `/data/alphafde.db`。

### 静态模式

直接打开 `index.html`，或用任意静态服务器托管仓库根目录。该模式使用 `static_db.js` 与浏览器存储，
首次加载需要联网从 CDN 获取 `sql.js`。

---

## API 概览

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/health` | 健康探针与记录数 |
| GET | `/api/policy_radar?channel=&benefit=` | 按通道与收益侧查询雷达条目 |
| GET | `/api/policy_match?company_id=` | 单企业匹配与 SOP 状态 |
| GET | `/api/policy_match_for?radar_id=&benefit=` | 单条目下的适企清单 |
| POST | `/api/sop` | 推进匹配项的 SOP 状态机 |
| POST | `/api/confirm` | 记录专员决策；仅已确认且未被排除的匹配项生成草稿 |

`benefit` 可取 `park`、`enterprise`、`both` 或 `all`；省略或传 `all` 表示不过滤。

---

## 环境变量

服务端读取 `PORT`（默认 `8766`）、`HOST`（默认 `0.0.0.0`）与 `DB_PATH`（默认 `./alphafde.db`）。
数据库缺失时会自动创建并从 `static_db.json` 播种。本地覆盖时复制 `.env.example` 为 `.env`，切勿提交。

---

## 目录结构

```
src/            HTTP 服务、services、repositories 与 SQLite 层
scripts/        仓库校验与维护脚本
policies/       政策业务语料（内容资产，不是开发指令）
screenshots/    产品截图
logos/          品牌与平台标识
index.html      纯浏览器静态工作台
```

---

## 数据与隐私

- `static_db.json` / `static_db.js` 是随仓库发布的演示种子；企业名称与联系人均为合成数据，电话号码已脱敏。
- `alphafde.db`、`*.jsonl`、`*.log` 与媒体缓存属于运行期产物，已被 git 忽略，严禁提交。
- 除非具备合法依据与数据留存制度，请勿使用真实企业或个人记录部署本项目。

---

## 贡献与安全

变更流程见 [CONTRIBUTING.md](CONTRIBUTING.md)，漏洞请按 [SECURITY.md](SECURITY.md) 私下报告。
外部产品参考整理在 [REFERENCES.md](REFERENCES.md)。

---

## 许可证

Apache License 2.0，详见 [LICENSE](LICENSE)。
