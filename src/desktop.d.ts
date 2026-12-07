export interface ZeroKDesktop {
  desktop: true;
  chooseDirectory: () => Promise<string | null>;
  /** 在系统文件管理器中显示并选中路径；失败时返回 false。 */
  revealPath?: (path: string) => Promise<boolean>;
}

declare global {
  interface Window {
    zerok?: ZeroKDesktop;
  }
}

export {};
