import { expect, it } from "vitest";
import {
  documentNameFromFile,
  fileProblem,
  isDocumentTextTooLong,
  nextVersionLabel,
  publicationReady,
  validDocumentText,
} from "./document-draft";

const file = (name: string, size = 10, type = "application/pdf") =>
  new File([new Uint8Array(size)], name, { type });
const draft = {
  name: "Sentetik belge",
  format: "file" as const,
  digitalText: "",
  gates: ["sale" as const],
  renewedAcceptance: true,
  level: "center" as const,
};

it("accepts only PDF or plain text files up to 2 MiB", () => {
  expect(fileProblem(file("sartlar.pdf"))).toBeUndefined();
  expect(fileProblem(file("sartlar.txt", 10, "text/plain"))).toBeUndefined();
  expect(fileProblem(file("sartlar.png", 10, "image/png"))).toBe("type");
  expect(fileProblem(file("sartlar.pdf", 0))).toBe("empty");
  expect(fileProblem(file("sartlar.pdf", 2 * 1024 * 1024))).toBeUndefined();
  expect(fileProblem(file("sartlar.pdf", 2 * 1024 * 1024 + 1))).toBe("size");
});

it("suggests a readable Turkish name from the file", () => {
  expect(documentNameFromFile(file("iptal_ve-telafi.koşulları.pdf"))).toBe(
    "İptal ve telafi.koşulları",
  );
});

it("requires name, gate and the content of the chosen format", () => {
  const text = "a".repeat(20);
  expect(publicationReady(draft, true)).toBe(true);
  expect(publicationReady(draft, false)).toBe(false);
  expect(publicationReady({ ...draft, name: "  " }, true)).toBe(false);
  expect(publicationReady({ ...draft, gates: [] }, true)).toBe(false);
  expect(publicationReady({ ...draft, format: "digital", digitalText: text }, false)).toBe(true);
  expect(publicationReady({ ...draft, format: "digital", digitalText: "kısa" }, true)).toBe(false);
  expect(validDocumentText(`${"a".repeat(19)}   `)).toBe(false);
  expect(isDocumentTextTooLong("ş".repeat(128 * 1024))).toBe(false);
  expect(isDocumentTextTooLong("ş".repeat(128 * 1024 + 1))).toBe(true);
});

it("never repeats a version label already used by the document", () => {
  expect(nextVersionLabel(3, ["v1", "v2"])).toBe("v3");
  expect(nextVersionLabel(3, ["v1", "v3"])).toBe("v3 (2)");
  expect(nextVersionLabel(3, ["v3", "v3 (2)"])).toBe("v3 (3)");
});

it("requires an explicit type only for a shared document", () => {
  const shared = { ...draft, level: "organization" as const };
  expect(publicationReady(shared, true)).toBe(false);
  expect(publicationReady({ ...shared, type: "privacy_notice" }, true)).toBe(true);
});
