import { useQuery } from "@tanstack/react-query";
import type { TrackingDirectoryItem } from "@ftksaas/api-contracts";
import type { AccountReadContext, ClientScope } from "../../lib/scoped-backend";
import { readStudioClassIds, readStudioPrograms } from "../studio/studio-reads";
import { actionKey } from "./audit-labels";
import { programSchedule, sourceSchedule, type ProgramSchedule } from "./audit-outcome";
import { operationReference } from "./audit-subject";

const programOf = (row: TrackingDirectoryItem) => {
  const reference = operationReference(row);
  return actionKey(row.operation) === "program" && reference?.type === "program_versions"
    ? reference.id
    : undefined;
};

/** Merkezin programları; kaynak programı yalnız dersiyle birlikte verir. */
export async function readProgramSchedules(scope: ClientScope, context: AccountReadContext) {
  const classes = await readStudioClassIds(scope, context);
  if (!classes.length) return [];
  return (await readStudioPrograms(scope, classes, context)).flatMap(({ entity, current }) => {
    const schedule =
      current?.operation === "program_preview_v1" ? current.values.schedule : undefined;
    return entity && schedule ? [[entity.id, programSchedule(schedule)] as const] : [];
  });
}

/** İşlem satırının gün ve saati. Eski kayıtlar bunu taşımaz, programın kendisinden okunur. */
export function useProgramSchedules(scope: ClientScope, rows: TrackingDirectoryItem[]) {
  const programs = rows.flatMap((row) => {
    const id = programOf(row);
    const known = sourceSchedule(row.diff);
    return actionKey(row.operation) === "program" ? [{ row: row.id, id, known }] : [];
  });
  const { data } = useQuery({
    queryKey: ["audit-subject", scope, "programs"] as const,
    queryFn: (context) => readProgramSchedules(scope, context),
    enabled: programs.some(({ id, known }) => id && !known),
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const read = new Map(data);
  return new Map(
    programs.flatMap(({ row, id, known }): [string, ProgramSchedule][] => {
      const schedule = known ?? (id ? read.get(id) : undefined);
      return schedule ? [[row, schedule]] : [];
    }),
  );
}
