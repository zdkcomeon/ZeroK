import type { GitPublishAction } from "./preferences";

/** 提交快捷按钮每次复用的同一套指令。 */
export const commitTaskInstructions = `严格按这个顺序，不要调换，也不要先改文件。
1. 查看 git status 和 git diff，包括已暂存的变更。用一行祈使句写出提交说明，先把这行摘要告诉用户。
2. 摘要写完后，再暂存并提交。不要提交 .env、密钥、证书和 .zerok。
3. 已被 .gitignore 忽略、但仍是已跟踪文件的删除或修改，用 git add -f 暂存。不要因为忽略规则中止提交。
4. 不要使用 --no-verify，不要强行推送。
5. 若动作是仅提交，到提交为止。若动作是提交并推送，提交成功后再推送；没有上游时推送到 origin 并设置上游。没有远程仓库就说明已保留在本地。
6. 最后用一句话报告提交说明和结果。`;

export function commitTaskPrompt(action: GitPublishAction) {
  const actionLine = action === "commit" ? "仅提交，不要推送。" : "提交并推送。";
  return `提交当前更改\n\n请复用 Skill「提交更改」的这套指令。\n动作：${actionLine}\n\n${commitTaskInstructions}`;
}
