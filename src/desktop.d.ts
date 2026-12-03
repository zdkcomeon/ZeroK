export interface ZeroKDesktop {
  desktop: true;
  chooseDirectory: () => Promise<string | null>;
}

declare global {
  interface Window {
    zerok?: ZeroKDesktop;
  }
}

export {};
