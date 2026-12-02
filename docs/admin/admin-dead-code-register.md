# Platform Admin — Dead Code Register (Phase E prep)

**Date:** 2026-08-07  
**Rule:** No delete without static + dynamic + string + test + script + build + Runtime zero.  
**Slice 1:** candidates only. **DELETE_PROVEN = 0**.

| Candidate | Evidence | Risk | Classification | Replacement | Decision |
|-----------|----------|------|----------------|-------------|----------|
| `components/admin/settings/_quarantine/AdminMessengerCallSoundsSection.deprecated.tsx` | Explicit quarantine; 0 imports | Low | QUARANTINED_PENDING_EVIDENCE | Sound SSOT settings | Keep |
| `components/admin/AdminSidebar.tsx` | 0 import sites; live shell uses `AdminWorkspaceSidebar` | Med | DEPRECATE | `components/admin/shell/AdminWorkspaceSidebar.tsx` | Classify before delete (Slice 2B) |
| `components/admin/dashboard/AdminQuickLinks.tsx` | 0 imports; parallel hardcoded map | Low | DEPRECATE | `DashboardQuickLinksBySection` ← `dashboard-quick-links` SSOT projection (Slice 2A) | Delete still STOP |
| `components/admin/users/AdminUserDetailPage.tsx` | 0 imports; `[id]` redirects to `?detail=` | Med | QUARANTINED_PENDING_EVIDENCE | detail modal | |
| `components/admin/ads/AdminAdApplicationListPage.tsx` | 0 imports | Med | QUARANTINED_PENDING_EVIDENCE | `AdminPostAdManagePage` | |
| `components/admin/audit/AdminAuditLogListPage.tsx` | 0 imports | Med | QUARANTINED_PENDING_EVIDENCE | `AdminAuditLogsPage` | |
| `components/admin/menus/MainBottomNavFabEditor.tsx` | 0 imports | Med | QUARANTINED_PENDING_EVIDENCE | inline section | |
| Category legacy modals/lists | 0 imports | Med | QUARANTINED_PENDING_EVIDENCE | current categories page | |
| User detail cluster (action/moderation/points/summary) | 0 imports | Med | QUARANTINED_PENDING_EVIDENCE | list modal | |
| Community legacy tables/panels | 0 imports | High | QUARANTINED_PENDING_EVIDENCE | engine clients | Deep graph required |
| Delivery-orders orphan modals/tables | 0 imports | High | QUARANTINED_PENDING_EVIDENCE | stores/orders clients | |

## Counts

- `components/admin` non-test files ≈ **551**
- **DELETE_PROVEN count: 0** (not hidden)

```text
DEAD CODE CLEANUP: PARTIAL (register only)
```

Legacy dual matcher note: leaf active = `admin-sidebar-active-path.ts` (query/hash); workspace/breadcrumb = `admin-workspace-routing.ts` (pathname-only). Recorded as SSOT OPEN — not a delete candidate.

## 삭제됨 (removed)

| 삭제 대상 | 근거 | 대체 | 날짜 · 근거 문서 |
|-----------|------|------|------------------|
| `GET /api/admin/store-orders` (`app/api/admin/store-orders/route.ts`, GET 만 있던 파일) | 저장소 전체 검색(앱·컴포넌트·lib·scripts·tests·e2e): 화면·스크립트 호출 0, 시험 2곳(`v4-w1-business-permission.route.test.ts` 권한 시험, `admin-route-access.test.ts` 화면→API 표)만 참조 → 시험은 실제 화면 API 로 교체 | 주문 목록·주문 액션 = `GET /api/admin/store-orders/ops` | 2026-12-02 · `docs/audit/dipick-admin-audit-v2-2026-12-02.md` 주문-7 |
| `GET /api/admin/store-orders/list` (`app/api/admin/store-orders/list/route.ts`) | 같은 검색: 호출 0, 시험 2곳(권한 시험 import · `admin-store-orders-read-ssot.test.ts` 정적 확인)만 참조 → 시험 교체 | 같은 읽기 함수(`loadAdminStoreOrdersPage`)는 CSV 내보내기 `GET /api/admin/store-orders/export` 가 계속 사용 | 2026-12-02 · 같은 문서 주문-7 |

삭제 뒤 호출처가 없어진 후보 (이번에 삭제하지 않음 — 다음 정리 때 같은 검색으로 확인):

| Candidate | Evidence | Classification |
|-----------|----------|----------------|
| `lib/admin/admin-store-orders-list-snapshot.ts` (`tryLoadAdminStoreOrdersListFromSnapshot`) · `lib/admin/map-store-order-to-admin-delivery.ts` | 유일한 호출처였던 `GET /api/admin/store-orders` 삭제 → 앱 코드 호출 0 (시험 `lib/admin/__tests__/admin-store-orders-list-snapshot.test.ts`·`admin-delivery-vertical-hollow-contract.test.ts` 만 참조) | DELETE_CANDIDATE |
| RPC `get_admin_store_orders_list_snapshot` (DB 함수) | 위 lib 만 호출 | DELETE_CANDIDATE (DB 변경은 Owner 승인) |
