# 项目管理面板 · 方案 A

项目管理工作台：项目 + 待办两层排期、甘特图、按日视图，本地 SQLite 持久化 + SSE 多标签同步。

## 本地运行

要求：Node.js >= 22.5（当前使用 Node 24，内置 `node:sqlite`）。

```bash
npm start
# 或 node server.mjs
```

默认只监听本机：

- http://127.0.0.1:8080/
- http://127.0.0.1:8080/p/a/index.html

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
- 全新数据库首次启动会自动建表并写入演示数据；当前数据库已清空，重启不会自动回灌。
- 表：`projects`、`todos`、`meta`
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

- 项目：新建、编辑、删除；删除前提示会级联删除的待办数量
- 待办：新建、编辑、删除、勾选完成、编辑进度
- 甘特图：项目/待办两层时间范围、平均进度、今日线、筛选、折叠、时间缩放
- 拖拽改期：待办条按天移动；项目条平移时同步移动其待办，超出项目时段会回滚并提示
- 按日视图：周切换、点选日期、回到今天、按项目分组、完成状态
- 同步：SSE 推送；更新携带版本号，过期页面写入会收到 409 并刷新
- 本地持久化：刷新、重启服务后数据仍在
- 浅色 / 深色模式：跟随系统偏好，顶栏右侧按钮切换，选择保存在 localStorage
- 液态玻璃：只用于顶栏、主题切换按钮和弹窗等浮层，内容区保持实色可读
- 可访问性：弹窗焦点锁定与恢复、Esc 关闭、甘特条键盘打开、按钮状态和表单错误具备读屏标签

## API

- `GET /api/state`
- `GET /api/events`（SSE）
- `GET /api/health`
- `POST /api/projects`
- `PATCH /api/projects/:id`
- `DELETE /api/projects/:id`
- `POST /api/todos`
- `PATCH /api/todos/:id`
- `DELETE /api/todos/:id`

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
