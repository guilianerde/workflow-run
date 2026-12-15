// 零依赖示例。按传入文件检查，输出 ESLint 兼容的 JSON。
import fs from 'node:fs';

const rows = process.argv.slice(3).map(filePath => {
  const messages = [];
  fs.readFileSync(filePath, 'utf8').split(/\r?\n/).forEach((line, index) => {
    if (/[ \t]$/.test(line)) messages.push({ ruleId: 'trailing-space', line: index + 1, severity: 2, message: '行尾有多余空白' });
  });
  return { filePath, messages };
});
console.log(JSON.stringify(rows));
if (rows.some(row => row.messages.length)) process.exitCode = 1;
