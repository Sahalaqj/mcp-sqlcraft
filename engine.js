/* SQL Craft — 中文自然语言转 SQL 引擎(纯本地规则,无网络请求) */

const DIALECTS = {
  mysql: { id: 'mysql', label: 'MySQL', wrap: (id) => '`' + id + '`' },
  postgresql: { id: 'postgresql', label: 'PostgreSQL', wrap: (id) => '"' + id + '"' },
  sqlite: { id: 'sqlite', label: 'SQLite', wrap: (id) => '"' + id + '"' },
  sqlserver: { id: 'sqlserver', label: 'SQL Server', wrap: (id) => '[' + id + ']', topLimit: true },
  oracle: { id: 'oracle', label: 'Oracle', wrap: (id) => '"' + id.toUpperCase() + '"', fetchLimit: true },
  clickhouse: { id: 'clickhouse', label: 'ClickHouse', wrap: (id) => '`' + id + '`' },
};

const AGG_KEYWORDS = [
  { re: /数量|多少|几条|计数|count/i, fn: 'COUNT' },
  { re: /平均|均值|avg/i, fn: 'AVG' },
  { re: /总和|合计|sum/i, fn: 'SUM' },
  { re: /最大|最高|max/i, fn: 'MAX' },
  { re: /最小|最低|min/i, fn: 'MIN' },
];

const CMP_KEYWORDS = [
  { re: /大于|超过|高于|以上/, op: '>' },
  { re: /大于等于|不低于|不少于/, op: '>=' },
  { re: /小于|低于|不足|以下/, op: '<' },
  { re: /小于等于|不超过|不多于/, op: '<=' },
  { re: /不等于|不等于|!=/, op: '<>' },
  { re: /等于|是|为/, op: '=' },
];

function detectDialect(input, fallback) {
  const map = { mysql: 'mysql', postgres: 'postgresql', pgsql: 'postgresql', sqlite: 'sqlite', 'sql server': 'sqlserver', mssql: 'sqlserver', oracle: 'oracle', clickhouse: 'clickhouse' };
  const lower = input.toLowerCase();
  for (const key of Object.keys(map)) {
    if (lower.includes(key)) return DIALECTS[map[key]];
  }
  return DIALECTS[fallback] || DIALECTS.mysql;
}

function extractTable(text) {
  // 匹配 "users 表" / "从 users 表" / "user表" / "在 users 表"
  const m = text.match(/([A-Za-z_][A-Za-z0-9_.]*)\s*(?:数据)?表/) || text.match(/(?:从|在|查|更新|修改|删除|插入|写入|向)\s*([A-Za-z_][A-Za-z0-9_.]*)/);
  if (m) return m[1];
  // 中文表名兜底:取第一个词组
  const cn = text.match(/(?:从|在|查|更新|修改|删除|插入|写入|向)\s*([\u4e00-\u9fa5A-Za-z0-9_]+)/);
  return cn ? cn[1] : 'table_name';
}

function extractConditions(text, dialect) {
  const conds = [];
  // 直接扫描全文:"字段 比较 值"("其中/满足"等引导词可有可无)
  const re = /([\u4e00-\u9fa5A-Za-z_][\u4e00-\u9fa5A-Za-z0-9_]*)\s*(大于等于|不超过|不等于|不低于|不多于|大于|超过|高于|以上|小于等于|小于|低于|不足|以下|不多于|包含|含|等于|是|为)\s*([^\s,，。并且且]+)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const field = m[1];
    const kw = m[2];
    const rawVal = m[3].replace(/[。,.!!,、]+$/, '');
    let op = '=';
    let isLike = false;
    if (/包含|含/.test(kw)) { op = 'LIKE'; isLike = true; }
    else {
      const hit = CMP_KEYWORDS.find((k) => k.re.test(kw));
      op = hit ? hit.op : '=';
    }
    const isNum = /^-?\d+(\.\d+)?$/.test(rawVal);
    let sqlVal;
    if (isLike) sqlVal = "'%" + rawVal + "%'";
    else if (isNum) sqlVal = rawVal;
    else if (/^(true|false|null)$/i.test(rawVal)) sqlVal = rawVal.toUpperCase();
    else sqlVal = "'" + rawVal + "'";
    conds.push(dialect.wrap(field) + ' ' + op + ' ' + sqlVal);
  }
  return conds;
}

