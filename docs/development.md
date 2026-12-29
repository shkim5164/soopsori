# 개발과 검증

## 환경 변수

`.env.example`을 `.env`로 복사하고 실제 값은 로컬에서만 입력합니다. 기존 `.env`를 덮어쓰지 않습니다.

| 변수 | 용도 |
| --- | --- |
| `DATABASE_URL` | 런타임과 Prisma CLI가 공통으로 사용할 PostgreSQL 연결 |
| `POSTGRES_PRISMA_URL`, `POSTGRES_URL` | 런타임 DB 연결의 우선 후보 |
| `POSTGRES_URL_NON_POOLING` | Prisma CLI의 우선 연결 |
| `AUTH_SECRET` | Auth.js 세션 서명용 비밀값 |
| `REHEARSAL_APP_URL` | 별도로 배포한 합주 싱크 연습의 HTTPS 원점. 로컬 테스트에서는 루프백 HTTP도 허용 |
| `REHEARSAL_SSO_SECRET` | 연습실과 공유하는 서버 전용 무작위 비밀값. 최소 32자이며 Auth.js 키와 별도로 생성 |
| `NEXT_PUBLIC_NAVER_MAP_CLIENT_ID` | 브라우저 지도 SDK와 서버 지오코딩의 클라이언트 ID |
| `NAVER_MAP_CLIENT_SECRET` | 서버 지오코딩 비밀키 |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob 이미지 업로드 |
| `VIDEO_WORKER_URL` | 숲소리 서버에서 사용할 영상 Worker의 HTTPS 원점. 로컬 개발은 루프백 HTTP 허용 |
| `VIDEO_WORKER_SECRET` | 숲소리 서버와 Worker가 공유하는 영상 전용 무작위 비밀값. 최소 32자 |
| `SOOPSORI_ORIGIN` | 영상 Worker에서 브라우저 요청을 허용할 숲소리 원점. `workers/videos/wrangler.jsonc`에 설정 |
| `TEST_VIDEO_DATABASE_URL` | 영상 API 테스트용 일회용 로컬 PostgreSQL 연결. 쿼리 문자열 없이 지정 |

런타임 우선순위는 `POSTGRES_PRISMA_URL` → `POSTGRES_URL` → `DATABASE_URL`, CLI는 `POSTGRES_URL_NON_POOLING` → `DATABASE_URL`입니다. 서로 다른 DB를 가리키지 않도록 확인합니다. 현재 런타임은 URL 쿼리 문자열을 제거하고 TLS 연결을 설정하므로 TLS 미지원 로컬 PostgreSQL은 그대로 사용할 수 없습니다.

지도 ID의 기존 별칭은 `NAVER_MAP_CLIENT_ID`, 서버 비밀키의 기존 별칭은 `NAVER_MAP_SECRET_ID`입니다. 기존 등록 API에 공개 접두사의 비밀키 fallback이 있지만 새 설정에는 사용하지 않습니다. 비밀값에 `NEXT_PUBLIC_` 접두사를 붙이지 않습니다.

지도·업로드 기능을 사용하려면 해당 서비스 키가 필요합니다. Auth secret은 예를 들어 `openssl rand -base64 32`로 생성하여 로컬 환경에 저장합니다.

## DB 준비

### 공연 영상

영상 환경 변수를 비워 두면 회원 메뉴에서 영상 기능이 숨겨지고 관리자는 `/admin/videos`에서 기기 파일로 미리 볼 수 있습니다. 실제 업로드를 활성화하기 전, 기존 DB에는 `prisma/changes/20261229_performance_videos.sql`을 한 번 적용하여 영상과 댓글 테이블을 준비합니다. [설정과 검증 순서](videos.md)에서 Worker, 비공개 R2, 로컬 테스트 절차를 확인하세요.

### 합주 싱크 연습 연동

1. 기존 숲소리 DB에 `prisma/changes/20261127_rehearsal_access.sql`을 한 번 적용합니다. 두 연동 테이블을 추가하며 기존 회원은 이용 권한 없이 시작합니다. 배포 시 `prisma generate`로 갱신한 클라이언트를 사용합니다.
2. 숲소리에 `REHEARSAL_APP_URL`, 연습실에 `SOOPSORI_URL`(숲소리의 HTTPS 원점)을 설정합니다. 연습실의 `BETTER_AUTH_URL`과 숲소리의 `REHEARSAL_APP_URL`은 같은 연습실 주소여야 합니다. 양쪽에 같은 `REHEARSAL_SSO_SECRET`을 설정한 뒤 각 앱을 배포합니다.
3. 숲소리 관리자 화면의 회원 목록에서 **합주 싱크 연습 → 권한 부여**를 선택합니다. 회원이 숲소리 내비게이션에서 **합주 싱크 연습**을 누르면 숲소리 계정으로 입장합니다. **권한 회수**는 발급된 연습실 코드와 세션도 삭제합니다. 재부여 후에는 새로 입장합니다.

연습실 서버는 `POST /api/rehearsal/songs`에 서비스 인증 헤더와 회원의 연습실 세션 `token`을 보내 숲소리 곡 목록을 최신 등록순으로 조회합니다. 요청 본문에 `songId`를 추가하면 해당 곡만 조회합니다. 숲소리 곡 목록과 동일하게 일반 합주곡과 밴드곡을 포함합니다. 곡 ID, 제목, 아티스트, 유튜브 링크, 밴드 이름, 파트와 파트 설명만 전달하며 매 요청마다 이용 권한을 확인합니다.

