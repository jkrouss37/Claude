/**
 * Minimal React typings for the parts Buddy Bets uses. @types/react wasn't
 * installable where this was built. To switch: install @types/react and
 * @types/react-dom, then delete this file.
 */
declare module "react" {
  export type Key = string | number;
  export type ReactNode = JSX.Element | string | number | boolean | null | undefined | Iterable<ReactNode>;
  export interface RefObject<T> { current: T }
  export type SetState<S> = (v: S | ((p: S) => S)) => void;
  export function useState<S>(i: S | (() => S)): [S, SetState<S>];
  export function useMemo<T>(f: () => T, d: readonly unknown[]): T;
  export function useCallback<T>(f: T, d: readonly unknown[]): T;
  export function useEffect(f: () => void | (() => void), d?: readonly unknown[]): void;
  export function useRef<T>(i: T): RefObject<T>;
  export function useId(): string;
  export function useSyncExternalStore<T>(s: (cb: () => void) => () => void, g: () => T): T;
  export function useDeferredValue<T>(v: T): T;
  export class Component<P = object, S = object> { constructor(p: P); props: P & { children?: ReactNode }; state: S; setState(s: Partial<S>): void; render(): ReactNode }
  export const StrictMode: (p: { children?: ReactNode }) => JSX.Element;
  export interface Ev<T> { target: EventTarget & T; currentTarget: EventTarget & T; preventDefault(): void; stopPropagation(): void }
  export interface KeyEv<T> extends Ev<T> { key: string; shiftKey: boolean }
  export interface PtrEv<T> extends Ev<T> { clientX: number; clientY: number; pointerId: number; buttons: number }
  export interface DragEv<T> extends Ev<T> { dataTransfer: DataTransfer }
  type Style = Record<string, string | number | undefined>;
  type Aria = { [K in `aria-${string}` | `data-${string}`]?: string | number | boolean | undefined };
  export interface Attrs<T> extends Aria {
    key?: Key; ref?: RefObject<T | null>; children?: ReactNode; className?: string; id?: string; style?: Style; role?: string; tabIndex?: number; title?: string; hidden?: boolean; lang?: string;
    onClick?: (e: PtrEv<T>) => void; onChange?: (e: Ev<T>) => void; onInput?: (e: Ev<T>) => void; onBlur?: (e: Ev<T>) => void; onFocus?: (e: Ev<T>) => void; onSubmit?: (e: Ev<T>) => void;
    onKeyDown?: (e: KeyEv<T>) => void; onPointerDown?: (e: PtrEv<T>) => void; onPointerMove?: (e: PtrEv<T>) => void; onPointerUp?: (e: PtrEv<T>) => void; onCancel?: (e: Ev<T>) => void; onClose?: (e: Ev<T>) => void;
    onDragOver?: (e: DragEv<T>) => void; onDragLeave?: (e: DragEv<T>) => void; onDrop?: (e: DragEv<T>) => void;
    disabled?: boolean; transform?: string; type?: string; value?: string | number; checked?: boolean; placeholder?: string; name?: string; min?: number | string; max?: number | string; step?: number | string; rows?: number;
    accept?: string; multiple?: boolean; inputMode?: string; autoComplete?: string; autoCapitalize?: string; autoFocus?: boolean; htmlFor?: string; href?: string; src?: string; alt?: string; open?: boolean; maxLength?: number; readOnly?: boolean; label?: string; scope?: string; colSpan?: number; spellCheck?: boolean; list?: string; enterKeyHint?: string;
    viewBox?: string; d?: string; fill?: string; stroke?: string; strokeWidth?: number; strokeDasharray?: string; strokeLinecap?: string; strokeLinejoin?: string; x?: number; y?: number; x1?: number; x2?: number; y1?: number; y2?: number; cx?: number; cy?: number; r?: number; rx?: number; width?: number | string; height?: number | string; textAnchor?: string; points?: string; opacity?: number;
  }
  global {
    namespace JSX {
      type Element = { readonly $$react: unique symbol };
      type ElementType = string | ((p: never) => ReactNode) | (new (p: never) => Component);
      interface ElementChildrenAttribute { children: object }
      interface IntrinsicAttributes { key?: Key }
      type Tags = { [K in keyof HTMLElementTagNameMap]: Attrs<HTMLElementTagNameMap[K]> };
      type Svg = { [K in Exclude<keyof SVGElementTagNameMap, keyof HTMLElementTagNameMap>]: Attrs<SVGElementTagNameMap[K]> };
      interface IntrinsicElements extends Tags, Svg {}
    }
  }
}
declare module "react/jsx-runtime" { export const jsx: unknown; export const jsxs: unknown; export const Fragment: unknown; }
declare module "react-dom/client" { export function createRoot(e: Element): { render(n: import("react").ReactNode): void }; }
