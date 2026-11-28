// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  applyAdminTableCardLabels,
  isAdminGridTable,
  readAdminTableHeaderLabels,
} from "@/lib/admin/layout/admin-table-card-labels";
import { adminWindowClassForWidth } from "@/lib/admin/layout/admin-window-class";

function table(html: string): HTMLTableElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host.querySelector("table") as HTMLTableElement;
}

describe("관리자 폭 3단 — 폭만 본다", () => {
  it("C < 600 · M 600~1023 · E ≥ 1024 (방향과 무관 — 세로로 긴 PC 창 1180×1190 도 E)", () => {
    expect(adminWindowClassForWidth(360)).toBe("C");
    expect(adminWindowClassForWidth(599)).toBe("C");
    expect(adminWindowClassForWidth(600)).toBe("M");
    expect(adminWindowClassForWidth(820)).toBe("M");
    expect(adminWindowClassForWidth(1023)).toBe("M");
    expect(adminWindowClassForWidth(1024)).toBe("E");
    expect(adminWindowClassForWidth(1180)).toBe("E");
  });
});

describe("표 → 카드 줄 이름표", () => {
  it("모든 본문 칸이 자기 열 이름을 갖는다 — 숨는 열 없음", () => {
    const t = table(`<table>
      <thead><tr><th>닉네임</th><th>상태</th><th>가입일</th><th></th></tr></thead>
      <tbody>
        <tr><td>kim</td><td>정상</td><td>2026-11-01</td><td><button>정지</button></td></tr>
        <tr><td>lee</td><td>정지</td><td>2026-11-02</td><td><button>해제</button></td></tr>
      </tbody></table>`);
    applyAdminTableCardLabels(t);
    const rows = Array.from(t.tBodies[0].rows);
    for (const row of rows) {
      expect(Array.from(row.cells).map((c) => c.getAttribute("data-admin-label"))).toEqual([
        "닉네임",
        "상태",
        "가입일",
        "",
      ]);
      expect(Array.from(row.cells).map((c) => c.getAttribute("data-admin-col"))).toEqual(["0", "1", "2", "3"]);
    }
  });

  it("colSpan 머리글·본문 칸의 열 번호를 맞춘다 · 여러 줄 머리글은 위 이름을 앞에 붙인다", () => {
    const t = table(`<table>
      <thead>
        <tr><th rowspan="1">매장</th><th colspan="2">금액</th></tr>
        <tr><th>매장</th><th>주문</th><th>수수료</th></tr>
      </thead>
      <tbody><tr><td>A</td><td>₱100</td><td>₱5</td></tr></tbody></table>`);
    expect(readAdminTableHeaderLabels(t)).toEqual(["매장", "금액 · 주문", "금액 · 수수료"]);
    applyAdminTableCardLabels(t);
    expect(t.tBodies[0].rows[0].cells[2].getAttribute("data-admin-label")).toBe("금액 · 수수료");
  });

  it("빈 상태 한 칸(colSpan)·행 안 머리글(키·값 표)은 이름표 없이", () => {
    const t = table(`<table>
      <thead><tr><th>이름</th><th>값</th></tr></thead>
      <tbody>
        <tr><td colspan="2">결과 없음</td></tr>
        <tr><th>전화</th><td>0917</td></tr>
      </tbody></table>`);
    applyAdminTableCardLabels(t);
    expect(t.tBodies[0].rows[0].cells[0].getAttribute("data-admin-label")).toBe("");
    expect(t.tBodies[0].rows[1].cells[0].getAttribute("data-admin-label")).toBe("");
    expect(t.tBodies[0].rows[1].cells[1].getAttribute("data-admin-label")).toBe("값");
  });

  it("머리글 없는 표도 깨지지 않는다(이름표 없음)", () => {
    const t = table(`<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>`);
    applyAdminTableCardLabels(t);
    expect(t.tBodies[0].rows[0].cells[1].getAttribute("data-admin-label")).toBe("");
  });

  it("새로 그려진 행도 다시 붙이면 같은 결과 · 같은 값이면 속성을 다시 쓰지 않는다", () => {
    const t = table(`<table><thead><tr><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>`);
    applyAdminTableCardLabels(t);
    const cell = t.tBodies[0].rows[0].cells[0];
    let writes = 0;
    const orig = cell.setAttribute.bind(cell);
    cell.setAttribute = (n: string, v: string) => {
      writes += 1;
      orig(n, v);
    };
    applyAdminTableCardLabels(t);
    expect(writes).toBe(0);
    const tr = document.createElement("tr");
    tr.innerHTML = "<td>2</td>";
    t.tBodies[0].appendChild(tr);
    applyAdminTableCardLabels(t);
    expect(tr.cells[0].getAttribute("data-admin-label")).toBe("A");
  });

  it("머리글 글자가 바뀌면(언어 전환 등) 이름표도 바뀐다 — 같으면 캐시", () => {
    const t = table(`<table><thead><tr><th>회원</th></tr></thead><tbody><tr><td>kim</td></tr></tbody></table>`);
    applyAdminTableCardLabels(t);
    expect(t.tBodies[0].rows[0].cells[0].getAttribute("data-admin-label")).toBe("회원");
    t.tHead!.rows[0].cells[0].textContent = "Member";
    applyAdminTableCardLabels(t);
    expect(t.tBodies[0].rows[0].cells[0].getAttribute("data-admin-label")).toBe("Member");
  });

  it("격자표 표시", () => {
    expect(isAdminGridTable(table(`<table data-admin-table="grid"><tbody></tbody></table>`))).toBe(true);
    expect(isAdminGridTable(table(`<table><tbody></tbody></table>`))).toBe(false);
  });
});
