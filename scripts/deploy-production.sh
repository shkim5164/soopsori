#!/bin/sh
set -eu

stop() {
  printf '%s\n' "$*" >&2
  exit 1
}

assert_clean_commit() {
  [ "$(git symbolic-ref --quiet --short HEAD)" = main ] || stop "main 브랜치에서 실행하세요."
  [ "$(git rev-parse HEAD)" = "$release_commit" ] || stop "검증 중 HEAD가 바뀌었습니다."
  [ -z "$(git status --porcelain)" ] || stop "변경 사항을 커밋한 뒤 다시 실행하세요."
}

verify_remote() {
  remote_ref=$(git ls-remote --exit-code --heads "$1" refs/heads/main)
  [ "${remote_ref%%[[:space:]]*}" = "$release_commit" ] || stop "$1/main이 배포 커밋과 다릅니다."
}

release_commit=$(git rev-parse HEAD)
assert_clean_commit
for remote in origin deploy; do
  git fetch --no-tags "$remote" refs/heads/main
  git merge-base --is-ancestor FETCH_HEAD "$release_commit" ||
    stop "$remote/main의 변경 사항을 먼저 통합하세요."
done

npm run check
assert_clean_commit
for remote in origin deploy; do
  git push --no-follow-tags "$remote" "$release_commit:refs/heads/main"
  verify_remote "$remote"
done
verify_remote origin
printf 'origin/main 및 deploy/main 확인 완료 %s\n' "$release_commit"
