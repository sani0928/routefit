"use client";

import { authClient } from "@/lib/auth-client";
import { ListMark, MemberDialog } from "./SavedPlaceUI";

interface Props {
  open: boolean;
  onClose: () => void;
}

export function LoginIntroDialog({ open, onClose }: Props) {
  if (!open) return null;
  return (
    <MemberDialog title="RouteFit 로그인" onClose={onClose}>
      <div className="library-dialog-body library-login">
        <ListMark color="var(--routefit-blue)" />
        <strong>저장한 장소와 동선을 이어서 보세요</strong>
        <p>로그인하면 장소를 리스트에 모아 두고, 방문 순서와 설정을 다음에도 불러올 수 있어요. 계산한 동선은 링크로 공유할 수 있어요.</p>
        <button className="library-primary" type="button"
          onClick={() => void authClient.signIn.social({ provider: "google", callbackURL: "/" })}>
          <img src="/icons/google.png" alt="" width="24" height="24" />Google로 계속하기
        </button>
        <button type="button" onClick={onClose}>나중에 할게요</button>
        <small>Google에서 인증하며 RouteFit은 비밀번호를 저장하지 않습니다.</small>
      </div>
    </MemberDialog>
  );
}