function extractColumns(text, dialect, tableName) {
  // "查 products 表的 name 和 price" / "查 users 表里 age"
  const m = text.match(/表(?:里|中|的)?\s*(?:的)?\s*([\u4e00-\u9fa5A-Za-z_][\u4e00-\u9fa5A-Za-z0-9_,，、和与\s]*?)(?=\s*(?:，|,|。|其中|满足|条件|按|排序|排列|降序|升序|前\s*\d|并且|且|数量|多少|平均|总和|合计|最大|最小|最高|最低|大于|小于|超过|低于|包含|等于|$))/);
  if (m && m[1]) {
    const cols = m[1].split(/[,,、]|和|与/).map((s) => s.trim()).filter((s) => s && s !== tableName && !/^(所有|全部|数据|记录|信息|内容)$/.test(s));
    if (cols.length) return cols.map((c) => dialect.wrap(c));
  }
  return null;
}

function extractOrderLimit(text) {
  const out = { orderCol: null, desc: false, limit: null };
  const om = text.match(/按\s*([\u4e00-\u9fa5A-Za-z_][\u4e00-\u9fa5A-Za-z0-9_]*)\s*(?:排序|排列|降序|倒序|升序)?/);
  if (om) {
    out.orderCol = om[1];
    out.desc = /降序|倒序|从高到低|从多到少/.test(text);
  }
  const lm = text.match(/前\s*(\d+)\s*(?:条|个|名|行)?/) || text.match(/(?:限制|最多)\s*(\d+)/) || text.match(/limit\s*(\d+)/i);
  if (lm) out.limit = parseInt(lm[1], 10);
  return out;
}

function detectWarnings(kind, sql, hasWhere, selectCols) {
  const warnings = [];
  if (kind === 'select' && selectCols === '*') {
    warnings.push('⚠️ SELECT * 可能触发全表扫描,建议只取需要的字段');
  }
  if ((kind === 'delete' || kind === 'update') && !hasWhere) {
    warnings.push('🚨 高危:DELETE/UPDATE 未带 WHERE 条件,将影响全表!请确认后执行');
  }
  if (/LIKE\s+'%[^']+%'/i.test(sql)) {
    warnings.push('⚠️ 前置通配符 LIKE %..% 无法走索引,数据量大时会很慢');
  }
  if (kind === 'select' && !/WHERE/i.test(sql) && /COUNT\s*\(/i.test(sql)) {
    warnings.push('ℹ️ 全表 COUNT 在大表上代价高,可考虑加过滤条件或使用估算');
  }
  return warnings;
}

function buildSelect(text, dialect) {
  const agg = AGG_KEYWORDS.find((k) => k.re.test(text));
  const table = extractTable(text);
  const conds = extractConditions(text, dialect);
  const { orderCol, desc, limit } = extractOrderLimit(text);
  let selectCols;
  if (agg) {
    // 聚合目标:"平均的 age"/"age 的平均"/"统计 users" → COUNT(*)
    const target = text.match(/(?:平均|均值|总和|合计|最大|最高|最小|最低)\s*(?:的)?\s*([\u4e00-\u9fa5A-Za-z_][\u4e00-\u9fa5A-Za-z0-9_]*)/) || text.match(/([\u4e00-\u9fa5A-Za-z_][\u4e00-\u9fa5A-Za-z0-9_]*)\s*(?:的)?(?:平均|均值|总和|合计|最大|最高|最小|最低)/);
    const aggCol = target && !/^(数量|多少|记录|所有)$/.test(target[1]) ? dialect.wrap(target[1]) : '*';
    selectCols = [agg.fn + '(' + (agg.fn === 'COUNT' && aggCol === '*' ? '*' : aggCol) + ') AS ' + dialect.wrap('统计值')];
  } else {
    selectCols = extractColumns(text, dialect, table) || ['*'];
  }
  let sql = 'SELECT ' + selectCols.join(', ') + '\nFROM ' + dialect.wrap(table);
  if (conds.length) sql += '\nWHERE ' + conds.join('\n  AND ');
  if (orderCol) sql += '\nORDER BY ' + dialect.wrap(orderCol) + (desc ? ' DESC' : ' ASC');
  if (limit != null) {
    if (dialect.topLimit) {
      sql = sql.replace(/^SELECT /, 'SELECT TOP ' + limit + ' ');
    } else if (dialect.fetchLimit) {
      sql += '\nFETCH FIRST ' + limit + ' ROWS ONLY';
    } else {
      sql += '\nLIMIT ' + limit;
    }
  }
  sql += ';';
  return { sql, hasWhere: conds.length > 0, selectCols: selectCols.join(',') };
}

