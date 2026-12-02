# 01 — User Facts

**Status: LOCKED** (see `ARCHITECTURE-LOCK.md`)

Member와 Admin은 **동일 User Facts**의 다른 Projection이다.

## Trust SSOT (Slice 1)

```text
Runtime Authority = member_trust_snapshots (CREW REP)
  ledger = trust_events · policy = lib/trust/crew-rep-policy.ts · SSOT = docs/member-trust/dibay-crew-rep-ssot.md
profiles.trust_score = compatibility copy written on recompute
  (read only when no snapshot exists · never write it directly)
Admin adjustments = manual_adjustment events only (sum ±10)
Member display and Admin detail read the same snapshot
```

| Fact | Reader | Writer | Member Projection | Admin Projection | Cache | Runtime Authority |
|------|--------|--------|-------------------|------------------|-------|-------------------|
| Profile | profiles APIs | profile update / Admin edit | mypage summary | Admin header + edit | session/home | `profiles` |
| Trust (CREW REP) | snapshot read (`member_trust_snapshots`) | daily recompute from `trust_events` · Admin `manual_adjustment` event (sum ±10) | `/mypage/trust` | 회원 상세 CREW REP 영역 (show · history · adjust) | session temp | **`member_trust_snapshots`** (`profiles.trust_score` = compatibility copy) |
| Point | points APIs | charge/ledger | points strip | points section | strip cache | points domain |
| Badge | badge SSOT | system | nav badges | ops badges | badge store | existing badge |
| Order | order APIs | checkout/ops | store orders | activity summary | list cache | orders |
| Store | owner APIs | owner writes | owner/rider menus | store link | owner hub | store |
| Community | community reads | posts | activity links | later | feed | community |
| Notification | settings/inbox | settings / Admin send | notif settings | send CTA | settings | notifications |
| Policy Consent | CMS/legal | accept | terms routes | CMS audit | CMS | CMS |
| Admin Audit | admin | moderation | — | logs | — | moderation |

Slice 0 conflict PROVEN → Slice 1 closes it.
