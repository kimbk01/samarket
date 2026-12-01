import { describe, expect, it } from "vitest";
import {
  ARCHIVE_ROWS_PAGE_DEFAULT,
  ARCHIVE_OFFSET_MAX,
  ARCHIVE_ROWS_PAGE_MAX,
  archiveCellText,
  archiveRowsToCsv,
  isArchiveBackupId,
  parseArchivePage,
} from "../archive-backup";

describe("archive-backup", () => {
  it("accepts only uuid ids", () => {
    expect(isArchiveBackupId("3f2b8a6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b")).toBe(true);
    expect(isArchiveBackupId("verify-x")).toBe(false);
    expect(isArchiveBackupId("")).toBe(false);
  });

  it("clamps paging like the DB function", () => {
    expect(parseArchivePage(null, null)).toEqual({ offset: 0, limit: ARCHIVE_ROWS_PAGE_DEFAULT });
    expect(parseArchivePage("-5", "0")).toEqual({ offset: 0, limit: 1 });
    expect(parseArchivePage("100", "99999")).toEqual({ offset: 100, limit: ARCHIVE_ROWS_PAGE_MAX });
    expect(parseArchivePage("abc", "x")).toEqual({ offset: 0, limit: ARCHIVE_ROWS_PAGE_DEFAULT });
    expect(parseArchivePage("1e12", "10").offset).toBe(ARCHIVE_OFFSET_MAX);
  });

  it("renders cells as text (objects as JSON, null as empty)", () => {
    expect(archiveCellText(null)).toBe("");
    expect(archiveCellText(12)).toBe("12");
    expect(archiveCellText({ a: 1 })).toBe('{"a":1}');
  });

  it("builds CSV with quoting for comma, quote and newline", () => {
    const csv = archiveRowsToCsv(["a", "b"], [
      { a: "x,y", b: 'say "hi"' },
      { a: "line1\nline2", b: null },
    ]);
    expect(csv).toBe('a,b\n"x,y","say ""hi"""\n"line1\nline2",');
  });

  it("blocks spreadsheet formulas in text cells but keeps numbers", () => {
    const csv = archiveRowsToCsv(["t", "n"], [
      { t: "=HYPERLINK(1)", n: -100 },
      { t: "@SUM(A1)", n: 5 },
      { t: "+1", n: 0 },
    ]);
    expect(csv).toBe("t,n\n'=HYPERLINK(1),-100\n'@SUM(A1),5\n'+1,0");
  });
});
