# 项目管理面板 · 方案 A

项目管理工作台：项目 + 待办两层排期、甘特图、按日视图，本地 SQLite 持久化 + SSE 多标签同步。
删除统一走回收站（软删除），可随时恢复或彻底清除。

## 本地运行

要求：Node.js >= 22.5（当前使用 Node 24，内置 `node:sqlite`）。

```bash
npm start
# 或 node server.mjs
```

默认只监听本机：

- http://127.0.0.1:8080/
- http://127.0.0.1:8080/p/a/index.html

端口和监听地址可用环境变量覆盖（`PORT` / `HOST`）：

```bash
PORT=8090 npm start
```

需要同网段访问时显式开启：

```powershell
$env:HOST='0.0.0.0'; npm start
```

## 开机自启与自动重启

安装当前用户的 Windows 开机自启，并立即启动守护进程：

```powershell
npm run autostart:install
```

安装后会在当前用户的启动目录写入 `PM-Panel.vbs`，登录 Windows 时隐藏启动守护进程。守护进程会：

- 服务异常退出后自动重启；
- 每 5 秒检查一次端口，服务未监听时自动拉起；
- 已有服务占用端口时只监控，不重复启动；
- 日志写入 `data/supervisor.log`。

卸载自启并停止守护进程和服务：

```powershell
npm run autostart:uninstall
```

只想在当前终端前台运行守护进程时使用：

```powershell
npm run supervisor
```

## 数据

- SQLite 文件：`data/pm.db`
- 数据库路径可用 `PM_DB` 覆盖（默认 `data/pm.db`），便于用隔离库跑验证。
- 全新数据库首次启动会自动建表并写入演示数据；当前数据库已清空，重启不会自动回灌。
- 表：`projects`、`todos`、`meta`
- 软删除：两张表都有 `deleted_at`；删除只做标记，回收站读取的就是这些标记记录。
- 待办完成时保存完成前的进度，取消完成会恢复该进度。
- 项目进度 = 其待办进度的平均值；项目行同时保留“已完成条数”的提示。
- 待办时段必须落在所属项目的起止日期内；缩短项目时段时，服务端会拒绝排除已有待办。
- 重置数据：停止服务，删除 `data/pm.db`（以及同目录的 `-wal` / `-shm`），重新启动。
- `shared/demo-data.js` 作为首次种子和 `file://` 预览 fallback。

## 备份与恢复

备份可以在服务运行时执行，生成一致性快照：

```bash
npm run backup
```

恢复前先停止服务，再执行：

```bash
npm run restore -- --file data/backups/pm-YYYYMMDD-HHmmss.db --yes
```

恢复脚本只接受 `data/backups/` 下的文件，并会先为当前数据库生成一份 `pm-before-restore-*.db` 安全备份。

## 已实现

- 项目：新建、编辑、移入回收站；项目下的待办会一起移入，恢复时一起回来
- 待办：新建、编辑、移入回收站、勾选完成、编辑进度
- 行内操作：项目行 / 待办行悬停出现「编辑」「移入回收站」按钮，长标题自动让位
- 回收站：按项目 / 待办分组，显示移入时间；支持单条恢复、彻底删除、清空回收站
- 甘特图：项目/待办两层时间范围、平均进度、今日线、筛选、折叠、时间缩放
- 甘特图样式：今天列加宽到 140px，项目行高 96px，便于阅读当日排期
- 拖拽改期：待办条按天移动；项目条平移时同步移动其待办，超出项目时段会回滚并提示
- 按日视图：周切换、点选日期、回到今天、按项目分组、完成状态
- 同步：SSE 推送；更新携带版本号，过期页面写入会收到 409 并刷新
- 本地持久化：刷新、重启服务后数据仍在
- 浅色 / 深色模式：跟随系统偏好，顶栏右侧按钮切换，选择保存在 localStorage
- 站点图标：`p/a/favicon.svg`（SVG favicon，跟随标签页深浅色都清晰）
- 液态玻璃：只用于顶栏、主题切换按钮和弹窗等浮层，内容区保持实色可读
- 可访问性：弹窗焦点锁定与恢复、Esc 关闭、甘特条键盘打开、按钮状态和表单错误具备读屏标签

## 回收站

- 侧边栏底部「回收站」入口带数量徽标，弹窗内按项目 / 待办分组。
- 删除项目时，其名下待办用同一时间戳一起移入；恢复项目会把这一批待办一起恢复。
- 单条待办恢复时，如果所属项目还在回收站，会提示先恢复项目。
- 彻底删除不可恢复；「清空回收站」只清理已标记删除的记录，不影响在用数据。

## API

- `GET /api/state`
- `GET /api/events`（SSE）
- `GET /api/health`
- `GET /api/trash`
- `POST /api/trash/restore`（`{ type: 'project' | 'todo', id }`）
- `POST /api/trash/purge`（单条 `{ type, id }`，或 `{ all: true }` 清空）
- `POST /api/projects`
- `PATCH /api/projects/:id`
- `DELETE /api/projects/:id`
- `POST /api/todos`
- `PATCH /api/todos/:id`
- `DELETE /api/todos/:id`

`DELETE /api/projects/:id` 与 `DELETE /api/todos/:id` 现在表示「移入回收站」，不是物理删除。
`/api/state` 的返回值里带有 `trash`（回收站中的项目与待办），SSE 推送同样包含。

`PATCH` / `DELETE` 可携带 `If-Match: <version>`。版本落后时返回 `409` 和最新状态，页面会自动刷新。

`PATCH /api/projects/:id` 可额外携带 `shiftTodos: true`，要求 `start` / `end` 同步平移相同天数；服务端会在同一事务内平移该项目下所有待办。

## 当前范围

- 桌面端；移动端适配暂缓。
- 本地运行；Docker 部署暂缓。
- 方案 B/C 已删除，只保留方案 A。
- 无用户账户 / 登录逻辑。

## 设计参考

- Linear：紧凑导航、克制配色、清晰的信息密度
- Asana / GanttPRO：任务表 + 时间线的专业甘特结构
- Sunsama：按日视图与时间节奏
- 浅色 / 深色双主题 + 钴蓝主色 + 灰蓝 / 鼠尾草 / 石板灰项目色
- 液态玻璃只用于顶栏、主题切换和弹窗，不铺满内容区