function buildMutation(text, kind, dialect) {
  const table = extractTable(text);
  const conds = extractConditions(text, dialect);
  let sql;
  if (kind === 'delete') {
    sql = 'DELETE FROM ' + dialect.wrap(table);
    if (conds.length) sql += '\nWHERE ' + conds.join('\n  AND ');
    sql += ';';
  } else if (kind === 'update') {
    // "把 users 表的 status 改成 active" / "把 status 改成 active"
    const set = text.match(/(?:把|将)\s*([\u4e00-\u9fa5A-Za-z_][\u4e00-\u9fa5A-Za-z0-9_.]*)\s*(?:数据)?\s*表?\s*的?\s*([\u4e00-\u9fa5A-Za-z_][\u4e00-\u9fa5A-Za-z0-9_]*)\s*(?:改成|改为|设为|设置为|更新为|修改为|置为)\s*([^\s,，。]+)/);
    if (!set) return { error: '未能识别要修改的字段,请用「把 <表> 的 <字段> 改成 <值>」的句式' };
    sql = 'UPDATE ' + dialect.wrap(table) + '\nSET ' + dialect.wrap(set[2]) + ' = ' + (/^-?\d+(\.\d+)?$/.test(set[3]) ? set[3] : "'" + set[3].replace(/['"]/g, '') + "'");
    if (conds.length) sql += '\nWHERE ' + conds.join('\n  AND ');
    sql += ';';
  } else {
    // insert
    const vals = text.match(/(?:插入|新增|添加|写入)(?:一条|一条记录)?[^。]*?(?:值|数据)(?:为|是|:|:)?\s*(.+)$/);
    if (!vals) return { error: '未能识别要插入的数据,请用「向 <表> 插入数据:字段1=值1, 字段2=值2」的句式' };
    const pairs = vals[1].split(/[,，、]+/).map((p) => p.trim().split(/[=＝:：]/)).filter((p) => p.length === 2);
    if (!pairs.length) return { error: '未识别到「字段=值」对,示例:name=张三, age=30' };
    const cols = pairs.map((p) => dialect.wrap(p[0].trim()));
    const values = pairs.map((p) => (/^-?\d+(\.\d+)?$/.test(p[1].trim()) ? p[1].trim() : "'" + p[1].trim().replace(/['"]/g, '') + "'"));
    sql = 'INSERT INTO ' + dialect.wrap(table) + '\n  (' + cols.join(', ') + ')\nVALUES\n  (' + values.join(', ') + ');';
  }
  return { sql, hasWhere: conds.length > 0 };
}

function detectKind(text) {
  if (/创建|新建.*表|建表|CREATE TABLE/i.test(text) && !/查询/.test(text)) return 'create';
  if (/删除|删掉|移除|去掉|DELETE FROM/i.test(text)) return 'delete';
  if (/更新|修改|改成|改为|设为|置为|UPDATE/i.test(text)) return 'update';
  if (/插入|新增|添加|写入|INSERT/i.test(text)) return 'insert';
  return 'select';
}

function formatSql(sql) {
  return sql
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\b(SELECT|FROM|WHERE|AND|OR|ORDER BY|GROUP BY|LIMIT|INSERT INTO|VALUES|UPDATE|SET|DELETE FROM|FETCH FIRST|TOP)\b/g, (w) => w)
    .trim();
}

/**
 * 主入口:中文自然语言 → SQL
 * @returns {{sql: string, warnings: string[], dialect: string} | {error: string}}
 */
function nlToSql(input, dialectId) {
  const text = input.trim();
  if (!text) return { error: '请输入中文需求描述' };
  const dialect = detectDialect(text, dialectId);
  const kind = detectKind(text);
  let built;
  if (kind === 'create') {
    const table = extractTable(text.replace(/创建|新建|建/, '从'));
    built = {
      sql: 'CREATE TABLE ' + dialect.wrap(table) + ' (\n  ' + dialect.wrap('id') + ' BIGINT PRIMARY KEY AUTO_INCREMENT,\n  ' + dialect.wrap('created_at') + ' TIMESTAMP DEFAULT CURRENT_TIMESTAMP\n);',
      hasWhere: true,
      selectCols: '-',
    };
  } else if (kind === 'select') {
    built = buildSelect(text, dialect);
  } else {
    built = buildMutation(text, kind, dialect);
    if (built.error) return { error: built.error };
  }
  let sql = formatSql(built.sql);
  const warnings = detectWarnings(kind, sql, built.hasWhere, built.selectCols);
  return { sql, warnings, dialect: dialect.label };
}

/* 供 Node 环境自测使用 */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { nlToSql, DIALECTS };
}
