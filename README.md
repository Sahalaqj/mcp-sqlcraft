# mcp-sqlcraft

一个把**中文自然语言翻译成 SQL** 的 MCP server——纯本地规则、零网络请求、零数据上传,支持 MySQL / PostgreSQL / SQLite / SQL Server / Oracle / ClickHouse 六种方言,并为 `SELECT *`、无 `WHERE` 的 `DELETE/UPDATE` 等高危写法自动给出中文风险提示。

## Install

```bash
claude mcp add sqlcraft -- npx -y mcp-sqlcraft
```

或全局安装后直接运行(stdio 传输):

```bash
npm install -g mcp-sqlcraft
mcp-sqlcraft
```

也可以从源码运行:`git clone` 本仓库后 `npm install && npm start`。

## Tools

| Tool | 说明 | 输入 | 输出 |
| --- | --- | --- | --- |
| `sqlcraft_generate` | 中文自然语言 → SQL。支持查询、聚合(COUNT/AVG/SUM/MAX/MIN)、条件、排序、行数限制,以及 UPDATE / DELETE / INSERT / CREATE TABLE | `query`(中文需求)、`dialect`(可选,缺省 mysql,query 中提及方言名会自动识别) | `{sql, warnings, dialect}` |
| `sqlcraft_explain` | 逐句解释一条 SQL 的每个子句含义,并附高危模式提醒 | `sql`(要解释的 SQL 文本) | `{statement_type, clauses[], warnings[]}` |
| `sqlcraft_dialects` | 列出支持的 6 种方言及各自标识符包裹符、行数限制语法 | 无 | `{dialects[]}` |

## 示例

输入(query, dialect=mysql):

> 查 users 表里 age 大于 30 的用户,按 created_at 降序,前 10 条

输出:

```sql
SELECT *
FROM `users`
WHERE `age` > 30
ORDER BY `created_at` DESC
LIMIT 10;
```

`sqlcraft_generate` 同时返回 warnings,例如上面的查询会提示 `SELECT *` 可能触发全表扫描。

## 方言支持

| dialect | 标识符包裹 | 行数限制语法 |
| --- | --- | --- |
| mysql | `` `col` `` | `LIMIT n` |
| postgresql | `"col"` | `LIMIT n` |
| sqlite | `"col"` | `LIMIT n` |
| sqlserver | `[col]` | `SELECT TOP n ...` |
| oracle | `"COL"`(大写) | `FETCH FIRST n ROWS ONLY` |
| clickhouse | `` `col` `` | `LIMIT n` |

## 安全模型

引擎是纯本地规则(约 220 行 JS,零依赖核心),**不发起任何网络请求,不接触任何数据库连接**,只做文本→SQL 的翻译与风险提示,适合在需要数据不出本地的场景下接入 Claude Desktop / Claude Code 等 MCP 客户端。

## License

MIT
