"use client";

import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { ColumnDef } from "@tanstack/react-table";
import { MoreHorizontal, Pencil, Plus, Power, Trash2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { initials } from "@/lib/utils";
import { useListParams } from "@/hooks/use-list-params";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { useAuthStore } from "@/store/auth-store";
import { rolesService, usersService } from "@/services/admin.service";
import { PASSWORD_RULE } from "@/schemas/auth.schema";
import type { StaffUser } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage, Badge, Checkbox } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { ActiveBadge } from "@/components/shared/status-badge";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import { useConfirm } from "@/components/shared/confirm-dialog";

const roleName = (r: { id: string; name: string } | string) => (typeof r === "string" ? r : r.name);
const roleId = (r: { id: string; name: string } | string) => (typeof r === "string" ? r : r.id);

function UserDialog({ open, onOpenChange, user }: { open: boolean; onOpenChange: (o: boolean) => void; user?: StaffUser | null }) {
  const { t } = useT();
  const isEdit = !!user;
  const roles = useQuery({ queryKey: ["roles"], queryFn: rolesService.list, enabled: open });
  const schema = useMemo(
    () =>
      z.object({
        fullName: z.string().trim().min(2).max(120),
        email: z.string().trim().email(t("errors.invalidEmail")),
        phone: z
          .string()
          .trim()
          .regex(/^\+?[0-9]{8,15}$/, "8–15 digits")
          .or(z.literal("")),
        password: isEdit ? z.string().regex(PASSWORD_RULE, t("auth.passwordRule")).or(z.literal("")) : z.string().regex(PASSWORD_RULE, t("auth.passwordRule")),
        roleIds: z.array(z.string()).min(1, t("common.required")),
        isActive: z.boolean(),
      }),
    [isEdit, t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema) });
  useEffect(() => {
    if (open)
      form.reset({
        fullName: user?.fullName ?? "",
        email: user?.email ?? "",
        phone: user?.phone ?? "",
        password: "",
        roleIds: user?.roles?.map(roleId) ?? [],
        isActive: user?.isActive ?? true,
      });
  }, [open, user, form]);

  const save = useApiMutation(
    async (v: Values) => {
      if (user) {
        await usersService.update(user.id, {
          fullName: v.fullName,
          email: v.email,
          phone: v.phone || undefined,
          isActive: v.isActive,
          ...(v.password ? { password: v.password } : {}),
        });
        const current = (user.roles ?? []).map(roleId).sort().join();
        if (current !== [...v.roleIds].sort().join()) await usersService.setRoles(user.id, v.roleIds);
        return;
      }
      await usersService.create({ fullName: v.fullName, email: v.email, phone: v.phone || undefined, password: v.password, roleIds: v.roleIds, isActive: v.isActive });
    },
    { success: user ? t("common.saved") : t("common.created"), invalidate: [["users"]], onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{user ? t("users.edit") : t("users.new")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormGrid>
              <FormField label={t("users.fullName")} htmlFor="u-name" error={e.fullName} required>
                <Input id="u-name" {...form.register("fullName")} />
              </FormField>
              <FormField label={t("common.email")} htmlFor="u-email" error={e.email} required>
                <Input id="u-email" type="email" dir="ltr" autoComplete="off" {...form.register("email")} />
              </FormField>
              <FormField label={t("common.phone")} htmlFor="u-phone" error={e.phone}>
                <Input id="u-phone" dir="ltr" {...form.register("phone")} />
              </FormField>
              <FormField
                label={t("users.password")}
                htmlFor="u-pass"
                error={e.password}
                hint={isEdit ? t("users.passwordHint") : t("auth.passwordRule")}
                required={!isEdit}
              >
                <Input id="u-pass" type="password" autoComplete="new-password" {...form.register("password")} />
              </FormField>
            </FormGrid>
            <FormField label={t("users.roles")} error={e.roleIds?.message} required>
              <Controller
                control={form.control}
                name="roleIds"
                render={({ field }) => (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(roles.data ?? []).map((r) => {
                      const checked = field.value?.includes(r.id);
                      return (
                        <label
                          key={r.id}
                          className="flex cursor-pointer items-start gap-3 rounded-btn border border-border p-3 transition-colors hover:bg-accent/40 has-[:checked]:border-primary has-[:checked]:bg-primary-soft/40"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(v) => field.onChange(v ? [...(field.value ?? []), r.id] : field.value.filter((x) => x !== r.id))}
                            className="mt-0.5"
                          />
                          <span>
                            <span className="block text-sm font-medium">{r.name.replace(/_/g, " ")}</span>
                            {r.description && <span className="block text-xs text-muted-foreground">{r.description}</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              />
            </FormField>
            <SwitchField control={form.control} name="isActive" label={t("common.active")} />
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

export function UsersView() {
  const { t } = useT();
  const f = useFormat();
  const can = usePermission();
  const me = useAuthStore((s) => s.user);
  const list = useListParams();
  const roles = useQuery({ queryKey: ["roles"], queryFn: rolesService.list, enabled: can("roles:view") });
  const query = useQuery({ queryKey: ["users", list.query], queryFn: () => usersService.list(list.query), placeholderData: keepPreviousData });
  const [dialog, setDialog] = useState<{ open: boolean; user?: StaffUser | null }>({ open: false });
  const confirm = useConfirm();
  const setStatus = useApiMutation((v: { id: string; isActive: boolean }) => usersService.setStatus(v.id, v.isActive), {
    success: t("common.saved"),
    invalidate: [["users"]],
  });
  const remove = useApiMutation((id: string) => usersService.remove(id), { success: t("common.deleted"), invalidate: [["users"]] });

  const columns = useMemo<ColumnDef<StaffUser, unknown>[]>(
    () => [
      {
        accessorKey: "fullName",
        header: t("users.fullName"),
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <Avatar>
              {row.original.avatar && <AvatarImage src={row.original.avatar} alt="" />}
              <AvatarFallback>{initials(row.original.fullName)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="truncate font-medium">{row.original.fullName}</p>
              <p className="truncate text-xs text-muted-foreground" dir="ltr">
                {row.original.email}
              </p>
            </div>
          </div>
        ),
      },
      {
        id: "roles",
        header: t("users.roles"),
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {(row.original.roles ?? []).map((r) => (
              <Badge key={roleId(r)} variant={roleName(r) === "SUPER_ADMIN" ? "solid" : "default"}>
                {roleName(r).replace(/_/g, " ")}
              </Badge>
            ))}
          </div>
        ),
      },
      { accessorKey: "isActive", header: t("common.status"), enableSorting: false, cell: ({ row }) => <ActiveBadge active={row.original.isActive} /> },
      {
        accessorKey: "lastLoginAt",
        header: t("users.lastLogin"),
        cell: ({ row }) => (row.original.lastLoginAt ? f.relative(row.original.lastLoginAt) : t("users.never")),
      },
      { accessorKey: "createdAt", header: t("common.createdAt"), cell: ({ row }) => f.date(row.original.createdAt) },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        cell: ({ row }) => {
          const u = row.original;
          const self = me?.id === u.id;
          if (!can("users:update") && !can("users:delete")) return null;
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t("common.actions")}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {can("users:update") && (
                  <DropdownMenuItem onSelect={() => setDialog({ open: true, user: u })}>
                    <Pencil /> {t("common.edit")}
                  </DropdownMenuItem>
                )}
                {can("users:update") && !self && (
                  <DropdownMenuItem onSelect={() => setStatus.mutate({ id: u.id, isActive: !u.isActive })}>
                    <Power /> {u.isActive ? t("users.deactivate") : t("users.activate")}
                  </DropdownMenuItem>
                )}
                {can("users:delete") && !self && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem destructive onSelect={() => confirm.ask({ action: () => remove.mutateAsync(u.id), confirmLabel: t("common.delete") })}>
                      <Trash2 /> {t("common.delete")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [t, f, can, me, confirm, remove, setStatus],
  );

  return (
    <>
      <PageHeader
        title={t("users.title")}
        description={t("users.subtitle")}
        actions={
          can("users:create") && (
            <Button onClick={() => setDialog({ open: true, user: null })}>
              <Plus /> {t("users.new")}
            </Button>
          )
        }
      />
      <DataTable
        columns={columns}
        data={query.data?.data}
        meta={query.data?.meta}
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error}
        onRetry={() => query.refetch()}
        page={list.page}
        onPageChange={list.setPage}
        limit={list.limit}
        onLimitChange={list.setLimit}
        sorting={list.sorting}
        onSortingChange={list.setSorting}
        search={list.search}
        onSearchChange={list.setSearch}
        activeFilterCount={list.activeFilterCount}
        onResetFilters={list.resetFilters}
        filters={
          <>
            {roles.data && (
              <FilterSelect
                label={t("users.roles")}
                value={list.filters.roleId}
                onChange={(v) => list.setFilter("roleId", v)}
                options={roles.data.map((r) => ({ value: r.id, label: r.name.replace(/_/g, " ") }))}
              />
            )}
            <FilterSelect
              label={t("common.status")}
              value={list.filters.isActive}
              onChange={(v) => list.setFilter("isActive", v)}
              options={[
                { value: "true", label: t("common.active") },
                { value: "false", label: t("common.inactive") },
              ]}
            />
          </>
        }
      />
      <UserDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} user={dialog.user} />
      {confirm.dialog}
    </>
  );
}
