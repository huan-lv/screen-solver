import { ipcMain, BrowserWindow } from "electron";
import { solve } from "../services/ai/router";
import { createOverlayWindow } from "../windows/overlayWindow";
import { saveHistoryRecord } from "../services/history";
import { getActiveProviderId } from "../services/ai/registry";
import {
  closeFloatWindow,
  createFloatWindow,
  getClosingFloatWindow,
  getFloatWindow,
} from "../windows/floatWindow";
import { assertTrustedRenderer } from "../services/trustedRenderer";

const FLOAT_READY_TIMEOUT_MS = 10_000;
const MAX_FLOAT_TEXT_CHARS = 50_000;
const floatReadyWaiters = new WeakMap<BrowserWindow, Promise<void>>();
const readyFloatWindows = new WeakSet<BrowserWindow>();
const trackedFloatWindows = new WeakSet<BrowserWindow>();
let floatHandlersRegistered = false;
let invalidateActiveRequest: () => void = () => undefined;

/** 让截图/提取文字流程在替换悬浮窗前取消仍在运行的 AI 请求。 */
export function cancelActiveFloatRequest(): void {
  invalidateActiveRequest();
}

/**
 * 获取仍可使用的悬浮窗 WebContents。
 *
 * BrowserWindow 的销毁是异步竞态，单独先判断 isDestroyed() 再读取
 * win.webContents 仍然可能在两步之间失效，因此这里统一捕获访问异常。
 */
function getLiveFloatContents(win: BrowserWindow): Electron.WebContents | null {
  try {
    if (win.isDestroyed()) return null;
    const contents = win.webContents;
    return contents.isDestroyed() ? null : contents;
  } catch {
    return null;
  }
}

function trackFloatWindow(win: BrowserWindow): void {
  if (trackedFloatWindows.has(win)) return;

  // renderer reload 会创建新的 Vue 实例。不能沿用旧文档的 ready 标记，
  // 否则重载后的第一条消息可能在新路由挂载前发送。
  // 先保存 WebContents 引用。BrowserWindow 触发 closed 时，访问
  // win.webContents 可能抛出 "Object has been destroyed"。
  const contents = getLiveFloatContents(win);
  if (!contents) return;
  trackedFloatWindows.add(win);
  const clearReady = (): void => {
    readyFloatWindows.delete(win);
  };
  contents.on("did-start-loading", clearReady);
  // hash 路由或文档导航可能没有重新创建可观察旧 ready 状态的 Vue 实例。
  // 因此在主 frame 导航事件中再次清理，下一次调用必须等待新的 ready 通知。
  contents.on("did-navigate", clearReady);
  win.once("closed", () => {
    readyFloatWindows.delete(win);
    // WebContents 会随窗口一起销毁，不再通过 win.webContents 做清理。
    // 这里故意只清理 WeakSet 状态，避免在 closed 回调中访问已销毁对象。
  });
}

/**
 * 等待 Vue 悬浮窗路由挂载后再发送第一条消息。
 *
 * renderer 加载失败时必须 reject，不能让截图请求永久挂起。同一窗口的并发
 * 调用共享一个 waiter，避免重复安装多个 `float-ready` 监听器。
 */
function waitForFloatReady(win: BrowserWindow): Promise<void> {
  trackFloatWindow(win);
  // 关闭竞态期间不能重复读取 win.webContents；保存引用后只操作这个对象。
  const contents = getLiveFloatContents(win);
  if (!contents) {
    return Promise.reject(new Error("悬浮窗已关闭，无法显示结果"));
  }

  if (readyFloatWindows.has(win)) return Promise.resolve();

  const existing = floatReadyWaiters.get(win);
  if (existing) return existing;

  const promise = new Promise<void>((resolve, reject) => {
    let settled = false;

    const cleanup = (): void => {
      clearTimeout(timeout);
      ipcMain.removeListener("float-ready", onReady);
      try {
        contents.removeListener("did-fail-load", onFail);
      } catch {
        // WebContents 可能已经进入销毁流程，监听器会随对象一起释放。
      }
      win.removeListener("closed", onClosed);
      if (floatReadyWaiters.get(win) === promise) {
        floatReadyWaiters.delete(win);
      }
    };

    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve();
    };

    const onReady = (event: Electron.IpcMainEvent): void => {
      if (
        event.sender === contents &&
        event.senderFrame === event.sender.mainFrame
      ) {
        readyFloatWindows.add(win);
        finish();
      }
    };
    const onFail = (
      _event: Electron.Event,
      errorCode: number,
      errorDescription: string,
    ): void => {
      finish(
        new Error(
          `悬浮窗加载失败 (${errorCode}): ${errorDescription || "未知错误"}`,
        ),
      );
    };
    const onClosed = (): void => {
      finish(new Error("悬浮窗在加载完成前被关闭"));
    };
    const timeout = setTimeout(() => {
      finish(new Error("悬浮窗加载超时，请重试"));
    }, FLOAT_READY_TIMEOUT_MS);

    ipcMain.on("float-ready", onReady);
    contents.once("did-fail-load", onFail);
    win.once("closed", onClosed);
  });

  floatReadyWaiters.set(win, promise);
  return promise;
}

