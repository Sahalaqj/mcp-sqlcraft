/* sqlcraft_explain 的解释层:逐子句解释 SQL + 高危模式提醒(独立于 engine.js,不改引擎) */

const CLAUSE_PATTERNS = [
  { re: /^CREATE\s+TABLE\b/i, name: 'CREATE TABLE', zh: '建表:创建一个新表及其列定义。' },
  { re: /^INSERT\s+INTO\b/i, name: 'INSERT INTO', zh: '插入:向表中写入新行。' },
  { re: /^VALUES\b/i, name: 'VALUES', zh: '值列表:与 INSERT INTO 搭配,给出每行要写入的字段值。' },
  { re: /^(DELETE\s+FROM)\b/i, name: 'DELETE FROM', zh: '删除:从表中删除行。必须带 WHERE 限定范围,否则清空全表。' },
  { re: /^UPDATE\b/i, name: 'UPDATE', zh: '更新:修改表中已有行的字段值。必须带 WHERE 限定范围,否则改动全表。' },
  { re: /^SET\b/i, name: 'SET', zh: '赋值子句:UPDATE 中指定要修改的字段与目标值。' },
  { re: /^SELECT\b/i, name: 'SELECT', zh: '选择:声明要返回的字段或聚合结果。' },
  { re: /^SELECT\s+TOP\s+(\d+)\b/i, name: 'SELECT TOP', zh: '行数限制(SQL Server 语法):只返回前 N 行。' },
  { re: /^FROM\b/i, name: 'FROM', zh: '数据源:声明查询/写入的目标表。' },
  { re: /^WHERE\b/i, name: 'WHERE', zh: '过滤条件:只处理满足条件的行,DELETE/UPDATE 语句中是安全边界。' },
  { re: /^ORDER\s+BY\s+([\s\S]+)\s+(DESC|ASC)\s*(?:LIMIT|$)/i, name: 'ORDER BY', zh: '排序:按指定字段升序(ASC)或降序(DESC)排列结果。' },
  { re: /^ORDER\s+BY\b/i, name: 'ORDER BY', zh: '排序:按指定字段排列结果。' },
  { re: /^LIMIT\s+(\d+)\b/i, name: 'LIMIT', zh: '行数限制:只返回前 N 行。' },
  { re: /^FETCH\s+FIRST\s+(\d+)\s+ROWS\s+ONLY\b/i, name: 'FETCH FIRST', zh: '行数限制(Oracle 语法):只返回前 N 行。' },
];

function explainClauses(sql) {
  const lines = sql.split('\n').map((l) => l.trim()).filter(Boolean);
  const clauses = [];
  for (const line of lines) {
    const hit = CLAUSE_PATTERNS.find((p) => p.re.test(line));
    clauses.push({
      line,
      clause: hit ? hit.name : 'OTHER',
      meaning: hit ? hit.zh : '条件值或其他细节子句。',
    });
  }
  return clauses;
}

function hazardWarnings(sql) {
  const warnings = [];
  const hasWhere = /\bWHERE\b/i.test(sql);
  if (/\bDELETE\s+FROM\b/i.test(sql) && !hasWhere) {
    warnings.push('🚨 高危:DELETE 未带 WHERE 条件,将删除全表数据!');
  }
  if (/\bUPDATE\b/i.test(sql) && !hasWhere) {
    warnings.push('🚨 高危:UPDATE 未带 WHERE 条件,将改动全表数据!');
  }
  if (/\bSELECT\s+\*\b/i.test(sql)) {
    warnings.push('⚠️ SELECT * 可能触发全表扫描,建议只取需要的字段');
  }
  if (/LIKE\s+'%[^']+%'/i.test(sql)) {
    warnings.push('⚠️ 前置通配符 LIKE %..% 无法走索引,数据量大时会很慢');
  }
  if (/\bSELECT\b[\s\S]*\bCOUNT\s*\(/i.test(sql) && !hasWhere) {
    warnings.push('ℹ️ 全表 COUNT 在大表上代价高,可考虑加过滤条件或使用估算');
  }
  return warnings;
}

function explainSql(sql) {
  const text = (sql || '').trim();
  if (!text) return { error: '请提供要解释的 SQL 文本' };
  const clauses = explainClauses(text);
  const statement = (clauses[0] && clauses[0].clause) || 'OTHER';
  return {
    statement_type: statement,
    clauses,
    warnings: hazardWarnings(text),
  };
}

module.exports = { explainSql };
