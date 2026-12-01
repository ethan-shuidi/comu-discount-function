declare module "*.css";

declare global {
  namespace JSX {
    interface IntrinsicElements {
      [element: `s-${string}`]: Record<string, unknown>;
    }
  }
}

export {};
