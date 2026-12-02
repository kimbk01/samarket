-- 금액 정수 PHP — Coin → Cash 전환 미리보기도 실제 전환(20271202180000)과 같은 정수 PHP 내림 (2차 재감사 12-02)
-- 전에는 미리보기가 센타보 단위(trunc(points × rate × 100))라 실제 입금액·전환 가능 여부와 다를 수 있었다.
-- 운영 현재 정의에서 두 문장만 바꾼다. 기준 문장이 정확히 1번씩 나오지 않으면 멈춘다. 데이터 변경 없음.
do $mig$
declare
  r record;
  v_def text;
  v_cnt int;
begin
  for r in
    select * from (values
      ('v_credit := trunc(v_points * v_policy.rate_pesos_per_point * 100);',
       'v_credit := trunc(v_points * v_policy.rate_pesos_per_point) * 100;'),
      ('trunc(v_max * v_policy.rate_pesos_per_point * 100) <= 0',
       'trunc(v_max * v_policy.rate_pesos_per_point) * 100 <= 0')
    ) as t(anchor, repl)
  loop
    v_def := pg_get_functiondef('public.preview_store_coin_conversion(uuid, uuid, integer)'::regprocedure);
    if position(r.repl in v_def) > 0 then
      continue; -- 이미 적용됨
    end if;
    v_cnt := (length(v_def) - length(replace(v_def, r.anchor, ''))) / length(r.anchor);
    if v_cnt <> 1 then
      raise exception 'cash_whole_php preview: anchor count % (expected 1): %', v_cnt, r.anchor;
    end if;
    execute replace(v_def, r.anchor, r.repl);
  end loop;
end;
$mig$;
