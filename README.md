# 🏠 우리집 (our-house)

현관문 도어락으로 들어가는 우리 셋만의 웹앱입니다.
**도어락 인증 + 카톡형 채팅/필요 물품 메모 + 📢 고정 공지 + 내 주식 실시간 현황**

- 주소: https://eorud1767-hash.github.io/our-house/
- 스택: 순수 HTML/CSS/JS + Firebase (Auth · Firestore) JS SDK v10

## 문 여는 법

1. https://eorud1767-hash.github.io/our-house/ 에 접속합니다.
2. 도어락 숫자 4자리를 누릅니다. (4자리를 누르면 자동으로 확인, `#`을 눌러도 확인)
3. 맞으면 초록 LED와 함께 문이 열리고 메인 화면으로 들어갑니다.
4. 나갈 때는 오른쪽 위 **🔒 문 잠그기** 를 누릅니다.

> 🔐 PIN은 소스코드에 들어 있지 않습니다. 입력한 4자리는 Firebase Auth 계정
> (`door@ourhouse.kr`, `DoorLock!` + 4자리)의 비밀번호로만 쓰이고, 인증에 실패하면
> 빨간 LED와 함께 문이 흔들립니다. 5번 틀리면 20초 동안 잠깁니다.

## 쓰는 법

**💬 채팅** — 처음 들어오면 이름(정민 / 친구 이름)을 한 번 정합니다. 이 기기에만 저장됩니다.
내 말풍선은 노란색, 친구 말풍선은 흰색이며 Firestore로 실시간 동기화됩니다.
내 메시지의 🗑 을 누르면 삭제할 수 있습니다.

**🛒 살 것** — 입력창 왼쪽 🛒 를 켜고 쓰면 '살 것'으로 등록됩니다.
상단 `🛒 살 것 (N개)` 바에서 모아 보고, 말풍선이나 목록을 톡 누르면 구매완료(취소선)로 바뀝니다.

**📢 공지** — 채팅방 맨 위 배너에 공지가 고정됩니다.
- 배너를 눌러 접고 펼칠 수 있습니다.
- `등록하기` 또는 `✏️ 공지 수정` 으로 글을 쓰고, `공지 내리기` 로 삭제합니다.
- 이미 쓴 채팅 말풍선의 `📢 공지로` 를 누르면 그 글이 바로 공지로 고정됩니다.

**📈 주식** — 우리기술(032820) 217주 @22,400 / 나무기술(242040) 264주 @8,339 을 기본으로
현재가·전일대비·평가금액·평가손익·수익률·합계를 보여줍니다. 15초마다 자동 갱신되며 ↻ 로 즉시 갱신할 수 있습니다.

> 시세는 브라우저 CORS 때문에 프록시(allorigins / jina)를 거쳐 **야후 파이낸스** 코스닥 시세를 받아옵니다.
> 한국장 시세는 최대 15분 지연될 수 있고, 통신이 막히면 마지막으로 받은 값을 "지난 시세"로 보여줍니다.
> 보유 종목·수량·평단가는 `app.js` 의 `HOLDINGS` 에서 바로 고칠 수 있습니다.

## Firebase

- 프로젝트: `our-house-memo` (Firestore 위치 `asia-northeast3` 서울)
- Auth: 이메일/비밀번호, 계정 `door@ourhouse.kr`
- Firestore 규칙: `allow read, write: if request.auth != null;`
- 컬렉션
  - `house_messages` — `{ text, author, uid, createdAt, isItem, bought }`
  - `house_settings/notice` — `{ text, author, updatedAt }`

## 로컬에서 보기

```bash
cd our-house
python3 -m http.server 8000   # http://localhost:8000
```

ES 모듈을 쓰기 때문에 `file://` 로 열면 동작하지 않습니다. 꼭 서버로 열어 주세요.
