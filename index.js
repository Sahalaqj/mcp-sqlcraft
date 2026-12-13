#!/usr/bin/env node
/* mcp-sqlcraft — MCP stdio server wrapping the SQL Craft engine (engine.js, 零改动) */

const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const { nlToSql, DIALECTS } = require('./engine.js');
const { explainSql } = require('./explain.js');

const DIALECT_IDS = Object.keys(DIALECTS);

const server = new McpServer({
  name: 'mcp-sqlcraft',
  version: '0.1.0',
});

server.registerTool(
  'sqlcraft_generate',
  {
    title: 'SQLCraft 中文 NL→SQL 生成',
    description:
      '把中文自然语言需求翻译成 SQL(纯本地规则、零网络请求)。支持查询/聚合(COUNT/AVG/SUM/MAX/MIN)、条件、排序、行数限制,以及 UPDATE/DELETE/INSERT/CREATE TABLE。返回 {sql, warnings, dialect},warnings 中会标记 SELECT * 全表扫描、无 WHERE 的高危 DELETE/UPDATE 等风险。方言可用 sqlcraft_dialects 查询。',
    inputSchema: {
      query: z.string().describe('中文自然语言需求,例如「查 users 表里 age 大于 30 的记录,按 created_at 降序,前 10 条」'),
      dialect: z
        .enum(DIALECT_IDS)
        .optional()
        .describe('目标 SQL 方言,缺省 mysql;query 文本中直接提到方言名(如 "postgresql")时自动优先'),
    },
  },
  async ({ query, dialect }) => {
    const result = nlToSql(query, dialect);
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  }
);

server.registerTool(
  'sqlcraft_explain',
  {
    title: 'SQL 逐句解释',
    description:
      '逐句解释一条 SQL(支持中英文输出混合):SELECT/FROM/WHERE/ORDER BY/LIMIT/TOP/FETCH FIRST/INSERT/UPDATE/DELETE/CREATE TABLE 各子句的含义,并附带高危模式提醒(无 WHERE 的 DELETE/UPDATE、SELECT *、前置通配符 LIKE 等)。',
    inputSchema: {
      sql: z.string().describe('要解释的 SQL 文本'),
    },
  },
  async ({ sql }) => {
    const result = explainSql(sql);
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  }
);

server.registerTool(
  'sqlcraft_dialects',
  {
    title: '支持方言列表',
    description: '列出 SQLCraft 支持的 6 种 SQL 方言及其标识符包裹符与行数限制语法,用于为 sqlcraft_generate 选择 dialect 参数。',
    inputSchema: {},
  },
  async () => {
    const result = DIALECT_IDS.map((id) => ({
      id,
      label: DIALECTS[id].label,
      identifier_quote: DIALECTS[id].wrap('column'),
      limit_syntax:
        DIALECTS[id].topLimit ? 'SELECT TOP n ...' : DIALECTS[id].fetchLimit ? '... FETCH FIRST n ROWS ONLY' : '... LIMIT n',
    }));
    return { content: [{ type: 'text', text: JSON.stringify({ dialects: result }, null, 2) }] };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write('[mcp-sqlcraft] fatal: ' + (err && err.stack ? err.stack : String(err)) + '\n');
  process.exit(1);
});
