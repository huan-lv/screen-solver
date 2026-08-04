import { ElectronAPI } from "@electron-toolkit/preload";
declare global {
  interface Window {
    electron: ElectronAPI;
    captureApi: {
      captureFullScreen: () => Promise<Buffer>;
      captureRegion: (bounds: {
        x: number;
        y: number;
        w: number;
        h: number;
      }) => Promise<Buffer>;
    };
    overlayApi: {
      confirmSelection: (bounds: {
        x: number;
        y: number;
        w: number;
        h: number;
      }) => Promise<Buffer>;
      cancelSelection: () => Promise<void>;
      closeOverlay: () => void;
      onDisplayChanged: (
        cb: (display: {
          id: number;
          bounds: { x: number; y: number; width: number; height: number };
          scaleFactor: number;
        }) => void,
      ) => () => void;
    };
    aiApi: {
      AIsolve: (text: string) => void;
      onToken: (cb: (token: string) => void) => () => void;
      onDone: (cb: () => void) => () => () => void;
      onError: (cb: (msg: string) => void) => () => void;
      onFloatQuestion: (cb: (text: string, mode?: string) => void) => () => void;
      floatReady: () => void;
      stopStream: () => void;
    };
    floatApi: {
      close: () => void;
      continueSearch: () => void;
      confirmSolve: (text: string) => void;
    };
    settingsApi: {
      update: (
        providerId: string,
        apiKeys: Record<string, string>,
      ) => Promise<{ ok: boolean }>;
      get: () => Promise<{ providerId: string }>;
      setAutoLaunch: (enable: boolean) => void;
      getAutoLaunchStatus: () => Promise<boolean>;
    };
    historyApi: {
      getList: (
        page?: number,
        pageSize?: number,
      ) => Promise<
        {
          id: number;
          questionText: string;
          answerText: string;
          provider: string;
          createdAt: string;
        }[]
      >;
      delete: (id: number) => Promise<void>;
      update: (cb: () => void) => () => void;
    };
  }
}
