import { spawn } from "child_process";
import { existsSync } from "fs";
import { isAbsolute } from "path";
import http from "http";
import net from "net";
import { randomBytes } from "crypto";

/**
 * Python command plus any arguments that must precede the script path.
 *
 * Keeping the launcher and its arguments separate is important for the
 * Windows `py -3.11` launcher: passing the whole value as one command would
 * fail when the executable path contains spaces.
 */
export interface PythonRuntime {
  command: string;
  argsPrefix: string[];
  label: string;
}
export interface ResolvePythonRuntimeOptions {
  engineName: string;
  /** Windows Python 启动器优先使用的版本，例如 `3.11`。 */
  preferredVersion?: string;
  /** 选中运行时中必须能够发现的 Python 模块名。 */
  requiredModules?: string[];
  /** 所有运行时都不可用时，错误提示中展示的依赖文件。 */
  requirementsFile?: string;
}

/**
 * OCR 子进程只需要系统运行时变量，不需要主进程中的 API 凭据。
 * 不把密钥传给 Python 及其第三方依赖，降低本地环境/依赖被攻破时的
 * 凭据泄露面；PATH、临时目录等正常运行所需变量仍然保留。
 */
export function getPythonProcessEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      /(?:API[_-]?KEY|SECRET|PASSWORD|TOKEN|PRIVATE[_-]?KEY|CREDENTIAL)/i.test(
        key,
      ) ||
      /^(?:PYTHONPATH|PYTHONHOME|PYTHONSTARTUP|PYTHONUSERBASE|PYTHONWARNINGS)$/i.test(
        key,
      ) ||
      /^(?:LD_PRELOAD|LD_LIBRARY_PATH|DYLD_)/i.test(key)
    ) {
      delete env[key];
    }
  }
  env.PYTHONIOENCODING = "utf-8";
  return env;
}

/**
 * 等待本地 Python OCR 服务真正监听健康检查接口。
 *
 * Python 脚本会在 Flask 开始监听前打印模型 ready 日志；只看日志仍可能和
 * socket 绑定发生竞态，第一条 OCR 请求会被误判为引擎失败。因此还要轮询
 * 127.0.0.1 的 /health，并带超时和一次请求级清理。
 */
export function waitForLocalHealth(
  port: number,
  timeoutMs = 5_000,
  authToken?: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    let finished = false;

    const finish = (error?: Error): void => {
      if (finished) return;
      finished = true;
      if (error) reject(error);
      else resolve();
    };

    const retry = (): void => {
      if (finished) return;
      if (Date.now() >= deadline) {
        finish(new Error("本地 OCR 服务未能监听端口"));
        return;
      }
      setTimeout(check, 100);
    };

    const check = (): void => {
      if (finished) return;
      let attemptFinished = false;
      const completeAttempt = (healthy: boolean): void => {
        if (attemptFinished) return;
        attemptFinished = true;
        if (healthy) finish();
        else retry();
      };

      let request: ReturnType<typeof http.get>;
      try {
        request = http.get(
          {
            hostname: "127.0.0.1",
            port,
            path: "/health",
            timeout: 500,
            ...(authToken
              ? { headers: { "X-Screen-Solver-Token": authToken } }
              : {}),
          },
          (response) => {
            response.resume();
            response.once("end", () =>
              completeAttempt(response.statusCode === 200),
            );
          },
        );
      } catch {
        completeAttempt(false);
        return;
      }
      request.once("error", () => completeAttempt(false));
      request.once("timeout", () => request.destroy());
    };

    check();
  });
}

/** 为每个 OCR 子进程生成独立的本地鉴权 token。 */
export function createLocalAuthToken(): string {
  return randomBytes(32).toString("hex");
}

/** 为每个 OCR 子进程申请空闲的回环端口，避免固定端口冲突。 */
export function findAvailableLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    const onError = (error: Error): void => {
      server.removeListener("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      const address = server.address();
      const port =
        address && typeof address === "object" ? address.port : undefined;
      server.close((error) => {
        if (error || !port) reject(error || new Error("无法分配本地 OCR 端口"));
        else resolve(port);
      });
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen({ host: "127.0.0.1", port: 0 });
  });
}

interface PythonCandidate extends PythonRuntime {
  /** 候选来源只用于去重，不会传给 Python 进程。 */
  key: string;
}

function buildProbe(requiredModules: string[]): string {
  // 用 JSON 编码把模块名限制为纯数据，即使未来调用方传入特殊字符串也不会
  // 注入探测代码。find_spec 只检查安装情况，不会在启动时导入 torch、paddle
  // 这类重量级依赖。
  const modules = JSON.stringify(requiredModules);
  return [
    "import importlib.util",
    `required = ${modules}`,
    "missing = []",
    "for name in required:",
    "    try:",
    "        if importlib.util.find_spec(name) is None:",
    "            missing.append(name)",
    "    except (ImportError, ModuleNotFoundError, ValueError):",
    "        missing.append(name)",
    "raise SystemExit(1 if missing else 0)",
  ].join("\n");
}

