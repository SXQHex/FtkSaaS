import contract from "@ftksaas/api-contracts/schema";
import { describe, expect, it } from "vitest";
import { i18n } from "../../i18n";
import { auditLabels, trackingTone } from "./audit-labels";
import { accountEvents } from "./audit-log";
import { auditOperations } from "./audit-operations";

const labels = auditLabels(i18n.getFixedT("tr"));

describe("audit labels", () => {
  it("names every published operation that can leave a record", () => {
    const recorded = contract.$defs.OperationName.enum.filter(
      (name) => !/_(?:get|list|resolve|export)_v1$/.test(name),
    );
    expect(recorded.length).toBeGreaterThan(150);
    expect(recorded.filter((name) => labels.done(name) === name)).toEqual([]);
    expect(recorded.filter((name) => labels.operation(name) === name)).toEqual([]);
  });

  it("searches exactly the operations the contract can record", () => {
    expect([...auditOperations].sort()).toEqual(
      contract.$defs.OperationName.enum
        .filter((name) => !/_(?:get|list|resolve|export)_v1$/.test(name))
        .sort(),
    );
  });

  it("names every sign-in and security event the source can return", () => {
    expect([...accountEvents].sort()).toEqual([...contract.$defs.AuditAccountEvent.enum].sort());
    expect(accountEvents.filter((name) => labels.done(name) === name)).toEqual([]);
    expect(labels.done("signed_in")).toBe("Giriş");
  });

  it("names every error and settings group the source can return", () => {
    const codes = contract.$defs.SafeError.properties.code.enum;
    expect(codes.length).toBeGreaterThan(40);
    expect(codes.filter((code) => labels.error(code) === code)).toEqual([]);
    expect(labels.settingsSection("M14")).toBe("Üye hatırlatmaları");
    expect(labels.settingsSection("Z99")).toBe("Z99");
  });

  it("shares one name between a preview and its application", () => {
    expect(labels.operation("session_change_preview_v1")).toBe("Seans değişikliği");
    expect(labels.operation("session_change_apply_v1")).toBe("Seans değişikliği");
    expect(labels.done("session_change_apply_v1")).toBe("Seans değiştirildi");
  });

  it("keeps unknown codes visible instead of inventing a name", () => {
    expect(labels.done("future_command_v2")).toBe("future_command_v2");
    expect(labels.done("constructor")).toBe("constructor");
    expect(labels.subject("future_table")).toBe("future_table");
    expect(labels.state("future_state")).toBe("future_state");
    expect(labels.error("FUTURE_ERROR")).toBe("FUTURE_ERROR");
  });

  it("prefers the source title over the type label", () => {
    expect(labels.subject("people", "Sentetik kişi")).toBe("Sentetik kişi");
    expect(labels.subject("people", "people")).toBe("Kişi");
    expect(labels.subject("people")).toBe("Kişi");
  });

  it("does not present partial or expired work as completed", () => {
    expect(trackingTone("succeeded")).toBe("success");
    expect(trackingTone("partial")).toBe("destructive-outline");
    expect(trackingTone("expired")).toBe("secondary");
    expect(trackingTone("retry_wait")).toBe("outline");
  });
});
