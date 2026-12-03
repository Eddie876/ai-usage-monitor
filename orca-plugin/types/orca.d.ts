// Narrow declarations for the SDK surface used here. Verified against Orca v1.4.287.
declare module 'orca' {
  export type OrcaElement = { readonly $$typeof: symbol }
  export type OrcaNode = OrcaElement | string | number | boolean | null | undefined | readonly OrcaNode[]
  export type ReadonlyAtom<T> = { readonly __orcaAtom: T }
  export type Atom<T> = ReadonlyAtom<T> & { readonly __orcaWritable: true }
  export type PanelContext = { signal: AbortSignal; visible: ReadonlyAtom<boolean>; subscriptions: Disposable[] }
  export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }
  export type Disposable = { dispose(): void }
  export interface PluginRequests {}
  export type PluginRequestInput<K extends keyof PluginRequests> = PluginRequests[K]['input']
  export type PluginRequestOutput<K extends keyof PluginRequests> = PluginRequests[K]['output']

  export function atom<T>(initial: T): Atom<T>
  export function read<T>(atom: ReadonlyAtom<T>): T
  export function set<T>(atom: Atom<T>, value: T): void

  export const plugin: {
    request<K extends keyof PluginRequests>(name: K, input: PluginRequestInput<K>, options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<PluginRequestOutput<K>>
  }
  export const settings: { onDidChange(listener: (change: { key: string }) => void): Disposable }

  type Gap = 'none' | 'xs' | 'sm' | 'md' | 'lg'
  type Align = 'start' | 'center' | 'end' | 'stretch'
  type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
  type Size = 'xs' | 'sm' | 'md'
  type WithChildren = { children?: OrcaNode }
  type ButtonOptions = { disabled?: boolean; onPress?: () => unknown; variant?: 'solid' | 'outline' | 'ghost'; size?: Size }
  export const Stack: (props: WithChildren & { gap?: Gap }) => OrcaNode
  export const Row: (props: WithChildren & { gap?: Gap; align?: Align; justify?: 'start' | 'center' | 'end' | 'between'; wrap?: boolean }) => OrcaNode
  export const Text: (props: WithChildren & { muted?: boolean; size?: Size; tone?: Tone; weight?: 'regular' | 'medium' | 'semibold' }) => OrcaNode
  export const Heading: (props: WithChildren & { level?: 1 | 2 | 3 }) => OrcaNode
  export const IconButton: (props: ButtonOptions & { label: string; icon: 'refresh'; tooltip?: string }) => OrcaNode
  export const Badge: (props: WithChildren & { tone?: Tone }) => OrcaNode
  export const Box: (props: WithChildren & {
    background?: 'card' | 'muted' | Tone; border?: boolean | Tone; radius?: 'md' | 'full'; padding?: Gap; gap?: Gap
    direction?: 'row'; align?: Align; height?: number; width?: `${number}%`
  }) => OrcaNode
  export const Image: (props: { src: string; alt: string; size?: 'full'; fit?: 'cover'; rounded?: boolean }) => OrcaNode
  export const Spinner: (props: { label: string }) => OrcaNode
}

declare module 'orca/testing' {
  import type { PluginRequestInput, PluginRequestOutput, PluginRequests } from 'orca'
  type CheckScenario = { theme?: 'light' | 'dark'; requests?: {
    [K in keyof PluginRequests]?: PluginRequestOutput<K> | ((input: PluginRequestInput<K>) => PluginRequestOutput<K> | Promise<PluginRequestOutput<K>>)
  } }
  type MockHost = { callsOf(name: string): unknown[] }
  type Query = { role?: string; label?: string | RegExp; text?: string | RegExp }
  export type TreeSnapshot = {
    type: string
    props?: Record<string, unknown>
    children?: (TreeSnapshot | string)[]
  }
  type TestPanel = {
    errors: readonly unknown[]
    warnings: readonly unknown[]
    refusals: readonly unknown[]
    find(query: Query): unknown
    tree(): TreeSnapshot | string | null
    press(query: Query): Promise<void>
    settled(): Promise<void>
    unmount(): Promise<void>
  }
  export function defineCheck<S extends Record<string, CheckScenario>>(scenarios: S): S
  export function mockHost(options: CheckScenario): MockHost
  export function mount(panel: { default?: () => import('orca').OrcaNode }, options?: { theme?: 'light' | 'dark'; host?: MockHost }): Promise<TestPanel>
}

declare module 'orca/jsx-runtime' {
  import type { OrcaElement, OrcaNode } from 'orca'
  export namespace JSX {
    type Element = OrcaElement
    type ElementType = (props: never) => OrcaNode
    type ElementChildrenAttribute = { children: unknown }
    type IntrinsicAttributes = { key?: string | number }
    type IntrinsicElements = {}
  }
}

declare module 'orca/worker' {
  import type { Disposable, JsonValue, PluginRequestInput, PluginRequestOutput, PluginRequests } from 'orca'
  export type OrcaWorkerApi = {
    panels: {
      handle<K extends keyof PluginRequests>(name: K, handler: (input: PluginRequestInput<K>, context: { signal: AbortSignal }) => PluginRequestOutput<K> | Promise<PluginRequestOutput<K>>): Disposable
    }
    settings: {
      get(): Promise<Record<string, JsonValue>>
      get(key: string): Promise<JsonValue | undefined>
      set(key: string, value: JsonValue): Promise<void>
      onDidChange(listener: (change: { key: string }) => void): Disposable
    }
    storage: {
      get(key: string): Promise<JsonValue | null>
      set(key: string, value: JsonValue): Promise<void>
      delete(key: string): Promise<void>
    }
  }
}
