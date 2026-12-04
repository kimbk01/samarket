# 운영 데이터 백업 보관 — 단일 정의 (SSOT)

**정함**: Owner 「적용안대로 진행」 2026-12-02 (근거·조사 `docs/audit/data-backup-retention-audit-2026-12-01.md`)
**DB**: `supabase/migrations/20271202120000_data_backup_archive.sql` (운영 적용 2026-12-02 06:56 PHT, schema_migrations `20261201225618 data_backup_archive`)

## 1. 언제 백업하나
운영 DB 데이터를 지우거나 고치기 전에는 반드시 백업한다(AGENTS.md 「운영 시험 저장 규칙」).

## 2. 보관 2단계

| 단계 | 기간 | 형태 | 목적 |
|---|---|---|---|
| 1단계 원본 | 만든 날부터 **30일** | 백업 스키마 `backup_<작업>_<YYYYMMDD>` 안 표 그대로 | 바로 되돌리기 |
| 2단계 압축본 | 만든 날부터 **1년** | `archive.data_backups` 한 줄 = 표 하나(jsonb 배열, DB 가 자동 압축) | 사후 확인·복원 |

- 백업을 만들면 **같은 작업 안에서** `archive.data_backups` 에 압축본을 넣고 기한(`keep_original_until`, `keep_archive_until`)을 적는다.
- **기한은 이 표가 기준이다.** 작업 메모·보고서에 따로 적은 날짜보다 이 표가 우선한다.
- 원본 형태는 1단계 기한이 지나면 Owner 승인 후 지우고, `original_dropped_at` 을 적는다. 압축본은 2단계 기한이 지나면 Owner 승인 후 지운다.
- 새 백업 표를 `public` 스키마에 만들지 않는다. 백업 스키마나 `archive` 에만 둔다.

## 3. 접근
- `archive` 스키마와 백업 스키마는 `postgres` · `service_role` 만 접근한다. `anon` · `authenticated` 는 접근하지 못한다.
- 회원 개인 정보(이름·전화·입금자명·영수증 주소 등)나 금액 데이터는 **저장소(git)에 JSON 으로 커밋하지 않는다.** 저장소 JSON 백업은 개인 정보가 없는 설정·광고 데이터에만 쓴다.

## 4. 넣기 · 확인 · 되살리기 (SQL)

```sql
-- 넣기 (표 하나)
insert into archive.data_backups(label, source_schema, source_table, row_count, reason,
  original_created_on, keep_original_until, keep_archive_until, payload)
select '<label>', '<schema>', '<table>', count(*), '<이유 · Owner 지시>',
  current_date, current_date + 30, current_date + 365,
  coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
from <schema>.<table> x;

-- 되살린 모양 확인 (원본 표 형식이 있어야 함)
select * from jsonb_populate_recordset(null::<schema>.<table>,
  (select payload from archive.data_backups where label = '<label>' and source_table = '<table>'));
```

넣은 뒤에는 원본 건수 = `row_count` 를 대조하고, 결과를 보고에 적는다. 표에는 `jsonb_array_length(payload) = row_count` 검사가 걸려 있다.

## 5. 현재 보관 목록 (2026-12-02 적용 시점)

| 묶음 | 표 | 행 | 원본 지울 날 | 압축본 지울 날 |
|---|---|---|---|---|
| ad_test_backup_20261127 | 25 | 1,768 | 2026-12-27 | 2027-11-27 |
| promo_dedupe_backup_20261127 | 2 | 3,135 | 2026-12-27 | 2027-11-27 |
| backup_fee_relief_20261130 | 8 | 724 | 2026-12-30 | 2027-11-30 |
| backup_point_reset_20261201 | 18 | 2,131 | 2026-12-31 | 2027-12-01 |
| backup_notif_sound_20261203 (알림음 정리 — 연결 안 된 음원 281 · 화면에 없는 소리 행 1, 알림 2단계) | 3 | 283 | 2027-01-01 | 2027-12-02 |
| public_backup_tables (public 백업 표) | 14 | 779 | 표마다(이미 지남 3표는 2026-12-02 삭제) · 2026-12-08 ~ 2027-01-01 | 표마다 2027-10-23 ~ 2027-12-02 |

압축 효과: 원문 약 4.5 MB → 저장 약 1.0 MB.

## 6. 보는 곳
- 어드민 **결제·정산 › 보관 기록** (`/admin/finance/archive`, 최고관리자만): 묶음 → 표 → 전체 행 쪽 넘김 · CSV 내려받기.
- 읽기 전용 DB 함수 `admin_archive_backup_list()` · `admin_archive_backup_rows(id, offset, limit)` (service_role 전용, `supabase/migrations/20271202130000_archive_backup_viewer_rpcs.sql`, 운영 적용 2026-12-02).

## 7. 남은 일
- 기한이 돼도 자동으로 지우지 않는다. 기한이 된 항목은 작업자가 목록에서 찾아 Owner 승인을 받고 지운다(자동 정리는 별도 승인 필요).
- (어드민 감사 8단계, 2026-12-04) 기한이 지나면 예약 작업 `/api/cron/data-retention` 이 묶음+기한마다 최고관리자에게 관리자 알림 1건(`data_backup_overdue`)을 보낸다. 보관 기록 화면의 기한 지난 묶음에는 「삭제 요청」 버튼이 있다 — 감사 기록(`data_backup.delete_requested`)과 관리자 알림만 남고 **지우지 않는다**(승인 유지).
- 백업이 아닌 운영 기록 표(통화 신호·알림 발송 기록 등)의 보관 기간은 `lib/data-retention/retention-policy.ts` 가 단일 정의다(화면: 시스템 › 자료 › 보관 기간). 실제 삭제는 운영 환경변수 `DATA_RETENTION_DELETE_ENABLED=1` 일 때만.
- Supabase 자체 자동 백업(일일·시점 복구)의 보관 일수는 대시보드에서 확인해야 한다(미확인).
