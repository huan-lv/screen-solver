import { ipcMain, BrowserWindow } from "electron";
import { solve } from "../services/ai/router";
import { createOverlayWindow } from "../windows/overlayWindow";
import { saveHistoryRecord } from "../services/history";
import { getActiveProviderId } from "../services/ai/registry";
import { createFloatWindow, closeFloatWindow } from "../windows/floatWindow";
export function regFloat(): void {
  //当前请求的开关
  let currentController: AbortController | null = null;
  //当前请求编号 
  let currentRequestId = 0;
  //取消当前请求
  function abortCurrentStream(): void {
    currentController?.abort();
    currentController = null;
  }
  //
  function isAbortError(err: unknown): boolean {
    return err instanceof Error && err.name === "AbortError";
  }


  // Step 2：用户确认/编辑后点击"搜题"，真正调 AI
  ipcMain.on("float-confirm", async (_event, finalText: string) => {
    // 1. 开始新请求前，先取消旧请求
    abortCurrentStream();

    // 2. 给这次请求分配一个编号 每次加一
    const requestId = ++currentRequestId;

    // 3. 给这次请求创建专属 AbortController
    const controller = new AbortController();
    currentController = controller;
    //供应商
    const providerId = getActiveProviderId();
    const floatWin = createFloatWindow();

    floatWin.webContents.send("float-question", finalText, "view");

    let fullResponse = "";

    try {
      // 4. 把 controller.signal 传给 solve()
      for await (const token of solve(finalText, providerId, controller.signal)) {
        // 如果已经被 abort，不再发 token（信号判断）
        if (controller.signal.aborted) break;

        // 如果这不是最新的一次请求，不再发 token（编号判断）
        if (requestId !== currentRequestId) break;

        // 如果窗口已经关了，不再发 token
        if (floatWin.isDestroyed()) break;
        //上面都是判断请求是否取消的
        fullResponse += token;
        floatWin.webContents.send("ai-token", token);
      }

      // 只有当前请求仍然是最新请求，并且窗口还活着，才发 done
      if (requestId === currentRequestId && !floatWin.isDestroyed()) {
        // 保存搜题记录
        saveHistoryRecord({
          questionText: finalText,
          answerText: fullResponse,
          provider: providerId,
        });
        //ocr完成的消息广播给所有窗口  只有历史页窗口会接收并更新
        BrowserWindow.getAllWindows().forEach((win) => {
          if (!win.isDestroyed()) {
            win.webContents.send("history-update")
          }
        })
        floatWin.webContents.send("ai-done");
      }

    } catch (err: unknown) {
      // 用户主动停止会触发 AbortError，这不应该显示成错误
      if (isAbortError(err)) {
        return;
      }

      const message = err instanceof Error ? err.message : String(err);
      if (!floatWin.isDestroyed()) {
        floatWin.webContents.send("ai-error", message);
      }
    } finally {
      // 只有当前请求还属于自己时，才清掉 controller
      // 防止旧请求 finally 把新请求的 controller 清空
      if (requestId === currentRequestId) {
        currentController = null;
      }
    }
  });

  ipcMain.on("ai-stop", () => {
    abortCurrentStream()
  });
  ipcMain.on("float-close", () => {
    abortCurrentStream()
    closeFloatWindow();
  });

  ipcMain.on("float-continue", () => {
    abortCurrentStream();
    closeFloatWindow();
    setTimeout(() => createOverlayWindow(), 150);
  });
}
//展示提取文字成功后 确认搜题内容的页面
export async function showQuestionForEdit(text: string, display, imageDataUrl?: string): Promise<void> {
  closeFloatWindow();
  await new Promise((r) => setTimeout(r, 100));

  const floatWin = createFloatWindow(display);
  //判断 FloatView 页面是否还在加载中
  if (floatWin.webContents.isLoading()) {
    // 创建一个 Promise，让当前函数暂停等待 当调用resolve()后
    // 后面代码才会执行
    await new Promise<void>((resolve) => {
      const onReady = (event: Electron.IpcMainEvent): void => {
        // 判断这个 float-ready 是不是当前这个悬浮窗发来的
        if (event.sender === floatWin.webContents) {
          ipcMain.removeListener("float-ready", onReady);
          resolve();
        }
      };
      // 开始监听
      //当收到float-ready时 执行onready
      ipcMain.on("float-ready", onReady);
    });
  }
  //由于await promise 所以只有当收到float-ready才会执行后续代码

  floatWin.webContents.send("float-question", text, "edit", imageDataUrl);
}
//提取文字成功 直接展示文字界面
export async function showExtract(text: string, display): Promise<void> {
  closeFloatWindow();
  await new Promise((r) => setTimeout(r, 100));
  const floatWin = createFloatWindow(display);
  if (floatWin.webContents.isLoading()) {
    await new Promise<void>((resolve) => {
      const onReady = (event: Electron.IpcMainEvent): void => {
        if (event.sender === floatWin.webContents) {
          ipcMain.removeListener("float-ready", onReady);
          resolve()
        }
      }
      ipcMain.on("float-ready", onReady);
    })
  }
  floatWin.webContents.send("float-question", text, "ocr")
}