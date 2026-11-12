# AlphA Holdings

증권사 계좌의 보유 종목을 자동으로 모아 **수익률 · 자산 구성 · 리밸런싱**을 한 화면에서 보여 주는 개인 주식 포트폴리오 관리 웹앱입니다.
개인 홈서버에서 Docker로 운영하며, Cloudflare Zero Trust 인증을 거친 사용자만 접속할 수 있습니다.

## 주요 기능

### 증권사 Open API 자동 동기화
- **토스증권 Open API**: 미국 · 국내 주식 보유 종목과 평가금액, 원/달러 환율을 조회해 원화 기준으로 환산
- **한국투자증권(KIS) Open API**: ISA 계좌 보유 종목 조회
- **자동 동기화**: 홈서버 cron이 매일 06:00(KST) `/api/cron`을 호출해 장 마감 기준으로 동기화, 화면에서 수동 동기화도 가능
- **토큰 캐시**: 증권사 인증 토큰을 DB에 저장해 재사용, API 호출 한도 안에서 동작
- **수동 입력**: API를 지원하지 않는 계좌(연금 등)는 직접 입력해 합산

### 대시보드
- 총 평가금, 매입원가 기준 수익률, 일일 손익
- 종목별 · 섹터별 자산 구성 도넛 차트, 주간 자산 추이
- 목표 비중 대비 편차를 계산한 리밸런싱 안내

### 그 외 화면
| 메뉴 | 내용 |
|---|---|
| Holdings | 계좌별 보유 종목 표, 원화 · 달러 표시 전환, 종목 상세 |
| Journal | 월간 투자 일지. 작성 시점의 자산 스냅샷을 함께 고정 저장 |
| Watchlist | 관심 종목과 검토 상태(관심 · 매수검토 · 편입 · 보류) 관리, 티커 검색 자동완성 |
| Settings | 목표 포트폴리오 설정, 데이터 백업(JSON) · 리포트(CSV) 내보내기 |

## 기술 스택
| 구분 | 사용 기술 |
|---|---|
| 프레임워크 | Next.js 16 (App Router), React 19, TypeScript |
| 데이터 | Prisma 6, SQLite |
| UI | Tailwind CSS, shadcn/ui, Framer Motion, Recharts |
| 외부 API | 토스증권 Open API, 한국투자증권 KIS Open API, Yahoo Finance(티커 검색) |
| 운영 | 홈서버 Docker Compose, Cloudflare Tunnel · Zero Trust Access, cron |

## 프로젝트 구조
```
├── prisma/                 # 스키마 · 마이그레이션
├── scripts/                # 데이터 이관 · 검증 스크립트
└── src/
    ├── app/                # 화면(App Router)과 API
    │   └── api/            # sync · cron · holdings · snapshots · export · search-ticker
    ├── components/         # UI 컴포넌트
    └── lib/
        └── broker/         # 토스 · KIS API 클라이언트, 토큰 관리, 동기화 엔진
```

## 시작하기
```bash
npm install
cp .env.example .env      # 아래 환경 변수 입력
npx prisma migrate deploy
npm run dev               # http://localhost:3000
```

| 변수 | 설명 |
|---|---|
| `DATABASE_URL` | SQLite 경로 (기본 `file:./dev.db`) |
| `TOSS_CLIENT_ID`, `TOSS_CLIENT_SECRET` | 토스증권 Open API 인증 정보 |
| `KIS_APP_KEY`, `KIS_APP_SECRET`, `KIS_CANO`, `KIS_ACNT_PRDT_CD` | 한국투자증권 API 인증 정보 · 계좌번호 |
| `SYNC_PROFILE_ID` | 동기화 대상 프로필 ID |
| `SERVER_ACTION_ALLOWED_ORIGINS` | 리버스 프록시 · Cloudflare 뒤에서 운영할 때 허용할 호스트 |

## 운영
- 서버 구성(Docker Compose, Cloudflare Tunnel, 모니터링)은 [alpha-infra](https://github.com/alpha-1nc/alpha-infra)에 정리되어 있습니다.
- 자동 동기화 cron 예시: `0 6 * * * curl -X GET http://localhost:3000/api/cron`
- DB(`prisma/dev.db`)는 호스트 디렉터리에 마운트해 컨테이너와 분리하고, DB를 건드리는 작업 전에는 반드시 백업합니다.

## 보안
- 증권사 API 키 · 계좌번호는 `.env`에만 두며 저장소에 커밋하지 않습니다. DB 파일도 커밋하지 않습니다.
- 서비스는 Cloudflare Zero Trust Access(등록된 이메일 일회용 코드) 인증 뒤에서만 접근할 수 있습니다.
- `npm run git:hooks`로 pre-commit 훅을 켜면 커밋에 GitHub 토큰 패턴(`ghp_`, `github_pat_`)이 섞이는 것을 막습니다.
