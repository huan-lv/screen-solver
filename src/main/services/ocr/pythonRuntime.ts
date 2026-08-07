import { spawnSync } from "child_process";
import { existsSync } from "fs";
import { isAbsolute } from "path";

export interface PythonRuntime {
  command: string;
  argsPrefix: string[];
  label: string;
}

interface ResolvePythonRuntimeOptions {
  engineName: string;
  preferredVersion?: string;
}

function canLaunch(command: string, args: string[] = []): boolean {
  const result = spawnSync(command, [...args, "-c", "import sys"], {
    stdio: "ignore",
  });
  return result.status === 0;
}

export function resolvePythonRuntime(
  envKey: string,
  options: ResolvePythonRuntimeOptions,
): PythonRuntime {
  const configuredPath = process.env[envKey]?.trim();

  if (configuredPath) {
    if (isAbsolute(configuredPath) && !existsSync(configuredPath)) {
      throw new Error(
        `${options.engineName} Python 路径不存在: ${configuredPath}，请修改 .env 中的 ${envKey}`,
      );
    }

    return {
      command: configuredPath,
      argsPrefix: [],
      label: configuredPath,
    };
  }

  if (
    process.platform === "win32" &&
    options.preferredVersion &&
    canLaunch("py", [`-${options.preferredVersion}`])
  ) {
    return {
      command: "py",
      argsPrefix: [`-${options.preferredVersion}`],
      label: `py -${options.preferredVersion}`,
    };
  }

  if (canLaunch("python")) {
    return {
      command: "python",
      argsPrefix: [],
      label: "python",
    };
  }

  throw new Error(
    `${options.engineName} 未找到可用 Python，请安装 Python 并配置 .env 中的 ${envKey}`,
  );
}