/**
 * Probe without blocking Electron's main thread. A missing Python executable
 * or a broken virtual environment is a normal install state, so probing it
 * must not freeze the overlay while the fallback list is checked.
 */
function canLaunch(
  command: string,
  argsPrefix: string[],
  requiredModules: string[],
): Promise<boolean> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn> | null = null;
    let settled = false;
    const finish = (usable: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(usable);
    };
    const timer = setTimeout(() => {
      try {
        child?.kill();
      } catch {
        // 子进程可能已经自行退出，忽略这次 kill 竞态。
      }
      finish(false);
    }, 5_000);

    try {
      child = spawn(
        command,
        [...argsPrefix, "-c", buildProbe(requiredModules)],
        {
          stdio: "ignore",
          windowsHide: true,
          env: getPythonProcessEnv(),
        },
      );
      child.once("error", () => finish(false));
      child.once("close", (code) => finish(code === 0));
    } catch {
      finish(false);
    }
  });
}

/** 添加候选 Python 运行时，并按命令和参数去重。 */
function addCandidate(
  candidates: PythonCandidate[],
  command: string,
  argsPrefix: string[],
  label: string,
): void {
  const key = `${command}\u0000${argsPrefix.join("\u0000")}`;
  if (candidates.some((candidate) => candidate.key === key)) return;
  candidates.push({ command, argsPrefix, label, key });
}

/** 把依赖文件名转换成面向用户的安装提示。 */
function formatRequirementsHint(requirementsFile?: string): string {
  if (!requirementsFile) return "";
  const displayPath = requirementsFile.includes("/")
    ? requirementsFile
    : `python/${requirementsFile}`;
  return `请先按 ${displayPath} 安装对应依赖`;
}

/**
 * 为指定 OCR 引擎解析可用的 Python 运行时。
 *
 * 环境变量只是可选覆盖，不是硬依赖。打包程序可能带着开发机的旧绝对路径，
 * 因此路径失效时继续尝试系统 PATH 中的 python3/python，并按候选优先级返回。
 */
export async function resolvePythonRuntime(
  envKey: string,
  options: ResolvePythonRuntimeOptions,
): Promise<PythonRuntime> {
  const requiredModules = Array.from(
    new Set(
      (options.requiredModules ?? [])
        .map((moduleName) => moduleName.trim())
        .filter(Boolean),
    ),
  );
  const candidates: PythonCandidate[] = [];
  const configuredPath = process.env[envKey]?.trim();

  if (configuredPath) {
    // 应用从开发机复制到另一台电脑后，绝对路径失效很常见。这里只警告并
    // 继续尝试系统 Python，不能因为 OCR 路径失效让整个应用无法启动。
    if (isAbsolute(configuredPath) && !existsSync(configuredPath)) {
      console.warn(
        `[${options.engineName}] ${envKey} 指定的 Python 不可用，将尝试系统 Python。`,
      );
    } else {
      addCandidate(candidates, configuredPath, [], configuredPath);
    }
  }

  if (process.platform === "win32") {
    if (options.preferredVersion) {
      addCandidate(
        candidates,
        "py",
        [`-${options.preferredVersion}`],
        `py -${options.preferredVersion}`,
      );
    }
    addCandidate(candidates, "python", [], "python");
    addCandidate(candidates, "py", [], "py");
  } else {
    addCandidate(candidates, "python3", [], "python3");
    addCandidate(candidates, "python", [], "python");
  }

  // 并发探测所有候选运行时。每个探测只执行 importlib.find_spec 后退出，
  // 没装 Python/OCR 依赖时不必为 fallback 列表中的每个命令各等待 5 秒。
  // findIndex 仍按候选数组顺序保留既定优先级。
  const usable = await Promise.all(
    candidates.map((candidate) =>
      canLaunch(candidate.command, candidate.argsPrefix, requiredModules),
    ),
  );
  const selectedIndex = usable.findIndex(Boolean);
  if (selectedIndex >= 0) {
    const candidate = candidates[selectedIndex];
    return {
      command: candidate.command,
      argsPrefix: candidate.argsPrefix,
      label: candidate.label,
    };
  }

  const requirementsHint = formatRequirementsHint(options.requirementsFile);
  const hint = requirementsHint
    ? `${requirementsHint}；`
    : "请安装 Python 3 并安装 OCR 依赖；";
  throw new Error(
    `${options.engineName} 未找到可用的 Python 运行环境。${hint}也可以通过环境变量 ${envKey} 指定 Python 可执行文件。`,
  );
}
