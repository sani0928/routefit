import { ChevronDown } from "lucide-react";

const questions = [
  ["실제 장소는 어떻게 추가하나요?", "플래너에서 장소 이름이나 주소를 검색하고 방문 장소에 추가하세요. 이 가이드에서는 예시 장소와 시간만 사용하며 선택 내용은 저장되지 않아요."],
  ["방문 순서는 어떻게 정해지나요?", "먼저 장소 사이의 거리로 순서를 잡고, 경로별 예상 이동 시간을 비교해 더 빠른 순서를 추천해요. 꼭 먼저 들를 곳은 편집 화면의 자물쇠로 순서를 고정하세요."],
  ["체류 시간을 바꾸면 경로도 달라지나요?", "이동 경로와 운전 시간은 그대로예요. 추천 동선에서 경유지를 눌러 체류 시간을 바꾸면 이후 출발 시각과 최종 도착 시각이 바뀝니다."],
  ["동선을 저장하거나 공유할 수 있나요?", "로그인하면 자주 찾는 장소를 리스트에 저장할 수 있어요. 계산한 동선은 링크로 공유할 수 있고, 받은 사람은 로그인 없이 열어볼 수 있어요."],
  ["휴대폰 홈 화면에 추가할 수 있나요?", "안드로이드에서는 브라우저 메뉴에서 앱 설치 또는 홈 화면에 추가를 누르세요. 아이폰에서는 Safari 공유 메뉴에서 홈 화면에 추가를 선택하세요."],
];

export function GuideFaq() {
  return <section id="guide-faq" aria-labelledby="guide-faq-title">
    <h2 id="guide-faq-title">자주 묻는 질문</h2>
    {questions.map(([question, answer]) => <details key={question}>
      <summary>{question}<ChevronDown size={19} aria-hidden="true" /></summary>
      <p>{answer}</p>
    </details>)}
    <a className="guide-email" href="mailto:kksan12@gmail.com">이메일로 문의하기</a>
  </section>;
}
