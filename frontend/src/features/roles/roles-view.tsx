"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Lock, Pencil, Plus, Save, ShieldCheck, Trash2, Users } from "lucide-react";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { rolesService } from "@/services/admin.service";
import type { Role } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Checkbox } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { FormField } from "@/components/shared/form";
import { useConfirm } from "@/components/shared/confirm-dialog";

const ACTIONS = ["view", "create", "update", "delete", "approve", "export"] as const;
const roleSchema = z.object({
  name: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase().replace(/\s+/g, "_"))
    .pipe(z.string().regex(/^[A-Z][A-Z0-9_]{2,40}$/, "3–40 chars: A-Z, 0-9, _")),
  description: z.string().max(300).optional(),
});
type RoleValues = z.input<typeof roleSchema>;

function RoleDialog({ open, onOpenChange, role, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; role?: Role | null; onCreated?: (r: Role) => void }) {
  const { t } = useT();
  const form = useForm<RoleValues>({ resolver: zodResolver(roleSchema) });
  useEffect(() => {
    if (open) form.reset({ name: role?.name ?? "", description: role?.description ?? "" });
  }, [open, role, form]);
  const save = useApiMutation(
    (v: RoleValues) => {
      const parsed = roleSchema.parse(v);
      return role ? rolesService.update(role.id, parsed) : rolesService.create({ ...parsed, permissions: [] });
    },
    {
      success: role ? t("common.saved") : t("common.created"),
      invalidate: [["roles"]],
      onSuccess: (r) => {
        onOpenChange(false);
        if (!role) onCreated?.(r);
      },
    },
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{role ? t("roles.edit") : t("roles.new")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormField label={t("roles.roleName")} htmlFor="r-name" error={form.formState.errors.name} hint={t("roles.roleNameHint")} required>
              <Input id="r-name" dir="ltr" disabled={role?.isSystem} {...form.register("name")} />
            </FormField>
            <FormField label={t("common.details")} htmlFor="r-desc">
              <Textarea id="r-desc" rows={3} {...form.register("description")} />
            </FormField>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RolesView() {
  const { t } = useT();
  const can = usePermission();
  const roles = useQuery({ queryKey: ["roles"], queryFn: rolesService.list });
  const catalog = useQuery({ queryKey: ["permissions"], queryFn: rolesService.permissions });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<{ open: boolean; role?: Role | null }>({ open: false });
  const confirm = useConfirm();

  const selected = roles.data?.find((r) => r.id === selectedId) ?? null;
  const isSuper = selected?.name === "SUPER_ADMIN";
  const editable = can("roles:update") && !!selected && !isSuper;

  useEffect(() => {
    if (!selectedId && roles.data?.length) setSelectedId(roles.data.find((r) => r.name !== "SUPER_ADMIN")?.id ?? roles.data[0].id);
  }, [roles.data, selectedId]);
  useEffect(() => {
    setDraft(new Set(selected?.permissions?.filter((p) => p !== "*") ?? []));
  }, [selected]);

  const modules = useMemo(() => {
    const grouped = catalog.data?.grouped ?? {};
    return Object.entries(grouped).map(([module, perms]) => ({ module, actions: new Map(perms.map((p) => [p.action, p.slug])) }));
  }, [catalog.data]);

  const dirty = useMemo(() => {
    const original = new Set(selected?.permissions?.filter((p) => p !== "*") ?? []);
    if (original.size !== draft.size) return true;
    for (const p of draft) if (!original.has(p)) return true;
    return false;
  }, [draft, selected]);

  const savePerms = useApiMutation(() => rolesService.setPermissions(selected!.id, [...draft]), { success: t("common.saved"), invalidate: [["roles"]] });
  const remove = useApiMutation((id: string) => rolesService.remove(id), {
    success: t("common.deleted"),
    invalidate: [["roles"]],
    onSuccess: () => setSelectedId(null),
  });

  const toggle = (slug: string, on: boolean) =>
    setDraft((d) => {
      const n = new Set(d);
      if (on) n.add(slug);
      else n.delete(slug);
      return n;
    });
  const toggleModule = (slugs: string[], on: boolean) =>
    setDraft((d) => {
      const n = new Set(d);
      slugs.forEach((s) => (on ? n.add(s) : n.delete(s)));
      return n;
    });

  return (
    <>
      <PageHeader
        title={t("roles.title")}
        description={t("roles.subtitle")}
        actions={
          can("roles:create") && (
            <Button onClick={() => setDialog({ open: true, role: null })}>
              <Plus /> {t("roles.new")}
            </Button>
          )
        }
      />
      {roles.isLoading || catalog.isLoading ? (
        <LoadingState />
      ) : roles.isError || catalog.isError ? (
        <ErrorState error={roles.error ?? catalog.error} onRetry={() => (roles.refetch(), catalog.refetch())} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
          <Card className="h-fit overflow-hidden">
            <ul className="divide-y divide-border" aria-label={t("roles.title")}>
              {roles.data?.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(r.id)}
                    aria-current={r.id === selectedId}
                    className={cn("flex w-full items-start gap-3 px-4 py-3 text-start transition-colors hover:bg-accent/40", r.id === selectedId && "bg-primary-soft/60")}
                  >
                    <ShieldCheck className={cn("mt-0.5 h-4 w-4 shrink-0", r.id === selectedId ? "text-primary" : "text-muted-foreground")} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{r.name.replace(/_/g, " ")}</span>
                        {r.isSystem && (
                          <Badge variant="muted" className="text-[10px]">
                            {t("roles.system")}
                          </Badge>
                        )}
                      </span>
                      <span className="mt-0.5 flex items-center gap-3 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3 w-3" /> {r.userCount ?? 0}
                        </span>
                        <span>
                          {r.permissions?.includes("*") ? "∞" : r.permissions?.length ?? 0} {t("roles.permissions")}
                        </span>
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>

          {selected ? (
            <Card>
              <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0">
                <div>
                  <CardTitle className="font-display text-xl">{selected.name.replace(/_/g, " ")}</CardTitle>
                  <CardDescription>{selected.description}</CardDescription>
                </div>
                <div className="flex gap-2">
                  {can("roles:update") && !selected.isSystem && (
                    <Button variant="outline" size="sm" onClick={() => setDialog({ open: true, role: selected })}>
                      <Pencil /> {t("common.edit")}
                    </Button>
                  )}
                  {can("roles:delete") && !selected.isSystem && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => confirm.ask({ action: () => remove.mutateAsync(selected.id), confirmLabel: t("common.delete") })}
                    >
                      <Trash2 /> {t("common.delete")}
                    </Button>
                  )}
                  {editable && (
                    <Button size="sm" disabled={!dirty} loading={savePerms.isPending} onClick={() => savePerms.mutate(undefined)}>
                      <Save /> {t("roles.savePermissions")}
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {isSuper && (
                  <div className="mx-5 mb-4 flex items-center gap-2 rounded-btn bg-primary-soft px-3 py-2 text-sm text-primary">
                    <Lock className="h-4 w-4" /> {t("roles.superAdminNote")}
                  </div>
                )}
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t("roles.module")}</TableHead>
                      {ACTIONS.map((a) => (
                        <TableHead key={a} className="text-center">
                          {t(`permissionAction.${a}`)}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {modules.map(({ module, actions }) => {
                      const slugs = [...actions.values()];
                      const allOn = isSuper || slugs.every((s) => draft.has(s));
                      return (
                        <TableRow key={module}>
                          <TableCell className="font-medium capitalize">
                            <label className="flex items-center gap-2">
                              <Checkbox
                                checked={allOn ? true : slugs.some((s) => draft.has(s)) ? "indeterminate" : false}
                                disabled={!editable}
                                onCheckedChange={(v) => toggleModule(slugs, !!v)}
                                aria-label={`${module}: all`}
                              />
                              {module.replace(/-/g, " ")}
                            </label>
                          </TableCell>
                          {ACTIONS.map((a) => {
                            const slug = actions.get(a);
                            return (
                              <TableCell key={a} className="text-center">
                                {slug ? (
                                  <Checkbox
                                    checked={isSuper || draft.has(slug)}
                                    disabled={!editable}
                                    onCheckedChange={(v) => toggle(slug, !!v)}
                                    aria-label={slug}
                                  />
                                ) : (
                                  <span className="text-muted-foreground/40" aria-hidden>
                                    —
                                  </span>
                                )}
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <EmptyState icon={ShieldCheck} title={t("roles.selectRole")} />
            </Card>
          )}
        </div>
      )}
      <RoleDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} role={dialog.role} onCreated={(r) => setSelectedId(r.id)} />
      {confirm.dialog}
    </>
  );
}
