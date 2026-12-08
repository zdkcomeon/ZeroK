export interface ZeroKDesktop {
  desktop: true;
  chooseDirectory: () => Promise<string | null>;
  /** 在系统文件管理器中显示并选中路径；失败时返回 false。 */
  revealPath?: (path: string) => Promise<boolean>;
  /** 让系统窗口标题栏和底色跟随应用主题。 */
  setAppearance?: (theme: "light" | "dark" | "system") => void;
  onFullscreen?: (callback: (fullscreen: boolean) => void) => () => void;
  /** 应用菜单项。桌面端由菜单栏触发，浏览器模式没有这项。 */
  onMenuAction?: (callback: (action: string) => void) => () => void;
}

declare global {
  interface Window {
    zerok?: ZeroKDesktop;
  }
}

export {};
