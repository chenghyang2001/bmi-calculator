// Turns the output of the AI review (.github/workflows/ai-review.yml) into a
// pass or a fail. Anything but an explicit, consistent pass is a failure: no
// output, unreadable output, a missing field, or a "pass" with blocking findings.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SEVERITIES = ['high', 'medium', 'low'];
const BLOCKING = ['high', 'medium'];

const isText = (value) => typeof value === 'string' && value.trim() !== '';

// `log` is the action's execution file: a JSON array of messages, whose last
// "result" message holds the review. Returns { passed, reason, summary, findings }.
export function judge(conclusion, log) {
  const noVerdict = (reason) => ({ passed: false, reason: `沒有有效結論：${reason}`, summary: '', findings: [] });

  if (conclusion !== 'success') return noVerdict('審查沒有成功執行完');
  if (!isText(log)) return noVerdict('審查沒有輸出');

  let messages;
  try {
    messages = JSON.parse(log);
  } catch {
    return noVerdict('輸出不是 JSON');
  }
  if (!Array.isArray(messages)) return noVerdict('輸出不是訊息清單');
  const result = messages.findLast((message) => message?.type === 'result');
  if (result?.subtype !== 'success' || result.is_error !== false) return noVerdict('審查沒有正常結束');
  const review = result.structured_output;
  if (review === null || typeof review !== 'object') return noVerdict('缺少結構化結論');

  const { verdict, summary, findings } = review;
  if (verdict !== 'pass' && verdict !== 'fail') return noVerdict('verdict 不是 pass 或 fail');
  if (!isText(summary)) return noVerdict('缺少 summary');
  if (!Array.isArray(findings)) return noVerdict('缺少 findings');
  const valid = findings.every(
    (finding) => SEVERITIES.includes(finding?.severity) && isText(finding.file) && isText(finding.problem),
  );
  if (!valid) return noVerdict('有發現的格式不正確');

  const blocking = findings.filter((finding) => BLOCKING.includes(finding.severity)).length;
  if (blocking > 0) return { passed: false, reason: `不通過：${blocking} 項必須修正的發現`, summary, findings };
  if (verdict === 'fail') return { passed: false, reason: '不通過：審查者判定 fail', summary, findings };
  return { passed: true, reason: '通過', summary, findings };
}

// The review text is written by a model that has read the pull request, so it is
// untrusted. This keeps it on one line and stops it from acting as a workflow
// command (::error::, ##[group]), Markdown, HTML or a mention.
export function toPlainText(text) {
  return text
    .replace(/sk-ant-[\w-]+|gh[a-z]_\w+|github_pat_\w+|[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[已移除]')
    .replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/::/g, ': :')
    .replace(/##\[/g, '## [')
    .replace(/`/g, "'")
    .trim()
    .slice(0, 2000);
}

export function report(topic, { passed, reason, summary, findings }) {
  const lines = [`${topic}：${reason}`];
  if (summary) lines.push(`摘要：${toPlainText(summary)}`);
  for (const { severity, file, problem } of findings) {
    lines.push(`[${severity}] ${toPlainText(file)}：${toPlainText(problem)}`);
  }
  // Inside a code block, GitHub renders none of it. toPlainText removes backticks.
  const markdown = `## ${passed ? '✅' : '❌'} ${topic}：${reason}\n\n\`\`\`text\n${lines.slice(1).join('\n')}\n\`\`\`\n`;
  return { lines, markdown };
}

function readLog(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { REVIEW_TOPIC = 'AI 審查', REVIEW_CONCLUSION, REVIEW_FILE = '', GITHUB_STEP_SUMMARY } = process.env;
  const result = judge(REVIEW_CONCLUSION, readLog(REVIEW_FILE));
  const { lines, markdown } = report(REVIEW_TOPIC, result);
  console.log(lines.join('\n'));
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, markdown);
  if (!result.passed) process.exitCode = 1;
}
