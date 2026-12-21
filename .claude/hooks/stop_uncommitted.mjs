#!/usr/bin/env node
// Stop 훅: 세션이 멈추려 할 때 커밋 안 된 변경(추적 안 하는 새 파일 포함)이 있으면 경고합니다.
// - 처음 멈출 때: 한 번 막고(exit 2) 파일 목록을 에이전트에게 돌려줍니다. 에이전트가 커밋·푸시하거나 남기는 까닭을 말하게 합니다.
// - 같은 멈춤에서 다시 불리면(stop_hook_active): 막지 않고 사람에게 보이는 경고(systemMessage)만 남깁니다. 끝없이 막히는 일을 피합니다.
// data/ 처럼 .gitignore에 있는 것은 git status에 나오지 않으므로 경고하지 않습니다.
import { execFileSync } from "node:child_process";

let input = {};
try {
  const raw = await new Promise((resolve) => {
    let s = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (s += c));
    process.stdin.on("end", () => resolve(s));
    process.stdin.on("error", () => resolve(s));
  });
  input = raw.trim() ? JSON.parse(raw) : {};
} catch {
  input = {};
}

const cwd = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
let status = "";
try {
  status = execFileSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" });
} catch {
  process.exit(0); // git 저장소가 아니거나 git이 없으면 아무것도 하지 않습니다.
}

const lines = status.split("\n").filter((l) => l.trim() !== "");
if (lines.length === 0) process.exit(0);

const shown = lines.slice(0, 20).join("\n");
const more = lines.length > 20 ? `\n… 그 밖에 ${lines.length - 20}개` : "";
const msg =
  `커밋 안 된 변경이 ${lines.length}개 있습니다 (CLAUDE.md "커밋과 푸시").\n${shown}${more}\n` +
  `단계가 끝났으면 커밋하고 푸시하세요. 일부러 남기는 것이면 그 까닭을 보고에 적으세요.`;

if (input.stop_hook_active) {
  process.stdout.write(JSON.stringify({ systemMessage: `경고: ${msg}` }));
  process.exit(0);
}
process.stderr.write(msg + "\n");
process.exit(2);