/** 向悬浮窗发送消息；窗口关闭竞态只记录警告，不让主流程失败。 */
function sendFloat(win: BrowserWindow, channel: string, ...args: unknown[]): void {
  try {
    // 检查与 send 之间仍可能发生 closed 事件，因此把检查和发送放进同一个
    // try 块。尤其不能在 try 外访问 win.webContents，否则销毁竞态会升级为
    // 未捕获的主进程异常。
    const contents = getLiveFloatContents(win);
    if (!contents) return;
    contents.send(channel, ...args);
  } catch (error) {
    // 生命周期检查和发送之间 renderer 可能刚好消失，例如用户按 Alt+F4
    // 正在关闭无边框窗口。这里的 IPC 属于尽力发送，不能让该竞态反向拒绝
    // 主进程业务 handler。
    console.warn(
      `[Float] 无法发送 ${channel}:`,
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** 等旧悬浮窗真正关闭，避免新旧窗口加载事件交叉。 */
async function closeFloatAndWait(): Promise<void> {
  const win = getFloatWindow() ?? getClosingFloatWindow();
  if (!win || win.isDestroyed()) {
    closeFloatWindow();
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      win.removeListener("closed", finish);
      resolve();
    };
    // renderer 可能正在结束长流或执行 beforeunload，从而延迟 close。不能让
    // 超时直接释放调用方而旧 BrowserWindow 仍存活，否则下一次搜题会短暂创建
    // 两个置顶悬浮窗，IPC 事件也可能交叉。
    const timeout = setTimeout(() => {
      if (!win.isDestroyed()) {
        try {
          // 关闭是用户或应用主动发起的。宽限期后强制销毁原生窗口，避免旧
          // renderer 永远卡住窗口生命周期闸门。
          win.destroy();
        } catch {
          // destroy() 可能与 Chromium 退出竞态；closed 监听或下面的 finish
          // 兜底逻辑仍会负责结束 waiter。
        }
      }
      finish();
    }, 2_000);
    win.once("closed", finish);
    if (!win.isDestroyed() && win.isVisible()) win.hide();
    if (getFloatWindow() === win) closeFloatWindow(win);
    if (win.isDestroyed()) finish();
  });
}

export function regFloat(): void {
  if (floatHandlersRegistered) return;
  floatHandlersRegistered = true;

  // 即使 renderer 在调用方开始等待之前就已报告 ready，也要记录状态。
  // 例如用户可能在已经打开的悬浮窗中直接确认文字。
  ipcMain.on("float-ready", (event) => {
    try {
      const win = getFloatWindow();
      assertTrustedRenderer(event, win, "float-ready");
      if (win) readyFloatWindows.add(win);
    } catch {
      // 忽略旧窗口或其他 renderer 发来的就绪信号。
    }
  });

  // 当前请求的取消控制器和请求编号。
  let currentController: AbortController | null = null;
  let currentRequestId = 0;

  /** 取消当前 HTTP 流，但不改变请求编号。 */
  function abortCurrentStream(): void {
    currentController?.abort();
    currentController = null;
  }
  /**
   * 取消传输并使当前请求失效。
   *
   * 只 abort 还不够，因为异步生成器可能已经进入完成分支；递增编号后，
   * 旧请求即使迟到返回，也不能写入半成品历史记录或发送 ai-done。
   */
  function cancelCurrentRequest(): void {
    abortCurrentStream();
    currentRequestId += 1;
  }
  invalidateActiveRequest = cancelCurrentRequest;

  /** 判断异常是否只是用户主动停止产生的 AbortError。 */
  function isAbortError(err: unknown): boolean {
    return err instanceof Error && err.name === "AbortError";
  }


  // 第二步：用户确认/编辑后点击“搜题”，真正调用 AI。
  ipcMain.on("float-confirm", async (event, finalText: string) => {
    try {
      assertTrustedRenderer(event, getFloatWindow(), "float-confirm");
    } catch (error) {
      console.warn(
        "[Float] 拒绝未授权的搜题请求:",
        error instanceof Error ? error.message : String(error),
      );
      return;
    }
    if (typeof finalText !== "string") return;
    const question = finalText.trim();
    if (!question) return;
    if (question.length > MAX_FLOAT_TEXT_CHARS) {
      try {
        if (!event.sender.isDestroyed()) {
          event.sender.send(
            "ai-error",
            `题目内容过长（最多 ${MAX_FLOAT_TEXT_CHARS.toLocaleString()} 字），请删减后重试`,
          );
        }
      } catch {
        // 检查和发送之间悬浮窗可能刚好关闭。这是正常的 renderer 生命周期
        // 竞态，不应被当成 AI 请求失败。
      }
      return;
    }

    // 1. 开始新请求前先取消旧请求。
    abortCurrentStream();

    // 2. 给这次请求分配递增编号。
    const requestId = ++currentRequestId;

    // 3. 给这次请求创建专属 AbortController。
    const controller = new AbortController();
    currentController = controller;

    let floatWin: BrowserWindow | null = null;
    let onFloatClosed: (() => void) | null = null;
    let providerId = "";
    // 流式 token 先按片段保存。若每次都执行 fullResponse += token，长答案会
    // 反复复制完整字符串；等流结束后再 join 一次即可。
    const responseParts: string[] = [];
    try {
      providerId = getActiveProviderId();
      floatWin = createFloatWindow();
      const requestWindow = floatWin;
      const closeHandler = (): void => {
        // Alt+F4、系统关闭或其他流程关闭窗口时，也必须停止 HTTP 流。
        // 校验请求编号，避免旧窗口关闭时误取消新一轮搜索。
        if (requestId === currentRequestId) cancelCurrentRequest();
      };
      onFloatClosed = closeHandler;
      requestWindow.once("closed", closeHandler);
      await waitForFloatReady(floatWin);
      sendFloat(floatWin, "float-question", question, "view");

      // 4. 把 controller.signal 传给 solve()
      for await (const token of solve(question, providerId, controller.signal)) {
        // 如果已经被 abort，不再发 token（信号判断）
        if (controller.signal.aborted) break;

        // 如果这不是最新的一次请求，不再发 token（编号判断）
        if (requestId !== currentRequestId) break;

        // 如果窗口已经关了，不再发 token
        if (!floatWin || floatWin.isDestroyed()) break;
        //上面都是判断请求是否取消的
        responseParts.push(token);
        sendFloat(floatWin, "ai-token", token);
      }

      // 只有当前请求仍然是最新请求，并且窗口还活着，才发 done
      if (
        requestId === currentRequestId &&
        !controller.signal.aborted &&
        floatWin &&
        !floatWin.isDestroyed()
      ) {
        const fullResponse = responseParts.join("");
        if (!fullResponse.trim()) {
          throw new Error("AI 未返回有效答案，请稍后重试");
        }
        // 历史记录是旁路持久化，不应让磁盘写入延迟答案完成状态。先把
        // 记录写入内存数据库，再异步刷新磁盘；即使 userData 暂时不可写，
        // 答案也应立即结束并留在悬浮窗中。
        void saveHistoryRecord({
          questionText: question,
          answerText: fullResponse,
          provider: providerId,
        })
          .then(() => {
            // 只有确认写入完成后才通知历史页刷新，避免刷新时仍读到旧列表。
            BrowserWindow.getAllWindows().forEach((win) => {
              if (win.isDestroyed()) return;
              try {
                win.webContents.send("history-update");
              } catch {
                // 生命周期检查后窗口仍可能关闭。历史已经落盘，漏掉一次刷新
                // 只影响界面更新，不影响数据保存。
              }
            });
          })
          .catch((error: unknown) => {
            console.error(
              "[Float] 答案已生成，但历史记录保存失败:",
              error instanceof Error ? error.message : String(error),
            );
          });
        sendFloat(floatWin, "ai-done");
      }

    } catch (err: unknown) {
      // 用户主动停止会触发 AbortError，这不应该显示成错误
      if (isAbortError(err)) {
        return;
      }
      if (requestId !== currentRequestId) return;

      const message = err instanceof Error ? err.message : String(err);
      const safeMessage =
        message.length > 4_000 ? `${message.slice(0, 4_000)}…` : message;
      if (floatWin && !floatWin.isDestroyed()) {
        sendFloat(floatWin, "ai-error", safeMessage);
        if (safeMessage.includes("悬浮窗加载")) closeFloatWindow(floatWin);
      } else {
        console.error("[Float] 请求失败且悬浮窗不可用:", message);
      }
    } finally {
      if (floatWin && onFloatClosed) {
        // 即使窗口已经触发 closed，removeListener 仍然安全。清理监听可以
        // 避免已完成请求影响后续复用同一 BrowserWindow 的请求。
        floatWin.removeListener("closed", onFloatClosed);
      }
      // 只有当前请求还属于自己时，才清掉 controller
      // 防止旧请求 finally 把新请求的 controller 清空
      if (requestId === currentRequestId) {
        currentController = null;
      }
    }
  });

  ipcMain.on("ai-stop", (event) => {
    try {
      assertTrustedRenderer(event, getFloatWindow(), "ai-stop");
    } catch {
      return;
    }
    cancelCurrentRequest();
  });
  ipcMain.on("float-close", (event) => {
    try {
      assertTrustedRenderer(event, getFloatWindow(), "float-close");
    } catch {
      return;
    }
    cancelCurrentRequest();
    closeFloatWindow();
  });

  ipcMain.on("float-continue", (event) => {
    try {
      assertTrustedRenderer(event, getFloatWindow(), "float-continue");
    } catch {
      return;
    }
    cancelCurrentRequest();
    void closeFloatAndWait()
      .catch((error) => {
        console.error(
          "[Float] 关闭悬浮窗失败:",
          error instanceof Error ? error.message : String(error),
        );
      })
      .finally(() => {
        try {
          createOverlayWindow();
        } catch (error) {
          console.error(
            "[Float] 重建截图蒙层失败:",
            error instanceof Error ? error.message : String(error),
          );
        }
      });
  });
}

/** 创建悬浮窗并等待其 Vue 路由完成挂载；失败时关闭半成品窗口。 */
async function createReadyFloatWindow(display?: Electron.Display): Promise<BrowserWindow> {
  const win = createFloatWindow(display);
  try {
    await waitForFloatReady(win);
    return win;
  } catch (error) {
    closeFloatWindow(win);
    throw error;
  }
}

/** 展示 OCR 结果并等待用户编辑/确认后搜题。 */
export async function showQuestionForEdit(
  text: string,
  display: Electron.Display | undefined,
  imageDataUrl?: string,
): Promise<void> {
  cancelActiveFloatRequest();
  await closeFloatAndWait();

  const floatWin = await createReadyFloatWindow(display);
  // OCR 供应商和 AI 输入有各自的长度上限。内容进入 renderer 前再次截断，
  // 防止异常本地供应商结果创建超大 textarea，或通过多次 IPC 被重复回显。
  sendFloat(
    floatWin,
    "float-question",
    text.slice(0, MAX_FLOAT_TEXT_CHARS),
    "edit",
    imageDataUrl,
  );
}
/** 展示 OCR 提取结果，不进入 AI 搜题流程。 */
export async function showExtract(
  text: string,
  display: Electron.Display | undefined,
): Promise<void> {
  cancelActiveFloatRequest();
  await closeFloatAndWait();
  const floatWin = await createReadyFloatWindow(display);
  // 提取文字流程与可编辑搜题使用相同的长度上限，避免异常或本地 OCR 返回
  // 超长内容，进而创建过大的 textarea 并反复传输超大 IPC 消息。
  sendFloat(floatWin, "float-question", text.slice(0, MAX_FLOAT_TEXT_CHARS), "ocr");
}
