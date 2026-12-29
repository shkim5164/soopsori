# 구조와 도메인

## 기능별 수정 위치

아래 경로는 저장소 루트 기준입니다. 페이지와 서버 처리, 스키마를 함께 읽으면 기능의 데이터 흐름을 확인할 수 있습니다.

| 기능 | 화면 | 서버 처리 / 공통 코드 |
| --- | --- | --- |
| 회원 로그인 | `src/app/login` | `src/auth.ts`, `src/app/api/auth`, `src/types/next-auth.d.ts` |
| 곡·세션·좋아요·댓글 | `src/app/songs` | `src/app/api/songs`, `src/components/CreateSongModal.tsx` |
| 밴드·구성원 | `src/app/bands` | `src/app/api/bands`, `src/components/BandPicker.tsx`, `src/lib/bands.ts` |
| 모임·출석·세트리스트·정산 | `src/app/meetings` | `src/app/api/meetings` |
| 회원 전용 공연 영상과 댓글 | `src/app/videos`, `src/app/admin/videos`, 모임 상세의 공연 영상 링크 | `src/app/api/videos`, `src/lib/video-server.ts`, `src/lib/video-client.ts`, `public/videos/sw.js`, `workers/videos` |
| 클래스 | `src/app/classes` | `src/app/classes/actions.ts` (Server Actions) |
| 회원·프로필·포인트 | `src/app/members`, `src/app/profile` | `src/app/api/members` |
| 관리자 전용 회원 추가·관리 | `src/app/admin` | `src/app/api/admin/members` |
| 합주 싱크 연습 입장 권한 | 내비게이션의 합주 싱크 연습 버튼, 관리자 회원 목록 | `src/app/api/admin/members/[id]/rehearsal`, `src/app/api/rehearsal`, `src/lib/rehearsal.ts` |
| 합주실·리뷰·지도 | `src/app/studios` | `src/app/api/studios`, 지도 스크립트는 `src/app/layout.tsx` |
| 공지·알림 | `src/app/notices`, `src/components/Navbar.tsx` | `src/app/api/notices`, `src/app/api/notifications` |
| 업로드·리치 텍스트 | `src/components/RichTextEditor.tsx` | `src/app/api/upload` (Vercel Blob) |
| YouTube | `src/components/YouTubeEmbed.tsx` | `src/app/api/youtube`, `src/lib/constants.ts` |
| 스타일 | `src/components/ui`, `src/app/design-system` | `src/app/globals.css`, `DESIGN_SYSTEM_PROMPT.md` |

DB 관계와 삭제 정책의 기준은 `prisma/schema.prisma`입니다. 런타임 연결은 `src/lib/prisma.ts`, Prisma CLI 연결은 `prisma.config.ts`에서 별도로 설정합니다.

## 인증과 데이터 흐름

Auth.js Credentials가 아이디·bcrypt 비밀번호를 확인하고 JWT 세션을 발급합니다. 세션 콜백은 DB에서 회원 역할·포인트·포지션 등을 다시 조회합니다. 역할은 문자열 `MEMBER` / `ADMIN`입니다.

API Route Handler와 클래스 Server Action이 Prisma로 DB에 접근합니다. 권한 조건은 각 핸들러에 있으므로 수정할 엔드포인트의 인증·소유권 검사를 직접 확인해야 합니다. 클래스 Action은 변경 후 `revalidatePath`를 사용하며 일부 작업은 redirect합니다.

## 혼동하기 쉬운 도메인 규칙

