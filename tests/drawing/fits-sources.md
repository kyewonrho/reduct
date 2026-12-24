# 끼워맞춤 계산 범위와 검증 근거

## 적용 범위

동일한 호칭 지름을 가진 원통 구멍과 축에 대해 1~180 mm에서 계산한다. 구멍 등급은 H7, H8, K7, N7이고 축 등급은 h6, g6, k6, m6, p6이다. 이 범위는 프로그램의 지원 범위다. 공차 등급은 설계자가 정한다.

구간은 하한 초과, 상한 이하다. 첫 구간은 1~3 mm를 포함한다. Ø18과 Ø18.001은 다른 구간이다. 측정값과 STEP 변환 오차에 주의하고 호칭 지름을 확인한 뒤 적용한다. 지원하지 않는 입력은 RangeError로 거부한다.

- `limits(d, code)`에서 upper와 lower는 호칭 지름에 대한 상·하한 편차이고 max와 min은 실제 허용 한계치다. 모두 mm 단위다.
- `clearance(d, holeCode, shaftCode)`에서 min은 최소 구멍 지름에서 최대 축 지름을 뺀 값이고 max는 최대 구멍 지름에서 최소 축 지름을 뺀 값이다. 음수는 죔새다. 범위가 모두 0 이상이면 헐거운 끼워맞춤, 모두 0 이하면 억지 끼워맞춤, 그 외에는 중간 끼워맞춤이다.
- Ø25 H7/g6의 구멍은 25.000~25.021 mm, 축은 24.980~24.993 mm다. 지름 기준 틈새는 0.007~0.041 mm다.
- 표의 핵심 편차와 공차 폭은 정수 µm로 계산한다. 끼워맞춤 판정은 한계치의 부동소수점 뺄셈 오차와 무관하다.

## 설계 검토

지름 공차만으로 실제 조립성을 보증할 수 없다. 형상, 방향, 위치, 표면처리 및 운전 중 온도 변화의 영향을 따로 검토한다. 베어링 내륜·외륜에는 해당 제조사의 실제 제품 및 등급별 허용 편차가 필요하다. 외륜에 일반 축 공차를 대입하거나 품번만으로 하우징의 압입 조건을 결정하면 안 된다. 하중과 각 링의 상대 회전, 하중 크기와 충격, 재질과 두께, 열팽창, 내부 틈새, 축방향 이동, 조립·분해 방법을 검토한다.

## 근거 자료

2026-12-24에 공개 자료를 확인했다. ISO 사이트에서는 규격 판본과 적용 범위를 확인했다. 수치는 공개 기술표로 교차 검토했다. 유료 원문 전체의 적합성 심사나 설계 승인까지 수행한 것은 아니다.

- [ISO 286-1:2010](https://www.iso.org/standard/45975.html) 및 [ISO 286-2:2010](https://www.iso.org/standard/54915.html) — 2026년 재확인된 판본이다. 각각 Cor 1:2013 정오표가 있다.
- [Ganter 제품 기술자료 DIN ISO 286-2](https://live-katalog.ganternorm.com/pdf/ganter/en/286-2.pdf?dispositiontype=attachment) — H7, H8, g6, h6, m6, p6의 상·하한 편차를 대조했다.
- [JPE Preferred fits](https://www.jpe-innovations.com/precision-point/preferred-fits/) — H7, H8, K7, N7, g6, h6, k6, p6의 상·하한 편차를 대조했다.
- [ISO 286 공차 참조표](https://calibr.pro/tables/iso-tolerance-chart/) — 지원 등급의 구간별 공차 폭과 편차를 추가로 확인했다.
- [SKF 베어링 허용차](https://www.skf.com/us/products/rolling-bearings/principles-of-rolling-bearing-selection/general-bearing-knowledge/tolerances)와 [끼워맞춤 선정 조건](https://www.skf.com/au/products/rolling-bearings/principles-of-rolling-bearing-selection/bearing-selection-process/bearing-interfaces/selecting-fits)을 참고한다.
- 데이텀과 기하공차의 적용 범위는 [ISO 5459:2024](https://www.iso.org/standard/87855.html)와 [ISO 1101:2017](https://www.iso.org/standard/66777.html)에서 확인한다. 이 계산기는 두 규격에 대한 적합성을 판정하지 않는다.

## 회귀 테스트

저장소 루트에서 `node --test tests/drawing/fits.test.cjs`를 실행한다. 브라우저 및 CommonJS, 경계값, 한계치, 전 구간의 구멍·축 조합, 부호 판정, 미지원 입력을 검사한다.
