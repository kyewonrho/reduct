# REDUCT 2D 도면작성

운영 페이지는 `/drawing`이다. 상단 메뉴와 모바일 하단 메뉴에서 진입한다. 최초 예제는 실제로 해석한 80 × 50 × 12 mm 단일 솔리드다. 예제에만 적용한 H7/g6와 위치도 Ø0.05는 사용법을 보여주는 값이다. 새 파일을 열면 개별 공차와 기준면이 비워진다.

## 브라우저와 독립 실행

- 기본 분석기는 축 정렬 단순 판재와 동축 원통의 mm B-Rep만 처리한다. 분석 조건이 불확실하면 Open CASCADE에 넘긴다. 정밀 분석 시 브라우저 워커는 버전을 지정한 엔진 파일 네 개만 jsDelivr 또는 UNPKG에서 내려받고 각 파일의 SHA-384를 확인한다. 워커는 인증 정보, 리퍼러와 원본 파일을 전송하지 않는다. 엔진의 동적 바인딩은 독립된 워커에서만 허용하고 처리 후 종료한다. 서버에는 고객의 STEP을 전송하지 않는다.
- 정밀 엔진 재실행 버튼은 기본 분석 결과를 별도로 확인한다. 활성 설계 입력은 초기화 전 확인한다. 웹에서 검증할 때 개발자 도구로 로딩된 모듈과 STEP의 외부 전송이 없는지도 확인한다.
- 로컬 웹 배포를 재현할 때 Node.js 22 이상으로 저장소 루트에서 `npm ci`와 `npm run drawing:build -- --verify`를 순서대로 실행한다. localhost와 127.0.0.1은 생성된 drawing/vendor 파일을 우선 사용한다. 정적 웹 서버는 /drawing을 drawing.html에 연결하고 모듈 JS와 WASM의 MIME을 지원해야 한다.
- 독립 설치판에서는 Linux와 Python 3.12에서 `python -m pip install -r lib/drawing/requirements.txt` 이후 `python -B tests/drawing/serve.py`로 실행한다. 이 모드에서는 사용자 동의 후 복잡한 형상을 로컬 서버의 격리 프로세스에서 해석한다. 접속 주소는 http://127.0.0.1:8038/drawing 이다. Docker 사용 방법은 같은 폴더의 Dockerfile에 있다. 독립 서버는 홈페이지 회원과 견적 기능을 제공하지 않는다.
- 브라우저 엔진은 [replicad](https://github.com/sgenoud/replicad/tree/main/packages/replicad)와 [replicad-opencascadejs](https://github.com/sgenoud/replicad/tree/main/packages/replicad-opencascadejs)를 사용한다. 라이선스는 각각 MIT와 LGPL-2.1-only다. 교체 가능한 별도 배포 파일이며 빌드 스크립트에 지정한 버전으로 재구성할 수 있다.

## 확인 방법

별도 검사 환경에서 Python CadQuery 2.7, PyMuPDF, ezdxf를 준비하고 다음 명령을 실행한다.

```sh
CHECK_CAD_EXPORT=1 node --test tests/drawing/*.test.cjs
python -B -m unittest discover -s tests/drawing -v
```

- 판재에서 홀을 선택한 후 H7과 g6의 상하 편차, 최소 및 최대 틈새를 확인한다. 등급별 근거 표는 fits-sources.md를 참조한다. 구멍 한계는 도면에, 상대 축은 조립 검토용 패널과 JSON에 기록한다.
- 실제 가공 기준을 고려해 지지면 A, 정렬면 B, 정지면 C 순서로 지정한다. 직교하는 외곽 평면으로 한정한다. A면에 수직인 단순 홀의 위치도만 입력할 수 있다. 표에서 B(+)는 B면부터 축의 양의 방향으로 측정한 값이다. 반대쪽 면을 지정하면 (-) 표기와 함께 좌표가 바뀐다.
- 도면의 홀 번호와 홀 표 행은 일대일로 연결된다. 충돌이 없는 지시선 후보를 탐색하고 한 장에 최대 6개를 기입한다. 배치가 불가능하면 잘못된 출력 대신 오류를 낸다. 도면은 A4 가로형이다. DXF는 용지 크기 좌표로 내보내며 가공용 프로파일로 쓰면 안 된다.
- 용도와 품번, 나사와 일반공차는 사용자 지정이다. 베어링 제조사 DB 조회, 나사 호환성 판정, 조립품 분석, 경사 홀과 모든 곡면의 자동 치수 기입, 실측 데이텀 계산, 설계 승인 또는 견적 자동 제출은 지원하지 않는다.
- 단일 STEP 4 MiB, 형상 복잡도 제한이 있다. 전용 정밀 엔진은 최대 350면, 1600모서리이며 곡선은 투상 후 오차 제어 선분으로 표시한다. 한글 PDF는 한국어 CID 글꼴 지원이 필요하다. 발행 전 전문 설계자가 확인한다.
