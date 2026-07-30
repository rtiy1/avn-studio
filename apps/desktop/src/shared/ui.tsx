import * as Dialog from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';

/** 通用模态框（Radix Dialog + Tailwind 深色皮肤） */
export function Modal(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60" />
        <Dialog.Content
          className={`fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[92vw] ${props.wide ? 'max-w-2xl' : 'max-w-md'} -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-ink-700 bg-ink-900 p-5 shadow-xl`}
        >
          <Dialog.Title className="mb-4 text-base font-semibold text-ink-100">{props.title}</Dialog.Title>
          {props.children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Field(props: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="mb-3">
      <label className="label">{props.label}</label>
      {props.children}
      {props.hint ? <p className="mt-1 text-xs text-ink-400">{props.hint}</p> : null}
    </div>
  );
}

export function Empty(props: { text: string; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-ink-400">
      <p className="text-sm">{props.text}</p>
      {props.children}
    </div>
  );
}

export function SectionTitle(props: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-300">{props.children}</h2>
      {props.right}
    </div>
  );
}

const LEVEL_STYLE: Record<string, string> = {
  error: 'bg-red-950/50 text-red-300 border-red-900/60',
  warning: 'bg-amber-950/40 text-amber-300 border-amber-900/50',
  ok: 'bg-emerald-950/40 text-emerald-300 border-emerald-900/50',
};

export function Badge(props: { level: 'error' | 'warning' | 'ok'; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-xs ${LEVEL_STYLE[props.level]}`}>
      {props.children}
    </span>
  );
}
