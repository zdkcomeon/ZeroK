import type { TurnStatus } from "../shared/protocol";

function statusLabel(status: TurnStatus) {
  if (status === "complete") return "任务已完成";
  if (status === "error") return "任务失败";
  if (status === "stopped") return "任务已停止";
  return "任务状态已更新";
}

/** 桌面/浏览器通知：任务结束且用户未盯着该任务时使用。 */
export async function notifyTaskFinished(title: string, status: TurnStatus, tag?: string) {
  if (typeof Notification === "undefined") return;
  try {
    let permission = Notification.permission;
    if (permission === "default") {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") return;
    const notification = new Notification(title.trim() || "ZeroK 任务", {
      body: statusLabel(status),
      tag: tag ? `zerok-task-${tag}` : undefined,
      silent: false,
    });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  } catch {
    // 权限或环境不支持时静默跳过。
  }
}

export function isDocumentAttentive() {
  return typeof document !== "undefined" && document.hasFocus() && !document.hidden;
}
