import { ArrowRight, BriefcaseBusiness, Map, Truck } from "lucide-react";
import { GuideFaq } from "./GuideFaq";
import { GuideWorkspace } from "./GuideWorkspace";

const examples = [
  { icon: BriefcaseBusiness, title: "영업 · 외근", text: "첫 미팅 장소는 순서를 고정하고, 나머지 거래처는 추천 순서로 방문하세요." },
  { icon: Truck, title: "배송 · 현장 업무", text: "마지막 배송 후 회사에 돌아온다면 출발지로 복귀하는 시간까지 확인하세요." },
  { icon: Map, title: "여행 · 데이트", text: "전시 관람 시간을 체류 시간에 더하면 식당 예약에 맞춰 도착할 수 있는지 알 수 있어요." },
];

export function InteractiveGuide() {
  return <main className="guide-page" id="guide-intro">
    <header className="guide-header">
      <div>
        <a className="guide-brand" href="/"><img src="/icons/logo.png" alt="루트핏 RouteFit 홈" /></a>
        <span>체험 가이드</span>
        <a className="guide-open" href="/">플래너 열기 <ArrowRight size={17} /></a>
      </div>
    </header>
    <GuideWorkspace />
    <div className="guide-info">
      <section id="guide-tips" aria-labelledby="guide-tips-title">
        <h2 id="guide-tips-title">상황별 활용법</h2>
        {examples.map(({ icon: Icon, title, text }) => <div className="guide-tip" key={title}>
          <Icon size={21} aria-hidden="true" />
          <div><h3>{title}</h3><p>{text}</p></div>
        </div>)}
      </section>
      <GuideFaq />
    </div>
    <footer className="guide-footer"><a className="guide-open" href="/">루트핏에서 내 동선 계산하기 <ArrowRight size={18} /></a></footer>
  </main>;
}
