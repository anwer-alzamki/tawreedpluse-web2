"use client";

import { useState } from "react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive = true,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => Promise<unknown> | unknown;
  children?: React.ReactNode;
}) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <AlertDialogContent>
        <div className="space-y-2">
          <AlertDialogTitle>{title ?? t("common.areYouSure")}</AlertDialogTitle>
          <AlertDialogDescription>{description ?? t("common.cannotUndo")}</AlertDialogDescription>
        </div>
        {children}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <AlertDialogCancel disabled={busy}>{t("common.cancel")}</AlertDialogCancel>
          <Button
            variant={destructive ? "destructive" : "default"}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onOpenChange(false);
              } catch {
                /* the caller shows the error toast */
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel ?? t("common.confirm")}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Hook-style helper: const confirm = useConfirm(); confirm.ask({...}) and render {confirm.dialog} */
export function useConfirm() {
  const [state, setState] = useState<{
    open: boolean;
    title?: string;
    description?: string;
    confirmLabel?: string;
    destructive?: boolean;
    action?: () => Promise<unknown> | unknown;
  }>({ open: false });

  const dialog = (
    <ConfirmDialog
      open={state.open}
      onOpenChange={(open) => setState((s) => ({ ...s, open }))}
      title={state.title}
      description={state.description}
      confirmLabel={state.confirmLabel}
      destructive={state.destructive ?? true}
      onConfirm={() => state.action?.()}
    />
  );

  return {
    ask: (opts: { title?: string; description?: string; confirmLabel?: string; destructive?: boolean; action: () => Promise<unknown> | unknown }) =>
      setState({ open: true, ...opts }),
    dialog,
  };
}
