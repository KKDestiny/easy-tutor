# Contributing to EasyTutor

感谢你愿意参与 EasyTutor。这个项目面向家庭和学校的真实学习数据，提交前请优先考虑数据安全与可回滚性。

## 开发环境

- Node.js >= 22.5
- 后端使用 Node.js 内置 `node:sqlite`
- 前端使用 React + Vite

```bash
# 后端
cd server
npm ci
npm run dev

# 前端
cd web
npm ci
npm run dev
```

前端开发服务器默认把 `/api` 代理到后端。首次启动请使用独立数据目录，不要直接拿正式 `data/` 做实验。

## 提交前检查

```bash
npm --prefix web run build
node scripts/no-native-select.mjs
node --experimental-sqlite scripts/memory-smoke.mjs
```

涉及具体模块时，请同时运行对应的 `scripts/*-smoke.mjs` 或验收脚本。

## 代码约定

- 不提交 `.env`、`data/`、SQLite 数据库、教材/课外书原文件、`node_modules/` 与构建产物。
- 前端不使用系统原生 `<select>` / `<option>`，统一使用 `web/src/components.jsx` 里的 `Select`。
- 数据库结构变更必须通过可重复执行的迁移，并考虑旧库升级。
- 涉及删除、覆盖、迁移、账号和权限的改动，需要在说明中写清失败路径与回滚方式。
- 孩子与学校的真实数据不能进入测试夹具、截图或日志。

## 提交信息

使用 Conventional Commits：

```text
feat: 新增某个功能
fix: 修复某个问题
docs: 更新文档
refactor: 重构但不改变行为
test: 增加测试
chore: 构建、依赖或杂项
```

## Pull Request

PR 描述请包含：

1. 改动目的
2. 主要实现方式
3. 已验证的命令与结果
4. 是否涉及数据库迁移、权限或数据删除
5. 界面改动请附截图（使用脱敏数据）

## License

提交代码即表示你同意以 [AGPL-3.0](./LICENSE) 授权你的贡献。