코드 교환·만료·회수와 곡 조회 검증은 테스트 전용 루프백 PostgreSQL 연결을 `TEST_REHEARSAL_DATABASE_URL`로 지정하고 `node scripts/test-rehearsal-access.mjs`로 실행합니다.

현재 저장소에는 Prisma 스키마가 있으며 마이그레이션 이력과 seed는 없습니다. 신규 **일회용 개발 DB**를 준비한 경우에만 연결 대상을 확인하고 아래 명령으로 스키마를 적용할 수 있습니다.

```sh
npx prisma db push
npx prisma generate
```

운영 DB에 이 명령을 개발 초기화 절차로 사용하지 않습니다. 스키마 변경 시 데이터 보존과 배포 적용 방법을 별도로 정합니다. `prisma generate` 자체는 DB 스키마를 변경하지 않습니다.

## 밴드 기능 스키마 변경 (2026-10-06)

`prisma/changes/20261006_bands.sql`은 기존 스키마에 `Band`, `BandMember`, nullable `Song.bandId`만 추가하는 검토용 SQL입니다. 기존 곡은 일반 합주곡으로 유지됩니다. Prisma 마이그레이션 이력은 도입하지 않았으며 이 SQL은 자동 실행되지 않습니다.

사용자 요청에 따라 현재 DB 적용은 보류되어 있습니다. 대상 DB와 백업·적용 시점을 확정한 후 SQL을 한 번 적용하고 `npx prisma generate`를 실행합니다. 새 코드는 밴드 테이블을 조회하므로 **스키마 적용 전에 배포하지 않습니다**. DB 적용 후 밴드 등록·수정 권한, 곡 밴드 지정·변경·해제, 모임 그룹 표시와 기존 출석·포인트 흐름을 확인합니다.

## 검증 절차

```sh
npm run typecheck
node scripts/test-setlist-order.mjs # 세트리스트 순서 변경 권한·입력·충돌 회귀 검증
node scripts/test-bands.mjs # DB 없이 밴드 API와 세트리스트 그룹 회귀 검증
node --test workers/videos/worker.test.mjs scripts/test-video-client.mjs # 업로드, 재생, 댓글 시각
node scripts/test-videos.mjs # TEST_VIDEO_DATABASE_URL 필요. 임시 스키마에서 권한과 9GB 동시 예약 검증
npm run check
```

`typecheck`는 Next.js 라우트 타입을 만든 뒤 `tsc --noEmit`을 실행합니다. `check`는 lint 성공 후 build를 실행합니다. build 성공만으로 인증·DB 쓰기·외부 연동을 검증한 것은 아닙니다.

기능 변경 시 개발 DB에서 관련 흐름을 확인합니다.

| 변경 영역 | 수동 확인 예시 |
| --- | --- |
| 권한 / API | 정상 사용자, 비로그인, 다른 작성자, 관리자, 없는 ID |
| 곡 / 세션 | 등록, 참여, 취소, 관리자 지정, 화면 갱신 |
| 모임 / 포인트 | 출석 변경, 세트리스트 집계, 완료 정산, 재완료 거부, 포인트 이력 |
| 클래스 | 생성, 정원 도달, 중복 참여, 취소, 소유자와 관리자 수정 |
| UI | 모바일·데스크톱, 밝은·어두운 테마, 빈 목록, 로딩·실패 상태 |

`node scripts/test-bands.mjs`는 모의 DB를 사용하여 밴드 API의 인증·권한·입력 검증·세션 배정과 세트리스트 그룹을 검증합니다. 실제 DB·브라우저 통합 검증을 대신하지 않습니다. 통합 테스트 러너는 아직 없습니다. 새 테스트는 수정한 동작의 회귀를 검증하도록 구성하며, 테스트가 실행되지 않았다면 완료 보고에 명시합니다.

## 환경 문제 대응

- `.next/trace`의 `EACCES`: `.next`의 소유권과 쓰기 권한을 확인합니다. `sudo npm`으로 설치·빌드하지 않습니다. 캐시 소유권을 해결할 수 없다면 Next.js의 `distDir`을 임시 쓰기 가능한 프로젝트 내부 경로로 설정해 검증하고, 설정과 자동 변경된 `tsconfig.json`을 복원합니다.
- Turbopack의 프로세스/포트 권한 오류: 환경 권한을 확인합니다. 환경상 실행할 수 없으면 `npm run build -- --webpack`으로 검증하고 대체 번들러 사용 사실을 보고합니다. 이 경우 lint는 별도로 실행합니다.
- 임시 빌드 디렉터리는 검사 대상에 섞이지 않게 검증 후 정리합니다. 기존 사용자 파일과 캐시는 임의로 삭제하지 않습니다.
- lint 경고는 에러와 구분해 보고합니다. 기존 경고를 숨기려고 규칙을 끄지 않습니다.

원격 이름은 `origin`과 `deploy`입니다. 푸시 전 현재 브랜치와 원격을 확인하고, 커밋 및 양쪽 푸시 전 lint/build를 실행합니다. 배포 완료 여부는 Git 푸시 성공만으로 판단하지 않습니다.