- `Band`는 등록자와 이름, `BandMember`는 숲소리 회원과 담당 포지션을 저장합니다. 한 회원은 여러 밴드·포지션에 참여할 수 있지만 같은 밴드 내 동일 회원·포지션은 중복되지 않습니다. 로그인 회원은 등록할 수 있고 등록자·관리자만 수정합니다.
- 곡 목록 `/api/songs`는 제목·아티스트·밴드 이름을 대소문자 구분 없이 부분 검색하고 검색어 앞뒤 공백을 제거합니다. `bandId`는 미지정 시 전체, `none`은 일반 합주곡, `any`는 밴드곡 전체, 그 외 값은 특정 밴드 ID입니다. 포지션·난이도 필터와 함께 적용됩니다.
- `Song.bandId`는 선택 사항입니다. 곡 등록 또는 다른 밴드로 지정할 때 서버에서 밴드 구성원을 조회해 `FILLED` 세션으로 원자적으로 저장합니다. 기존 세션은 교체됩니다. 같은 밴드로 곡 정보를 수정하거나 밴드 구성원을 수정해도 기존 곡 세션은 자동으로 덮어쓰지 않습니다. 일반 합주곡으로 전환하면 기존 세션 참여는 유지합니다.
- 모임 세트리스트는 저장된 공연 순서로 표시하고, 연속된 같은 밴드 곡만 묶습니다. 관리자는 예정된 모임에서 순서 변경 화면의 드래그 또는 위·아래 버튼으로 전체 곡 순서를 편집하고 저장합니다. `PATCH /api/meetings/[id]/songs/reorder`는 관리자 권한, 모임 상태, 전체 항목과 기존 순서를 검증하고 트랜잭션으로 저장하며, 목록 변경 충돌은 409로 응답합니다. 밴드 지정은 모임 출석·포인트·`MeetingParticipant`를 생성하거나 변경하지 않습니다.
- `SongSession`은 곡의 모집 포지션입니다. `OPEN` / `FILLED` 상태와 선택적인 참여 회원을 가집니다.
- `MeetingSong`은 특정 모임의 세트리스트 항목이며 곡, 선곡자(`pickerId`), 순서를 가집니다. 곡 작성자와 선곡자는 다를 수 있습니다.
- `PerformanceVideo`의 모임 연결은 선택 사항입니다. 각 챕터는 제목, 시작 초, 선택한 아티스트·밴드명을 영상에 저장합니다. 관리자 전용 `GET /api/videos/setlists`에서 가져온 곡에만 원본 `MeetingSong.id`를 기록합니다. 모임 연결을 해제해도 챕터 내용이 남습니다. 양쪽 편집은 서로 영향을 주지 않으며 영상 등록·수정은 출석, 참여, 포인트를 변경하지 않습니다. [영상 연결 및 운영](videos.md)을 참고하세요.
- `VideoComment`는 게시된 영상의 회원 댓글입니다. 영상이나 작성자 삭제 시 함께 삭제됩니다. `src/lib/videos.ts`의 `commentSegments`가 본문을 텍스트와 재생 시점으로 나눕니다. 챕터와 댓글은 `src/app/videos/Playback.tsx`에서 같은 플레이어를 제어합니다. 관리자 기기 미리보기에는 댓글을 표시하지 않습니다.
- `MeetingParticipant`는 모임 곡별 참여입니다. `(meetingSongId, userId)`가 유일하므로 한 회원이 같은 모임 곡에 여러 행을 가질 수 없습니다.
- `MeetingAttendance`는 모임 전체 출석입니다. 곡 세션 신청이나 모임 곡 참여와 같은 데이터가 아닙니다.
- 모임 완료 처리는 `src/app/api/meetings/[id]/complete/route.ts`에 있습니다. 참석자에게 +100, 해당 모임의 중복 제거된 선곡자마다 -200을 적용하고 `PointHistory`를 기록합니다. 곡 수만큼 -200을 반복하지 않습니다.
- 완료 처리는 트랜잭션을 사용하며 이미 완료된 모임을 거부합니다. 사전 상태 조회는 트랜잭션 밖에 있으므로 동시 요청까지 안전하다고 가정하지 않습니다.
- `User.position`은 `RankedPosition[]`의 JSON 문자열이며 과거 단일 포지션 값도 존재할 수 있습니다. `src/lib/constants.ts`의 파싱·직렬화 함수를 사용합니다.
- 클래스 참가자 `(classId, userId)`는 유일합니다. 현재 참가 Action은 정원·중복을 검사하지만 마감 시각 검사는 하지 않습니다. 마감 정책 변경 시 화면과 Action을 함께 검토합니다.

## 문서 유지

API와 화면 경로가 바뀌면 위 표를 갱신합니다. 도메인 규칙을 바꾸면 실제 처리 코드와 이 문서를 함께 수정합니다. `INDEX.md`는 초기 기획이며 현재 구현 보증이나 완성된 테스트 명세가 아닙니다.
