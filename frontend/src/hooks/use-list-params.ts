"use client";

import { useCallback, useMemo, useState } from "react";
import type { SortingState } from "@tanstack/react-table";
import { useDebounce } from "./use-debounce";

export interface ListState {
  page: number;
  limit: number;
  search: string;
  sorting: SortingState;
  filters: Record<string, string | undefined>;
}

/** Local state for server-driven tables: paging, sorting, search (debounced), filters. */
export function useListParams(initial?: Partial<ListState>) {
  const [page, setPage] = useState(initial?.page ?? 1);
  const [limit, setLimit] = useState(initial?.limit ?? 20);
  const [search, setSearchRaw] = useState(initial?.search ?? "");
  const [sorting, setSortingRaw] = useState<SortingState>(initial?.sorting ?? []);
  const [filters, setFiltersRaw] = useState<Record<string, string | undefined>>(initial?.filters ?? {});
  const debouncedSearch = useDebounce(search);

  const setSearch = useCallback((v: string) => {
    setSearchRaw(v);
    setPage(1);
  }, []);
  const setFilter = useCallback((key: string, value: string | undefined) => {
    setFiltersRaw((f) => ({ ...f, [key]: value === "" || value === "__all" ? undefined : value }));
    setPage(1);
  }, []);
  const resetFilters = useCallback(() => {
    setFiltersRaw({});
    setSearchRaw("");
    setPage(1);
  }, []);
  const setSorting = useCallback((updater: SortingState | ((old: SortingState) => SortingState)) => {
    setSortingRaw((old) => (typeof updater === "function" ? updater(old) : updater));
    setPage(1);
  }, []);
  const changeLimit = useCallback((l: number) => {
    setLimit(l);
    setPage(1);
  }, []);

  const query = useMemo(() => {
    const q: Record<string, string | number | undefined> = { page, limit };
    if (debouncedSearch) q.search = debouncedSearch;
    if (sorting[0]) {
      q.sortBy = sorting[0].id;
      q.sortOrder = sorting[0].desc ? "desc" : "asc";
    }
    // keys starting with "_" are UI-only state and never sent to the API
    for (const [k, v] of Object.entries(filters)) if (v !== undefined && v !== "" && !k.startsWith("_")) q[k] = v;
    return q;
  }, [page, limit, debouncedSearch, sorting, filters]);

  const activeFilterCount = Object.entries(filters).filter(([k, v]) => v !== undefined && v !== "" && !k.startsWith("_")).length + (search ? 1 : 0);

  return {
    page,
    setPage,
    limit,
    setLimit: changeLimit,
    search,
    setSearch,
    sorting,
    setSorting,
    filters,
    setFilter,
    resetFilters,
    query,
    activeFilterCount,
  };
}
